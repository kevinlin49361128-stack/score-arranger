"""
IR → MusicXML 直接序列化器

對應 musicxml_writer.write_musicxml_string 的快速路徑。

為何不走 music21:
  music21 的 m21ToXml 匯出器靠 Stream 逐元素走訪, 對大譜 (1000+ 小節、
  數千音符/slur) 會慢到數十秒 (per-element overhead + spanner O(E×S) 查找)。
  本模組直接把 IR 寫成 MusicXML 字串 (ElementTree), 是 O(events) 線性,
  大譜可從 ~30 秒降到 <1 秒。

涵蓋範圍 (與 ir_to_music21 對齊):
  Note / Chord / Rest、時值 (含 Tuplet 與附點)、Tie、Slur、
  Articulations、Dynamics、Time/Key signature、Clef、Tempo、
  Rehearsal mark、Barline、多聲部 (greedy voice split + backup)、Grace note。

無法安全處理的譜面 → 由 musicxml_writer 回退 music21 路徑 (見該檔)。
"""

from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from datetime import date
from fractions import Fraction
from math import lcm
from typing import Optional

from . import __version__
from .ir import (
    ChordEvent,
    Measure,
    NoteEvent,
    Pitch,
    RestEvent,
    Score,
)

# ============================================================================
# 常數表
# ============================================================================

# 音符 type 名 → 基本時值 (quarterLength)
_BASE_TYPES: list[tuple[str, Fraction]] = [
    ("breve", Fraction(8)),
    ("whole", Fraction(4)),
    ("half", Fraction(2)),
    ("quarter", Fraction(1)),
    ("eighth", Fraction(1, 2)),
    ("16th", Fraction(1, 4)),
    ("32nd", Fraction(1, 8)),
    ("64th", Fraction(1, 16)),
    ("128th", Fraction(1, 32)),
]

# (quarterLength) → (type_name, dots) — 含 0~2 附點
_DURATION_MAP: dict[Fraction, tuple[str, int]] = {}
for _name, _base in _BASE_TYPES:
    for _dots in (0, 1, 2):
        _mult = Fraction(2) - Fraction(1, 2 ** _dots)  # 0→1, 1→3/2, 2→7/4
        _DURATION_MAP[_base * _mult] = (_name, _dots)

# 大調主音 → fifths
_MAJOR_FIFTHS: dict[str, int] = {
    "C": 0, "G": 1, "D": 2, "A": 3, "E": 4, "B": 5, "F#": 6, "C#": 7,
    "F": -1, "Bb": -2, "Eb": -3, "Ab": -4, "Db": -5, "Gb": -6, "Cb": -7,
}
# 小調主音 → fifths
_MINOR_FIFTHS: dict[str, int] = {
    "A": 0, "E": 1, "B": 2, "F#": 3, "C#": 4, "G#": 5, "D#": 6, "A#": 7,
    "D": -1, "G": -2, "C": -3, "F": -4, "Bb": -5, "Eb": -6, "Ab": -7,
}

# MusicXML <dynamics> 的合法子元素
_DYNAMIC_ELEMENTS = {
    "p", "pp", "ppp", "pppp", "ppppp", "pppppp",
    "f", "ff", "fff", "ffff", "fffff", "ffffff",
    "mp", "mf", "sf", "sfp", "sfpp", "fp", "rf", "rfz",
    "sfz", "sffz", "fz", "n", "pf", "sfzp",
}

# IR articulation 名 → MusicXML <articulations> 子元素
_ARTICULATION_XML: dict[str, str] = {
    "staccato": "staccato",
    "staccatissimo": "staccatissimo",
    "tenuto": "tenuto",
    "accent": "accent",
    "marcato": "strong-accent",
    "spiccato": "spiccato",
    "breath": "breath-mark",
}

# IR Ornament.kind → MusicXML <ornaments> 子元素
# 0.1.46 A2: 補 tremolo (IR 支援但 mapping 缺漏, XML 端就沒輸出 = 嚴格說
# 算記譜瑕疵). 其他四種 ornament 已經完整 parse → propagate → emit 串通.
# 0.1.51 修: 之前 dict literal 有 tremolo 重複鍵, 雖然 Python 容忍但 lint
# 會抱怨. 整理成單一 entry.
_ORNAMENT_XML: dict[str, str] = {
    "trill": "trill-mark",
    "mordent": "mordent",
    "inverted_mordent": "inverted-mordent",
    "turn": "turn",
    "inverted_turn": "inverted-turn",
    "tremolo": "tremolo",
}

# instrument_id → clef (sign, line, octave-change)
_CLEF_TABLE: dict[str, tuple[str, int, int]] = {
    "cello": ("F", 4, 0),
    "double_bass": ("F", 4, -1),
    "bassoon": ("F", 4, 0),
    "tuba": ("F", 4, 0),
    "trombone": ("F", 4, 0),
    "viola": ("C", 3, 0),
}

# 0.1.56 G — per-measure clef 切換閾值 (見 ir_to_music21 同樣常數)
_CELLO_TENOR_AVG_MIN = 60   # C4
_CELLO_TENOR_LOW_MIN = 53   # F3
_CELLO_BASS_AVG_MAX = 53    # F3
_VIOLA_TREBLE_AVG_MIN = 67  # G4

# MusicXML clef tuples
_BASS_CLEF = ("F", 4, 0)
_TENOR_CLEF = ("C", 4, 0)
_ALTO_CLEF = ("C", 3, 0)
_TREBLE_CLEF = ("G", 2, 0)

# instrument_id → (diatonic, chromatic) for MusicXML <transpose>
# chromatic = written → sounding 的半音差 (= profile.transposition);
# diatonic  = written → sounding 的 staff-step 差 (含八度).
# 沒在表中 = 非移調樂器, 不寫 <transpose>.
#
# 為什麼不直接用 profile.transposition: profile 不帶 diatonic 拼寫資訊
# (e.g. Clarinet Bb 的 -2 半音對應大二度=diatonic -1, 而 minor third
# 的 -3 半音對應 diatonic -2 — 同半音可能是不同 diatonic). 寫死避免歧義.
_TRANSPOSE_TABLE: dict[str, tuple[int, int]] = {
    "clarinet_bb": (-1, -2),   # 大二度下行
    "trumpet_bb": (-1, -2),
    "horn_f": (-4, -7),        # 純五度下行
    "alto_sax": (-5, -9),      # 大六度下行
    "tenor_sax": (-8, -14),    # 大九度下行
    "soprano_sax": (-1, -2),
    "baritone_sax": (-12, -21),
}

# MIDI pitch class → (step, alter) — 黑鍵一律用升記號
_MIDI_PC: list[tuple[str, int]] = [
    ("C", 0), ("C", 1), ("D", 0), ("D", 1), ("E", 0), ("F", 0),
    ("F", 1), ("G", 0), ("G", 1), ("A", 0), ("A", 1), ("B", 0),
]

_SPELLING_RE = re.compile(r"^([A-Ga-g])([#b]*)(-?\d+)$")


# ============================================================================
# 主入口
# ============================================================================

def score_to_musicxml(score: Score) -> str:
    """IR Score → MusicXML (score-partwise) 字串。"""
    divisions = _compute_divisions(score)

    root = ET.Element("score-partwise", version="4.0")
    _build_header(root, score)

    # X_upper + X_lower → 合成大譜表 (一個 score-part / 兩個 staff)
    groups = _group_parts(score.parts)
    # 漸強/漸弱 (DynamicHairpin) → {part_id: {小節: [(offset, type)]}}
    hairpin_index = _index_hairpins(score)

    # part-list
    part_list = ET.SubElement(root, "part-list")
    for gi, group in enumerate(groups):
        sp = ET.SubElement(part_list, "score-part", id=f"P{gi + 1}")
        lead = group[1]  # single → 該 part; grand → upper part
        name = lead.name_display or lead.part_id
        if group[0] == "grand":
            name = name.split(" (")[0]  # 去掉 " (U.H.)" 之類 staff 後綴
        ET.SubElement(sp, "part-name").text = name

    # parts
    for gi, group in enumerate(groups):
        if group[0] == "grand":
            _build_grand_staff_part(
                root, group[1], group[2], gi, divisions, hairpin_index,
            )
        else:
            part = group[1]
            _build_part(
                root, part, gi, divisions,
                hairpin_index.get(part.part_id, {}),
            )

    xml_body = ET.tostring(root, encoding="unicode")
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        '<!DOCTYPE score-partwise PUBLIC '
        '"-//Recordare//DTD MusicXML 4.0 Partwise//EN" '
        '"http://www.musicxml.org/dtds/partwise.dtd">\n'
        + xml_body
    )


# ============================================================================
# Header / metadata
# ============================================================================

def _build_header(root: ET.Element, score: Score) -> None:
    md = score.metadata or {}
    title = md.get("title")
    if title:
        work = ET.SubElement(root, "work")
        ET.SubElement(work, "work-title").text = title

    ident = ET.SubElement(root, "identification")
    if md.get("composer"):
        ET.SubElement(
            ident, "creator", type="composer",
        ).text = md["composer"]
    if md.get("arranger"):
        ET.SubElement(
            ident, "creator", type="arranger",
        ).text = md["arranger"]
    if md.get("copyright"):
        ET.SubElement(ident, "rights").text = md["copyright"]
    encoding = ET.SubElement(ident, "encoding")
    ET.SubElement(encoding, "software").text = (
        f"Score Arranger {__version__}"
    )
    ET.SubElement(encoding, "encoding-date").text = date.today().isoformat()
    # 版本 / 版權宣告 — 讓散出去的改編譜帶有出處與授權資訊。
    misc = ET.SubElement(ident, "miscellaneous")
    ET.SubElement(
        misc, "miscellaneous-field", name="arranged-with",
    ).text = (
        f"Score Arranger {__version__} — open-source (GPL-3.0), "
        "github.com/kevinlin49361128-stack/score-arranger"
    )


# ============================================================================
# divisions — 讓所有時值/onset 都能化為整數
# ============================================================================

def _compute_divisions(score: Score) -> int:
    """divisions = 所有時值與 onset 分母的 LCM (上限保護)。"""
    denoms: set[int] = {1}
    for part in score.parts:
        for measure in part.measures:
            for voice in measure.voices.values():
                if voice.is_divisi:
                    continue
                for ev in voice.events:
                    for frac in (
                        Fraction(ev.duration), Fraction(ev.onset),
                    ):
                        denoms.add(frac.denominator)
                    tup = getattr(ev, "tuplet", None)
                    if tup is not None:
                        denoms.add(tup.normal)
    result = 1
    for d in denoms:
        result = lcm(result, d)
        if result > 100_000:  # 病態 tuplet 保護
            return 100_000
    return result


def _index_hairpins(
    score: Score,
) -> dict[str, dict[int, list[tuple[Fraction, str]]]]:
    """DynamicHairpin → {part_id: {小節: [(offset_ql, wedge_type), ...]}}。

    每條 hairpin 拆成「起點 (crescendo/diminuendo)」與「終點 (stop)」兩個標記。
    """
    index: dict[str, dict[int, list[tuple[Fraction, str]]]] = {}
    for hp in score.hairpins:
        pid = hp.part_id
        if not pid or hp.kind not in ("crescendo", "diminuendo"):
            continue
        per_measure = index.setdefault(pid, {})
        s_m, s_off = hp.start
        e_m, e_off = hp.end
        per_measure.setdefault(s_m, []).append((Fraction(s_off), hp.kind))
        per_measure.setdefault(e_m, []).append((Fraction(e_off), "stop"))
    for per_measure in index.values():
        for marks in per_measure.values():
            marks.sort(key=lambda t: t[0])
    return index


# ============================================================================
# Part / Measure
# ============================================================================

def _group_parts(parts: list) -> list[tuple]:
    """把 X_upper + X_lower 配成大譜表群組。

    回傳 list, 每項為:
      ("single", part)          — 一般單行樂器
      ("grand", upper, lower)   — 鍵盤類, 合成一個兩 staff 的 part

    part_id 慣例見 arranger.build_target_score: 兩 staff 的 player 會產生
    "<player>_upper" / "<player>_lower"。
    """
    by_id = {p.part_id: p for p in parts}
    consumed: set[str] = set()
    groups: list[tuple] = []
    for p in parts:
        if p.part_id in consumed:
            continue
        if p.part_id.endswith(("_upper", "_lower")):
            base = p.part_id.rsplit("_", 1)[0]
            upper = by_id.get(f"{base}_upper")
            lower = by_id.get(f"{base}_lower")
            if upper is not None and lower is not None:
                groups.append(("grand", upper, lower))
                consumed.add(upper.part_id)
                consumed.add(lower.part_id)
                continue
        groups.append(("single", p))
        consumed.add(p.part_id)
    return groups


def _build_part(
    root: ET.Element, part, part_index: int, divisions: int,
    wedge_measures: dict[int, list[tuple[Fraction, str]]],
) -> None:
    part_el = ET.SubElement(root, "part", id=f"P{part_index + 1}")
    clef = _CLEF_TABLE.get(part.instrument_id, ("G", 2, 0))
    # 移調樂器: 0.1.55 — 在第一小節 <attributes> 加 <transpose>, 之後音符
    # <pitch> 寫 written pitch (見 _append_pitch).
    transpose = _TRANSPOSE_TABLE.get(part.instrument_id)

    cur_time_sig: tuple[int, int] = (4, 4)
    prev_clef = clef
    for idx, measure in enumerate(part.measures):
        if measure.time_signature is not None:
            cur_time_sig = measure.time_signature
        is_first = idx == 0
        # 0.1.56 G: 從第 2 小節起為 cello / viola 算 per-measure clef.
        # 第一小節仍走 _CLEF_TABLE 預設 (instrument-level).
        clef_for_measure: Optional[tuple[str, int, int]] = clef if is_first else None
        if not is_first:
            decided = _decide_clef_for_measure(
                part.instrument_id, measure, prev_clef,
            )
            if decided is not None and decided != prev_clef:
                clef_for_measure = decided
        _build_measure(
            part_el, measure, divisions, cur_time_sig,
            clef_for_measure, is_first,
            wedge_measures.get(measure.number, []),
            transpose=transpose if is_first else None,
        )
        if clef_for_measure is not None:
            prev_clef = clef_for_measure


# ============================================================================
# 0.1.56 G — per-measure clef 判斷 (cello tenor / viola treble)
# ============================================================================
# 與 ir_to_music21 平行實作: 兩條序列化路徑都要支援, 否則高把位段
# (Bach Suite 5/6 等) 在主路徑寫出來時還是滿是下加線.

def _measure_sounding_midis(measure: Measure) -> list[int]:
    """取 measure 內所有 NoteEvent/ChordEvent 的 sounding midi 數值."""
    midis: list[int] = []
    for voice in measure.voices.values():
        if voice.is_divisi:
            continue
        for ev in voice.events:
            if isinstance(ev, NoteEvent):
                midis.append(ev.pitch.midi_number)
            elif isinstance(ev, ChordEvent):
                midis.extend(p.midi_number for p in ev.pitches)
    return midis


def _decide_clef_for_measure(
    instrument_id: str, measure: Measure,
    prev_clef: tuple[str, int, int],
) -> Optional[tuple[str, int, int]]:
    """為 cello / viola 算本小節該用的 MusicXML clef tuple.

    回 None = 此樂器不參與動態切換 (e.g. violin).
    回值與 prev_clef 比較; 上層僅在不同時寫入 <clef>.
    """
    from .instruments import normalize_instrument_id
    canonical = normalize_instrument_id(instrument_id)
    if canonical == "cello":
        return _decide_cello_clef(measure, prev_clef)
    if canonical == "viola":
        return _decide_viola_clef(measure, prev_clef)
    return None


def _decide_cello_clef(
    measure: Measure, prev_clef: tuple[str, int, int],
) -> tuple[str, int, int]:
    midis = _measure_sounding_midis(measure)
    if not midis:
        return prev_clef
    avg = sum(midis) / len(midis)
    lo = min(midis)
    if avg >= _CELLO_TENOR_AVG_MIN and lo >= _CELLO_TENOR_LOW_MIN:
        return _TENOR_CLEF
    if avg < _CELLO_BASS_AVG_MAX:
        return _BASS_CLEF
    return prev_clef


def _decide_viola_clef(
    measure: Measure, prev_clef: tuple[str, int, int],
) -> tuple[str, int, int]:
    midis = _measure_sounding_midis(measure)
    if not midis:
        return prev_clef
    avg = sum(midis) / len(midis)
    if avg >= _VIOLA_TREBLE_AVG_MIN:
        return _TREBLE_CLEF
    if avg < _VIOLA_TREBLE_AVG_MIN - 7:
        return _ALTO_CLEF
    return prev_clef


def _build_measure(
    part_el: ET.Element,
    measure: Measure,
    divisions: int,
    time_sig: tuple[int, int],
    clef: Optional[tuple[str, int, int]],
    is_first: bool,
    wedges: list[tuple[Fraction, str]],
    transpose: Optional[tuple[int, int]] = None,
) -> None:
    # 0.1.45: 不完全小節 (pickup / anacrusis) 必須標 implicit="yes",
    # 否則 OSMD 視為完整小節, 後續 measure 編號全部對不上 source.
    attrs: dict[str, str] = {"number": str(measure.number)}
    if measure.is_pickup:
        attrs["implicit"] = "yes"
    m_el = ET.SubElement(part_el, "measure", attrs)

    # <attributes> — 第一小節, 或拍號/調號變更, 或 clef 切換時
    need_attr = is_first or (
        measure.time_signature is not None
        or measure.key_signature is not None
        or clef is not None
    )
    if need_attr:
        attr = ET.Element("attributes")
        if is_first:
            ET.SubElement(attr, "divisions").text = str(divisions)
        if measure.key_signature is not None or is_first:
            fifths, mode = _key_to_fifths(measure.key_signature)
            key_el = ET.SubElement(attr, "key")
            ET.SubElement(key_el, "fifths").text = str(fifths)
            if mode:
                ET.SubElement(key_el, "mode").text = mode
        if measure.time_signature is not None or is_first:
            time_el = ET.SubElement(attr, "time")
            ET.SubElement(time_el, "beats").text = str(time_sig[0])
            ET.SubElement(time_el, "beat-type").text = str(time_sig[1])
        if clef is not None:
            sign, line, oct_change = clef
            clef_el = ET.SubElement(attr, "clef")
            ET.SubElement(clef_el, "sign").text = sign
            ET.SubElement(clef_el, "line").text = str(line)
            if oct_change:
                ET.SubElement(
                    clef_el, "clef-octave-change",
                ).text = str(oct_change)
        if transpose is not None:
            _append_transpose(attr, transpose)
        if len(attr):
            m_el.append(attr)

    # 速度 / 排練記號 (measure 起點)
    if measure.tempo_bpm is not None or measure.tempo_text is not None:
        _append_tempo(m_el, measure)
    if measure.rehearsal_mark is not None:
        _append_rehearsal(m_el, measure.rehearsal_mark)

    # 漸強/漸弱記號 (wedge) — 以 <offset> 標出在小節內的位置
    for (offset_ql, wtype) in wedges:
        _append_wedge(m_el, wtype, offset_ql, divisions)

    # 收集事件 → greedy 切成不重疊的 MusicXML 聲部
    events = _collect_events(measure)
    measure_ql = Fraction(time_sig[0] * 4, time_sig[1])
    voices = _split_voices(events)

    if not voices:
        # 空小節 → 整小節休止
        _append_full_measure_rest(m_el, divisions, measure_ql)
    else:
        for vi, vevents in enumerate(voices):
            if vi > 0:
                # 退回小節開頭, 換下一聲部
                _append_backup(m_el, divisions, measure_ql)
            _emit_voice(
                m_el, vevents, vi + 1, divisions, measure_ql,
                time_sig=time_sig,
            )

    # 條線
    _append_barlines(m_el, measure)


# ============================================================================
# 大譜表 (鍵盤類: 一個 part / 兩個 staff)
# ============================================================================

def _build_grand_staff_part(
    root: ET.Element, upper, lower, part_index: int, divisions: int,
    hairpin_index: dict,
) -> None:
    """upper + lower 兩個 IR part → 一個兩 staff 的 MusicXML part。"""
    part_el = ET.SubElement(root, "part", id=f"P{part_index + 1}")
    upper_wedges = hairpin_index.get(upper.part_id, {})
    lower_wedges = hairpin_index.get(lower.part_id, {})
    cur_ts: tuple[int, int] = (4, 4)
    n = max(len(upper.measures), len(lower.measures))
    for i in range(n):
        um = upper.measures[i] if i < len(upper.measures) else None
        lm = lower.measures[i] if i < len(lower.measures) else None
        ref = um if um is not None else lm
        if ref is None:
            continue
        if ref.time_signature is not None:
            cur_ts = ref.time_signature
        _build_grand_staff_measure(
            part_el, um, lm, divisions, cur_ts, i == 0,
            upper_wedges, lower_wedges,
        )


def _build_grand_staff_measure(
    part_el: ET.Element, um, lm, divisions: int,
    time_sig: tuple[int, int], is_first: bool,
    upper_wedges: dict, lower_wedges: dict,
) -> None:
    ref = um if um is not None else lm
    # 0.1.45: grand-staff 也要傳 implicit (鋼琴譜常有 pickup)
    gs_attrs: dict[str, str] = {"number": str(ref.number)}
    if getattr(ref, "is_pickup", False):
        gs_attrs["implicit"] = "yes"
    m_el = ET.SubElement(part_el, "measure", gs_attrs)
    measure_ql = Fraction(time_sig[0] * 4, time_sig[1])

    need_attr = is_first or (
        ref.time_signature is not None or ref.key_signature is not None
    )
    if need_attr:
        attr = ET.Element("attributes")
        if is_first:
            ET.SubElement(attr, "divisions").text = str(divisions)
        if ref.key_signature is not None or is_first:
            fifths, mode = _key_to_fifths(ref.key_signature)
            key_el = ET.SubElement(attr, "key")
            ET.SubElement(key_el, "fifths").text = str(fifths)
            if mode:
                ET.SubElement(key_el, "mode").text = mode
        if ref.time_signature is not None or is_first:
            time_el = ET.SubElement(attr, "time")
            ET.SubElement(time_el, "beats").text = str(time_sig[0])
            ET.SubElement(time_el, "beat-type").text = str(time_sig[1])
        if is_first:
            ET.SubElement(attr, "staves").text = "2"
            for staff_n, sign, line in ((1, "G", 2), (2, "F", 4)):
                clef_el = ET.SubElement(attr, "clef", number=str(staff_n))
                ET.SubElement(clef_el, "sign").text = sign
                ET.SubElement(clef_el, "line").text = str(line)
        if len(attr):
            m_el.append(attr)

    if ref.tempo_bpm is not None or ref.tempo_text is not None:
        _append_tempo(m_el, ref)
    if ref.rehearsal_mark is not None:
        _append_rehearsal(m_el, ref.rehearsal_mark)

    # staff 1 (upper) → backup → staff 2 (lower); voice 編號錯開避免歧義
    _emit_staff_into_measure(
        m_el, um, 1, divisions, measure_ql,
        upper_wedges.get(ref.number, []), voice_base=1,
        time_sig=time_sig,
    )
    _append_backup(m_el, divisions, measure_ql)
    _emit_staff_into_measure(
        m_el, lm, 2, divisions, measure_ql,
        lower_wedges.get(ref.number, []), voice_base=5,
        time_sig=time_sig,
    )

    _append_barlines(m_el, ref)


def _emit_staff_into_measure(
    m_el: ET.Element, measure, staff: int, divisions: int,
    measure_ql: Fraction, wedges: list, voice_base: int,
    time_sig: Optional[tuple[int, int]] = None,
) -> None:
    """把單一 staff 的內容 (含 wedge) 寫進已建立的 <measure>。"""
    for (offset_ql, wtype) in wedges:
        _append_wedge(m_el, wtype, offset_ql, divisions, staff=staff)
    if measure is None:
        _append_full_measure_rest(
            m_el, divisions, measure_ql, voice_num=voice_base, staff=staff,
        )
        return
    voices = _split_voices(_collect_events(measure))
    if not voices:
        _append_full_measure_rest(
            m_el, divisions, measure_ql, voice_num=voice_base, staff=staff,
        )
        return
    for vi, vevents in enumerate(voices):
        if vi > 0:
            _append_backup(m_el, divisions, measure_ql)
        _emit_voice(
            m_el, vevents, voice_base + vi, divisions, measure_ql,
            staff=staff, time_sig=time_sig,
        )


# ============================================================================
# 事件收集 + 聲部切割
# ============================================================================

def _collect_events(measure: Measure) -> list:
    """把小節內所有聲部的事件併成一串, 依 onset 排序。

    0.1.59: divisi (弦樂分部 div. a2) 之前被整個 `continue` 跳過 → 兩條
    sub-voice 的音全部消失 (記譜失真). 改成把 divisi_branches 的事件也收
    進來, 由下游 _split_voices (greedy interval partition) 自動分到不同
    MusicXML voice — 同時發聲的兩條線會落在不同 voice, 符合 divisi 記譜.
    """
    out: list = []
    for voice in measure.voices.values():
        if voice.is_divisi:
            for branch in (voice.divisi_branches or []):
                out.extend(branch.events)
            continue
        out.extend(voice.events)
    out.sort(key=lambda e: (Fraction(e.onset), Fraction(e.duration)))
    return out


def _split_voices(events: list) -> list[list]:
    """Greedy interval partition: 把重疊事件分到不同 MusicXML 聲部。"""
    voices: list[list] = []
    ends: list[Fraction] = []
    for ev in events:
        onset = Fraction(ev.onset)
        placed = False
        for i, end in enumerate(ends):
            if onset >= end:
                voices[i].append(ev)
                ends[i] = onset + Fraction(ev.duration)
                placed = True
                break
        if not placed:
            voices.append([ev])
            ends.append(onset + Fraction(ev.duration))
    return voices


# ============================================================================
# 單一聲部輸出
# ============================================================================

def _emit_voice(
    m_el: ET.Element,
    events: list,
    voice_num: int,
    divisions: int,
    measure_ql: Fraction,
    staff: Optional[int] = None,
    time_sig: Optional[tuple[int, int]] = None,
) -> None:
    cursor = Fraction(0)
    prev_dynamic: Optional[str] = None
    # tuplet bracket: bracket_id → (first_event, last_event)
    open_slurs: dict[int, int] = {}  # slur_group → slur number
    slur_first, slur_last = _slur_bounds(events)
    tup_first, tup_last = _tuplet_bounds(events)
    # 0.1.34: 自動 beam — 連續 8th/16th 同拍內加 <beam>begin/continue/end</beam>
    beams = _compute_beams(events, time_sig)

    for idx, ev in enumerate(events):
        onset = Fraction(ev.onset)
        # onset 之前的空隙 → 補休止
        if onset > cursor:
            _append_rest(
                m_el, onset - cursor, voice_num, divisions, staff=staff,
            )
            cursor = onset

        if isinstance(ev, RestEvent):
            _append_rest(
                m_el, Fraction(ev.duration), voice_num, divisions,
                fermata=ev.fermata, staff=staff,
            )
        else:
            dyn = getattr(ev, "dynamic", None)
            if dyn and dyn != prev_dynamic:
                _append_dynamic(m_el, dyn)
                prev_dynamic = dyn
            _append_note_event(
                m_el, ev, idx, voice_num, divisions,
                open_slurs, slur_first, slur_last,
                tup_first, tup_last, staff=staff,
                beams=beams.get(idx),
            )
        cursor += Fraction(ev.duration)

    # 聲部尾端若不足整小節 → 補休止 (讓 backup 對齊)
    if cursor < measure_ql:
        _append_rest(
            m_el, measure_ql - cursor, voice_num, divisions, staff=staff,
        )


def _slur_bounds(events: list) -> tuple[dict[int, int], dict[int, int]]:
    """slur_group → 首/末事件 index。"""
    first: dict[int, int] = {}
    last: dict[int, int] = {}
    for i, ev in enumerate(events):
        sg = getattr(ev, "slur_group", None)
        if sg is None:
            continue
        if sg not in first:
            first[sg] = i
        last[sg] = i
    return first, last


def _tuplet_bounds(events: list) -> tuple[dict[int, int], dict[int, int]]:
    """tuplet bracket_id → 首/末事件 index。"""
    first: dict[int, int] = {}
    last: dict[int, int] = {}
    for i, ev in enumerate(events):
        tup = getattr(ev, "tuplet", None)
        if tup is None:
            continue
        bid = tup.bracket_id
        if bid not in first:
            first[bid] = i
        last[bid] = i
    return first, last


# ============================================================================
# 自動 beam (連桿) — 0.1.34
# ============================================================================
# 為什麼需要: OSMD 看到一串 8th 音符若沒 <beam> 標記, 會渲染成個別的旗
# (♪♪♪♪), 視覺凌亂. 樂譜慣例是把同一拍內的連續 8th/16th 用一條橫線 (beam)
# 連起來成 ♫♫. 我們直接用 IR 序列 + 拍號 算出每事件的 beam 標記,
# 寫進 MusicXML, OSMD 就會 render 出正確的橫桿.

# 每種 note type 對應幾條 beam 線 — 例 eighth=1, 16th=2, 32nd=3.
_BEAM_LEVELS: dict[str, int] = {
    "eighth": 1,
    "16th": 2,
    "32nd": 3,
    "64th": 4,
}


def _beat_unit(time_sig: Optional[tuple[int, int]]) -> Fraction:
    """從拍號決定 beam-grouping 的拍子單位 (以四分音符 = 1 計).

    - 簡單拍 (2/4, 3/4, 4/4): beat = 1 quarter
    - 複合拍 (6/8, 9/8, 12/8): beat = 3 eighth = 1.5 quarter
    - 半拍系 (2/2, 4/2): beat = 1 half = 2 quarter
    - 3/8 視同 1 拍 (= 1.5 quarter)
    - 其他: 退回 1 quarter
    """
    if time_sig is None:
        return Fraction(1)
    num, denom = time_sig
    # 6/8, 9/8, 12/8: 複合拍, beat = dotted quarter
    if denom == 8 and num in (6, 9, 12):
        return Fraction(3, 2)
    if denom == 8 and num == 3:
        return Fraction(3, 2)
    if denom == 2:
        return Fraction(2)
    return Fraction(1)


def _compute_beams(
    events: list,
    time_sig: Optional[tuple[int, int]],
) -> dict[int, list[tuple[int, str]]]:
    """回傳 event_idx → [(beam_number, beam_type)] map.

    beam_type ∈ {"begin", "continue", "end"}.
    遇到 rest / 比 8th 長的音 / 跨拍邊界 → 切斷 beam group.
    """
    if not events:
        return {}
    beat = _beat_unit(time_sig)

    # Step 1: 取每事件的 (beam_count, type_name, beat_idx)
    info: list[tuple[int, Optional[str], int]] = []
    for ev in events:
        if isinstance(ev, RestEvent):
            info.append((0, None, -1))
            continue
        type_name, _ = _note_type(
            Fraction(ev.duration), getattr(ev, "tuplet", None),
        )
        count = _BEAM_LEVELS.get(type_name or "", 0)
        # beat_idx: 用 onset 落在哪一拍, 拍邊界把 group 切開
        beat_idx = int(Fraction(ev.onset) / beat) if count > 0 else -1
        info.append((count, type_name, beat_idx))

    # Step 2: 切 group — 連續 beamable + 同拍 + 同 staff (隱含, 因為 events
    # 來自同 voice). Tuplet 內部也照規則組 — tuplet 本來就該 beam.
    groups: list[list[int]] = []
    current: list[int] = []
    current_beat = -1
    for i, (count, _, beat_idx) in enumerate(info):
        if count == 0:
            if len(current) >= 2:
                groups.append(current)
            current = []
            current_beat = -1
            continue
        if beat_idx != current_beat:
            if len(current) >= 2:
                groups.append(current)
            current = [i]
            current_beat = beat_idx
        else:
            current.append(i)
    if len(current) >= 2:
        groups.append(current)

    # Step 3: 為每 group 算 beam tags
    result: dict[int, list[tuple[int, str]]] = {}
    for group in groups:
        n = len(group)
        # 每個 level 1..max_beam_count 算各自 begin/continue/end
        max_lvl = max(info[i][0] for i in group)
        for pos, ev_idx in enumerate(group):
            ev_count = info[ev_idx][0]
            tags: list[tuple[int, str]] = []
            for lvl in range(1, ev_count + 1):
                # 此 level 在這個位置是否「連通」到左右? 用相鄰事件的 beam_count 判斷
                left_has = (
                    pos > 0
                    and info[group[pos - 1]][0] >= lvl
                )
                right_has = (
                    pos < n - 1
                    and info[group[pos + 1]][0] >= lvl
                )
                if lvl == 1:
                    # Level 1 (8th beam): 必須涵蓋整個 group (8th 是 group 必要條件)
                    if pos == 0:
                        tags.append((1, "begin"))
                    elif pos == n - 1:
                        tags.append((1, "end"))
                    else:
                        tags.append((1, "continue"))
                else:
                    # Level 2+ (16th 以下次級 beam): 只在相鄰也有同 level 時連
                    if left_has and right_has:
                        tags.append((lvl, "continue"))
                    elif right_has and not left_has:
                        tags.append((lvl, "begin"))
                    elif left_has and not right_has:
                        tags.append((lvl, "end"))
                    # 孤立 16th (兩邊都是 8th) — 跳過, MusicXML reader (OSMD)
                    # 自動補 secondary flag. 完美做法是 "forward hook" /
                    # "backward hook", 留下一輪.
            _ = max_lvl  # silence unused
            if tags:
                result[ev_idx] = tags
    return result


# ============================================================================
# <note> 系列
# ============================================================================

def _append_note_event(
    m_el: ET.Element,
    ev,
    idx: int,
    voice_num: int,
    divisions: int,
    open_slurs: dict[int, int],
    slur_first: dict[int, int],
    slur_last: dict[int, int],
    tup_first: dict[int, int],
    tup_last: dict[int, int],
    staff: Optional[int] = None,
    beams: Optional[list[tuple[int, str]]] = None,
) -> None:
    pitches = (
        ev.pitches if isinstance(ev, ChordEvent) else [ev.pitch]
    )
    dur_units = _dur_units(ev.duration, divisions)
    type_name, dots = _note_type(ev.duration, getattr(ev, "tuplet", None))

    # grace notes (主音前)
    for grace in getattr(ev, "grace_before", []) or []:
        _append_grace(m_el, grace, voice_num, staff=staff)

    for ci, pitch in enumerate(pitches):
        note = ET.SubElement(m_el, "note")
        if ci > 0:
            ET.SubElement(note, "chord")
        _append_pitch(note, pitch)
        ET.SubElement(note, "duration").text = str(dur_units)
        # tie (發聲) — 只在第一個 pitch 之後皆同
        if ev.is_tied_from:
            ET.SubElement(note, "tie", type="stop")
        if ev.is_tied_to:
            ET.SubElement(note, "tie", type="start")
        ET.SubElement(note, "voice").text = str(voice_num)
        if type_name:
            ET.SubElement(note, "type").text = type_name
        for _ in range(dots):
            ET.SubElement(note, "dot")
        tup = getattr(ev, "tuplet", None)
        if tup is not None:
            tm = ET.SubElement(note, "time-modification")
            ET.SubElement(tm, "actual-notes").text = str(tup.actual)
            ET.SubElement(tm, "normal-notes").text = str(tup.normal)
        if staff is not None:
            ET.SubElement(note, "staff").text = str(staff)
        # <beam> — 只掛在和弦的第一個音 (chord 內所有音共用主音的 beam);
        # MusicXML 規定 beam 位置介於 staff 與 notations 之間.
        if ci == 0 and beams:
            for beam_num, beam_type in beams:
                ET.SubElement(
                    note, "beam", number=str(beam_num),
                ).text = beam_type
        # notations 只掛在和弦的第一個音
        if ci == 0:
            _append_notations(
                note, ev, idx, open_slurs,
                slur_first, slur_last, tup_first, tup_last,
            )
        # 歌詞
        lyric = getattr(ev, "lyric", None)
        if lyric and ci == 0:
            ly = ET.SubElement(note, "lyric")
            ET.SubElement(ly, "text").text = lyric


def _append_notations(
    note: ET.Element,
    ev,
    idx: int,
    open_slurs: dict[int, int],
    slur_first: dict[int, int],
    slur_last: dict[int, int],
    tup_first: dict[int, int],
    tup_last: dict[int, int],
) -> None:
    notations = ET.Element("notations")

    # tied (記號)
    if ev.is_tied_from:
        ET.SubElement(notations, "tied", type="stop")
    if ev.is_tied_to:
        ET.SubElement(notations, "tied", type="start")

    # slur
    sg = getattr(ev, "slur_group", None)
    if sg is not None:
        if slur_first.get(sg) == idx and slur_last.get(sg) != idx:
            num = _alloc_slur(open_slurs)
            open_slurs[sg] = num
            ET.SubElement(
                notations, "slur", type="start", number=str(num),
            )
        elif slur_last.get(sg) == idx and slur_first.get(sg) != idx:
            num = open_slurs.pop(sg, 1)
            ET.SubElement(
                notations, "slur", type="stop", number=str(num),
            )

    # tuplet 括號
    tup = getattr(ev, "tuplet", None)
    if tup is not None:
        bid = tup.bracket_id
        if tup_first.get(bid) == idx:
            ET.SubElement(notations, "tuplet", type="start")
        elif tup_last.get(bid) == idx:
            ET.SubElement(notations, "tuplet", type="stop")

    # ornaments (trill / mordent / turn ...)
    ornament = getattr(ev, "ornament", None)
    if ornament is not None:
        orn_tag = _ORNAMENT_XML.get(ornament.kind)
        if orn_tag is not None:
            orn_el = ET.SubElement(notations, "ornaments")
            ET.SubElement(orn_el, orn_tag)

    # articulations / fermata
    arts = list(getattr(ev, "articulations", []) or [])
    art_xml = [
        _ARTICULATION_XML[a] for a in arts if a in _ARTICULATION_XML
    ]
    if art_xml:
        art_el = ET.SubElement(notations, "articulations")
        for tag in art_xml:
            ET.SubElement(art_el, tag)
    if "fermata" in arts:
        ET.SubElement(notations, "fermata")

    # 0.1.54 C: <technical> — viterbi 算出的指法 / 弦號 / 把位 / 弓法
    # IR 端在 TechniqueAnnotation 裡 (string_index 1-based; bow_direction up/down)
    tech = getattr(ev, "technique", None)
    if tech is not None and (
        tech.fingering is not None
        or tech.string_index is not None
        or tech.bow_direction in ("up", "down")
    ):
        tech_el = ET.SubElement(notations, "technical")
        if tech.fingering is not None:
            ET.SubElement(tech_el, "fingering").text = str(tech.fingering)
        if tech.string_index is not None:
            ET.SubElement(tech_el, "string").text = str(tech.string_index)
        if tech.bow_direction == "up":
            ET.SubElement(tech_el, "up-bow")
        elif tech.bow_direction == "down":
            ET.SubElement(tech_el, "down-bow")

    if len(notations):
        note.append(notations)


def _alloc_slur(open_slurs: dict[int, int]) -> int:
    """配一個目前沒被佔用的 slur number (1-6 循環)。"""
    used = set(open_slurs.values())
    for n in range(1, 7):
        if n not in used:
            return n
    return 1


def _append_pitch(note: ET.Element, pitch: Pitch) -> None:
    step, alter, octave = _pitch_parts(pitch)
    p_el = ET.SubElement(note, "pitch")
    ET.SubElement(p_el, "step").text = step
    if alter:
        ET.SubElement(p_el, "alter").text = str(alter)
    ET.SubElement(p_el, "octave").text = str(octave)


def _append_transpose(
    attr: ET.Element, transpose: tuple[int, int],
) -> None:
    """在 <attributes> 內加 <transpose> 元素 (移調樂器).

    MusicXML 規格: <transpose> 直屬 <attributes>. <chromatic> 是
    written → sounding 的半音差 (e.g. clarinet Bb: -2); <diatonic> 是
    staff-step 差含八度 (clarinet Bb: -1, 大二度下行).
    """
    diatonic, chromatic = transpose
    tr_el = ET.SubElement(attr, "transpose")
    ET.SubElement(tr_el, "diatonic").text = str(diatonic)
    ET.SubElement(tr_el, "chromatic").text = str(chromatic)


def _append_grace(
    m_el: ET.Element, grace, voice_num: int, staff: Optional[int] = None,
) -> None:
    note = ET.SubElement(m_el, "note")
    ET.SubElement(note, "grace")
    _append_pitch(note, grace.pitch)
    ET.SubElement(note, "voice").text = str(voice_num)
    ET.SubElement(note, "type").text = "eighth"
    if staff is not None:
        ET.SubElement(note, "staff").text = str(staff)


def _append_rest(
    m_el: ET.Element,
    ql: Fraction,
    voice_num: int,
    divisions: int,
    fermata: bool = False,
    staff: Optional[int] = None,
) -> None:
    note = ET.SubElement(m_el, "note")
    ET.SubElement(note, "rest")
    ET.SubElement(note, "duration").text = str(_dur_units(ql, divisions))
    ET.SubElement(note, "voice").text = str(voice_num)
    type_name, dots = _note_type(ql, None)
    if type_name:
        ET.SubElement(note, "type").text = type_name
        for _ in range(dots):
            ET.SubElement(note, "dot")
    if staff is not None:
        ET.SubElement(note, "staff").text = str(staff)
    if fermata:
        notations = ET.SubElement(note, "notations")
        ET.SubElement(notations, "fermata")


def _append_full_measure_rest(
    m_el: ET.Element, divisions: int, measure_ql: Fraction,
    voice_num: int = 1, staff: Optional[int] = None,
) -> None:
    note = ET.SubElement(m_el, "note")
    ET.SubElement(note, "rest", measure="yes")
    ET.SubElement(note, "duration").text = str(
        _dur_units(measure_ql, divisions),
    )
    ET.SubElement(note, "voice").text = str(voice_num)
    if staff is not None:
        ET.SubElement(note, "staff").text = str(staff)


def _append_backup(
    m_el: ET.Element, divisions: int, ql: Fraction,
) -> None:
    backup = ET.SubElement(m_el, "backup")
    ET.SubElement(backup, "duration").text = str(_dur_units(ql, divisions))


# ============================================================================
# Direction (dynamics / tempo / rehearsal)
# ============================================================================

def _append_dynamic(m_el: ET.Element, dyn: str) -> None:
    direction = ET.SubElement(m_el, "direction", placement="below")
    dtype = ET.SubElement(direction, "direction-type")
    dyn_el = ET.SubElement(dtype, "dynamics")
    if dyn in _DYNAMIC_ELEMENTS:
        ET.SubElement(dyn_el, dyn)
    else:
        ET.SubElement(dyn_el, "other-dynamics").text = dyn


def _append_tempo(m_el: ET.Element, measure: Measure) -> None:
    direction = ET.SubElement(m_el, "direction", placement="above")
    dtype = ET.SubElement(direction, "direction-type")
    if measure.tempo_text:
        ET.SubElement(dtype, "words").text = measure.tempo_text
    if measure.tempo_bpm is not None:
        ET.SubElement(
            direction, "sound", tempo=str(round(measure.tempo_bpm, 2)),
        )


def _append_rehearsal(m_el: ET.Element, mark: str) -> None:
    direction = ET.SubElement(m_el, "direction", placement="above")
    dtype = ET.SubElement(direction, "direction-type")
    ET.SubElement(dtype, "rehearsal").text = mark


def _append_wedge(
    m_el: ET.Element, wtype: str, offset_ql: Fraction, divisions: int,
    staff: Optional[int] = None,
) -> None:
    """漸強/漸弱記號 — <direction> 內含 <wedge>, 以 <offset> 定位。"""
    direction = ET.SubElement(m_el, "direction", placement="below")
    dtype = ET.SubElement(direction, "direction-type")
    ET.SubElement(dtype, "wedge", type=wtype, number="1")
    off = int(Fraction(offset_ql) * divisions)
    if off:
        ET.SubElement(direction, "offset").text = str(off)
    if staff is not None:
        ET.SubElement(direction, "staff").text = str(staff)


def _append_barlines(m_el: ET.Element, measure: Measure) -> None:
    left = measure.barline_left
    right = measure.barline_right
    if left == "repeat_start":
        bl = ET.SubElement(m_el, "barline", location="left")
        ET.SubElement(bl, "bar-style").text = "heavy-light"
        ET.SubElement(bl, "repeat", direction="forward")
    if right in ("double", "final", "repeat_end"):
        bl = ET.SubElement(m_el, "barline", location="right")
        style = {
            "double": "light-light",
            "final": "light-heavy",
            "repeat_end": "light-heavy",
        }[right]
        ET.SubElement(bl, "bar-style").text = style
        if right == "repeat_end":
            ET.SubElement(bl, "repeat", direction="backward", times=str(measure.repeat_times))


# ============================================================================
# 小工具
# ============================================================================

def _dur_units(ql, divisions: int) -> int:
    """quarterLength → MusicXML <duration> 整數單位。"""
    frac = Fraction(ql) * divisions
    return max(1, round(frac))


def _note_type(
    ql, tuplet,
) -> tuple[str, int]:
    """時值 → (type 名, 附點數)。tuplet 時換算回視覺時值。"""
    display = Fraction(ql)
    if tuplet is not None and tuplet.actual > 0:
        display = display * tuplet.actual / tuplet.normal
    hit = _DURATION_MAP.get(display)
    if hit is not None:
        return hit
    # 不是標準時值 → 取最接近的 (timing 仍由 <duration> 保證精準)
    best_name, best_dots, best_diff = "", 0, None
    for key_ql, (name, dots) in _DURATION_MAP.items():
        diff = abs(key_ql - display)
        if best_diff is None or diff < best_diff:
            best_diff, best_name, best_dots = diff, name, dots
    return best_name, best_dots


def _pitch_parts(pitch: Pitch) -> tuple[str, int, int]:
    """Pitch → (step, alter, octave)。

    0.1.55 移調樂器: 若 Pitch 有 written_spelling/written_midi, 優先用 written
    (MusicXML <pitch> 對移調樂器存 written, 配合 <transpose> 元素玩家拿到的
    譜上音與實音一致). 否則退回 sounding spelling/midi.
    """
    spelling = (
        pitch.written_spelling
        if pitch.written_spelling is not None
        else (pitch.spelling or "")
    ).strip()
    m = _SPELLING_RE.match(spelling)
    if m:
        step = m.group(1).upper()
        accs = m.group(2)
        octave = int(m.group(3))
        alter = accs.count("#") - accs.count("b")
        return step, alter, octave
    # fallback: 從 midi_number 推 (移調樂器優先 written_midi)
    midi = (
        pitch.written_midi
        if pitch.written_midi is not None
        else pitch.midi_number
    )
    step, alter = _MIDI_PC[midi % 12]
    octave = midi // 12 - 1
    return step, alter, octave


def _key_to_fifths(name: Optional[str]) -> tuple[int, Optional[str]]:
    """'D major' / 'F# minor' → (fifths, mode)。預設 C major。"""
    if not name or " " not in name:
        return 0, "major"
    tonic, _, mode = name.partition(" ")
    mode = mode.strip().lower()
    tonic = tonic.strip()
    if mode == "minor":
        return _MINOR_FIFTHS.get(tonic, 0), "minor"
    if mode == "major":
        return _MAJOR_FIFTHS.get(tonic, 0), "major"
    # 其他調式: 用大調表近似, 不輸出 mode
    return _MAJOR_FIFTHS.get(tonic, 0), None
