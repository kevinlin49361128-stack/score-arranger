"""
Score Parser — MusicXML / music21 stream → IR

對應規格書: docs/ir-spec.md §4 (music21 → IR 對應表)

Phase 1 範圍:
- Note, Chord (含單音 Chord → NoteEvent 轉換), Rest
- TimeSignature, KeySignature, MetronomeMark
- Articulations (staccato, accent, tenuto, fermata, marcato, pizzicato 等)
- Dynamics (傳遞給後續音符)
- Ties, Slurs
- Tuplet (bracket_id 同群組)
- Barlines (double, final, repeat)
- Grace notes (附加到後續主音符的 grace_before)
- Rehearsal marks

Phase 2 範圍 (留 TODO):
- Ornaments (Trill 等及其展開)
- Hairpins (crescendo/diminuendo 範圍)
- Pedal marks
- Repeat structures (Coda, Segno, D.C.)
- 移調樂器 (concert pitch 與 written pitch 分離)
- Divisi
"""

from __future__ import annotations

import copy
import hashlib
import os
import pickle
import sys
from collections import OrderedDict
from fractions import Fraction
from pathlib import Path
from typing import Any, Literal, Optional, TypeVar, cast

from music21 import (
    chord as m21_chord,
    converter,
    dynamics as m21_dynamics,
    interval as m21_interval,
    key as m21_key,
    meter,
    note as m21_note,
    spanner,
    stream as m21_stream,
    tempo as m21_tempo,
)

from .ir import (
    ChordEvent,
    GraceNote,
    Measure,
    Movement,
    NoteEvent,
    Part,
    Pitch,
    RestEvent,
    Score,
    Tuplet,
    Voice,
)


# ============================================================================
# Instrument name → canonical ID
# ============================================================================
#
# 統一走 instruments.normalize_instrument_id, 不再保留各自的對照表。
# 過去 _INSTRUMENT_ID_MAP 與 registry/ensemble 的命名不一致, 已合併到
# core/instruments/canonical.py。

from core.instruments import normalize_instrument_id  # noqa: E402

# music21 在某些 corpus 作品 (e.g. Bach 聖詠) 用 generic Instrument,
# instrumentName 形如 "Instrument 1" 而 partName 才是 "Soprano"。
# 此 pattern 判斷 instrumentName 是否為 generic placeholder。
_GENERIC_INSTRUMENT_PATTERNS = [
    "Instrument ",
    "Part ",
]


def _is_generic_instrument_name(name: str | None) -> bool:
    if not name:
        return True
    return any(name.startswith(p) for p in _GENERIC_INSTRUMENT_PATTERNS)


# ============================================================================
# Public API
# ============================================================================

# ── 解析快取 ────────────────────────────────────────────────────────────────
#
# music21 解析大譜很慢, 而同一個檔案在一次工作流程中會被多個 RPC handler
# 各自重新解析 (score_info / to_musicxml / arrange / analyze ...)。
# 用 (絕對路徑, mtime, size) 當 key 快取結果; 檔案被外部編輯器改動 → mtime
# 變 → 自動失效, 與 auto-reimport 相容。引擎是單執行緒, 不需鎖。
#
#   _M21_CACHE — load_m21 的 music21 Score。consumer 皆唯讀: parse_stream
#                只讀, GeneralObjectExporter 匯出時內部自行 deepcopy。
#   _IR_CACHE  — parse_musicxml 的 IR Score。命中一律回 deepcopy, 因 caller
#                可能就地標記/修改 IR (e.g. tag_functions / arrange)。

_CACHE_MAX = 4
_M21_CACHE: "OrderedDict[Any, m21_stream.Score]" = OrderedDict()
_IR_CACHE: "OrderedDict[Any, Score]" = OrderedDict()


def _cache_key(path: str) -> Any:
    """快取 key。corpus: 內容不變 → 用字串本身; 一般檔案 → 綁 mtime/size。"""
    if path.startswith("corpus:"):
        return path
    try:
        st = os.stat(path)
        return (os.path.abspath(path), st.st_mtime_ns, st.st_size)
    except OSError:
        # 取不到 stat (檔案不存在等) → 用路徑本身, 讓後續解析自然報錯
        return os.path.abspath(path)


_CacheVal = TypeVar("_CacheVal")


def _cache_get(
    cache: "OrderedDict[Any, _CacheVal]", key: Any,
) -> Optional[_CacheVal]:
    val = cache.get(key)
    if val is not None:
        cache.move_to_end(key)  # LRU: 最近用到的移到尾端
    return val


def _cache_put(cache: "OrderedDict[Any, Any]", key: Any, val: Any) -> None:
    cache[key] = val
    cache.move_to_end(key)
    while len(cache) > _CACHE_MAX:
        cache.popitem(last=False)  # 淘汰最久未用


def clear_parse_cache() -> None:
    """清空解析快取 (測試用; 一般執行不需手動呼叫, mtime 變動會自動失效)。"""
    _M21_CACHE.clear()
    _IR_CACHE.clear()


# ─── B4: 持久解析快取 (依檔案內容 hash, 跨 session 重用) ──────────────────────
# 大檔 (匯入譜 / OMR 結果 / 大型改編) 重開不必重新 parse。把 IR pickle 存磁碟,
# 依內容 sha256 當 key — 與路徑/mtime 無關, 複製/搬移後仍命中。
# 不相容 (IR 改版 / Python 升級) → 載入失敗時當 miss + 刪除, 不致命。
# 安全: 只載入本程式自己寫的快取檔; cache dir 為使用者私有, 與既有信任模型一致。
_PARSE_CACHE_VERSION = 4  # Recover opening sound@tempo; retain old cache files without reusing stale tempo.
_PARSE_CACHE_BYTES_CAP = 200 * 1024 * 1024  # 200MB, 超過依 mtime LRU 淘汰
_DISK_CACHE_DIR: Optional[Path] = None  # 測試可覆寫


def _disk_cache_dir() -> Path:
    d = _DISK_CACHE_DIR or (Path.home() / ".cache" / "score-arranger" / "parse")
    d.mkdir(parents=True, exist_ok=True)
    return d


def _resolve_to_file(path: str) -> Optional[str]:
    """path (含 corpus:) → 實際檔案路徑; 無法解析回 None。"""
    if path.startswith("corpus:"):
        from core.samples import resolve as resolve_sample
        p = resolve_sample(path[len("corpus:"):])
        return str(p) if p is not None else None
    return path if os.path.isfile(path) else None


def _content_cache_key(file_path: str) -> Optional[str]:
    """檔案內容 sha256 + 版本 → 磁碟快取 key。讀不到回 None。"""
    try:
        h = hashlib.sha256()
        with open(file_path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return f"v{_PARSE_CACHE_VERSION}_{h.hexdigest()}"
    except OSError:
        return None


def _disk_cache_get(key: str) -> Optional[Score]:
    p = _disk_cache_dir() / f"{key}.pkl"
    try:
        with open(p, "rb") as f:
            obj = pickle.load(f)
        os.utime(p, None)  # touch → LRU 保新
        return obj if isinstance(obj, Score) else None
    except FileNotFoundError:
        return None
    except Exception:
        try:
            p.unlink()  # 損毀 / 不相容 → 刪掉當 miss
        except OSError:
            pass
        return None


def _disk_cache_put(key: str, ir: Score) -> None:
    try:
        p = _disk_cache_dir() / f"{key}.pkl"
        tmp = p.with_suffix(".pkl.tmp")
        with open(tmp, "wb") as f:
            pickle.dump(ir, f, protocol=pickle.HIGHEST_PROTOCOL)
        os.replace(tmp, p)  # atomic
        _prune_disk_cache()
    except Exception:
        pass  # 快取寫入失敗不致命


def _prune_disk_cache() -> None:
    try:
        files = [(f, f.stat()) for f in _disk_cache_dir().glob("*.pkl")]
        total = sum(st.st_size for _, st in files)
        if total <= _PARSE_CACHE_BYTES_CAP:
            return
        files.sort(key=lambda x: x[1].st_mtime)  # 最舊先刪
        for f, st in files:
            if total <= _PARSE_CACHE_BYTES_CAP:
                break
            try:
                f.unlink()
                total -= st.st_size
            except OSError:
                pass
    except Exception:
        pass


# ============================================================================
# Public API
# ============================================================================

def load_m21(path: str) -> m21_stream.Score:
    """把來源路徑載入為 music21 Score (帶快取)。

    支援的 path 格式:
    - 一般檔案路徑 (e.g. "/path/to/score.musicxml", .mxl, .mid, .krn)
    - "corpus:<id>" → 先查隨 app 出貨的範例 (core/samples.py),
      找不到才 fallback 到 music21 內建 corpus (僅開發模式可靠;
      凍結後 corpus 路徑會壞)。
    """
    key = _cache_key(path)
    cached = _cache_get(_M21_CACHE, key)
    if cached is not None:
        return cached
    score = _load_m21_uncached(path)
    _cache_put(_M21_CACHE, key, score)
    return score


def _load_m21_uncached(path: str) -> m21_stream.Score:
    if path.startswith("corpus:"):
        corpus_id = path[len("corpus:"):]
        from core.samples import resolve as resolve_sample
        sample_path = resolve_sample(corpus_id)
        if sample_path is not None:
            return cast(m21_stream.Score, converter.parse(str(sample_path)))
        # 找不到隨附範例。打包版沒有完整 music21 corpus —
        # 給明確錯誤而非讓 music21 噴 '/music21' 之類的破路徑。
        if getattr(sys, "frozen", False):
            raise FileNotFoundError(
                f"範例 '{corpus_id}' 不在隨附清單中 "
                f"(打包版只含內建精選範例)",
            )
        from music21 import corpus as m21_corpus  # 開發模式 fallback
        return cast(m21_stream.Score, m21_corpus.parse(corpus_id))
    return cast(m21_stream.Score, converter.parse(path))


def parse_musicxml(path: str) -> Score:
    """從 MusicXML 檔案路徑解析為 IR Score (帶快取)。

    支援的 path 格式:
    - 一般檔案路徑 (e.g. "/path/to/score.musicxml", .mxl, .mid, .krn)
    - "corpus:bach/bwv66.6" → 隨附範例 / music21 corpus

    命中快取時回傳 deepcopy — caller 可安全就地修改/標記 IR。
    """
    key = _cache_key(path)
    cached = _cache_get(_IR_CACHE, key)
    if cached is not None:
        return copy.deepcopy(cached)
    # B4: 持久磁碟快取 — 依檔案內容 hash, 跨 session 重用 (大檔重開省 parse)。
    file_path = _resolve_to_file(path)
    disk_key = _content_cache_key(file_path) if file_path else None
    if disk_key is not None:
        hit = _disk_cache_get(disk_key)
        if hit is not None:
            hit.metadata["source_path"] = path  # 對齊當前路徑
            _cache_put(_IR_CACHE, key, hit)
            return copy.deepcopy(hit)
    ir = parse_stream(load_m21(path))
    # 補回 music21 import 時丟掉的記譜元素 (hairpin / ornament)。
    try:
        from .musicxml_supplement import enrich_score
        enrich_score(ir, path)
    except Exception:
        pass  # 補充解析失敗不影響主解析
    # 留下原始路徑 — 之後 continuo / figured-bass 解析需要回讀 <figure>。
    ir.metadata.setdefault("source_path", path)
    if disk_key is not None:
        _disk_cache_put(disk_key, ir)
    _cache_put(_IR_CACHE, key, ir)
    return copy.deepcopy(ir)


def parse_stream(m21_score: m21_stream.Score) -> Score:
    """從 music21 stream.Score 解析為 IR Score。"""
    return _Parser().parse(m21_score)


def _to_sounding_safe(
    m21_score: m21_stream.Score,
) -> m21_stream.Score:
    """嘗試把 score 轉成 sounding pitch; 失敗就回原物件.

    重點 — music21 從 MusicXML 讀進來時 atSoundingPitch='unknown',
    `toSoundingPitch` 對 unknown 視為 no-op (避免重複轉). MusicXML 規範
    本身儲存的是 written pitch (移調樂器譜表)，所以只把尚未確認為實音的
    MusicXML part 標記為 atSoundingPitch=False，再呼叫 toSoundingPitch。
    MIDI 音符及已確認為實音的 score 直接保留，不依 GM 移調樂器重複轉調。

    失敗時退回原 score — 非移調 part 不影響, 移調 part 拿到的會是 written
    pitch (與舊行為相同的 bug, 至少不更糟).
    """
    try:
        # 用 deepcopy 避免動到 caller 的 score (load_m21 cache).
        import copy
        sc = copy.deepcopy(m21_score)
        # MIDI note numbers already describe sounding pitch even when music21
        # reports "unknown" and attaches a transposing GM instrument.
        source_format = getattr(sc.metadata, "fileFormat", None)
        if source_format == "midi" or sc.atSoundingPitch is True:
            sc.atSoundingPitch = True
            for part in sc.parts:
                part.atSoundingPitch = True
            return sc
        sc.atSoundingPitch = False
        for p in sc.parts:
            if p.atSoundingPitch is not True:
                p.atSoundingPitch = False
        return cast(m21_stream.Score, sc.toSoundingPitch(inPlace=False))
    except Exception:
        return m21_score


# ============================================================================
# Parser implementation
# ============================================================================

class _Parser:
    def __init__(self) -> None:
        self._slur_id_map: dict[int, int] = {}     # id(m21_note) → ir slur_group
        self._next_slur_id = 0
        self._next_tuplet_bracket_id = 0
        self._warnings: list[str] = []
        # 0.1.55: 當前 part 的 sounding→written interval (寫入 written_midi 用).
        # 非移調樂器為 None — _make_pitch 直接寫 written_midi=None.
        # 在 _parse_part 進入時設定, 結束時清掉.
        self._sounding_to_written: Optional[m21_interval.Interval] = None

    def parse(self, m21_score: m21_stream.Score) -> Score:
        score = Score()
        # 0.1.55 移調樂器修復: 統一把 score 轉到 sounding pitch, 之後 _make_pitch
        # 拿到的 m21_pitch.midi 才是實音. 對非移調樂器無影響 (toSoundingPitch
        # 在 transposition=None 的 part 上是 no-op).
        # 原 score 仍保留 — _parse_part 從原 part 拿 instrument.transposition,
        # 因為 sounding score 上的 instrument transposition 可能被清掉.
        self._original_score = m21_score
        m21_score = _to_sounding_safe(m21_score)

        # Metadata
        if m21_score.metadata is not None:
            md = m21_score.metadata
            # 一般欄位
            for key in ("composer", "arranger", "copyright"):
                value = getattr(md, key, None)
                if value:
                    score.metadata[key] = str(value)
            # 標題: music21 把樂章名稱放在 movementName 而非 title 是常見情況
            # (尤其 corpus 內 Mozart/Beethoven 等). Fallback chain:
            #   title → movementName → opusTitle → 'Untitled'
            # 過濾掉看起來像檔名的值 (bwv66.6.mxl 等), 避免 Bach 等 Bach corpus
            # 漏出檔名當標題.
            def _looks_like_filename(s: str) -> bool:
                s = s.lower().strip()
                return s.endswith((
                    ".mxl", ".xml", ".musicxml", ".mid", ".midi",
                    ".krn", ".abc",
                ))
            title = None
            for attr in ("title", "movementName", "opusTitle"):
                v = getattr(md, attr, None)
                if v and not _looks_like_filename(str(v)):
                    title = str(v)
                    break
            # 最後手段: 從 corpusFilePath 推 (例: bach/bwv66.6.mxl → 'bach/bwv66.6')
            if not title:
                all_md = dict(md.all()) if hasattr(md, "all") else {}
                corpus_path = all_md.get("corpusFilePath") or ""
                if corpus_path:
                    stem = corpus_path
                    for ext in (".mxl", ".xml", ".musicxml", ".mid"):
                        if stem.lower().endswith(ext):
                            stem = stem[: -len(ext)]
                            break
                    if stem:
                        title = stem
            if title:
                score.metadata["title"] = title
            score.metadata.setdefault("source_format", "musicxml")

        from music21 import repeat as m21_repeat
        if list(m21_score.recurse().getElementsByClass(spanner.RepeatBracket)) or list(m21_score.recurse().getElementsByClass(m21_repeat.RepeatExpression)):
            score.metadata["complex_repeats"] = "true"

        # 預先建立 slur 對應表
        self._collect_slurs(m21_score)

        # Parts — sounding score 與原 score 的 parts 索引一一對應 (toSoundingPitch
        # 不改 part 順序), 所以可以直接配對拿 written→sounding interval.
        orig_parts = list(getattr(self._original_score, "parts", []))
        for i, m21_part in enumerate(m21_score.parts):
            orig_part = orig_parts[i] if i < len(orig_parts) else None
            score.parts.append(self._parse_part(m21_part, i, orig_part))

        # 從第一個 part 的第一個 measure 推導預設值
        if score.parts and score.parts[0].measures:
            first = score.parts[0].measures[0]
            if first.tempo_bpm is not None:
                score.default_tempo_bpm = first.tempo_bpm
            if first.key_signature is not None:
                score.default_key = first.key_signature
            if first.time_signature is not None:
                score.default_time_signature = first.time_signature

        # Phase 1: 單樂章包裝
        measure_count = max(
            (len(p.measures) for p in score.parts), default=0
        )
        score.movements = [Movement(
            movement_id=1,
            title=score.metadata.get("title"),
            measure_count=measure_count,
        )]

        score.parse_warnings.extend(self._warnings)
        return score

    # ------------------------------------------------------------------ slurs
    def _collect_slurs(self, m21_score: m21_stream.Score) -> None:
        for slur in m21_score.recurse().getElementsByClass(spanner.Slur):
            slur_id = self._next_slur_id
            self._next_slur_id += 1
            for elem in slur.getSpannedElements():
                self._slur_id_map[id(elem)] = slur_id

    # ------------------------------------------------------------------ Part
    def _parse_part(
        self,
        m21_part: m21_stream.Part,
        index: int,
        orig_part: Optional[m21_stream.Part] = None,
    ) -> Part:
        instrument = m21_part.getInstrument(returnDefault=False)
        raw_inst_name = instrument.instrumentName if instrument else None
        part_name = m21_part.partName

        # 若 instrumentName 是 generic ("Instrument N" 等),改用 partName
        # 這對 Bach 聖詠等 corpus 作品很重要 — 它們的 partName 是 "Soprano" 等。
        if _is_generic_instrument_name(raw_inst_name):
            inst_name = part_name or raw_inst_name or f"Part {index + 1}"
        else:
            inst_name = raw_inst_name

        from core.instruments import CANONICAL_IDS as _CIDS
        # 優先用 partName (顯示名通常最精確, e.g. "Violino I." > music21 推測的
        # 通用樂器物件名稱 "AriaPlayer"). 若 partName 不對才 fallback 到 inst_name.
        candidates = [part_name, inst_name]
        instrument_id = "unknown"
        for cand in candidates:
            if not cand:
                continue
            normalized = normalize_instrument_id(cand)
            if normalized in _CIDS:
                instrument_id = normalized
                break
        if instrument_id == "unknown":
            # 兩個都沒 hit canonical → 用 inst_name 標準化結果 (至少 lowercase)
            instrument_id = normalize_instrument_id(inst_name)
        display_name = (
            (instrument.partName if instrument else None)
            or part_name
            or inst_name
        )
        part_id = f"{instrument_id}_{index + 1}"

        # 0.1.55: 取 written→sounding interval. 從**原** score 的 instrument
        # 拿 (sounding score 的 instrument transposition 可能已被 music21 清掉).
        # 若該 part 不是移調樂器, 留 None — _make_pitch 就不填 written_*.
        self._sounding_to_written = self._resolve_sounding_to_written(
            orig_part, m21_part,
        )

        measures: list[Measure] = []
        for m21_measure in m21_part.getElementsByClass(m21_stream.Measure):
            measures.append(self._parse_measure(m21_measure))

        # 結束 part 後清掉, 避免 leak 給下一 part
        self._sounding_to_written = None

        return Part(
            part_id=part_id,
            name_display=display_name,
            instrument_id=instrument_id,
            measures=measures,
        )

    @staticmethod
    def _resolve_sounding_to_written(
        orig_part: Optional[m21_stream.Part],
        fallback_part: m21_stream.Part,
    ) -> Optional[m21_interval.Interval]:
        """從原 (未 toSoundingPitch) part 抓 instrument.transposition,
        再 reverse 成 sounding→written interval. 非移調 → None.
        """
        for src in (orig_part, fallback_part):
            if src is None:
                continue
            try:
                inst = src.getInstrument(returnDefault=False)
            except Exception:
                inst = None
            if inst is None:
                continue
            iv = getattr(inst, "transposition", None)
            # music21 把 transposition 存成 Interval (written→sounding).
            # P1 (unison, 0 半音) 視同非移調.
            if iv is None:
                continue
            try:
                if int(iv.semitones) == 0:
                    return None
                return cast(m21_interval.Interval, iv.reverse())
            except Exception:
                return None
        return None

    # ----------------------------------------------------------------- Measure
    def _parse_measure(self, m21_measure: m21_stream.Measure) -> Measure:
        measure = Measure(number=m21_measure.number)

        # 0.1.45: 偵測 pickup measure (anacrusis).
        # MusicXML 用 <measure implicit="yes">; music21 把它讀成
        # m21_measure.paddingLeft > 0 (隱含小節開頭沒填滿的拍數).
        # 沒這個 flag 的話, arranger 不知道要保留 pickup, 上下對照會錯位.
        try:
            padding_left = float(getattr(m21_measure, "paddingLeft", 0) or 0)
            if padding_left > 0:
                measure.is_pickup = True
        except (TypeError, ValueError):
            pass

        if m21_measure.timeSignature is not None:
            ts = m21_measure.timeSignature
            measure.time_signature = (ts.numerator, ts.denominator)

        if m21_measure.keySignature is not None:
            measure.key_signature = self._format_key(m21_measure.keySignature)

        # Tempo / rehearsal marks: 在 measure 內搜尋
        for tempo_mark in m21_measure.recurse().getElementsByClass(m21_tempo.MetronomeMark):
            if tempo_mark.number is not None:
                measure.tempo_bpm = float(tempo_mark.number)
            if tempo_mark.text is not None:
                measure.tempo_text = str(tempo_mark.text)
            break

        # 排練記號 (music21 用 RehearsalMark)
        try:
            from music21 import expressions
            for rm in m21_measure.recurse().getElementsByClass(expressions.RehearsalMark):
                measure.rehearsal_mark = rm.content
                break
        except (ImportError, AttributeError):
            pass

        # 條線
        if m21_measure.leftBarline is not None:
            from music21 import bar
            measure.barline_left = ("repeat_start" if isinstance(m21_measure.leftBarline, bar.Repeat)
                                    and m21_measure.leftBarline.direction == "start"
                                    else self._convert_barline(m21_measure.leftBarline.type))
        if m21_measure.rightBarline is not None:
            from music21 import bar
            if isinstance(m21_measure.rightBarline, bar.Repeat) and m21_measure.rightBarline.direction == "end":
                measure.barline_right = "repeat_end"
                measure.repeat_times = m21_measure.rightBarline.times or 2
            else:
                measure.barline_right = self._convert_barline(m21_measure.rightBarline.type)

        # Voices
        m21_voices = list(m21_measure.voices)
        if m21_voices:
            for vi, m21_voice in enumerate(m21_voices):
                voice_id = self._parse_voice_id(m21_voice, vi + 1)
                events = self._parse_events(m21_voice)
                measure.voices[voice_id] = Voice(voice_id=voice_id, events=events)
        else:
            events = self._parse_events(m21_measure)
            measure.voices[1] = Voice(voice_id=1, events=events)

        return measure

    @staticmethod
    def _convert_barline(m21_type: str) -> Literal["normal", "double", "final"]:
        mapping: dict[str, Literal["normal", "double", "final"]] = {
            "double": "double",
            "final": "final",
            "regular": "normal",
            "heavy": "final",
            "none": "normal",
        }
        return mapping.get(m21_type, "normal")

    @staticmethod
    def _format_key(m21_ks: m21_key.KeySignature) -> str:
        """KeySignature → 'D major' / 'F# minor' / 'no key sig'。"""
        if isinstance(m21_ks, m21_key.Key):
            return f"{m21_ks.tonic.name.replace('-', 'b')} {m21_ks.mode}"
        # fallback: 用 sharps 數
        return f"{m21_ks.sharps} sharps" if m21_ks.sharps else "no key sig"

    @staticmethod
    def _parse_voice_id(m21_voice: m21_stream.Voice, fallback: int) -> int:
        try:
            return int(m21_voice.id)
        except (TypeError, ValueError):
            return fallback

    # ------------------------------------------------------------------ Events
    def _parse_events(self, m21_container: Any) -> list:
        events: list = []
        pending_grace: list[GraceNote] = []
        current_dynamic: Optional[str] = None

        for element in m21_container:
            if isinstance(element, m21_dynamics.Dynamic):
                current_dynamic = element.value
                continue

            if isinstance(element, m21_note.Note):
                if self._is_grace(element):
                    pending_grace.append(GraceNote(
                        pitch=self._make_pitch(element.pitch),
                        grace_type=self._grace_type(element),
                    ))
                else:
                    ev = self._parse_note(element, current_dynamic)
                    if pending_grace:
                        ev.grace_before = pending_grace
                        pending_grace = []
                    events.append(ev)
                continue

            if isinstance(element, m21_chord.Chord):
                if self._is_grace(element):
                    # grace-note 和弦 (duration=0): 比照單音 grace, 把每個音
                    # 展開為 GraceNote 附到後續主音符的 grace_before。
                    # 直接建 ChordEvent 會踩 IR 的 duration>0 驗證 → 整首掛掉。
                    # GraceNote 模型為單音、grace_before 亦無同時性概念, 故和弦
                    # 拆成多個同 grace_type 的 GraceNote (保留音高, 不丟棄)。
                    gtype = self._grace_type(element)
                    seen: set[int] = set()
                    for p in element.pitches:
                        pitch = self._make_pitch(p)
                        if pitch.midi_number in seen:
                            continue
                        seen.add(pitch.midi_number)
                        pending_grace.append(GraceNote(pitch=pitch, grace_type=gtype))
                    continue
                if len(element.pitches) == 1:
                    # spec §4.1.1: 單音 Chord wrapper → NoteEvent
                    ev_n = self._parse_chord_as_note(element, current_dynamic)
                    if pending_grace:
                        ev_n.grace_before = pending_grace
                        pending_grace = []
                    events.append(ev_n)
                else:
                    ev_c = self._parse_chord(element, current_dynamic)
                    if pending_grace:
                        ev_c.grace_before = pending_grace
                        pending_grace = []
                    events.append(ev_c)
                continue

            if isinstance(element, m21_note.Rest):
                events.append(self._parse_rest(element))
                continue

            # 其他元素 (Clef, Barline, KeySig 等) 忽略,由 measure-level 處理

        return events

    @staticmethod
    def _is_grace(m21_n: m21_note.NotRest) -> bool:
        # Note 與 Chord 同為 NotRest 子類, 皆有 .duration — grace 和弦也走這。
        return m21_n.duration.isGrace or m21_n.duration.quarterLength == 0

    @staticmethod
    def _grace_type(
        m21_n: m21_note.NotRest,
    ) -> Literal["acciaccatura", "appoggiatura"]:
        # music21 grace note 的 slash 屬性區分 acciaccatura (有斜線) 與 appoggiatura
        try:
            if getattr(m21_n.duration, "slash", True):
                return "acciaccatura"
            return "appoggiatura"
        except AttributeError:
            return "acciaccatura"

    def _parse_note(
        self, m21_n: m21_note.Note, dynamic: Optional[str]
    ) -> NoteEvent:
        return NoteEvent(
            pitch=self._make_pitch(m21_n.pitch),
            duration=_to_fraction(m21_n.duration.quarterLength),
            onset=_to_fraction(m21_n.offset),
            articulations=self._get_articulations(m21_n),
            dynamic=dynamic,
            is_tied_from=self._tie_from(m21_n),
            is_tied_to=self._tie_to(m21_n),
            slur_group=self._slur_id_map.get(id(m21_n)),
            tuplet=self._get_tuplet(m21_n),
        )

    def _parse_chord_as_note(
        self, m21_c: m21_chord.Chord, dynamic: Optional[str]
    ) -> NoteEvent:
        return NoteEvent(
            pitch=self._make_pitch(m21_c.pitches[0]),
            duration=_to_fraction(m21_c.duration.quarterLength),
            onset=_to_fraction(m21_c.offset),
            articulations=self._get_articulations(m21_c),
            dynamic=dynamic,
            is_tied_from=self._tie_from(m21_c),
            is_tied_to=self._tie_to(m21_c),
            slur_group=self._slur_id_map.get(id(m21_c)),
            tuplet=self._get_tuplet(m21_c),
        )

    def _parse_chord(
        self, m21_c: m21_chord.Chord, dynamic: Optional[str]
    ) -> ChordEvent | NoteEvent:
        # 去重: notation→MIDI 匯出常在同一和弦內出現重複/重疊的相同音高,
        # 而 ChordEvent 不允許重複 midi_number。保留首次出現的那顆。
        seen: set[int] = set()
        uniq: list = []
        for p in m21_c.pitches:
            pitch = self._make_pitch(p)
            if pitch.midi_number in seen:
                continue
            seen.add(pitch.midi_number)
            uniq.append(pitch)
        # 去重後只剩單音 → 退化為 NoteEvent (pitches[0] 必為保留的那顆)
        if len(uniq) == 1:
            return self._parse_chord_as_note(m21_c, dynamic)
        return ChordEvent(
            pitches=uniq,
            duration=_to_fraction(m21_c.duration.quarterLength),
            onset=_to_fraction(m21_c.offset),
            articulations=self._get_articulations(m21_c),
            dynamic=dynamic,
            is_tied_from=self._tie_from(m21_c),
            is_tied_to=self._tie_to(m21_c),
            slur_group=self._slur_id_map.get(id(m21_c)),
            tuplet=self._get_tuplet(m21_c),
        )

    def _parse_rest(self, m21_r: m21_note.Rest) -> RestEvent:
        return RestEvent(
            duration=_to_fraction(m21_r.duration.quarterLength),
            onset=_to_fraction(m21_r.offset),
            fermata=self._has_fermata(m21_r),
        )

    def _make_pitch(self, m21_pitch: Any) -> Pitch:
        spelling = m21_pitch.nameWithOctave.replace("-", "b")
        midi_number = int(m21_pitch.midi)
        # 0.1.55 移調樂器: 若 part 有 sounding→written interval, 算 written.
        # m21_pitch 來自 sounding score, 所以 midi_number=實音; 反推 written.
        written_midi: Optional[int] = None
        written_spelling: Optional[str] = None
        iv = self._sounding_to_written
        if iv is not None:
            try:
                written = m21_pitch.transpose(iv)
                w_midi = int(written.midi)
                if 0 <= w_midi <= 127:
                    written_midi = w_midi
                    written_spelling = (
                        written.nameWithOctave.replace("-", "b")
                    )
            except Exception:
                # transpose 失敗 (e.g. 超出 MIDI 範圍) → 不填 written, 至少
                # midi_number 仍可用. 不致命.
                pass
        return Pitch(
            midi_number=midi_number,
            spelling=spelling,
            written_midi=written_midi,
            written_spelling=written_spelling,
        )

    @staticmethod
    def _get_articulations(m21_obj: Any) -> list[str]:
        result = [a.name.lower().replace(" ", "_") for a in m21_obj.articulations]
        # Fermata 在 expressions, 不在 articulations
        for expr in getattr(m21_obj, "expressions", []):
            cls_name = type(expr).__name__.lower()
            if "fermata" in cls_name:
                result.append("fermata")
        return result

    @staticmethod
    def _has_fermata(m21_obj: Any) -> bool:
        for expr in getattr(m21_obj, "expressions", []):
            if "fermata" in type(expr).__name__.lower():
                return True
        return False

    @staticmethod
    def _tie_from(m21_obj: Any) -> bool:
        return bool(m21_obj.tie and m21_obj.tie.type in ("continue", "stop"))

    @staticmethod
    def _tie_to(m21_obj: Any) -> bool:
        return bool(m21_obj.tie and m21_obj.tie.type in ("start", "continue"))

    def _get_tuplet(self, m21_obj: Any) -> Optional[Tuplet]:
        tuplets = m21_obj.duration.tuplets
        if not tuplets:
            return None
        t = tuplets[0]
        # 同一連音群組 (同 measure、同 actual:normal、type 為 start/continue/stop)
        # 簡化: 用 (m21_obj.measureNumber, t.numberNotesActual, t.numberNotesNormal) 當 key
        key_tuple = (
            getattr(m21_obj, "measureNumber", 0),
            t.numberNotesActual,
            t.numberNotesNormal,
        )
        bracket_id = self._get_bracket_id(key_tuple, t.type)
        return Tuplet(
            actual=t.numberNotesActual,
            normal=t.numberNotesNormal,
            bracket_id=bracket_id,
        )

    _tuplet_cache: dict[tuple, int] = {}

    def _get_bracket_id(self, key_tuple: tuple, t_type: Optional[str]) -> int:
        """同一連音 bracket 共用 ID。`type='start'` 開啟新 bracket。"""
        if t_type == "start" or key_tuple not in self._tuplet_cache:
            self._tuplet_cache[key_tuple] = self._next_tuplet_bracket_id
            self._next_tuplet_bracket_id += 1
        return self._tuplet_cache[key_tuple]


# ============================================================================
# Fraction conversion helper
# ============================================================================

def _to_fraction(value: Any) -> Fraction:
    """music21 quarterLength → Fraction, 支援連音的有理數。"""
    if isinstance(value, Fraction):
        return value
    if isinstance(value, int):
        return Fraction(value)
    # float / Decimal → Fraction with reasonable denominator limit
    return Fraction(value).limit_denominator(2520)  # 支援 9 連音等
