"""
持久 Engine Server — JSON-Lines over stdio 協定

對應 docs/architecture.md §3.1 (前後端通訊). 取代每次 spawn child_process 的成本。

Protocol:
  Server 啟動時送出 ready 訊息: `{"type": "ready", "version": "0.1.0"}`
  Client 送請求 (一行 JSON):     `{"id": "<str>", "method": "<str>", "params": {...}}`
  Server 回應 (一行 JSON):       `{"id": "<str>", "ok": true, "data": ...}`
                            或: `{"id": "<str>", "ok": false, "error": "...", "traceback": "..."}`

每行 JSON 必須以 \\n 結尾且不含 \\n 在中間 (json.dumps 預設行為)。
"""

from __future__ import annotations

import json
import sys
import traceback
from typing import Any, Callable, Optional, cast

from core.analyzer import (
    analyze_harmony,
    detect_phrases,
    tag_all_sections,
)
from core.arrangement_model import build_ensemble, violin_piano_ensemble
from core.arranger import arrange as run_arrange
from core.transcriber import (
    TranscriptionTarget,
    suggest_transposition,
    transcribe as run_transcribe,
)
from core.evaluation import evaluate_phrase_detection, load_annotation
from core.ir import Score, Section, VoiceFunction
from core.ir_serialize import to_dict
from core.ir_validate import validate
from core.musicxml_writer import write_musicxml_string
from core.parser import parse_musicxml, parse_stream
from core.repair import (
    LocatedIssue,
    collect_issues,
    repair_loop,
    severity_score,
    strategy_octave_shift,
    strategy_omit_note,
    strategy_split_chord_to_parts,
    strategy_split_to_other_hand,
)
from core.server_serialize import (
    _build_repair_info,
    _ordered_strategies,
    _serialize_difficulty,
    _serialize_issues,
    _serialize_quality,
    _serialize_tempo,
)


SERVER_VERSION = "0.1.0"
_DEFAULT_SESSION_ID = "default"
_HISTORY_LIMIT = 50

# Session 持久化目錄 (auto-snapshot 寫入此處,跨 server 重啟還原)
from pathlib import Path as _Path
_SESSION_DIR = _Path.home() / ".score-arranger" / "sessions"

# Default session 的全域 state (向後相容: 舊測試直接 srv._CURRENT_ARRANGEMENT)
_CURRENT_ARRANGEMENT = None
_HISTORY: list = []
_REDO_STACK: list = []

# 命名 session 的獨立 state
_SESSIONS_BY_ID: dict[str, dict[str, Any]] = {}


class _SessionView:
    """Session 代理: 讀寫透明地路由到 default (module-level) 或具名 session 字典。"""

    def __init__(self, session_id: Optional[str]):
        self.session_id = session_id or _DEFAULT_SESSION_ID
        self._is_default = self.session_id == _DEFAULT_SESSION_ID
        if not self._is_default and self.session_id not in _SESSIONS_BY_ID:
            _SESSIONS_BY_ID[self.session_id] = {
                "arrangement": None, "history": [], "redo_stack": [],
            }

    @property
    def current_arrangement(self):
        if self._is_default:
            return _CURRENT_ARRANGEMENT
        return _SESSIONS_BY_ID[self.session_id]["arrangement"]

    @current_arrangement.setter
    def current_arrangement(self, value):
        if self._is_default:
            global _CURRENT_ARRANGEMENT
            _CURRENT_ARRANGEMENT = value
        else:
            _SESSIONS_BY_ID[self.session_id]["arrangement"] = value

    @property
    def history(self) -> list:
        if self._is_default:
            return _HISTORY
        return cast(list, _SESSIONS_BY_ID[self.session_id]["history"])

    @history.setter
    def history(self, value: list):
        if self._is_default:
            global _HISTORY
            _HISTORY = value
        else:
            _SESSIONS_BY_ID[self.session_id]["history"] = value

    @property
    def redo_stack(self) -> list:
        if self._is_default:
            return _REDO_STACK
        return cast(list, _SESSIONS_BY_ID[self.session_id]["redo_stack"])

    @redo_stack.setter
    def redo_stack(self, value: list):
        if self._is_default:
            global _REDO_STACK
            _REDO_STACK = value
        else:
            _SESSIONS_BY_ID[self.session_id]["redo_stack"] = value


def _session(params: dict[str, Any]) -> _SessionView:
    sid = params.get("session_id")
    if sid and sid != _DEFAULT_SESSION_ID:
        # 若記憶體沒有,試從 disk 還原
        if sid not in _SESSIONS_BY_ID:
            _try_load_session_from_disk(sid)
    return _SessionView(sid)


def _session_disk_path(session_id: str) -> _Path:
    return _SESSION_DIR / f"{session_id}.json"


def _persist_session(session_id: Optional[str]) -> None:
    """把指定 session 的 current_arrangement 自動寫到 disk。

    Default session 不持久化 (向後相容)。
    """
    if not session_id or session_id == _DEFAULT_SESSION_ID:
        return
    sess = _SessionView(session_id)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        return
    try:
        _SESSION_DIR.mkdir(parents=True, exist_ok=True)
        arrangement = sess.current_arrangement
        data = {
            "format": "score-arranger-session",
            "version": "0.1.0",
            "session_id": session_id,
            "arrangement": {
                "arrangement_id": arrangement.arrangement_id,
                "name": arrangement.name,
                "source_id": arrangement.source_id,
                "players": [
                    {
                        "player_id": p.player_id,
                        "display_name": p.display_name,
                        "instruments": p.instruments,
                        "primary_instrument": p.primary_instrument,
                        "staves": p.staves,
                    }
                    for p in arrangement.players
                ],
                "assignments": [
                    {
                        "assignment_id": a.assignment_id,
                        "source_part_id": a.source_part_id,
                        "target_player_id": a.target_player_id,
                        "target_instrument": a.target_instrument,
                        "target_staff": a.target_staff,
                        "span": list(a.span),
                        "function": a.function.value,
                        "is_user_edited": a.is_user_edited,
                    }
                    for a in arrangement.assignments
                ],
            },
            "target_score": to_dict(arrangement.target_score),
        }
        _session_disk_path(session_id).write_text(
            json.dumps(data, ensure_ascii=False), encoding="utf-8",
        )
    except Exception as e:
        print(f"[session persist] {session_id}: {e}", flush=True)


def _try_load_session_from_disk(session_id: str) -> bool:
    path = _session_disk_path(session_id)
    if not path.exists():
        return False
    try:
        raw = path.read_text(encoding="utf-8")
        data = json.loads(raw)
        if data.get("format") != "score-arranger-session":
            return False
        from core.ir_serialize import from_dict
        from core.arrangement_model import Arrangement, Assignment, Player
        from core.ir import VoiceFunction
        target_score = from_dict(data["target_score"])
        arr_data = data["arrangement"]
        arrangement = Arrangement(
            arrangement_id=arr_data["arrangement_id"],
            name=arr_data["name"],
            source_id=arr_data["source_id"],
            players=[
                Player(
                    player_id=p["player_id"],
                    display_name=p["display_name"],
                    instruments=p["instruments"],
                    primary_instrument=p["primary_instrument"],
                    staves=p["staves"],
                )
                for p in arr_data["players"]
            ],
            assignments=[
                Assignment(
                    assignment_id=a["assignment_id"],
                    source_part_id=a["source_part_id"],
                    target_player_id=a["target_player_id"],
                    target_instrument=a["target_instrument"],
                    target_staff=a["target_staff"],
                    span=tuple(a["span"]),
                    function=VoiceFunction(a["function"]),
                    is_user_edited=a.get("is_user_edited", False),
                )
                for a in arr_data["assignments"]
            ],
            target_score=target_score,
        )
        sess = _SessionView(session_id)
        sess.current_arrangement = arrangement
        sess.history = []
        sess.redo_stack = []
        return True
    except Exception as e:
        print(f"[session restore] {session_id}: {e}", flush=True)
        return False


def _delete_session_disk(session_id: str) -> None:
    path = _session_disk_path(session_id)
    try:
        if path.exists():
            path.unlink()
    except OSError:
        pass


# ============================================================================
# Method handlers
# ============================================================================

def _method_parse(params: dict[str, Any]) -> Any:
    score = parse_musicxml(params["path"])
    return to_dict(score)


def _method_to_musicxml(params: dict[str, Any]) -> str:
    """Score 路徑 → MusicXML 字串.

    可選 max_measures: 若指定且 > 0, 只回傳指定範圍小節的切片 (大譜預覽用,
    OSMD 對 >800 小節的譜常 freeze). 改編引擎仍走完整譜, 這只影響 viewer.
    可選 start_measure (1-based, 預設 1): 從第幾小節開始切, 用於翻頁瀏覽
    大譜 — 例如「200 個小節為一頁」, 第二頁就是 start=201, max=200.
    """
    from music21 import musicxml as m21_musicxml
    from core.parser import load_m21
    path = params["path"]
    max_measures = params.get("max_measures")
    start_measure = int(params.get("start_measure") or 1)
    m21_score = load_m21(path)

    if max_measures and max_measures > 0:
        try:
            m21_score = _slice_measures(
                m21_score, int(max_measures), start_measure,
            )
        except Exception:
            pass  # 切片失敗時退回完整譜

    try:
        exporter = m21_musicxml.m21ToXml.GeneralObjectExporter(m21_score)
        return exporter.parse().decode("utf-8")
    except Exception:
        # music21 匯出會先跑 makeNotation/makeTies; 對部分 OMR 產生的
        # 不規則 MusicXML (跨小節聲部編號不一致) 會丟 KeyError 而崩潰。
        # 若來源本身就是 MusicXML 檔, 直接回傳原始內容 —— Audiveris 等
        # 工具產生的 .xml/.mxl 已是有效 MusicXML, OSMD 能直接彩現。
        raw = _raw_musicxml_from_path(path)
        if raw is not None:
            return raw
        raise


def _slice_measures(
    m21_score, max_measures: int, start_measure: int = 1,
):
    """回傳指定範圍小節的新 Score (拷貝, 不 mutate).

    start_measure 1-based; 取出 measures[start-1 : start-1 + max_measures].
    超出範圍時自動 clamp 到合法區間.
    """
    from music21 import stream as m21_stream, metadata as m21_metadata
    new_score = m21_stream.Score()
    # 保留 metadata
    md = m21_score.getElementsByClass(m21_metadata.Metadata)
    if md:
        new_score.insert(0, md[0])
    start_idx = max(0, start_measure - 1)
    for part in m21_score.parts:
        new_part = m21_stream.Part()
        new_part.partName = part.partName
        new_part.id = part.id
        # 複製 part 級別的 instrument / clef 等
        for el in part.iter().getElementsByClass(("Instrument",)):
            new_part.insert(0, el)
        measures = list(part.getElementsByClass(m21_stream.Measure))
        end_idx = min(len(measures), start_idx + max_measures)
        for m in measures[start_idx:end_idx]:
            new_part.append(m)
        new_score.insert(0, new_part)
    return new_score


def _raw_musicxml_from_path(path: str) -> str | None:
    """讀出檔案本身的 MusicXML 文字 — .xml/.musicxml 直讀, .mxl 解壓內層。

    給 _method_to_musicxml 在 music21 匯出崩潰時當後備。非 MusicXML 來源
    (MIDI / ABC / corpus: 參照等) 回傳 None。
    """
    from pathlib import Path
    suffix = Path(path).suffix.lower()
    if suffix in (".xml", ".musicxml"):
        try:
            return Path(path).read_text(encoding="utf-8")
        except (OSError, UnicodeDecodeError):
            return None
    if suffix == ".mxl":
        import re
        import zipfile
        try:
            with zipfile.ZipFile(path) as zf:
                inner: str | None = None
                try:
                    container = zf.read("META-INF/container.xml").decode("utf-8")
                    match = re.search(r'full-path="([^"]+)"', container)
                    if match:
                        inner = match.group(1)
                except KeyError:
                    pass
                if inner is None:
                    xmls = [n for n in zf.namelist()
                            if n.lower().endswith(".xml")
                            and not n.startswith("META-INF")]
                    inner = xmls[0] if xmls else None
                if inner is None:
                    return None
                return zf.read(inner).decode("utf-8")
        except (zipfile.BadZipFile, OSError, KeyError, UnicodeDecodeError):
            return None
    return None


def _method_score_info(params: dict[str, Any]) -> dict[str, Any]:
    """快速 metadata: 小節數 / part 數 — 給 UI 在載入前判斷是否該切片."""
    from music21 import stream as m21_stream
    from core.parser import load_m21
    path = params["path"]
    m21_score = load_m21(path)
    measure_count = 0
    for part in m21_score.parts:
        n = len(list(part.getElementsByClass(m21_stream.Measure)))
        measure_count = max(measure_count, n)
    return {
        "measure_count": measure_count,
        "part_count": len(list(m21_score.parts)),
    }


def _method_list_style_presets(_params: dict[str, Any]) -> list[dict]:
    """回傳所有可用 style preset, 給 UI 下拉選單."""
    from .style_presets import list_presets
    return list_presets()


def _method_list_available_instruments(_params: dict[str, Any]) -> list[dict]:
    """回傳所有已註冊 instrument profile 的簡要資訊, 給自訂 ensemble UI 用."""
    from .instruments import get_profile, list_profiles
    result = []
    for iid in list_profiles():
        profile = get_profile(iid)
        if profile is None:
            continue
        # 鍵盤類 default 2 staves, 其他單譜
        default_staves = 2 if profile.family == "keyboard" else 1
        result.append({
            "instrument_id": iid,
            "display_name": profile.display_name,
            "family": profile.family,
            "range_comfortable_low": profile.range_comfortable[0],
            "range_comfortable_high": profile.range_comfortable[1],
            "default_staves": default_staves,
        })
    return result


def _method_arrange_custom(params: dict[str, Any]) -> dict:
    """跟 _method_arrange 一樣, 但接受自訂 players list 取代 ensemble template.

    params["players"]: list of {
        player_id, display_name, instrument_id, staves?, skill_level?
    }
    """
    from .arrangement_model import Player
    sess = _session(params)
    sess.history = []
    sess.redo_stack = []
    score = parse_musicxml(params["path"])
    do_repair = bool(params.get("repair", False))
    skill_level = params.get("skill_level", "professional")
    if skill_level not in ("amateur", "intermediate", "professional"):
        skill_level = "professional"
    style_preset = params.get("style_preset", "none")

    raw_players = params.get("players") or []
    if not raw_players:
        raise ValueError("自訂編制需要至少 1 個 player")

    players: list[Player] = []
    for i, p in enumerate(raw_players):
        instr = p.get("instrument_id") or "piano"
        players.append(Player(
            player_id=p.get("player_id") or f"{instr}_{i + 1}",
            display_name=p.get("display_name") or instr,
            instruments=[instr],
            primary_instrument=instr,
            staves=int(p.get("staves") or 1),
            skill_level=p.get("skill_level") or skill_level,
        ))

    tag_all_sections(score)
    # 主旋律路線 (M-core): 逐樂句覆寫主旋律落在哪個聲部 (+ 加倍 / 移調 register)
    melody_routing = params.get("melody_routing")
    arrangement = run_arrange(score, players, melody_routing=melody_routing)

    if style_preset and style_preset != "none":
        try:
            from .style_presets import apply_preset
            apply_preset(arrangement, style_preset)
        except Exception:
            pass

    repair_info = None
    if do_repair:
        before = severity_score(collect_issues(arrangement.target_score))
        report = repair_loop(
            arrangement,
            strategies=_ordered_strategies(params.get("strategy_order")),
        )
        after = severity_score(collect_issues(arrangement.target_score))
        repair_info = _build_repair_info(report, before, after)

    target_xml = None
    if arrangement.target_score is not None:
        try:
            target_xml = write_musicxml_string(arrangement.target_score)
        except Exception:
            target_xml = None

    sess.current_arrangement = arrangement
    _persist_session(params.get("session_id"))

    return {
        "arrangement_id": arrangement.arrangement_id,
        "name": arrangement.name,
        "source_id": arrangement.source_id,
        "players": [
            {
                "player_id": p.player_id,
                "display_name": p.display_name,
                "primary_instrument": p.primary_instrument,
                "staves": p.staves,
            }
            for p in arrangement.players
        ],
        "assignments": [
            {
                "id": a.assignment_id,
                "source_part": a.source_part_id,
                "target": f"{a.target_player_id}/{a.target_staff}",
                "target_player_id": a.target_player_id,
                "target_instrument": a.target_instrument,
                "target_staff": a.target_staff,
                "function": a.function.value,
                # span 必須帶 — 前端 (如 MelodyRoutingPanel) 用它算小節數;
                # _method_arrange 有帶, custom 之前漏帶 → 二次套用主旋律路線後
                # arrangement.assignments 少了 span, 面板 a.span[1] 崩潰。
                "span": list(a.span),
            }
            for a in arrangement.assignments
        ],
        "target_musicxml": target_xml,
        "tempo": _serialize_tempo(score),
        "issues": _serialize_issues(
            collect_issues(arrangement.target_score)
        ),
        "repair": repair_info,
        # 0.1.32 老師評語層
        "explanation": _safe_generate_explanation(
            arrangement, repair_info=repair_info,
        ),
    }


def _safe_generate_explanation(
    arrangement, repair_info: Optional[dict] = None,
) -> Optional[dict]:
    """安全產生「老師評語」, 失敗回 None 不影響主流程."""
    try:
        from .explainer import explanation_to_dict, generate_explanation
        exp = generate_explanation(
            arrangement,
            quality_dict=_serialize_quality(arrangement),
            difficulty_dict=_serialize_difficulty(arrangement),
            repair_dict=repair_info,
        )
        return explanation_to_dict(exp)
    except Exception:
        return None


def _method_amt_status(_params: dict[str, Any]) -> dict[str, Any]:
    """檢查 basic-pitch (AMT) 環境."""
    engine = _params.get("engine", "basic-pitch")
    if engine == "transkun":
        from .amt.transkun import status
        return status()
    if engine != "basic-pitch":
        raise ValueError("未知錄音轉譜引擎")
    from .amt import detect_basic_pitch
    s = detect_basic_pitch()
    return {
        "available": s.available,
        "version": s.version,
        "missing": s.missing,
        "install_hints": s.install_hints,
    }


def _method_audio_to_musicxml(params: dict[str, Any]) -> dict[str, Any]:
    """音訊 → MusicXML (basic-pitch). Caller 拿到 path 後再 toMusicXML 載入內容."""
    from .amt import AMTError, audio_to_musicxml, detect_basic_pitch
    if params.get("engine") == "transkun":
        from .amt.transkun import transcribe
        return {"musicxml_path": transcribe(params["path"], params.get("output_dir")), "basic_pitch_version": None, "engine": "transkun"}
    if params.get("engine", "basic-pitch") != "basic-pitch":
        raise ValueError("未知錄音轉譜引擎")
    audio_path = params["path"]
    output_dir = params.get("output_dir")
    try:
        out = audio_to_musicxml(audio_path, output_dir=output_dir)
    except AMTError as e:
        raise RuntimeError(f"AMT 失敗: {e}") from e
    status = detect_basic_pitch()
    return {"musicxml_path": out, "basic_pitch_version": status.version}


def _method_omr_status(_params: dict[str, Any]) -> dict[str, Any]:
    """檢查 OMR (Audiveris) 環境. 給 UI 在匯入 PDF 前判斷是否能用."""
    from .omr import detect_audiveris
    s = detect_audiveris()
    return {
        "available": s.available,
        "java_ok": s.java_ok,
        "audiveris_path": s.audiveris_path,
        "version": s.version,
        "missing": s.missing,
        "install_hints": s.install_hints,
    }


def _method_pdf_to_musicxml(params: dict[str, Any]) -> dict[str, Any]:
    """把 PDF 透過 Audiveris 轉成 MusicXML 檔.

    回傳 {"musicxml_path": str, "audiveris_version": str}.
    Caller 拿到路徑後再呼叫 to_musicxml 載入內容; 兩階段是因為 OMR 可能要 1-2 分鐘,
    主程式想顯示 progress, 拆開比較清楚.
    """
    from .omr import AudiverisError, pdf_to_musicxml, detect_audiveris
    pdf_path = params["path"]
    output_dir = params.get("output_dir")
    timeout = int(params.get("timeout_sec", 600))
    try:
        out = pdf_to_musicxml(
            pdf_path, output_dir=output_dir, timeout_sec=timeout
        )
    except AudiverisError as e:
        raise RuntimeError(f"OMR 失敗: {e}") from e
    status = detect_audiveris()
    return {
        "musicxml_path": out,
        "audiveris_version": status.version,
    }


def _method_homr_status(_params: dict[str, Any]) -> dict[str, Any]:
    """檢查 homr (可選 end-to-end OMR 引擎) 是否可用. 給引擎選擇器判斷."""
    from .omr import detect_homr
    s = detect_homr()
    return {
        "available": s.available,
        "homr_path": s.homr_path,
        "version": s.version,
        "missing": s.missing,
        "install_hints": s.install_hints,
    }


def _method_homr_image_to_musicxml(params: dict[str, Any]) -> dict[str, Any]:
    """用 homr 把單頁譜面影像 (PNG/JPG) 轉 MusicXML 檔.

    回傳 {"musicxml_path": str, "engine": "homr"}. 與 pdf_to_musicxml (Audiveris)
    並列; 前端引擎選擇器擇一。homr 吃影像; PDF 來源需前端先 rasterize 逐頁送。
    """
    from .omr import HomrError, image_to_musicxml
    image_path = params["path"]
    timeout = int(params.get("timeout_sec", 600))
    try:
        out = image_to_musicxml(image_path, timeout_sec=timeout)
    except HomrError as e:
        raise RuntimeError(f"homr OMR 失敗: {e}") from e
    return {"musicxml_path": out, "engine": "homr"}


def _method_list_corpus(_params: dict[str, Any]) -> list[dict[str, str]]:
    """列出可用的範例樂譜。

    回傳隨 app 出貨的精選範例 (core/samples.py)。凍結後 music21 corpus
    路徑會壞, 故不再用 m21_corpus.search — 一律以隨附範例為準。
    """
    from core.samples import list_samples
    return list_samples()


def _method_validate(params: dict[str, Any]) -> dict:
    score = parse_musicxml(params["path"])
    result = validate(score)
    return {
        "ok": result.ok,
        "errors": [
            {"code": e.code, "message": e.message, "location": e.location}
            for e in result.errors
        ],
        "warnings": [
            {"code": w.code, "message": w.message, "location": w.location}
            for w in result.warnings
        ],
    }


def _method_phrases(params: dict[str, Any]) -> dict:
    score = parse_musicxml(params["path"])
    sections = _ensure_default_sections(score)
    use_harmony = bool(params.get("use_harmony", False))

    cadences = None
    if use_harmony:
        try:
            cadences = analyze_harmony(score).cadences
        except Exception:
            cadences = None

    out: dict[str, list] = {}
    for part in score.parts:
        out[part.part_id] = []
        for section in sections:
            phrases = detect_phrases(part, section, cadences=cadences)
            out[part.part_id].append({
                "section_id": section.section_id,
                "section_name": section.name,
                "start": section.start_measure,
                "end": section.end_measure,
                "phrases": [
                    {
                        "phrase_id": p.phrase_id,
                        "start": p.start[0],
                        "end": p.end[0],
                        "confidence": round(p.detection_confidence, 3),
                    }
                    for p in phrases
                ],
            })
    return out


def _method_tag_functions(params: dict[str, Any]) -> dict:
    score = parse_musicxml(params["path"])
    reports = tag_all_sections(score)
    return {
        str(sid): {
            "tags": {pid: tag.value for pid, tag in r.tags.items()},
            "melody_scores": {
                pid: round(s, 3) for pid, s in r.melody_scores.items()
            },
            "bass_scores": {
                pid: round(s, 3) for pid, s in r.bass_scores.items()
            },
        }
        for sid, r in reports.items()
    }


def _method_analyze_harmony(params: dict[str, Any]) -> dict:
    score = parse_musicxml(params["path"])
    report = analyze_harmony(score)
    return {
        "detected_key": report.detected_key,
        "key_confidence": report.key_confidence,
        "cadences": [
            {
                "measure": c.measure,
                "kind": c.kind,
                "from": c.from_chord,
                "to": c.to_chord,
            }
            for c in report.cadences
        ],
        "chord_count": len(report.chords),
        # VIZ-3 即時和聲讀出: 逐和弦 (measure + offset + 羅馬數字 + 性質 + 低音)
        "chords": [
            {
                "measure": c.measure,
                "offset": c.offset,
                "roman": c.roman_numeral,
                "quality": c.quality,
                "bass": c.bass,
            }
            for c in report.chords
        ],
    }


def _method_list_source_parts(params: dict[str, Any]) -> list[dict]:
    """列出 source 樂譜的所有 part 與其樂器 (給 TranscribePanel UI 用).

    params: { "path": str } — 'corpus:...' 或本機路徑
    回傳: [{ part_id, instrument_id, display_name }, ...]
    """
    path = params["path"]
    score = parse_musicxml(path)
    return [
        {
            "part_id": p.part_id,
            "instrument_id": p.instrument_id,
            "display_name": p.name_display or p.instrument_id,
        }
        for p in score.parts
    ]


def _method_suggest_transposition(params: dict[str, Any]) -> dict:
    """給 (source_instrument, target_instrument) 推薦 semitones."""
    return {
        "semitones": suggest_transposition(
            params["source"],
            params["target"],
            preserve_octave=bool(params.get("preserve_octave", True)),
        ),
    }


def _method_transcribe(params: dict[str, Any]) -> dict:
    """1→1 / N→N 樂器替換 + 移調 (跟 arrange 並列).

    params: {
        "path": str,             # source 樂譜
        "mapping": {             # key 可為 part_id 或 instrument_id
            "<key>": {
                "instrument": str,      # canonical or alias
                "semitones": int | null,  # null → 自動推
                "fit_to_range": bool,
                "preserve_octave": bool,
            },
            ...
        },
    }

    結果存到 session.current_arrangement, 之後可走 edit / export / 等
    所有現有 API (跟 arrange 的工作流一致).
    """
    from core.arrangement_model import Arrangement, Assignment, Player
    sess = _session(params)
    sess.history = []
    sess.redo_stack = []

    source = parse_musicxml(params["path"])
    raw_mapping = params.get("mapping") or {}

    mapping: dict[str, TranscriptionTarget] = {}
    for k, v in raw_mapping.items():
        if not isinstance(v, dict):
            continue
        mapping[k] = TranscriptionTarget(
            instrument=v["instrument"],
            semitones=v.get("semitones"),
            fit_to_range=bool(v.get("fit_to_range", True)),
            preserve_octave=bool(v.get("preserve_octave", True)),
        )

    result = run_transcribe(source, mapping)

    # 構造一個「樂器替換型」的 Arrangement, 讓 edit/export/issue 工具
    # 可繼續工作
    players = [
        Player(
            player_id=p.part_id,
            display_name=p.name_display or p.instrument_id,
            instruments=[p.instrument_id],
            primary_instrument=p.instrument_id,
            staves=1,
        )
        for p in result.score.parts
    ]
    max_measure = max(
        (max((m.number for m in p.measures), default=0)
         for p in result.score.parts),
        default=1,
    )
    assignments = []
    for i, src_part in enumerate(source.parts):
        # 對應的 target part (同 index)
        if i < len(result.score.parts):
            tgt = result.score.parts[i]
            assignments.append(Assignment(
                assignment_id=i,
                source_part_id=src_part.part_id,
                target_player_id=tgt.part_id,
                target_instrument=tgt.instrument_id,
                target_staff="main",
                span=(1, max_measure),
                function=VoiceFunction.UNASSIGNED,
            ))

    arrangement = Arrangement(
        arrangement_id="transcribed_v1",
        name="樂器替換 / 移調",
        source_id=source.metadata.get("title", "source"),
        players=players,
        assignments=assignments,
        target_score=result.score,
        source_score=source,
    )

    target_xml = None
    if arrangement.target_score is not None:
        try:
            target_xml = write_musicxml_string(arrangement.target_score)
        except Exception:
            target_xml = None

    sess.current_arrangement = arrangement
    _persist_session(params.get("session_id"))

    return {
        "arrangement_id": arrangement.arrangement_id,
        "name": arrangement.name,
        "source_id": arrangement.source_id,
        "players": [
            {
                "player_id": p.player_id,
                "display_name": p.display_name,
                "primary_instrument": p.primary_instrument,
                "staves": p.staves,
            }
            for p in arrangement.players
        ],
        "assignments": [
            {
                "id": a.assignment_id,
                "source_part": a.source_part_id,
                "target": f"{a.target_player_id}/{a.target_staff}",
                "function": a.function.value,
                "span": list(a.span),
            }
            for a in arrangement.assignments
        ],
        "target_musicxml": target_xml,
        "issues": _serialize_issues(
            collect_issues(arrangement.target_score)
            if arrangement.target_score is not None else []
        ),
        "semitones_used": result.semitones_used,
        "adjustments_count": len(result.adjustments),
        "adjustments": [
            {
                "part_id": a.part_id,
                "measure": a.measure,
                "voice_id": a.voice_id,
                "event_index": a.event_index,
                "original_midi": a.original_midi,
                "final_midi": a.final_midi,
                "reason": a.reason,
            }
            for a in result.adjustments[:50]  # 太多時截掉前 50 個
        ],
        "warnings": result.warnings[:20],
    }


def _method_arrange(params: dict[str, Any]) -> dict:
    sess = _session(params)
    # 新改編 → 清空歷史
    sess.history = []
    sess.redo_stack = []
    score = parse_musicxml(params["path"])
    target = params.get("target", "violin_piano")
    do_repair = bool(params.get("repair", False))
    skill_level = params.get("skill_level", "professional")
    if skill_level not in ("amateur", "intermediate", "professional"):
        skill_level = "professional"
    style_preset = params.get("style_preset", "none")

    players = build_ensemble(target, skill_level=skill_level)

    tag_all_sections(score)
    arrangement = run_arrange(score, players)

    # 套用 style preset post-hooks (e.g. film_score_piano 強化旋律 / bass)
    if style_preset and style_preset != "none":
        try:
            from .style_presets import apply_preset
            apply_preset(arrangement, style_preset)
        except Exception:
            pass

    repair_info = None
    if do_repair:
        before = severity_score(
            collect_issues(arrangement.target_score, skill_level=skill_level)
        )
        report = repair_loop(
            arrangement,
            strategies=_ordered_strategies(params.get("strategy_order")),
        )
        after = severity_score(
            collect_issues(arrangement.target_score, skill_level=skill_level)
        )
        repair_info = _build_repair_info(report, before, after)

    target_xml = None
    if arrangement.target_score is not None:
        try:
            target_xml = write_musicxml_string(arrangement.target_score)
        except Exception:
            target_xml = None

    # 儲存目前 arrangement 給 apply_suggestion 後續使用
    sess.current_arrangement = arrangement
    _persist_session(params.get("session_id"))

    quality_dict = _serialize_quality(arrangement)
    difficulty_dict = _serialize_difficulty(arrangement)
    # 0.1.32 老師評語層 — 把改編 / 修復 / 品質 / 難度聚合成可讀說明
    explanation_dict = None
    try:
        from .explainer import explanation_to_dict, generate_explanation
        exp = generate_explanation(
            arrangement,
            quality_dict=quality_dict,
            difficulty_dict=difficulty_dict,
            repair_dict=repair_info,
        )
        explanation_dict = explanation_to_dict(exp)
    except Exception:
        pass

    return {
        "arrangement_id": arrangement.arrangement_id,
        "name": arrangement.name,
        "source_id": arrangement.source_id,
        "players": [
            {
                "player_id": p.player_id,
                "display_name": p.display_name,
                "primary_instrument": p.primary_instrument,
                "staves": p.staves,
            }
            for p in arrangement.players
        ],
        "assignments": [
            {
                "id": a.assignment_id,
                "source_part": a.source_part_id,
                "target": f"{a.target_player_id}/{a.target_staff}",
                "function": a.function.value,
                "span": list(a.span),
            }
            for a in arrangement.assignments
        ],
        "target_musicxml": target_xml,
        "tempo": _serialize_tempo(score),
        "repair": repair_info,
        "issues": _serialize_issues(
            collect_issues(arrangement.target_score, skill_level=skill_level)
            if arrangement.target_score is not None else []
        ),
        "difficulty": difficulty_dict,
        "quality": quality_dict,
        "explanation": explanation_dict,
    }


def _method_refine(params: dict[str, Any]) -> dict:
    """0.1.60 漸進式: 對「已存在的 arrangement」跑 repair_loop (精修).

    前端流程: arrange(repair=false) 秒出草稿 → 立即呼叫 refine() 在背景精修.
    本方法不重新 parse/arrange, 只在 sess.current_arrangement 上原地修復,
    回傳更新後的 target_musicxml + issues + quality + difficulty + repair 摘要
    (與 _method_arrange 同欄位子集, 前端可直接覆蓋).
    """
    sess = _session(params)
    arrangement = sess.current_arrangement
    if arrangement is None or arrangement.target_score is None:
        return {"error": "no current arrangement to refine"}
    skill_level = params.get("skill_level", "professional")
    if skill_level not in ("amateur", "intermediate", "professional"):
        skill_level = "professional"

    before = severity_score(
        collect_issues(arrangement.target_score, skill_level=skill_level)
    )
    report = repair_loop(
        arrangement,
        strategies=_ordered_strategies(params.get("strategy_order")),
    )
    after = severity_score(
        collect_issues(arrangement.target_score, skill_level=skill_level)
    )
    repair_info = _build_repair_info(report, before, after)

    target_xml = None
    if arrangement.target_score is not None:
        try:
            target_xml = write_musicxml_string(arrangement.target_score)
        except Exception:
            target_xml = None

    sess.current_arrangement = arrangement
    _persist_session(params.get("session_id"))

    quality_dict = _serialize_quality(arrangement)
    difficulty_dict = _serialize_difficulty(arrangement)
    explanation_dict = None
    try:
        from .explainer import explanation_to_dict, generate_explanation
        exp = generate_explanation(
            arrangement,
            quality_dict=quality_dict,
            difficulty_dict=difficulty_dict,
            repair_dict=repair_info,
        )
        explanation_dict = explanation_to_dict(exp)
    except Exception:
        pass

    return {
        "target_musicxml": target_xml,
        "repair": repair_info,
        "issues": _serialize_issues(
            collect_issues(arrangement.target_score, skill_level=skill_level)
        ),
        "difficulty": difficulty_dict,
        "quality": quality_dict,
        "explanation": explanation_dict,
    }


# 建議 code → strategy 映射 (用於 apply_suggestion)
_SUGGESTION_STRATEGY = {
    "S_OCTAVE_UP": strategy_octave_shift,
    "S_OCTAVE_DOWN": strategy_octave_shift,
    "S_OMIT_NOTE": strategy_omit_note,
    "S_OMIT_INNER_VOICE": strategy_omit_note,
    "S_REDISTRIBUTE_HANDS": strategy_split_to_other_hand,
    "S_OCTAVE_TRANSPOSE_OUTER": strategy_split_to_other_hand,
    "S_SPLIT_TO_PARTS": strategy_split_chord_to_parts,
}


def _method_apply_suggestion(params: dict[str, Any]) -> dict:
    """對當前 arrangement 套用一個建議。

    params:
      - session_id: (optional) tab session
      - part_id: 目標 part
      - measure: 小節編號
      - voice_id: voice (optional, default 1)
      - event_index: voice 內事件 index (optional, default 0)
      - suggestion_code: "S_OCTAVE_DOWN" 等
    """
    sess = _session(params)
    import copy as _copy
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement; 請先呼叫 arrange")

    # 推入歷史 (在套用前)
    new_history = list(sess.history)
    new_history.append(_copy.deepcopy(sess.current_arrangement.target_score))
    if len(new_history) > _HISTORY_LIMIT:
        new_history = new_history[-_HISTORY_LIMIT:]
    sess.history = new_history
    sess.redo_stack = []  # 新動作使 redo 失效

    target = sess.current_arrangement.target_score
    part_id = params["part_id"]
    measure_num = int(params["measure"])
    voice_id = int(params.get("voice_id", 1))
    event_index = int(params.get("event_index", 0))
    suggestion_code = params["suggestion_code"]

    strategy = _SUGGESTION_STRATEGY.get(suggestion_code)
    if strategy is None:
        raise ValueError(f"不支援的 suggestion: {suggestion_code}")

    # 重新偵測該位置的 issue (確保結構與當前 target_score 一致)
    all_issues = collect_issues(target)
    matching = [
        i for i in all_issues
        if i.part_id == part_id
        and i.measure_number == measure_num
        and i.voice_id == voice_id
        and i.event_index == event_index
    ]
    if not matching:
        raise ValueError(
            f"在 {part_id}/m.{measure_num}/v{voice_id}#{event_index} "
            f"找不到匹配的 issue"
        )

    issue = matching[0]
    success = strategy(target, issue)
    if not success:
        raise ValueError("策略無法套用 (條件不符或已修正)")

    # 重新驗證與輸出
    new_issues = collect_issues(target)
    traceback_text: Optional[str]
    try:
        new_xml = write_musicxml_string(target)
    except Exception as e:
        new_xml = None
        traceback_text = str(e)
    else:
        traceback_text = None

    _persist_session(params.get("session_id"))
    return {
        "applied": True,
        "suggestion_code": suggestion_code,
        "target_musicxml": new_xml,
        "issues": _serialize_issues(new_issues),
        "musicxml_error": traceback_text,
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
    }


def _method_list_measure_events(params: dict[str, Any]) -> dict:
    """列出 target_score 指定 (part_id, measure) 的所有事件,供編輯面板使用。"""
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")

    measure_num = int(params["measure"])
    part_id = params.get("part_id")  # None = 所有 parts

    from core.ir import ChordEvent, NoteEvent, RestEvent
    result: list[dict] = []
    for part in sess.current_arrangement.target_score.parts:
        if part_id and part.part_id != part_id:
            continue
        for measure in part.measures:
            if measure.number != measure_num:
                continue
            for voice_id, voice in measure.voices.items():
                if voice.is_divisi:
                    continue
                for idx, event in enumerate(voice.events):
                    entry = {
                        "part_id": part.part_id,
                        "voice_id": voice_id,
                        "event_index": idx,
                        "onset": str(event.onset),
                        "duration": str(event.duration),
                    }
                    if isinstance(event, NoteEvent):
                        entry["kind"] = "note"
                        entry["pitch"] = event.pitch.spelling
                        entry["midi"] = event.pitch.midi_number
                        entry["dynamic"] = event.dynamic
                        entry["articulations"] = list(event.articulations)
                        entry["is_locked"] = event.is_locked
                    elif isinstance(event, ChordEvent):
                        entry["kind"] = "chord"
                        entry["pitches"] = [p.spelling for p in event.pitches]
                        entry["midis"] = [p.midi_number for p in event.pitches]
                        entry["dynamic"] = event.dynamic
                        entry["articulations"] = list(event.articulations)
                        entry["is_locked"] = event.is_locked
                    elif isinstance(event, RestEvent):
                        entry["kind"] = "rest"
                    result.append(entry)
    return {"events": result, "measure": measure_num}


def _method_set_measure_articulation(params: dict[str, Any]) -> dict:
    """對一個 part 的整個 measure 套用 articulation (staccato / legato / pizzicato).

    參數:
      part_id, measure, articulation (string), voice_id (optional, 預設 1)
      mode: "set" (取代既有) | "add" (附加) | "clear" (移除所有)

    Side effect: 寫 history, 觸發 target_score 重新匯出.
    """
    import copy as _copy
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")

    part_id = params["part_id"]
    measure_num = int(params["measure"])
    voice_id = int(params.get("voice_id", 1))
    articulation = params.get("articulation", "")
    mode = params.get("mode", "set")

    target = sess.current_arrangement.target_score
    from core.ir import ChordEvent, NoteEvent

    part = next((p for p in target.parts if p.part_id == part_id), None)
    if part is None:
        raise ValueError(f"找不到 part_id={part_id}")
    measure = next((m for m in part.measures if m.number == measure_num), None)
    if measure is None:
        raise ValueError(f"找不到 m.{measure_num}")
    voice = measure.voices.get(voice_id)
    if voice is None:
        return {"changed": 0, "target_musicxml": None}

    # history snapshot
    new_history = list(sess.history)
    new_history.append(_copy.deepcopy(target))
    if len(new_history) > _HISTORY_LIMIT:
        new_history = new_history[-_HISTORY_LIMIT:]
    sess.history = new_history
    sess.redo_stack = []

    changed = 0
    for ev in voice.events:
        if not isinstance(ev, (NoteEvent, ChordEvent)):
            continue
        if mode == "clear":
            if ev.articulations:
                ev.articulations = []
                changed += 1
        elif mode == "set":
            new_list = [articulation] if articulation else []
            if ev.articulations != new_list:
                ev.articulations = new_list
                changed += 1
        elif mode == "add":
            if articulation and articulation not in ev.articulations:
                ev.articulations.append(articulation)
                changed += 1

    target_xml = None
    try:
        target_xml = write_musicxml_string(target)
    except Exception:
        target_xml = None
    _persist_session(params.get("session_id"))

    return {
        "changed": changed,
        "target_musicxml": target_xml,
        "issues": _serialize_issues(collect_issues(target)),
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
    }


def _method_edit_event(params: dict[str, Any]) -> dict:
    """編輯 target_score 中的單一事件。

    action:
      - "octave_up" / "octave_down": ±12 半音
      - "transpose": ±N 半音 (params["semitones"])
      - "delete": 替換為 RestEvent
      - "set_dynamic": params["dynamic"] = "p" / "mf" / etc.
      - "toggle_articulation": params["articulation"] toggle 加/刪
    """
    import copy as _copy
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")

    part_id = params["part_id"]
    measure_num = int(params["measure"])
    voice_id = int(params.get("voice_id", 1))
    event_index = int(params.get("event_index", 0))
    action = params["action"]

    target = sess.current_arrangement.target_score
    from core.ir import ChordEvent, NoteEvent, Pitch, RestEvent

    part = next((p for p in target.parts if p.part_id == part_id), None)
    if part is None:
        raise ValueError(f"找不到 part_id={part_id}")
    measure = next((m for m in part.measures if m.number == measure_num), None)
    if measure is None:
        raise ValueError(f"找不到 m.{measure_num}")
    voice = measure.voices.get(voice_id)
    if voice is None or event_index >= len(voice.events):
        raise ValueError(f"找不到 voice {voice_id} #{event_index}")

    # history snapshot 在改動前
    new_history = list(sess.history)
    new_history.append(_copy.deepcopy(target))
    if len(new_history) > _HISTORY_LIMIT:
        new_history = new_history[-_HISTORY_LIMIT:]
    sess.history = new_history
    sess.redo_stack = []

    event = voice.events[event_index]

    def shift_midi(midi: int, delta: int) -> int:
        return max(0, min(127, midi + delta))

    def shift_pitch(p: Pitch, delta_semitones: int) -> Pitch:
        new_midi = shift_midi(p.midi_number, delta_semitones)
        # 簡化拼寫: 用八度位移更新數字
        import re as _re
        m = _re.match(r"^([A-G][#b]*)(\-?\d+)$", p.spelling)
        if m and abs(delta_semitones) % 12 == 0:
            name, octave = m.groups()
            new_octave = int(octave) + (delta_semitones // 12)
            return Pitch(midi_number=new_midi, spelling=f"{name}{new_octave}")
        # 非整數八度的拼寫不重要,fallback 用 MIDI → 拼寫
        names = ["C", "C#", "D", "Eb", "E", "F", "F#",
                 "G", "Ab", "A", "Bb", "B"]
        return Pitch(
            midi_number=new_midi,
            spelling=f"{names[new_midi % 12]}{new_midi // 12 - 1}",
        )

    if action in ("octave_up", "octave_down", "transpose"):
        delta = 12 if action == "octave_up" \
            else -12 if action == "octave_down" \
            else int(params.get("semitones", 0))
        if isinstance(event, NoteEvent):
            event.pitch = shift_pitch(event.pitch, delta)
        elif isinstance(event, ChordEvent):
            event.pitches = [shift_pitch(p, delta) for p in event.pitches]

    elif action == "delete":
        voice.events[event_index] = RestEvent(
            duration=event.duration, onset=event.onset,
        )

    elif action == "set_dynamic":
        new_dyn = params.get("dynamic")
        if isinstance(event, (NoteEvent, ChordEvent)):
            event.dynamic = new_dyn

    elif action == "toggle_articulation":
        art = params.get("articulation")
        if isinstance(event, (NoteEvent, ChordEvent)) and art:
            if art in event.articulations:
                event.articulations.remove(art)
            else:
                event.articulations.append(art)

    elif action == "toggle_lock":
        # 使用者鎖定/解鎖此事件 — 鎖定後 repair 不會覆寫
        if isinstance(event, (NoteEvent, ChordEvent)):
            event.is_locked = not getattr(event, "is_locked", False)

    elif action in ("halve_duration", "double_duration",
                    "add_dot", "remove_dot"):
        # 節奏編輯: 只改 event.duration, 但要小心溢出小節 → 必要時用 RestEvent
        # 補足空缺或截斷.
        from fractions import Fraction as _F
        cur = event.duration
        if action == "halve_duration":
            new_dur = cur / 2
        elif action == "double_duration":
            new_dur = cur * 2
        elif action == "add_dot":
            # 附點: dur * 3/2
            new_dur = cur * _F(3, 2)
        else:  # remove_dot
            # 解附點: dur * 2/3 (只有原本是 3/2 倍數時才合理)
            new_dur = cur * _F(2, 3)
        # 計算後面其他事件的總長
        rest_after = sum(
            (e.duration for e in voice.events[event_index + 1:]),
            _F(0),
        )
        # 預估該小節容量 (簡化: 用 time_signature)
        ts = measure.time_signature or (4, 4)
        bar_capacity = _F(ts[0], ts[1]) * 4
        before_total = sum(
            (e.duration for e in voice.events[:event_index]), _F(0),
        )
        max_for_this = bar_capacity - before_total
        if new_dur > max_for_this:
            new_dur = max_for_this
        if new_dur <= 0:
            sess.history = sess.history[:-1]
            raise ValueError("時值改變後 <=0, 取消操作")
        event.duration = new_dur
        # 如果新時值縮短: 在後面插 RestEvent 補足 (避免後面音符提前進入)
        # 如果新時值加長: 砍掉被覆蓋的後面事件
        new_after = max_for_this - new_dur
        if new_after < rest_after:
            # 砍掉部分後面事件直到不超過 new_after
            running = _F(0)
            keep_idx = event_index + 1
            for j in range(event_index + 1, len(voice.events)):
                running += voice.events[j].duration
                if running > new_after:
                    keep_idx = j
                    break
                keep_idx = j + 1
            voice.events = voice.events[:keep_idx]
            running = sum(
                (e.duration for e in voice.events[event_index + 1:]),
                _F(0),
            )
            if running < new_after:
                # 補一個 rest 填滿
                from core.ir import RestEvent as _R
                voice.events.append(_R(
                    duration=new_after - running,
                    onset=event.onset + new_dur + running,
                ))
        elif new_after > rest_after:
            # 縮短了 → 補 rest
            from core.ir import RestEvent as _R
            voice.events.insert(event_index + 1, _R(
                duration=new_after - rest_after,
                onset=event.onset + new_dur,
            ))

    else:
        # 回滾 history
        sess.history = sess.history[:-1]
        raise ValueError(f"未知 action: {action}")

    new_issues = collect_issues(target)
    try:
        new_xml = write_musicxml_string(target)
    except Exception:
        new_xml = None

    _persist_session(params.get("session_id"))
    return {
        "edited": True,
        "action": action,
        "target_musicxml": new_xml,
        "issues": _serialize_issues(new_issues),
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
    }


# 自然語言改譜可用的 articulation / dynamic 白名單 — 拒絕 LLM 幻覺值
_NL_ARTICULATIONS = {
    "staccato", "staccatissimo", "tenuto", "accent",
    "marcato", "spiccato", "legato", "pizzicato",
}
_NL_DYNAMICS = {"ppp", "pp", "p", "mp", "mf", "f", "ff", "fff", "sf", "fp"}


def _method_apply_edit_ops(params: dict[str, Any]) -> dict:
    """套用一批「自然語言改譜」操作 — 由 LLM 產生, 使用者確認後送出。

    params["ops"]: list[dict], 每個 op 為以下之一 (皆作用於 measure 區間):
      - {"op": "transpose",    part_id, measure_start, measure_end,
         semitones}            — 區間內所有音符 / 和弦移調
      - {"op": "articulation", part_id, measure_start, measure_end,
         articulation, mode}   — set / add / clear 演奏法
      - {"op": "dynamic",      part_id, measure_start, measure_end,
         dynamic}              — 區間內所有音符 / 和弦設定力度
      - {"op": "rest",         part_id, measure_start, measure_end}
                               — 區間內所有音符 / 和弦變成休止符

    語意:
      - 整批 ops 共用「一次」history snapshot → 一次 undo 可全部還原
      - 任何一個 op 驗證失敗 → 整批拒絕, 不留半套狀態
      - 鎖定 (is_locked) 的事件一律跳過, 不被批次操作覆寫
    回傳每個 op 實際影響的事件數 + 新 target_musicxml + issues。
    """
    import copy as _copy
    import re as _re
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")

    ops = params.get("ops") or []
    if not isinstance(ops, list) or not ops:
        raise ValueError("ops 為空")

    target = sess.current_arrangement.target_score
    from core.ir import ChordEvent, NoteEvent, Pitch, RestEvent

    _names = ["C", "C#", "D", "Eb", "E", "F", "F#",
              "G", "Ab", "A", "Bb", "B"]

    def shift_pitch(p: Pitch, delta: int) -> Pitch:
        new_midi = max(0, min(127, p.midi_number + delta))
        m = _re.match(r"^([A-G][#b]*)(\-?\d+)$", p.spelling)
        if m and abs(delta) % 12 == 0:
            name, octave = m.groups()
            return Pitch(
                midi_number=new_midi,
                spelling=f"{name}{int(octave) + delta // 12}",
            )
        return Pitch(
            midi_number=new_midi,
            spelling=f"{_names[new_midi % 12]}{new_midi // 12 - 1}",
        )

    def part_by_id(pid: str):
        return next((p for p in target.parts if p.part_id == pid), None)

    # ── 階段一: 驗證全部 ops (整批 all-or-nothing) ────────────────────
    for i, op in enumerate(ops):
        if not isinstance(op, dict):
            raise ValueError(f"op #{i}: 格式錯誤")
        kind = op.get("op")
        if kind not in ("transpose", "articulation", "dynamic", "rest",
                        "enrich", "simplify", "level"):
            raise ValueError(f"op #{i}: 未知 op 類型 {kind!r}")
        if part_by_id(op.get("part_id", "")) is None:
            raise ValueError(
                f"op #{i}: 找不到 part_id={op.get('part_id')!r}")
        try:
            m_start = int(op["measure_start"])
            m_end = int(op["measure_end"])
        except (KeyError, TypeError, ValueError):
            raise ValueError(
                f"op #{i}: measure_start/measure_end 無效",
            ) from None
        if m_start > m_end:
            raise ValueError(f"op #{i}: measure_start > measure_end")
        if kind == "transpose":
            if not isinstance(op.get("semitones"), int):
                raise ValueError(f"op #{i}: transpose 缺整數 semitones")
            if not -48 <= op["semitones"] <= 48:
                raise ValueError(f"op #{i}: semitones 超出 ±48 範圍")
        elif kind == "articulation":
            mode = op.get("mode", "set")
            if mode not in ("set", "add", "clear"):
                raise ValueError(f"op #{i}: 無效 mode {mode!r}")
            art = op.get("articulation", "")
            if mode != "clear" and art not in _NL_ARTICULATIONS:
                raise ValueError(
                    f"op #{i}: 無效 articulation {art!r}")
        elif kind == "dynamic":
            if op.get("dynamic") not in _NL_DYNAMICS:
                raise ValueError(
                    f"op #{i}: 無效 dynamic {op.get('dynamic')!r}")
        elif kind == "enrich":
            density = op.get("density", "medium")
            if density not in ("light", "medium", "full"):
                raise ValueError(f"op #{i}: 無效 density {density!r}")
            texture = op.get("texture", "block")
            if texture not in ("block", "arpeggio", "strum", "octave"):
                raise ValueError(f"op #{i}: 無效 texture {texture!r}")
            if sess.current_arrangement.source_score is None:
                raise ValueError(
                    f"op #{i}: enrich 需要 source_score "
                    "(舊版 .sarr 沒有, 請重新 arrange)")
        elif kind == "simplify":
            level = op.get("level", "medium")
            if level not in ("light", "medium", "full"):
                raise ValueError(f"op #{i}: 無效 level {level!r}")
        elif kind == "level":
            td = op.get("target_difficulty")
            if not (isinstance(td, (int, float)) and 1 <= td <= 5):
                raise ValueError(
                    f"op #{i}: level 需 target_difficulty 為 1-5 的數字")
            if sess.current_arrangement.source_score is None:
                raise ValueError(
                    f"op #{i}: level 需要 source_score "
                    "(舊版 .sarr 沒有, 請重新 arrange)")

    # ── 階段二: 一次 history snapshot, 然後套用 ───────────────────────
    new_history = list(sess.history)
    new_history.append(_copy.deepcopy(target))
    if len(new_history) > _HISTORY_LIMIT:
        new_history = new_history[-_HISTORY_LIMIT:]
    sess.history = new_history
    sess.redo_stack = []

    results: list[dict] = []
    src_score = sess.current_arrangement.source_score
    for op in ops:
        kind = op["op"]
        part = part_by_id(op["part_id"])
        m_start = int(op["measure_start"])
        m_end = int(op["measure_end"])
        changed = 0
        if kind == "enrich":
            # additive 操作 — 把旋律單音擴成和弦 (見 core/enrich.py)
            from core.enrich import enrich_part
            texture = op.get("texture", "block")
            density = op.get("density", "medium")
            # 找對應 player 的 skill_level — 業餘給雙音為限, 職業才放 4 音.
            # 跟 0.1.14 'B 技能感知分譜' 邏輯一致.
            skill_level = "professional"
            for pl in sess.current_arrangement.players:
                if part.part_id == pl.player_id or \
                        part.part_id.startswith(f"{pl.player_id}_"):
                    skill_level = pl.skill_level or "professional"
                    break
            changed = enrich_part(
                part.measures, src_score, m_start, m_end, density, texture,
                part.instrument_id, skill_level,
            )
            results.append({
                "op": kind,
                "part_id": op["part_id"],
                "measure_start": m_start,
                "measure_end": m_end,
                "changed": changed,
            })
            continue
        if kind == "level":
            # 難度閉環 — 逐小節抹平到目標難度
            # (見 core/difficulty_control.py)
            # 注意: 不可用 `target` 當區域變數 —— 它在外層綁定的是
            # target_score, 覆寫會害後續序列化拿 float 當 Score。
            from core.difficulty_control import level_difficulty
            level_target = float(op["target_difficulty"])
            changed = level_difficulty(
                part, src_score, m_start, m_end, level_target,
            )
            results.append({
                "op": kind,
                "part_id": op["part_id"],
                "measure_start": m_start,
                "measure_end": m_end,
                "changed": changed,
            })
            continue
        if kind == "simplify":
            # subtractive 操作 — 降難度 (見 core/simplify.py)
            from core.simplify import simplify_part
            level = op.get("level", "medium")
            # 0.1.54 B: skill_level 從 op 拿 (前端可指定 amateur),
            # 否則從 player.skill_level 拿 (part_id 前綴對 player_id).
            # amateur 觸發 1-3 把位收摺 (見 simplify.py + violin profile).
            skill_lvl = op.get("skill_level")
            if not skill_lvl:
                try:
                    pl = next((p for p in sess.current_arrangement.players
                               if part.part_id.startswith(p.player_id)), None)
                    if pl is not None:
                        skill_lvl = pl.skill_level
                except Exception:
                    pass
            skill_lvl = skill_lvl or "intermediate"
            changed = simplify_part(
                part.measures, m_start, m_end, level, part.instrument_id,
                skill_level=skill_lvl,
            )
            results.append({
                "op": kind,
                "part_id": op["part_id"],
                "measure_start": m_start,
                "measure_end": m_end,
                "changed": changed,
                "skill_level": skill_lvl,
            })
            continue
        # 0.1.30: transpose 加樂器音域保護 — 用戶按「移高把位」(+12) 時若會
        # 推到 lute/violin/flute 等樂器的音域上限以外, 該事件跳過. 避免生出
        # E_FRETTED_CHORD_INFEASIBLE / E_PITCH_ABOVE_RANGE 一堆無解錯誤.
        # repro 場景: Schumann Op48no2 → 魯特琴獨奏 + 「移高把位」.
        transpose_skipped = 0
        transpose_range: tuple[int, int] | None = None
        if kind == "transpose":
            from core.instruments import get_profile as _gp
            _profile = _gp(part.instrument_id)
            if _profile is not None:
                transpose_range = _profile.range_absolute
        for measure in part.measures:
            if not m_start <= measure.number <= m_end:
                continue
            for voice in measure.voices.values():
                if getattr(voice, "is_divisi", False):
                    continue
                for idx, ev in enumerate(voice.events):
                    if not isinstance(ev, (NoteEvent, ChordEvent)):
                        continue
                    if getattr(ev, "is_locked", False):
                        continue
                    if kind == "transpose":
                        delta = int(op["semitones"])
                        # 音域檢查 — 任一音超出 absolute_range → 跳過整個事件
                        if transpose_range is not None:
                            lo, hi = transpose_range
                            pitches_old = (
                                [ev.pitch.midi_number]
                                if isinstance(ev, NoteEvent)
                                else [p.midi_number for p in ev.pitches]
                            )
                            pitches_new = [m + delta for m in pitches_old]
                            if any(m < lo or m > hi for m in pitches_new):
                                transpose_skipped += 1
                                continue
                        if isinstance(ev, NoteEvent):
                            ev.pitch = shift_pitch(ev.pitch, delta)
                        else:
                            ev.pitches = [
                                shift_pitch(p, delta) for p in ev.pitches
                            ]
                        changed += 1
                    elif kind == "articulation":
                        mode = op.get("mode", "set")
                        art = op.get("articulation", "")
                        if mode == "clear":
                            if ev.articulations:
                                ev.articulations = []
                                changed += 1
                        elif mode == "set":
                            new_list = [art] if art else []
                            if ev.articulations != new_list:
                                ev.articulations = new_list
                                changed += 1
                        elif art and art not in ev.articulations:
                            ev.articulations.append(art)
                            changed += 1
                    elif kind == "dynamic":
                        if ev.dynamic != op["dynamic"]:
                            ev.dynamic = op["dynamic"]
                            changed += 1
                    elif kind == "rest":
                        voice.events[idx] = RestEvent(
                            duration=ev.duration, onset=ev.onset,
                        )
                        changed += 1
        result_entry = {
            "op": kind,
            "part_id": op["part_id"],
            "measure_start": m_start,
            "measure_end": m_end,
            "changed": changed,
        }
        if kind == "transpose" and transpose_skipped > 0:
            # UI 可顯示「跳過 X 個超出音域的事件」
            result_entry["skipped_out_of_range"] = transpose_skipped
        results.append(result_entry)

    try:
        new_xml = write_musicxml_string(target)
    except Exception:
        new_xml = None

    _persist_session(params.get("session_id"))
    return {
        "applied": True,
        "results": results,
        "target_musicxml": new_xml,
        "issues": _serialize_issues(collect_issues(target)),
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
    }


def _method_reassign(params: dict[str, Any]) -> dict:
    """把指定 source_part_id 改路由到新的 (target_player_id, target_staff)。

    需要 arrangement.source_score 存在 (Phase 1 的 arrange 已保留)。
    重建整個 target_score, 並推入 history 以供 undo。
    """
    import copy as _copy
    sess = _session(params)
    arrangement = sess.current_arrangement
    if arrangement is None or arrangement.target_score is None:
        raise ValueError("尚無 arrangement; 請先呼叫 arrange")
    if arrangement.source_score is None:
        raise ValueError(
            "此 arrangement 缺少 source_score (可能是舊版 .sarr 載入,"
            "請重新執行 arrange)"
        )

    source_part_id = params["source_part_id"]
    target_player_id = params["target_player_id"]
    target_staff = params.get("target_staff", "main")

    # 找對應 assignments
    matching = [
        a for a in arrangement.assignments
        if a.source_part_id == source_part_id
    ]
    if not matching:
        raise ValueError(
            f"找不到 source_part_id={source_part_id} 的 assignment"
        )

    # 驗證目標 player 存在
    target_player = next(
        (p for p in arrangement.players if p.player_id == target_player_id),
        None,
    )
    if target_player is None:
        raise ValueError(f"找不到 player_id={target_player_id}")

    # history snapshot (在改動前)
    new_history = list(sess.history)
    new_history.append(_copy.deepcopy(arrangement.target_score))
    if len(new_history) > _HISTORY_LIMIT:
        new_history = new_history[-_HISTORY_LIMIT:]
    sess.history = new_history
    sess.redo_stack = []

    # 更新 assignment
    for a in matching:
        a.target_player_id = target_player_id
        a.target_staff = target_staff
        a.target_instrument = target_player.primary_instrument
        a.is_user_edited = True

    # 重建 target_score
    from core.arranger import build_target_score
    from core.ir import Section as _Section
    spans = [a.span for a in arrangement.assignments]
    if spans:
        start_m = min(s[0] for s in spans)
        end_m = max(s[1] for s in spans)
    else:
        start_m, end_m = 1, 1
    section = _Section(
        section_id=0, start_measure=start_m, end_measure=end_m,
    )
    arrangement.target_score = build_target_score(
        arrangement.source_score,
        arrangement.players,
        arrangement.assignments,
        section,
    )

    new_issues = collect_issues(arrangement.target_score)
    try:
        new_xml = write_musicxml_string(arrangement.target_score)
    except Exception:
        new_xml = None

    _persist_session(params.get("session_id"))
    return {
        "reassigned": True,
        "source_part_id": source_part_id,
        "target_player_id": target_player_id,
        "target_staff": target_staff,
        "target_musicxml": new_xml,
        "issues": _serialize_issues(new_issues),
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
    }


def _method_preview_suggestion(params: dict[str, Any]) -> dict:
    """在不修改 _CURRENT_ARRANGEMENT 的情況下預覽建議結果。

    用於 A/B 預覽: 使用者點建議後可先試聽,確認再呼叫 apply_suggestion。
    """
    sess = _session(params)
    import copy as _copy
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement; 請先呼叫 arrange")

    target_preview = _copy.deepcopy(sess.current_arrangement.target_score)
    part_id = params["part_id"]
    measure_num = int(params["measure"])
    voice_id = int(params.get("voice_id", 1))
    event_index = int(params.get("event_index", 0))
    suggestion_code = params["suggestion_code"]

    strategy = _SUGGESTION_STRATEGY.get(suggestion_code)
    if strategy is None:
        raise ValueError(f"不支援的 suggestion: {suggestion_code}")

    all_issues = collect_issues(target_preview)
    matching = [
        i for i in all_issues
        if i.part_id == part_id
        and i.measure_number == measure_num
        and i.voice_id == voice_id
        and i.event_index == event_index
    ]
    if not matching:
        raise ValueError(
            f"在 {part_id}/m.{measure_num}/v{voice_id}#{event_index} "
            f"找不到匹配的 issue"
        )

    success = strategy(target_preview, matching[0])
    if not success:
        return {
            "previewable": False,
            "reason": "策略無法套用 (條件不符)",
        }

    new_issues = collect_issues(target_preview)
    try:
        new_xml = write_musicxml_string(target_preview)
    except Exception:
        new_xml = None

    return {
        "previewable": True,
        "suggestion_code": suggestion_code,
        "target_musicxml": new_xml,
        "issues": _serialize_issues(new_issues),
    }


def _method_undo(params: dict[str, Any]) -> dict:
    """回上一步 arrangement.target_score。"""
    sess = _session(params)
    import copy as _copy
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    if not sess.history:
        raise ValueError("無可 undo 的狀態")

    # 將當前狀態推入 redo
    new_redo = list(sess.redo_stack)
    new_redo.append(_copy.deepcopy(sess.current_arrangement.target_score))
    sess.redo_stack = new_redo
    # 從歷史 pop 出最近狀態
    new_history = list(sess.history)
    sess.current_arrangement.target_score = new_history.pop()
    sess.history = new_history

    new_issues = collect_issues(sess.current_arrangement.target_score)
    try:
        new_xml = write_musicxml_string(sess.current_arrangement.target_score)
    except Exception:
        new_xml = None

    _persist_session(params.get("session_id"))
    return {
        "target_musicxml": new_xml,
        "issues": _serialize_issues(new_issues),
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
    }


def _method_redo(params: dict[str, Any]) -> dict:
    """前進至下一步 (僅在 undo 後可用)。"""
    sess = _session(params)
    import copy as _copy
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    if not sess.redo_stack:
        raise ValueError("無可 redo 的狀態")

    new_history = list(sess.history)
    new_history.append(_copy.deepcopy(sess.current_arrangement.target_score))
    sess.history = new_history
    new_redo = list(sess.redo_stack)
    sess.current_arrangement.target_score = new_redo.pop()
    sess.redo_stack = new_redo

    new_issues = collect_issues(sess.current_arrangement.target_score)
    try:
        new_xml = write_musicxml_string(sess.current_arrangement.target_score)
    except Exception:
        new_xml = None

    _persist_session(params.get("session_id"))
    return {
        "target_musicxml": new_xml,
        "issues": _serialize_issues(new_issues),
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
    }


def _method_history_status(params: dict[str, Any]) -> dict:
    sess = _session(params)
    return {
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
        "history_depth": len(sess.history),
        "redo_depth": len(sess.redo_stack),
    }


def _method_save_project(params: dict[str, Any]) -> dict:
    """把當前 arrangement + 來源路徑寫成 .sarr (JSON) 檔。"""
    from pathlib import Path
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement; 請先呼叫 arrange")

    output_path = params["path"]
    source_path = params.get("source_path", "")

    # Phase B slice 3: 存成 v2 envelope。target_score 收進 arrangement,
    # 與 migrate_v1_to_v2 / load_project 讀的形狀一致。舊 v1 檔仍可 load (coerce 遷移)。
    from core.project_schema import make_project_v2
    arrangement = sess.current_arrangement
    arr_dict = {
        "arrangement_id": arrangement.arrangement_id,
        "name": arrangement.name,
        "source_id": arrangement.source_id,
        "players": [
            {
                "player_id": p.player_id,
                "display_name": p.display_name,
                "instruments": p.instruments,
                "primary_instrument": p.primary_instrument,
                "staves": p.staves,
            }
            for p in arrangement.players
        ],
        "assignments": [
            {
                "assignment_id": a.assignment_id,
                "source_part_id": a.source_part_id,
                "target_player_id": a.target_player_id,
                "target_instrument": a.target_instrument,
                "target_staff": a.target_staff,
                "span": list(a.span),
                "function": a.function.value,
                "is_user_edited": a.is_user_edited,
            }
            for a in arrangement.assignments
        ],
        "target_score": to_dict(arrangement.target_score),
    }
    # Phase C Track①: 練習設定 (loop/速度/節拍器/混音) 跟著專案存 —
    # 前端傳 practiceSession dict, 收進 v2 practice slot (不傳則維持空)。
    # Phase B slice 4a: 排練筆記 (rehearsal_notes) 同樣收進專案, 換機器開也保留。
    project = make_project_v2(
        sources=[
            {"source_id": arrangement.source_id, "path": source_path, "ir": None},
        ],
        arrangements=[arr_dict],
        active_arrangement_id=arrangement.arrangement_id,
        practice=params.get("practice") or {},
        rehearsal_notes=params.get("rehearsal_notes") or [],
        # slice 4b: A/B 版本快照 (前端 tab variants), 不透明帶過。
        variants=params.get("variants") or [],
    )
    Path(output_path).write_text(
        json.dumps(project, ensure_ascii=False, indent=2),
        encoding="utf-8",
    )
    return {
        "saved_to": output_path,
        "size_bytes": Path(output_path).stat().st_size,
    }


def _method_load_project(params: dict[str, Any]) -> dict:
    """從 .sarr 檔載入。

    回傳 source_path + 解析出的 target_musicxml,以便前端立即渲染。
    伺服器端的 session.current_arrangement 也會被重建,但僅含 target_score
    (Phase 1 不還原完整 source IR,使用者若要進一步改編需重新呼叫 arrange)。
    """
    from pathlib import Path
    sess = _session(params)

    input_path = params["path"]
    raw = Path(input_path).read_text(encoding="utf-8")
    # Phase B: 統一走 v2 envelope — 舊 v0.1.0 .sarr 自動遷移, 永遠載得進。
    from core.project_schema import coerce_to_v2
    project = coerce_to_v2(json.loads(raw))

    from core.ir_serialize import from_dict
    from core.arrangement_model import Arrangement, Player, Assignment
    from core.ir import VoiceFunction

    arr_data = project["arrangements"][0]
    target_score = from_dict(arr_data["target_score"])
    players = [
        Player(
            player_id=p["player_id"],
            display_name=p["display_name"],
            instruments=p["instruments"],
            primary_instrument=p["primary_instrument"],
            staves=p["staves"],
        )
        for p in arr_data["players"]
    ]
    assignments = [
        Assignment(
            assignment_id=a["assignment_id"],
            source_part_id=a["source_part_id"],
            target_player_id=a["target_player_id"],
            target_instrument=a["target_instrument"],
            target_staff=a["target_staff"],
            span=tuple(a["span"]),
            function=VoiceFunction(a["function"]),
            is_user_edited=a.get("is_user_edited", False),
        )
        for a in arr_data["assignments"]
    ]

    arrangement = Arrangement(
        arrangement_id=arr_data["arrangement_id"],
        name=arr_data["name"],
        source_id=arr_data["source_id"],
        players=players,
        assignments=assignments,
        target_score=target_score,
    )
    sess.current_arrangement = arrangement
    sess.history = []
    sess.redo_stack = []

    target_xml = None
    try:
        target_xml = write_musicxml_string(target_score)
    except Exception:
        pass

    new_issues = collect_issues(target_score)

    return {
        "source_path": (
            project["sources"][0]["path"] if project.get("sources") else ""
        ),
        "arrangement": {
            "arrangement_id": arrangement.arrangement_id,
            "name": arrangement.name,
            "source_id": arrangement.source_id,
            "players": arr_data["players"],
            "assignments": [
                {
                    "id": a.assignment_id,
                    "source_part": a.source_part_id,
                    "target": f"{a.target_player_id}/{a.target_staff}",
                    "function": a.function.value,
                    "span": list(a.span),
                }
                for a in arrangement.assignments
            ],
        },
        "target_musicxml": target_xml,
        "issues": _serialize_issues(new_issues),
        "tempo": _serialize_tempo(target_score),
        # Track①: 把專案存的練習設定回吐, 前端寫回 localStorage 供 PlaybackControls 還原。
        "practice": project.get("practice") or {},
        # slice 4a: 排練筆記回吐, 前端寫回 rehearsalNotesStore。
        "rehearsal_notes": project.get("rehearsal_notes") or [],
        # slice 4b: A/B 版本回吐, 前端寫回 active tab。
        "variants": project.get("variants") or [],
    }


def _method_export_target_musicxml(params: dict[str, Any]) -> dict:
    """寫出當前 arrangement.target_score 為 MusicXML 檔。"""
    from pathlib import Path
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    output_path = params["path"]
    xml = write_musicxml_string(sess.current_arrangement.target_score)
    Path(output_path).write_text(xml, encoding="utf-8")
    return {
        "exported_to": output_path,
        "size_bytes": Path(output_path).stat().st_size,
    }


def _method_list_navigation(params: dict[str, Any]) -> dict:
    """回傳當前 arrangement 的 movements / sections / rehearsal marks。

    用於前端 SectionNavigator 下拉, jump 到指定小節。
    """
    sess = _session(params)
    arrangement = sess.current_arrangement
    if arrangement is None:
        return {"movements": [], "sections": [], "rehearsal_marks": []}
    score = arrangement.target_score or arrangement.source_score
    if score is None:
        return {"movements": [], "sections": [], "rehearsal_marks": []}

    movements = [
        {
            "movement_id": m.movement_id,
            "title": m.title or f"樂章 {m.movement_id}",
            "measure_count": m.measure_count,
            "sections": [
                {
                    "section_id": s.section_id,
                    "name": s.name or f"段 {s.section_id}",
                    "start": s.start_measure,
                    "end": s.end_measure,
                }
                for s in m.sections
            ],
        }
        for m in score.movements
    ]

    # 蒐集 rehearsal marks
    rehearsal: list[dict] = []
    seen: set[int] = set()
    for part in score.parts:
        for measure in part.measures:
            if measure.rehearsal_mark and measure.number not in seen:
                seen.add(measure.number)
                rehearsal.append({
                    "measure": measure.number,
                    "mark": measure.rehearsal_mark,
                })
    rehearsal.sort(key=lambda r: r["measure"])
    # 全曲總小節數 (fallback 當沒 movement 結構時)
    max_measure = max(
        (max((m.number for m in p.measures), default=0)
         for p in score.parts),
        default=0,
    )
    # 不完全小節 (起拍) 的長度 (四分音符數) — 給播放游標算對 measure 2 起點。
    # IR 的 onset/duration 以四分音符為單位; 取第一個 part 的第一小節
    # (若 is_pickup) 內所有事件 max(onset+duration)。
    pickup_offset_quarters = 0.0
    if score.parts and score.parts[0].measures:
        first_measure = score.parts[0].measures[0]
        if first_measure.is_pickup:
            voices = (
                first_measure.voices.values()
                if isinstance(first_measure.voices, dict)
                else first_measure.voices
            )
            max_end = 0.0
            for voice in voices:
                branches = (
                    voice.divisi_branches
                    if getattr(voice, "is_divisi", False)
                    and voice.divisi_branches
                    else [voice]
                )
                for v in branches:
                    for ev in v.events:
                        end = float(ev.onset + ev.duration)
                        if end > max_end:
                            max_end = end
            pickup_offset_quarters = max_end
    return {
        "movements": movements,
        "rehearsal_marks": rehearsal,
        "total_measures": max_measure,
        "pickup_offset_quarters": pickup_offset_quarters,
    }


def _method_compute_quality(params: dict[str, Any]) -> dict:
    """計算改編品質 (melody/harmony/playability 三項分數)。

    需要 sess.current_arrangement 含 source_score 與 target_score。
    """
    sess = _session(params)
    arrangement = sess.current_arrangement
    if arrangement is None \
            or arrangement.target_score is None \
            or arrangement.source_score is None:
        return {}
    from core.quality import compute_quality, quality_to_dict
    try:
        issues = collect_issues(arrangement.target_score)
        report = compute_quality(
            arrangement.source_score,
            arrangement.target_score,
            issues,
        )
        return quality_to_dict(report)
    except Exception as e:
        return {"error": str(e)}


def _method_compute_difficulty(params: dict[str, Any]) -> dict:
    """為目前 arrangement 各 part 重新計算難度。

    回傳 { part_id: { score, label, factors, ... } }。
    """
    sess = _session(params)
    return _serialize_difficulty(sess.current_arrangement)


def _method_target_part_musicxml(params: dict[str, Any]) -> dict:
    """取得單一 player 的 MusicXML (只含該 player 對應的 target parts)。

    params: { "player_id": str } — 對應 Arrangement.players[i].player_id。
    回傳 { "musicxml": str, "player_id": str, "display_name": str }。
    """
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    player_id = params["player_id"]
    arrangement = sess.current_arrangement
    target_score = arrangement.target_score

    # 找出該 player
    player = next(
        (p for p in arrangement.players if p.player_id == player_id),
        None,
    )
    if player is None:
        raise ValueError(f"找不到 player_id: {player_id}")

    # 過濾出該 player 對應的 target Parts
    # Part.instrument_id 對應 player.primary_instrument; 但同一樂器多 player
    # 時要靠 part.part_id 命名規則 (build_target_score 寫成 f"{player_id}_{staff}")。
    matching_parts = []
    for p in target_score.parts:
        # part_id 形如 "violin_1_main" / "piano_1_upper" / "piano_1_lower"
        if p.part_id.startswith(f"{player_id}_") or p.part_id == player_id:
            matching_parts.append(p)
    if not matching_parts:
        raise ValueError(f"player {player_id} 沒有對應的 target parts")

    # 構造只含這些 parts 的 Score
    from copy import deepcopy
    from core.ir import Score as IrScore
    filtered = IrScore(
        metadata={
            **target_score.metadata,
            "title": (
                target_score.metadata.get("title", "")
                + f" — {player.display_name}"
            ).strip(" —"),
        },
        parts=[deepcopy(p) for p in matching_parts],
        movements=deepcopy(target_score.movements),
    )
    xml = write_musicxml_string(filtered)
    return {
        "musicxml": xml,
        "player_id": player_id,
        "display_name": player.display_name,
    }


def _method_export_target_midi(params: dict[str, Any]) -> dict:
    """寫出當前 arrangement.target_score 為 .mid 檔。"""
    from core.midi_export import export_midi
    from core.ir_to_music21 import ir_to_music21
    from core.parser import load_m21, _to_sounding_safe
    source_path = params.get("source_path")
    if source_path:
        # Original MusicXML retains volta/jumps/pedal information not yet represented in IR.
        score = _to_sounding_safe(load_m21(source_path))
        smooth = None
    else:
        sess = _session(params)
        if sess.current_arrangement is None or sess.current_arrangement.target_score is None:
            raise ValueError("尚無改編譜，請選擇匯出原譜")
        target = sess.current_arrangement.target_score
        if params.get("expand_repeats") and target.metadata.get("complex_repeats") == "true":
            raise ValueError("改編譜尚未保留完整跳躍／結尾結構；請改匯出原譜，或選擇按譜面一次。")
        score = ir_to_music21(target)
        smooth = _inner_voice_indices(target)
    return export_midi(score, params["path"], expression=params.get("expression", False),
                       expand_repeats=params.get("expand_repeats", False), smooth_part_indices=smooth)



def _method_audit_playability(params: dict[str, Any]) -> dict:
    """B4 (opt-in): 對改編譜弦樂聲部跑把位序列模擬, 回傳把位跳躍問題。

    唯讀 — 不改譜、不驅動 repair (避免 churn, 見 playability_audit 註解),
    結果只供問題面板顯示, 由使用者主動觸發。
    """
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    from core.playability_audit import audit_string_positions
    target = sess.current_arrangement.target_score
    tempo = target.default_tempo_bpm or 120.0
    issues = audit_string_positions(target, tempo_bpm=tempo)
    total = len(issues)
    # 只回傳最難的前 N 處, 避免問題面板被數百筆灌爆; count 仍報全數。
    issues.sort(key=lambda i: i.result.difficulty_score, reverse=True)
    issues = issues[:40]
    return {
        # DynamicIssue 與 LocatedIssue 欄位結構相容 → 共用 _serialize_issues
        "issues": _serialize_issues(issues),  # type: ignore[arg-type]
        "count": total,
        "shown": len(issues),
        "tempo_bpm": tempo,
    }


def _method_tessitura(params: dict[str, Any]) -> dict:
    """VIZ-2 音域帶狀圖: 每聲部的實際用音域 vs 樂器舒適/絕對音域。

    唯讀 — 從當前 arrangement 的 target_score 收集每 part 的 min/max midi,
    搭配樂器 profile 的 comfortable / absolute 區間 + 超界音數。前端畫帶狀圖。
    """
    from core.instruments import get_profile
    from core.ir import ChordEvent, NoteEvent

    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    target = sess.current_arrangement.target_score

    out: list[dict] = []
    for part in target.parts:
        midis: list[int] = []
        for measure in part.measures:
            for voice in measure.voices.values():
                for ev in voice.events:
                    if isinstance(ev, NoteEvent):
                        midis.append(ev.pitch.midi_number)
                    elif isinstance(ev, ChordEvent):
                        midis.extend(p.midi_number for p in ev.pitches)
        if not midis:
            continue
        entry: dict[str, Any] = {
            "part_id": part.part_id,
            "display_name": part.name_display or part.instrument_id,
            "instrument_id": part.instrument_id,
            "used_low": min(midis),
            "used_high": max(midis),
        }
        prof = get_profile(part.instrument_id)
        if prof is not None:
            cl, ch = prof.range_comfortable
            al, ah = prof.range_absolute
            entry.update({
                "comfortable_low": cl, "comfortable_high": ch,
                "absolute_low": al, "absolute_high": ah,
                "out_comfortable": sum(1 for m in midis if m < cl or m > ch),
                "out_absolute": sum(1 for m in midis if m < al or m > ah),
            })
        out.append(entry)
    return {"parts": out}


# interval-class 不和諧權重 (Huron 風格: 0=協和, 1=最不協和)
_IC_DISSONANCE = {0: 0.0, 1: 1.0, 2: 0.4, 3: 0.1, 4: 0.1, 5: 0.0, 6: 0.8}


def _method_timeline_lanes(params: dict[str, Any]) -> dict:
    """VIZ-5 連續時間軸 lanes: 從當前 arrangement 的 target_score 逐小節算出四條
    隨時間流動的序列 —— 織體密度 / 和聲張力 / 調性色彩 / 弦樂把位。前端用共用
    timeline strip (VIZ-4) 疊出 lanes, 播放游標掃過。

    全部從改編譜實際音高即時算 (不依賴 source 和聲分析) → 與 target 對齊、改編
    後立即反映。粒度為「每小節」總覽: 張力是小節內音級的兩兩 interval-class
    粗估 (非取樣同時性), 調性是五度圈加權質心。
    """
    import math

    from core.instruments import get_profile
    from core.ir import ChordEvent, NoteEvent
    from core.validator_dynamic import calculate_violin_position

    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    target = sess.current_arrangement.target_score

    # 弦樂 part 的 profile (給把位 lane); 順便判斷整譜有無弦樂
    string_profiles: dict[str, Any] = {}
    for part in target.parts:
        prof = get_profile(part.instrument_id)
        if prof is not None and prof.strings is not None:
            string_profiles[part.part_id] = prof
    has_strings = bool(string_profiles)

    measures: dict[int, dict] = {}
    for part in target.parts:
        prof = string_profiles.get(part.part_id)
        for measure in part.measures:
            b = measures.get(measure.number)
            if b is None:
                b = {"notes": 0, "pcs": {}, "pos_sum": 0.0, "pos_n": 0}
                measures[measure.number] = b
            for voice in measure.voices.values():
                for ev in voice.events:
                    if isinstance(ev, NoteEvent):
                        pitches = [ev.pitch]
                    elif isinstance(ev, ChordEvent):
                        pitches = list(ev.pitches)
                    else:
                        continue
                    b["notes"] += len(pitches)
                    for p in pitches:
                        pc = p.midi_number % 12
                        b["pcs"][pc] = b["pcs"].get(pc, 0) + 1
                    if prof is not None:
                        hi = max(pitches, key=lambda x: x.midi_number)
                        pos = calculate_violin_position(hi, prof)
                        if pos is not None:
                            b["pos_sum"] += pos
                            b["pos_n"] += 1

    if not measures:
        return {
            "first_measure": 0, "measure_count": 0, "density": [],
            "tension": [], "tonal_hue": [], "tonal_clarity": [],
            "position": [], "has_strings": False,
        }

    first, last = min(measures), max(measures)
    density_raw: list[float] = []
    tension: list[float] = []
    tonal_hue: list[float] = []
    tonal_clarity: list[float] = []
    position: list[float | None] = []
    for n in range(first, last + 1):
        b = measures.get(n)
        if b is None or b["notes"] == 0:
            density_raw.append(0.0)
            tension.append(0.0)
            tonal_hue.append(0.0)
            tonal_clarity.append(0.0)
            position.append(None)
            continue
        density_raw.append(float(b["notes"]))

        pcs = sorted(b["pcs"].keys())
        if len(pcs) >= 2:
            tot, cnt = 0.0, 0
            for i in range(len(pcs)):
                for j in range(i + 1, len(pcs)):
                    ic = abs(pcs[i] - pcs[j]) % 12
                    if ic > 6:
                        ic = 12 - ic
                    tot += _IC_DISSONANCE[ic]
                    cnt += 1
            tension.append(tot / cnt if cnt else 0.0)
        else:
            tension.append(0.0)

        x = y = 0.0
        wtot = 0
        for pc, w in b["pcs"].items():
            ang = ((pc * 7) % 12) / 12.0 * 2 * math.pi  # 五度圈角度
            x += w * math.cos(ang)
            y += w * math.sin(ang)
            wtot += w
        if wtot > 0:
            tonal_hue.append((math.atan2(y, x) / (2 * math.pi)) % 1.0)
            tonal_clarity.append(math.hypot(x, y) / wtot)
        else:
            tonal_hue.append(0.0)
            tonal_clarity.append(0.0)

        if b["pos_n"] > 0:
            avg = b["pos_sum"] / b["pos_n"]
            position.append(min(1.0, max(0.0, (avg - 1) / 6.0)))
        else:
            position.append(None)

    mx = max(density_raw) if density_raw else 0.0
    density = [(d / mx if mx > 0 else 0.0) for d in density_raw]

    return {
        "first_measure": first,
        "measure_count": last - first + 1,
        "density": density,
        "tension": tension,
        "tonal_hue": tonal_hue,
        "tonal_clarity": tonal_clarity,
        "position": position,
        "has_strings": has_strings,
    }


def _method_set_title(params: dict[str, Any]) -> dict:
    """使用者自訂改編標題 → 寫進 target_score.metadata['title']。

    匯出 (PDF/MusicXML) 與譜面顯示共用此標題; 空字串 = 清掉自訂 (回退到來源
    標題, 再不行就 ir_to_music21 的 'Untitled')。回傳清乾淨的標題 + 新
    target_musicxml 供前端立即重繪。
    """
    from core.ir_to_music21 import clean_export_title

    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    target = sess.current_arrangement.target_score
    raw = str(params.get("title") or "").strip()
    if raw:
        target.metadata["title"] = raw
    else:
        target.metadata.pop("title", None)
    try:
        new_xml = write_musicxml_string(target)
    except Exception:
        new_xml = None
    _persist_session(params.get("session_id"))
    return {
        "title": clean_export_title(target.metadata.get("title")),
        "target_musicxml": new_xml,
    }


def _method_apply_bowing(params: dict[str, Any]) -> dict:
    """B3 (opt-in): 對改編譜弦樂聲部加上選擇性弓法 + 圓滑線。支援 undo。

    保守 + 選擇性 (只標小節強拍下弓 + 快速級進音群連弓), 不是每音都標。
    沒有任何變更時不佔用 undo 格。
    """
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    import copy as _copy
    from core.bowing import apply_bowing
    target = sess.current_arrangement.target_score
    # 先快照 (套用前狀態) — 但僅在真的有變更時才提交為 undo 格
    snapshot = _copy.deepcopy(target)
    changes = apply_bowing(target)
    if changes == 0:
        return {
            "target_musicxml": None,
            "changes": 0,
            "can_undo": len(sess.history) > 0,
            "can_redo": len(sess.redo_stack) > 0,
        }
    new_history = list(sess.history)
    new_history.append(snapshot)
    if len(new_history) > _HISTORY_LIMIT:
        new_history = new_history[-_HISTORY_LIMIT:]
    sess.history = new_history
    sess.redo_stack = []
    new_xml = write_musicxml_string(target)
    return {
        "target_musicxml": new_xml,
        "changes": changes,
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
    }


def _method_apply_figuration(params: dict[str, Any]) -> dict:
    """B2 (opt-in, 保守): 弦樂長塊狀和弦 → 分解和弦 (broken chord)。支援 undo。

    只動 ≥ 二分音符的塊狀和弦 (弦樂本就難持續按住整個和弦), 不碰旋律 / 短
    和弦。沒有變更時不佔 undo 格。
    """
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")
    import copy as _copy
    from core.figuration import apply_figuration
    target = sess.current_arrangement.target_score
    snapshot = _copy.deepcopy(target)
    changes = apply_figuration(target)
    if changes == 0:
        return {
            "target_musicxml": None,
            "changes": 0,
            "can_undo": len(sess.history) > 0,
            "can_redo": len(sess.redo_stack) > 0,
        }
    new_history = list(sess.history)
    new_history.append(snapshot)
    if len(new_history) > _HISTORY_LIMIT:
        new_history = new_history[-_HISTORY_LIMIT:]
    sess.history = new_history
    sess.redo_stack = []
    new_xml = write_musicxml_string(target)
    return {
        "target_musicxml": new_xml,
        "changes": changes,
        "can_undo": len(sess.history) > 0,
        "can_redo": len(sess.redo_stack) > 0,
    }


def _method_score_clock(params: dict[str, Any]) -> dict:
    """統一時間模型 ScoreClock/TimeMap (架構改造 Phase A)。

    以 quarter 為基準, 每小節一個 entry (quarter_offset/second_offset/duration/
    bpm/拍號), 前端拿來查「秒↔小節↔quarter」, 取代散落各處的 computeMeasureStarts。
    優先序: path (source 播放) > target_score (改編譜) > source_score。
    """
    sess = _session(params)
    from core.score_clock import build_score_clock, serialize_score_clock
    arr = sess.current_arrangement
    if params.get("path"):
        score = parse_musicxml(params["path"])
    elif arr is not None and arr.target_score is not None:
        score = arr.target_score
    elif arr is not None and arr.source_score is not None:
        score = arr.source_score
    else:
        raise ValueError("尚無樂譜可建 ScoreClock")
    return serialize_score_clock(build_score_clock(score))


def _method_omr_review(params: dict[str, Any]) -> dict:
    """OMR 後校正 (③): 標出疑似辨識錯誤的音給人複檢 — 只標不改, 絕不自動套用。

    優先序: path (剛 OMR 出的譜) > source_score > target_score。
    回傳 suspicious 清單 (依信心高→低); 前端在 OMR 糾錯面板列出供人確認。
    """
    sess = _session(params)
    from core.omr_review import find_suspicious_notes
    arr = sess.current_arrangement
    if params.get("path"):
        score = parse_musicxml(params["path"])
    elif arr is not None and arr.source_score is not None:
        score = arr.source_score
    elif arr is not None and arr.target_score is not None:
        score = arr.target_score
    else:
        raise ValueError("尚無樂譜可做 OMR 複檢")
    notes = find_suspicious_notes(score, key_window=params.get("key_window", 8))
    return {
        "count": len(notes),
        "suspicious": [
            {
                "part_id": n.part_id, "measure": n.measure_number,
                "voice": n.voice_id, "event_index": n.event_index,
                "midi": n.midi, "note": n.note_name,
                "local_key": n.local_key, "roman": n.roman,
                "suggested_midi": n.suggested_midi,
                "suggested_note": n.suggested_name,
                "confidence": n.confidence, "reason": n.reason,
            }
            for n in notes
        ],
    }


def _inner_voice_indices(score: Score) -> "set[int]":
    """回傳「主要功能為內聲部 (和聲/踏板/裝飾)」的 part index 集。

    供 to_midi 對這些聲部做樂句內 velocity 平滑 (修縮編後和聲打斷樂句)。
    主要功能 = function_tags 中出現最多的; 無標記則不列入 (保守不平滑)。
    """
    from collections import Counter

    inner = {
        VoiceFunction.HARMONY_FILL,
        VoiceFunction.PEDAL,
        VoiceFunction.ORNAMENTAL,
    }
    out: set[int] = set()
    for i, part in enumerate(score.parts):
        tags = list(getattr(part, "function_tags", {}).values())
        if not tags:
            continue
        most = Counter(tags).most_common(1)[0][0]
        if most in inner:
            out.add(i)
    return out


def _method_to_midi(params: dict[str, Any]) -> dict:
    """匯出當前 arrangement.target_score 為 base64 MIDI 字串。

    Track 名稱會帶入 instrument_id (e.g. "violin", "piano"),
    供前端 PlaybackControls 路由到對應音色。
    """
    sess = _session(params)
    import base64
    import tempfile
    import os as _os

    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")

    from core.ir_to_music21 import ir_to_music21
    from core.midi_export import prepare_midi
    target = sess.current_arrangement.target_score
    m21 = ir_to_music21(target)
    # A1 表情 + A2+ 內聲部樂句內平滑 (修縮編後和聲打斷樂句; 僅播放, 不碰旋律/低音)
    m21 = prepare_midi(m21, expression=True, smooth_part_indices=_inner_voice_indices(target))

    # Track name 給前端 PlaybackControls (1) 路由音色 (用 instrument_id 比對),
    # (2) 顯示給使用者 (mute popover). 為了同時滿足兩者, 寫成
    # "Violin I  [violin]" — 前端會做 trim/match, 使用者看得到 ordinal.
    # ref: smoke test 0.1.16 發現 "Violin / Violin" 重複看不出 V1/V2.
    for ir_part, m21_part in zip(
        sess.current_arrangement.target_score.parts, m21.parts,
    ):
        m21_part.partName = (
            f"{ir_part.name_display}  [{ir_part.instrument_id}]"
            if ir_part.name_display
               and ir_part.name_display != ir_part.instrument_id
            else ir_part.instrument_id
        )

    fd, path = tempfile.mkstemp(suffix=".mid")
    try:
        _os.close(fd)
        m21.write("midi", fp=path)
        with open(path, "rb") as f:
            data = f.read()
    finally:
        try:
            _os.unlink(path)
        except OSError:
            pass

    return {
        "midi_base64": base64.b64encode(data).decode("ascii"),
        "size_bytes": len(data),
    }


def _method_to_source_midi(params: dict[str, Any]) -> dict:
    """匯出 source 樂譜 (原譜) 為 base64 MIDI.

    優先順序:
      1. 若有傳 params["path"] → 一律以該 path 為準 (parse_musicxml 有快取,
         命中時幾乎零成本)。path 代表「目前載入的原譜」, 是唯一可信來源。
      2. 否則才退回 session arrangement 的 source_score。

    為何 path 優先: 改編完一首後再載入另一首, session 的
    arrangement.source_score 仍是上一首。若優先用它, 原譜播放會放到上一首
    的未改編版本, 而不是剛載入的這首。
    """
    sess = _session(params)
    import base64
    import tempfile
    import os as _os

    source_score = None
    if params.get("path"):
        source_score = parse_musicxml(params["path"])
    elif sess.current_arrangement is not None \
            and sess.current_arrangement.source_score is not None:
        source_score = sess.current_arrangement.source_score
    else:
        raise ValueError("尚無 source_score; 請提供 path 參數")

    from core.ir_to_music21 import ir_to_music21
    from core.midi_export import prepare_midi
    m21 = ir_to_music21(source_score)
    m21 = prepare_midi(m21, expression=True)
    # 同 to_midi 處理: name_display + [instrument_id] 同時帶, 前端兩用
    for ir_part, m21_part in zip(source_score.parts, m21.parts):
        m21_part.partName = (
            f"{ir_part.name_display}  [{ir_part.instrument_id}]"
            if ir_part.name_display
               and ir_part.name_display != ir_part.instrument_id
            else ir_part.instrument_id
        )

    fd, path = tempfile.mkstemp(suffix=".mid")
    try:
        _os.close(fd)
        m21.write("midi", fp=path)
        with open(path, "rb") as f:
            data = f.read()
    finally:
        try:
            _os.unlink(path)
        except OSError:
            pass

    return {
        "midi_base64": base64.b64encode(data).decode("ascii"),
        "size_bytes": len(data),
    }


def _method_analyze(params: dict[str, Any]) -> dict:
    """整合報告 (對應 CLI analyze)。"""
    from core.cli import _build_playability_report
    score = parse_musicxml(params["path"])
    validation = validate(score)
    phrase_data = _method_phrases(params)
    playability_data = _build_playability_report(score)
    return {
        "metadata": score.metadata,
        "summary": {
            "movement_count": len(score.movements),
            "measure_count": max(
                (len(p.measures) for p in score.parts), default=0,
            ),
            "part_count": len(score.parts),
            "parts": [
                {
                    "part_id": p.part_id,
                    "name": p.name_display,
                    "instrument_id": p.instrument_id,
                    "measure_count": len(p.measures),
                }
                for p in score.parts
            ],
        },
        "validation": {
            "ok": validation.ok,
            "error_count": len(validation.errors),
            "warning_count": len(validation.warnings),
            "errors": [
                {"code": e.code, "message": e.message, "location": e.location}
                for e in validation.errors
            ],
            "warnings": [
                {"code": w.code, "message": w.message, "location": w.location}
                for w in validation.warnings
            ],
        },
        "phrases": phrase_data,
        "playability": playability_data,
        "parse_warnings": score.parse_warnings,
    }


def _method_ping(_params: dict[str, Any]) -> dict:
    return {"pong": True, "version": SERVER_VERSION}


def _method_close_session(params: dict[str, Any]) -> dict:
    """關閉指定 session,釋放其 arrangement + history。

    對 default session 此操作不會清掉 module-level 變數 (避免影響舊 API)。
    """
    sid = params.get("session_id")
    if sid and sid != _DEFAULT_SESSION_ID:
        existed = sid in _SESSIONS_BY_ID
        if existed:
            del _SESSIONS_BY_ID[sid]
        _delete_session_disk(sid)
        return {"closed": existed, "session_id": sid}
    return {"closed": False, "reason": "session not found or default"}


def _method_get_measure_fingering(params: dict[str, Any]) -> dict:
    """回傳指定 measure 中, 所有弦樂 part 的 viterbi 指法建議.

    用於 PracticePanel: 使用者點難小節 → 顯示「V1 把位 / V2 把位 / ...」.

    params:
      measure: int  — 目標小節編號 (1-based)
      context: int = 4  — 為了讓 viterbi 連貫, 多抓前 N 個 measure 一起算,
        實際回傳只給目標 measure 的部分

    回傳:
      {
        "measure": <int>,
        "parts": [
          {
            "part_id": "violin_1",
            "instrument_id": "violin",
            "display_name": "Violin I",
            "events": [
              {"pitch": "E5", "midi": 76, "string_name": "E", "fret": 9},
              ...
            ],
          },
          ...
        ]
      }
    """
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        raise ValueError("尚無 arrangement")

    target_measure = int(params.get("measure", 0))
    if target_measure <= 0:
        raise ValueError("measure 必須是正整數")
    context = int(params.get("context", 4))

    from core.instruments.fingering import find_best_fingering_sequence
    from core.instruments import get_profile
    from core.ir import ChordEvent, NoteEvent

    target = sess.current_arrangement.target_score
    result_parts = []

    for part in target.parts:
        profile = get_profile(part.instrument_id)
        if profile is None or not profile.strings:
            continue  # 非弦樂 part 跳過
        strings = profile.strings

        # 抽出 [measure - context, measure] 範圍的 chord pitches 序列
        start_measure = max(1, target_measure - context)
        seq_chords: list[list] = []
        target_indices_in_seq: list[int] = []  # 對應 target_measure 的 idx
        for m in part.measures:
            if not (start_measure <= m.number <= target_measure):
                continue
            voices_iter = (
                m.voices.values()
                if isinstance(m.voices, dict) else m.voices
            )
            for voice in voices_iter:
                branches = (voice.divisi_branches
                            if voice.is_divisi and voice.divisi_branches
                            else [voice])
                for v in branches:
                    for ev in v.events:
                        if isinstance(ev, NoteEvent):
                            chord_pitches = [ev.pitch]
                        elif isinstance(ev, ChordEvent):
                            chord_pitches = list(ev.pitches)
                        else:
                            continue
                        if m.number == target_measure:
                            target_indices_in_seq.append(len(seq_chords))
                        seq_chords.append(chord_pitches)

        if not seq_chords or not target_indices_in_seq:
            continue

        fingerings = find_best_fingering_sequence(
            seq_chords,
            strings,
            max_fret=24,
            max_stretch_semitones=6,
        )

        events_out = []
        for idx in target_indices_in_seq:
            if idx >= len(fingerings):
                continue
            fingering = fingerings[idx]
            if fingering is None:
                continue
            for pitch, string_idx, fret in fingering.assignments:
                # string_idx → string letter (e.g. "G", "D", "A", "E" for violin)
                # 從 open_pitch.spelling 取字母 + 變化音 (去掉 octave 數字)
                string_def = next(
                    (s for s in strings if s.index == string_idx),
                    None,
                )
                string_name = (
                    string_def.open_pitch.spelling.rstrip("0123456789-")
                    if string_def else f"S{string_idx}"
                )
                events_out.append({
                    "pitch": pitch.spelling,
                    "midi": pitch.midi_number,
                    "string_name": string_name,
                    "fret": fret,
                })

        if events_out:
            result_parts.append({
                "part_id": part.part_id,
                "instrument_id": part.instrument_id,
                "display_name": part.name_display or part.instrument_id,
                "events": events_out,
            })

    return {"measure": target_measure, "parts": result_parts}


def _method_get_chord_fingering(params: dict[str, Any]) -> dict:
    """0.1.32: 單一和弦指法 — 給 FingerboardSimulator 對齊 engine 用.

    輸入: instrument (violin/viola/cello/guitar/lute), pitches (list[int] MIDI)
    輸出: {assignments: [{midi, string_idx, string_name, fret}], feasible: bool}

    沒可行指法 → feasible=False, assignments=[].
    這支 RPC 不需要 session — 純查單一和弦, 給 UI 視覺化用.
    """
    from core.instruments import get_profile
    from core.instruments.fingering import find_best_fingering
    from core.ir import Pitch

    instrument = str(params.get("instrument", ""))
    pitches_midi = params.get("pitches", [])
    if not isinstance(pitches_midi, list) or not pitches_midi:
        return {"feasible": False, "assignments": []}

    profile = get_profile(instrument)
    if profile is None or not profile.strings:
        return {"feasible": False, "assignments": []}

    # 撥弦 family → require_adjacent=False
    require_adjacent = profile.family != "plucked"
    # 構造 Pitch 物件 (spelling 簡化為 "n{midi}")
    pitches = [Pitch(midi_number=int(m), spelling=f"n{m}")
               for m in pitches_midi]
    fingering = find_best_fingering(
        pitches, profile.strings,
        max_fret=24,
        max_stretch_semitones=profile.max_stretch_semitones or 7,
        require_adjacent=require_adjacent,
    )
    if fingering is None:
        return {"feasible": False, "assignments": []}

    assignments_out = []
    for pitch, string_idx, fret in fingering.assignments:
        string_def = next(
            (s for s in profile.strings if s.index == string_idx),
            None,
        )
        string_name = (
            string_def.open_pitch.spelling.rstrip("0123456789-")
            if string_def else f"S{string_idx}"
        )
        assignments_out.append({
            "midi": pitch.midi_number,
            "string_idx": string_idx,
            "string_name": string_name,
            "fret": fret,
        })
    return {
        "feasible": True,
        "assignments": assignments_out,
        "score": fingering.score,
    }


# ============================================================================
# 0.1.47 B1 — enrich / simplify / level 升 first-class RPC
#
# 為什麼: enrich/simplify/level 之前塞在 apply_edit_ops generic dispatcher,
# caller 要組 op dict + 包 list. MCP 想 expose 也很彆扭. 改成 named-param
# 獨立方法後:
#   - preload signature 清晰
#   - MCP tool 可一對一 expose
#   - LLM tool calling 不用學 op format
# 內部仍 reuse apply_edit_ops 的驗證 + snapshot + 結果收集邏輯
# (避免重複 ~50 行驗證碼). 等於是一層 named-param → ops list 的轉接.
# ============================================================================


def _method_get_continuo_status(params: dict[str, Any]) -> dict:
    """0.1.48 B3 — 巴洛克 continuo 自動實現狀態.

    回傳 {realized_chord_count, has_continuo, target_part_id}.
    UI 用來顯示「✓ continuo 已生成 N 和弦」徽章. 沒 harpsichord 或沒和弦
    時 has_continuo=False.
    """
    sess = _session(params)
    if sess.current_arrangement is None \
            or sess.current_arrangement.target_score is None:
        return {"has_continuo": False, "realized_chord_count": 0}
    target = sess.current_arrangement.target_score
    # 找 harpsichord_1_upper part (continuo 預設目標)
    from core.ir import ChordEvent
    chord_count = 0
    target_part_id: Optional[str] = None
    for part in target.parts:
        if part.part_id != "harpsichord_1_upper":
            continue
        target_part_id = part.part_id
        for measure in part.measures:
            for voice in measure.voices.values():
                for ev in voice.events:
                    if isinstance(ev, ChordEvent):
                        chord_count += 1
        break
    return {
        "has_continuo": chord_count > 0,
        "realized_chord_count": chord_count,
        "target_part_id": target_part_id,
    }


def _method_enrich(params: dict[str, Any]) -> dict:
    """諧波豐富化單一 part 區間 — 從 source 拉回伴奏內聲部.

    params: session_id, part_id, measure_start, measure_end,
            density ("light"|"medium"|"full"), texture ("block"|"arpeggio"|
            "strum"|"octave")
    """
    op = {
        "op": "enrich",
        "part_id": params.get("part_id"),
        "measure_start": params.get("measure_start"),
        "measure_end": params.get("measure_end"),
        "density": params.get("density", "medium"),
        "texture": params.get("texture", "block"),
    }
    return _method_apply_edit_ops({**params, "ops": [op]})


def _method_simplify(params: dict[str, Any]) -> dict:
    """簡化某個聲部 — 刪音 / 拉長時值 / 移除 ornament.

    params: session_id, part_id, measure_start, measure_end,
            level ("light"|"medium"|"full")
    """
    op = {
        "op": "simplify",
        "part_id": params.get("part_id"),
        "measure_start": params.get("measure_start"),
        "measure_end": params.get("measure_end"),
        "level": params.get("level", "medium"),
    }
    return _method_apply_edit_ops({**params, "ops": [op]})


def _method_level(params: dict[str, Any]) -> dict:
    """目標難度自動調節 — 1-5 級, 自動選 enrich / simplify 達標.

    params: session_id, part_id, measure_start, measure_end,
            target_difficulty (1-5)
    """
    op = {
        "op": "level",
        "part_id": params.get("part_id"),
        "measure_start": params.get("measure_start"),
        "measure_end": params.get("measure_end"),
        "target_difficulty": params.get("target_difficulty"),
    }
    return _method_apply_edit_ops({**params, "ops": [op]})


from .omr.rpc import handle_omr_workflow

METHODS: dict[str, Callable[[dict[str, Any]], Any]] = {
    "ping": _method_ping,
    "close_session": _method_close_session,
    "parse": _method_parse,
    "to_musicxml": _method_to_musicxml,
    "score_info": _method_score_info,
    "omr_status": _method_omr_status,
    "omr_workflow": handle_omr_workflow,
    "pdf_to_musicxml": _method_pdf_to_musicxml,
    "homr_status": _method_homr_status,
    "homr_image_to_musicxml": _method_homr_image_to_musicxml,
    "amt_status": _method_amt_status,
    "audio_to_musicxml": _method_audio_to_musicxml,
    "list_style_presets": _method_list_style_presets,
    "list_available_instruments": _method_list_available_instruments,
    "arrange_custom": _method_arrange_custom,
    "list_corpus": _method_list_corpus,
    "validate": _method_validate,
    "phrases": _method_phrases,
    "tag_functions": _method_tag_functions,
    "analyze_harmony": _method_analyze_harmony,
    "analyze": _method_analyze,
    "arrange": _method_arrange,
    "refine": _method_refine,
    "transcribe": _method_transcribe,
    "list_source_parts": _method_list_source_parts,
    "suggest_transposition": _method_suggest_transposition,
    "apply_suggestion": _method_apply_suggestion,
    "preview_suggestion": _method_preview_suggestion,
    "reassign": _method_reassign,
    "list_measure_events": _method_list_measure_events,
    "edit_event": _method_edit_event,
    "apply_edit_ops": _method_apply_edit_ops,
    # 0.1.47 B1: enrich / simplify / level first-class RPC.
    # 內部仍走 apply_edit_ops 的 all-or-nothing + history snapshot 機制,
    # 但 caller 不用組裝 op dict, 可直接 named-param 呼叫. MCP / preload
    # 對齊更容易.
    "enrich": _method_enrich,
    "simplify": _method_simplify,
    "level": _method_level,
    # 0.1.48 B3: 巴洛克 continuo 狀態查詢
    "get_continuo_status": _method_get_continuo_status,
    "set_measure_articulation": _method_set_measure_articulation,
    "undo": _method_undo,
    "redo": _method_redo,
    "history_status": _method_history_status,
    "to_midi": _method_to_midi,
    "score_clock": _method_score_clock,
    "omr_review": _method_omr_review,
    "audit_playability": _method_audit_playability,
    "tessitura": _method_tessitura,
    "timeline_lanes": _method_timeline_lanes,
    "set_title": _method_set_title,
    "apply_bowing": _method_apply_bowing,
    "apply_figuration": _method_apply_figuration,
    "to_source_midi": _method_to_source_midi,
    "save_project": _method_save_project,
    "load_project": _method_load_project,
    "export_target_musicxml": _method_export_target_musicxml,
    "export_target_midi": _method_export_target_midi,
    "target_part_musicxml": _method_target_part_musicxml,
    "compute_difficulty": _method_compute_difficulty,
    "compute_quality": _method_compute_quality,
    "list_navigation": _method_list_navigation,
    "get_measure_fingering": _method_get_measure_fingering,
    "get_chord_fingering": _method_get_chord_fingering,
}


# ============================================================================
# Helpers
# ============================================================================

def _ensure_default_sections(score: Score) -> list[Section]:
    sections: list[Section] = []
    measure_count = max((len(p.measures) for p in score.parts), default=0)
    for movement in score.movements:
        if movement.sections:
            sections.extend(movement.sections)
        elif measure_count > 0:
            sections.append(Section(
                section_id=movement.movement_id,
                name=movement.title or f"Movement {movement.movement_id}",
                start_measure=1,
                end_measure=measure_count,
            ))
    if not sections and measure_count > 0:
        sections.append(Section(
            section_id=0, start_measure=1, end_measure=measure_count,
        ))
    return sections


# ============================================================================
# Main loop
# ============================================================================

def handle_request(request: dict[str, Any]) -> dict[str, Any]:
    """處理單一請求,回傳 response dict (不寫出)。"""
    req_id = request.get("id", "")
    method_name = request.get("method")
    params = request.get("params") or {}

    if not method_name:
        return {"id": req_id, "ok": False, "error": "missing 'method'"}
    method = METHODS.get(method_name)
    if method is None:
        return {
            "id": req_id, "ok": False,
            "error": f"unknown method: {method_name}",
        }

    try:
        data = method(params)
        return {"id": req_id, "ok": True, "data": data}
    except Exception as e:
        return {
            "id": req_id,
            "ok": False,
            "error": f"{type(e).__name__}: {e}",
            "traceback": traceback.format_exc(),
        }


def serve(stdin=None, stdout=None) -> None:
    """從 stdin 讀 JSON-line 請求, 寫 JSON-line 回應到 stdout。"""
    stdin = stdin or sys.stdin
    stdout = stdout or sys.stdout

    # ready 訊息
    print(json.dumps({"type": "ready", "version": SERVER_VERSION}), file=stdout, flush=True)

    import signal
    import threading
    from core.omr.process import shutdown_processes
    previous_handler = None
    if threading.current_thread() is threading.main_thread():
        def terminate(signum, frame):
            raise SystemExit(0)
        previous_handler = signal.signal(signal.SIGTERM, terminate)
    try:
        for raw_line in stdin:
            line = raw_line.strip()
            if not line:
                continue
            try:
                request = json.loads(line)
            except json.JSONDecodeError as e:
                response = {"id": "", "ok": False, "error": f"invalid JSON: {e}"}
            else:
                response = handle_request(request)

            print(json.dumps(response, ensure_ascii=False), file=stdout, flush=True)
    finally:
        shutdown_processes()
        if previous_handler is not None:
            signal.signal(signal.SIGTERM, previous_handler)


if __name__ == "__main__":
    serve()
