"""Bounded, read-only MusicXML compiler for the isolated shadow prototype.

Only explicitly chosen, single-staff/single-voice parts and finite simple repeats
are accepted. Chords are retained; unsupported notation fails closed rather than
silently changing the score. No renderer, network, microphone or audio output.
"""
from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, replace
from fractions import Fraction
import hashlib
import io
import json
import math
from pathlib import Path, PurePosixPath
import re
from typing import Any, Literal, NoReturn
import xml.etree.ElementTree as ET
from zipfile import BadZipFile, ZipFile


MAX_SOURCE_BYTES = 16 * 1024 * 1024
MAX_XML_BYTES = 8 * 1024 * 1024
MAX_MEASURES = 4096
MAX_VISITS = 16384
MAX_NOTES = 100000
MAX_COMPILED_EVENTS = 250000


class CompileError(ValueError):
    def __init__(self, code: str, message: str) -> None:
        self.code = code
        self.message = message
        super().__init__(f"{code}: {message}")


def _fail(code: str, message: str) -> NoReturn:
    raise CompileError(code, message)


def _fraction(value: str | None, name: str, *, positive: bool = False) -> Fraction:
    try:
        result = Fraction(value or "")
    except (ValueError, ZeroDivisionError):
        _fail("invalid_score", f"{name} 必須是有限的有理數。")
    if result.denominator > 10**9 or abs(result.numerator) > 10**12:
        _fail("invalid_score", f"{name} 超出可支援範圍。")
    if positive and result <= 0:
        _fail("invalid_score", f"{name} 必須大於零。")
    return result


def _quarter(value: Fraction) -> dict[str, str]:
    return {"numerator": str(value.numerator), "denominator": str(value.denominator)}


@dataclass(frozen=True)
class CompiledEvent:
    event_id: str
    source_note_ids: tuple[str, ...]
    occurrence_id: str
    part_id: str
    staff_id: str
    voice_id: str
    measure_ordinal: int
    measure_label: str
    notated_quarter: Fraction
    traversal_quarter: Fraction
    duration_quarter: Fraction
    pitches: tuple[int, ...]
    kind: Literal["attack", "rest", "fermata"]
    ornaments: tuple[str, ...] = ()

    def to_dict(self) -> dict[str, Any]:
        return {
            **self.__dict__, "source_note_ids": list(self.source_note_ids),
            "pitches": list(self.pitches), "ornaments": list(self.ornaments),
            "notated_quarter": _quarter(self.notated_quarter),
            "traversal_quarter": _quarter(self.traversal_quarter),
            "duration_quarter": _quarter(self.duration_quarter),
        }


@dataclass(frozen=True)
class CompiledScore:
    source_sha256: str
    route_hash: str
    quarter_bpm: float
    violin_events: tuple[CompiledEvent, ...]
    viola_events: tuple[CompiledEvent, ...]
    duration_quarter: Fraction
    route_verified: bool
    reference_only: bool
    route: tuple[int, ...]
    source_map: dict[str, dict[str, Any]]
    violin_part: str
    viola_part: str | None
    issues: tuple[str, ...]

    def to_dict(self) -> dict[str, Any]:
        return {
            "schema_version": 1, "source_sha256": self.source_sha256,
            "route_hash": self.route_hash, "quarter_bpm": self.quarter_bpm,
            "duration_quarter": _quarter(self.duration_quarter),
            "route_verified": self.route_verified, "reference_only": self.reference_only,
            "route": list(self.route), "source_map": self.source_map,
            "violin_part": self.violin_part, "viola_part": self.viola_part,
            "issues": list(self.issues),
            "violin_events": [e.to_dict() for e in self.violin_events],
            "viola_events": [e.to_dict() for e in self.viola_events],
            "closed_loop_enabled": False,
        }


@dataclass(frozen=True)
class _RawEvent:
    source_ids: tuple[str, ...]
    staff: str
    voice: str
    offset: Fraction
    duration: Fraction
    pitches: tuple[int, ...]
    ties: frozenset[str]
    ornaments: tuple[str, ...]
    fermata: bool


@dataclass(frozen=True)
class _Measure:
    label: str
    duration: Fraction
    nominal: Fraction
    events: tuple[_RawEvent, ...]
    forward_repeat: bool
    repeat_times: int | None


def _xml(data: bytes) -> ET.Element:
    if len(data) > MAX_XML_BYTES:
        _fail("invalid_file", "XML 超過大小限制。")
    if b"\x00" in data[:256] or data.startswith((b"\xff\xfe", b"\xfe\xff")):
        _fail("invalid_file", "首版 XML 只接受 UTF-8／ASCII 編碼。")
    # ElementTree does not fetch external DTDs. Reject internal entities/subsets,
    # but accept the usual external MusicXML DOCTYPE found in legitimate scores.
    if re.search(br"<!ENTITY\b|<!DOCTYPE[^>]*\[", data, re.I):
        _fail("invalid_file", "不接受內部 DTD 或實體宣告。")
    try:
        root = ET.fromstring(data)
    except ET.ParseError as exc:
        raise CompileError("invalid_file", "無法解析 MusicXML。") from exc
    for element in root.iter():
        element.tag = element.tag.rsplit("}", 1)[-1]
    return root


def _load(path: Path) -> tuple[ET.Element, str]:
    try:
        if path.stat().st_size > MAX_SOURCE_BYTES:
            _fail("invalid_file", "樂譜檔案超過大小限制。")
        data = path.read_bytes()
    except OSError as exc:
        raise CompileError("invalid_file", "無法讀取指定樂譜。") from exc
    digest = hashlib.sha256(data).hexdigest()
    if data.startswith(b"PK"):
        try:
            with ZipFile(io.BytesIO(data)) as archive:
                infos = archive.infolist()
                if (len(infos) > 64 or len({i.filename for i in infos}) != len(infos)
                        or sum(i.file_size for i in infos) > MAX_SOURCE_BYTES
                        or any(i.flag_bits & 1 for i in infos)):
                    _fail("invalid_file", "MXL 容器超限、重複檔名或加密。")
                for info in infos:
                    p = PurePosixPath(info.filename)
                    if p.is_absolute() or ".." in p.parts or "\\" in info.filename:
                        _fail("invalid_file", "MXL 內含不安全路徑。")
                container = _xml(archive.read("META-INF/container.xml"))
                names = [e.get("full-path") for e in container.iter("rootfile")
                         if e.get("media-type") in (None, "application/vnd.recordare.musicxml+xml")]
                if len(names) != 1 or not names[0]:
                    _fail("invalid_file", "MXL 必須指定唯一的 MusicXML 根檔案。")
                xml_name = names[0]
                info = archive.getinfo(xml_name)
                if info.file_size > MAX_XML_BYTES:
                    _fail("invalid_file", "MXL 根檔案超過大小限制。")
                root = _xml(archive.read(xml_name))
        except (BadZipFile, KeyError, RuntimeError, OSError) as exc:
            raise CompileError("invalid_file", "無效或不完整的 MXL 容器。") from exc
    else:
        root = _xml(data)
    if root.tag != "score-partwise":
        _fail("unsupported_score", "首版只支援 score-partwise MusicXML。")
    if sum(1 for _ in root.iter("note")) > MAX_NOTES:
        _fail("invalid_file", "樂譜音符數超出限制。")
    return root, digest


def _source_id(revision: str, part: str, staff: str, voice: str, ordinal: int,
               note_index: int, xml_id: str | None, unique: bool) -> str:
    identity: list[Any] = [part, staff, voice]
    identity.extend(["xml", xml_id] if xml_id and unique else ["ordinal", ordinal, note_index])
    return revision + ":" + hashlib.sha256(json.dumps(identity).encode()).hexdigest()[:24]


def _pitch(note: ET.Element) -> int | None:
    if note.find("rest") is not None:
        return None
    pitch = note.find("pitch")
    if pitch is None:
        _fail("unsupported_notation", "首版不支援無音高或缺少音高的音符。")
    steps = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}
    step = pitch.findtext("step", "")
    alter = _fraction(pitch.findtext("alter", "0"), "升降記號")
    octave = _fraction(pitch.findtext("octave"), "八度")
    if step not in steps or alter.denominator != 1 or octave.denominator != 1:
        _fail("unsupported_notation", "首版只支援整數半音的十二平均律音高。")
    midi = 12 * (int(octave) + 1) + steps[step] + int(alter)
    if not 0 <= midi <= 127:
        _fail("unsupported_notation", "音高超出 MIDI 0–127。")
    return midi


def _guard_route(part: ET.Element) -> None:
    if any(e.tag in {"ending", "segno", "coda"} for e in part.iter()):
        _fail("unsupported_route", "首版不支援 volta、D.C.／D.S. 或 coda，請核對路線。")
    route_attributes = {"dacapo", "dalsegno", "tocoda", "fine", "segno", "coda", "forward-repeat"}
    if any(route_attributes.intersection(e.attrib) for e in part.iter("sound")):
        _fail("unsupported_route", "首版不支援 sound 指定的跳躍路線。")
    for words in part.iter("words"):
        text = "".join(words.itertext())
        if re.search(r"\b(?:D\s*\.?\s*[CS]\s*\.?|da\s+capo|dal\s+segno|to\s+coda|fine)\b", text, re.I):
            _fail("unsupported_route", "偵測到未核對的文字跳躍指示。")


def _read_part(part: ET.Element, revision: str, source_map: dict[str, dict[str, Any]]) -> tuple[_Measure, ...]:
    _guard_route(part)
    part_id = part.get("id", "")
    measures = part.findall("measure")
    if not measures or len(measures) > MAX_MEASURES:
        _fail("invalid_score", "樂譜須含有限且非空的小節。")
    identities = Counter((n.findtext("staff", "1"), n.findtext("voice", "1"), n.get("id"))
                         for n in part.iter("note") if n.get("id"))
    staffs = {n.findtext("staff", "1") for n in part.iter("note")}
    voices = {n.findtext("voice", "1") for n in part.iter("note")}
    if len(staffs) != 1 or len(voices) != 1:
        _fail("unsupported_polyphony", f"聲部 {part_id} 含多個 staff／voice，首版須先核對分譜。")
    if any(e.tag in {"transpose", "measure-style"} for e in part.iter()):
        _fail("unsupported_notation", "首版不支援移調指示或合併休止／小節重複符號。")
    divisions: Fraction | None = None
    nominal: Fraction | None = None
    output: list[_Measure] = []
    for ordinal, measure in enumerate(measures):
        cursor = Fraction(0)
        extent = Fraction(0)
        raw: list[_RawEvent] = []
        forward = False
        backward: int | None = None
        note_index = 0
        for child in measure:
            if child.tag == "attributes":
                if child.find("divisions") is not None:
                    divisions = _fraction(child.findtext("divisions"), "divisions", positive=True)
                signatures = child.findall("time")
                if signatures:
                    if cursor:
                        _fail("unsupported_notation", "首版不支援小節中途更改拍號。")
                    if len(signatures) != 1 or len(signatures[0].findall("beats")) != 1:
                        _fail("unsupported_notation", "首版不支援複合拍號宣告。")
                    nominal = (_fraction(signatures[0].findtext("beats"), "拍數", positive=True) * 4
                               / _fraction(signatures[0].findtext("beat-type"), "拍值", positive=True))
                if child.findtext("staves", "1") != "1":
                    _fail("unsupported_polyphony", "首版每個所選 part 僅支援一個 staff。")
            elif child.tag in ("backup", "forward"):
                # A monophonic part should encode rests explicitly. Do not silently
                # synthesize musical rests from unexplained cursor movements.
                _fail("unsupported_polyphony", "首版不支援 backup／forward；請使用已核對的單聲部分譜。")
            elif child.tag == "barline":
                repeats = child.findall("repeat")
                if len(repeats) > 1:
                    _fail("unsupported_route", "單一小節邊界包含多個反覆指示。")
                for repeat in repeats:
                    if set(repeat.attrib) - {"direction", "times", "winged"}:
                        _fail("unsupported_route", "反覆包含首版不支援的屬性。")
                    if repeat.get("direction") == "forward":
                        if forward or child.get("location", "left") != "left":
                            _fail("unsupported_route", "不支援的小節中途或重複 forward 反覆。")
                        forward = True
                    elif repeat.get("direction") == "backward":
                        try:
                            count = int(repeat.get("times", "2"))
                        except ValueError:
                            _fail("unsupported_route", "反覆次數必須是有限整數。")
                        if count < 2 or count > 8 or backward is not None or child.get("location", "right") != "right":
                            _fail("unsupported_route", "反覆次數或位置超出首版支援。")
                        backward = count
                    else:
                        _fail("unsupported_route", "無法識別的反覆方向。")
            elif child.tag == "note":
                if divisions is None or nominal is None:
                    _fail("invalid_score", "所選聲部須有初始 divisions 與拍號。")
                if any(child.find(tag) is not None for tag in ("grace", "cue", "play")):
                    _fail("unsupported_notation", "首版不支援 grace／cue／自訂 play 音符。")
                duration = _fraction(child.findtext("duration"), "音符時值", positive=True) / divisions
                pitch = _pitch(child)
                staff = child.findtext("staff", "1")
                voice = child.findtext("voice", "1")
                xml_id = child.get("id")
                source_id = _source_id(revision, part_id, staff, voice, ordinal, note_index,
                                       xml_id, identities[(staff, voice, xml_id)] == 1)
                source_map[source_id] = {"part_id": part_id, "staff_id": staff, "voice_id": voice,
                    "measure_ordinal": ordinal, "measure_label": measure.get("number", str(ordinal)),
                    "note_ordinal": note_index, "xml_id": xml_id, "source_sha256": revision}
                note_index += 1
                ties = frozenset(e.get("type", "") for e in [*child.findall("tie"), *child.findall("notations/tied")])
                if ties - {"start", "stop"} or (pitch is None and ties):
                    _fail("unsupported_tie", "不支援的 tie 類型或休止 tie。")
                ornaments = tuple(sorted({e.tag for e in child.findall("notations/ornaments/*")}))
                fermata = child.find("notations/fermata") is not None
                if child.find("chord") is not None:
                    if not raw or pitch is None or not raw[-1].pitches:
                        _fail("invalid_score", "和弦成員缺少前置音符。")
                    previous = raw[-1]
                    if (previous.duration != duration or previous.staff != staff or previous.voice != voice
                            or previous.ties != ties or pitch in previous.pitches):
                        _fail("unsupported_chord", "和弦須有一致時值與完整 tie；部分 tie 暫不支援。")
                    raw[-1] = replace(previous, source_ids=previous.source_ids + (source_id,),
                                      pitches=tuple(sorted((*previous.pitches, pitch))),
                                      ornaments=tuple(sorted(set(previous.ornaments + ornaments))),
                                      fermata=previous.fermata or fermata)
                else:
                    raw.append(_RawEvent((source_id,), staff, voice, cursor, duration,
                                         () if pitch is None else (pitch,), ties, ornaments, fermata))
                    cursor += duration
                    extent = max(extent, cursor)
        if nominal is None or extent <= 0:
            _fail("invalid_score", "空小節或缺少拍號，無法確定時間。")
        if extent > nominal:
            _fail("invalid_score", "單聲部小節時值超過拍號；請先核對來源。")
        if (ordinal > 0 and extent < nominal and measure.get("implicit") != "yes"
                and backward is None
                and not (ordinal == len(measures) - 1 and output[0].duration < output[0].nominal
                         and extent + output[0].duration == nominal)):
            _fail("unsupported_notation", "未標示的短小節可能缺音／休止，請先核對來源。")
        output.append(_Measure(measure.get("number", str(ordinal)), extent, nominal,
                               tuple(raw), forward, backward))
    return tuple(output)


def _route(measures: tuple[_Measure, ...]) -> tuple[int, ...]:
    route: list[int] = []
    section_start = 0
    open_forward = False
    for ordinal, measure in enumerate(measures):
        if measure.forward_repeat:
            if open_forward:
                _fail("unsupported_route", "首版不支援巢狀或未閉合的反覆。")
            section_start = ordinal
            open_forward = True
        route.append(ordinal)
        if measure.repeat_times:
            route.extend(list(range(section_start, ordinal + 1)) * (measure.repeat_times - 1))
            section_start = ordinal + 1
            open_forward = False
        if len(route) > MAX_VISITS:
            _fail("unsupported_route", "反覆展開超過有界路線限制。")
    if open_forward:
        _fail("unsupported_route", "forward 反覆缺少結束邊界。")
    return tuple(route)


def _events(part_id: str, measures: tuple[_Measure, ...], route: tuple[int, ...],
            route_hash: str) -> tuple[CompiledEvent, ...]:
    starts: list[Fraction] = []
    # The first incomplete measure is a pickup; split internal measures retain
    # their actual duration. A repeat returns to the same notated positions.
    position = -measures[0].duration if measures[0].duration < measures[0].nominal else Fraction(0)
    for measure in measures:
        starts.append(position)
        position += measure.duration
    traversal = Fraction(0)
    output: list[CompiledEvent] = []
    active_ties: dict[tuple[str, str, tuple[int, ...]], int] = {}
    for visit, ordinal in enumerate(route):
        measure = measures[ordinal]
        for index, raw in enumerate(measure.events):
            if len(output) >= MAX_COMPILED_EVENTS:
                _fail("unsupported_route", "反覆展開的事件數超過限制。")
            onset = traversal + raw.offset
            occurrence = f"{route_hash}:{visit}:{part_id}:{ordinal}:{index}"
            event = CompiledEvent(occurrence + ":event", raw.source_ids, occurrence, part_id,
                raw.staff, raw.voice, ordinal, measure.label, starts[ordinal] + raw.offset,
                onset, raw.duration, raw.pitches, "attack" if raw.pitches else "rest", raw.ornaments)
            key = (raw.staff, raw.voice, raw.pitches)
            if "stop" in raw.ties:
                if key not in active_ties:
                    _fail("unsupported_tie", "tie stop 沒有可對應的起音或跨越不完整路線。")
                previous_index = active_ties[key]
                previous = output[previous_index]
                if previous.traversal_quarter + previous.duration_quarter != onset:
                    _fail("unsupported_tie", "tie 的時間不連續。")
                output[previous_index] = replace(previous,
                    duration_quarter=previous.duration_quarter + raw.duration,
                    source_note_ids=previous.source_note_ids + raw.source_ids,
                    ornaments=tuple(sorted(set(previous.ornaments + raw.ornaments))))
                if "start" not in raw.ties:
                    del active_ties[key]
            else:
                if key in active_ties:
                    _fail("unsupported_tie", "tie 尚未結束就遇到新的起音。")
                output.append(event)
                if "start" in raw.ties:
                    active_ties[key] = len(output) - 1
            if raw.fermata:
                if "start" in raw.ties:
                    _fail("unsupported_tie", "首版不支援 tie 中途的 fermata。")
                output.append(replace(event, event_id=occurrence + ":fermata",
                    occurrence_id=occurrence + ":fermata", kind="fermata", pitches=(),
                    notated_quarter=event.notated_quarter + raw.duration,
                    traversal_quarter=onset + raw.duration, duration_quarter=Fraction(0)))
        traversal += measure.duration
    if active_ties:
        _fail("unsupported_tie", "所選路線結束時仍有未閉合的 tie。")
    return tuple(sorted(output, key=lambda e: (e.traversal_quarter, e.kind != "fermata", e.event_id)))


def compile_score(path: Path, violin_part: str, viola_part: str | None = None, *,
                  reference_only: bool = False) -> CompiledScore:
    """Compile explicitly selected part IDs; reference-only never enables accompaniment.

    ``route_verified`` means a complete supported route was deterministically
    compiled, not that a human has checked performance-to-score correspondence.
    """
    if not violin_part or (not reference_only and not viola_part):
        _fail("invalid_selection", "請明確指定小提琴與中提琴的 part ID。")
    if viola_part == violin_part:
        _fail("invalid_selection", "小提琴與中提琴不能指向同一個 part。")
    if reference_only and viola_part is not None:
        _fail("invalid_selection", "reference-only 不可同時要求伴奏聲部。")
    root, revision = _load(Path(path))
    parts = root.findall("part")
    ids = [p.get("id") for p in parts]
    if any(not part_id for part_id in ids) or len(set(ids)) != len(ids):
        _fail("invalid_score", "part ID 缺漏或重複。")
    selected = [violin_part] + ([viola_part] if viola_part else [])
    by_id = {p.get("id"): p for p in parts}
    if any(part_id not in by_id for part_id in selected):
        _fail("invalid_selection", "指定的 part ID 不存在。")
    source_map: dict[str, dict[str, Any]] = {}
    parsed = {part_id: _read_part(by_id[part_id], revision, source_map) for part_id in selected}
    violin = parsed[violin_part]
    route = _route(violin)
    for part_id, measures in parsed.items():
        if ([m.duration for m in measures] != [m.duration for m in violin]
                or [m.nominal for m in measures] != [m.nominal for m in violin]
                or _route(measures) != route):
            _fail("incompatible_parts", f"聲部 {part_id} 的小節時間或反覆與小提琴不一致。")
    tempos: set[Fraction] = set()
    for part_id in selected:
        for sound in by_id[part_id].iter("sound"):
            if sound.get("tempo") is not None:
                tempos.add(_fraction(sound.get("tempo"), "速度", positive=True))
        for metronome in by_id[part_id].iter("metronome"):
            units = {"whole": 4, "half": 2, "quarter": 1, "eighth": Fraction(1, 2), "16th": Fraction(1, 4)}
            unit = metronome.findtext("beat-unit", "")
            if unit not in units or len(metronome.findall("beat-unit")) != 1:
                _fail("unsupported_tempo", "首版不支援此 metronome 語法。")
            dots = len(metronome.findall("beat-unit-dot"))
            tempos.add(_fraction(metronome.findtext("per-minute"), "速度", positive=True)
                       * units[unit] * sum((Fraction(1, 2**i) for i in range(dots + 1)), Fraction(0)))
    if len(tempos) > 1:
        _fail("unsupported_tempo", "首版參考合成只支援固定譜面速度；不同速度指示須先核對。")
    bpm = float(next(iter(tempos), Fraction(120)))
    if not math.isfinite(bpm) or not 10 <= bpm <= 400:
        _fail("unsupported_tempo", "譜面速度超出首版支援的 10–400 quarter BPM。")
    route_hash = hashlib.sha256(json.dumps({"source": revision, "parts": selected, "route": route,
                                            "compiler": "shadow-compiler-v1"}, sort_keys=True).encode()).hexdigest()
    violin_events = _events(violin_part, violin, route, route_hash)
    if not any(e.kind == "attack" for e in violin_events):
        _fail("invalid_score", "小提琴參考必須含有起音。")
    viola_events = _events(viola_part, parsed[viola_part], route, route_hash) if viola_part else ()
    issues = ("未標速度；此 shadow 實驗使用 120 quarter BPM。",) if not tempos else ()
    return CompiledScore(revision, route_hash, bpm, violin_events, viola_events,
                         sum((violin[i].duration for i in route), Fraction(0)), True,
                         reference_only, route, source_map, violin_part, viola_part, issues)
