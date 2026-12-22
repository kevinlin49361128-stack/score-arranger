"""檢查原始 MusicXML 的完整性；不補音、不改寫辨識結果。"""
from __future__ import annotations

import hashlib
import json
import re
import zipfile
from collections import Counter
from dataclasses import asdict, dataclass, field
from fractions import Fraction
from pathlib import Path
from xml.etree import ElementTree as ET


@dataclass
class OmrIssue:
    code: str
    message: str
    severity: str = "warning"
    part_id: str | None = None
    measures: list[str] = field(default_factory=list)
    related_part_ids: list[str] = field(default_factory=list)
    evidence: dict[str, object] = field(default_factory=dict)


@dataclass
class ScoreQuality:
    state: str
    parts: list[dict]
    issues: list[OmrIssue]
    note_count: int

    def to_dict(self) -> dict:
        return asdict(self)


def read_score_xml(path: str | Path) -> ET.Element:
    path = Path(path)
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as archive:
            container = ET.fromstring(archive.read("META-INF/container.xml"))
            rootfiles = [full for e in container.iter()
                         if e.tag.rsplit("}", 1)[-1] == "rootfile" and (full := e.get("full-path"))]
            if not rootfiles:
                raise ValueError("MXL 沒有樂譜主檔")
            content = archive.read(rootfiles[0])
    else:
        content = path.read_bytes()
    if len(content) > 100_000_000:
        raise ValueError("單頁 MusicXML 超過處理上限")
    root = ET.fromstring(content)
    if root.tag != "score-partwise":
        raise ValueError("目前校對流程需要 score-partwise MusicXML")
    return root


def part_identity(part: ET.Element, definition: ET.Element | None) -> tuple[str, ...]:
    def normalize(text: str | None) -> str:
        return re.sub(r"\s+", " ", (text or "").strip().casefold())

    name = normalize(definition.findtext("part-name") if definition is not None else "")
    abbreviation = normalize(definition.findtext("part-abbreviation") if definition is not None else "")
    staves = part.findtext("measure/attributes/staves", "1")
    clefs = tuple((c.findtext("sign", ""), c.findtext("line", ""))
                  for c in part.findall("measure/attributes/clef"))
    instrument = normalize(definition.findtext("score-instrument/instrument-name")
                           if definition is not None else "")
    # 譜號可隨頁改變，不作身分主鍵；僅在沒有名稱的譜表提供待核對線索。
    if name or instrument:
        return name, abbreviation, instrument, staves
    return "", staves, json.dumps(clefs)


def _measure_events(measure: ET.Element, divisions: int) -> tuple[list[tuple], Fraction]:
    cursor = Fraction(0)
    previous = Fraction(0)
    extent = Fraction(0)
    events: list[tuple] = []
    for element in measure:
        duration = Fraction(element.findtext("duration", "0")) / divisions
        if element.tag == "backup":
            cursor -= duration
        elif element.tag == "forward":
            cursor += duration
            extent = max(extent, cursor)
        elif element.tag == "note":
            chord = element.find("chord") is not None
            onset = previous if chord else cursor
            if element.find("grace") is not None:
                duration = Fraction(0)
            pitch = element.find("pitch")
            if pitch is not None:
                spelling = (pitch.findtext("step"), pitch.findtext("alter", "0"),
                            pitch.findtext("octave"))
                events.append((str(onset), str(duration), spelling,
                               element.findtext("voice", "1"), element.findtext("staff", "1")))
            if not chord:
                previous = cursor
                cursor += duration
            extent = max(extent, onset + duration)
    return events, extent


def inspect_score(path: str | Path) -> ScoreQuality:
    issues: list[OmrIssue] = []
    try:
        root = read_score_xml(path)
    except (OSError, ValueError, KeyError, ET.ParseError, zipfile.BadZipFile) as error:
        return ScoreQuality("failed", [], [OmrIssue("invalid_xml", str(error), "error")], 0)
    definitions = {p.get("id"): p for p in root.findall("part-list/score-part")}
    parts: list[dict] = []
    all_numbers: set[str] = set()
    total_notes = 0
    for part in root.findall("part"):
        part_id = part.get("id", "")
        definition = definitions.get(part_id)
        numbers = [m.get("number", "") for m in part.findall("measure")]
        all_numbers.update(numbers)
        events_by_measure: dict[str, list[tuple]] = {}
        divisions = 1
        expected: Fraction | None = None
        count = 0
        multirest = False
        for index, measure in enumerate(part.findall("measure")):
            number = measure.get("number", str(index + 1))
            try:
                divisions = int(measure.findtext("attributes/divisions", str(divisions)))
                if divisions <= 0:
                    raise ValueError("divisions 必須大於零")
                time = measure.find("attributes/time")
                if time is not None and time.find("senza-misura") is None:
                    beats = time.findall("beats")
                    types = time.findall("beat-type")
                    if len(beats) == len(types) and beats:
                        expected = sum((Fraction(sum(int(b) for b in (beat.text or "").split("+")) * 4,
                                                 int(kind.text or ""))
                                        for beat, kind in zip(beats, types)), Fraction(0))
                multirest |= measure.find("attributes/measure-style/multiple-rest") is not None
                events, extent = _measure_events(measure, divisions)
                events_by_measure[number] = events
                count += len(events)
                if expected is not None and extent > expected and measure.get("implicit") != "yes":
                    issues.append(OmrIssue("overfull_measure", f"第 {number} 小節時值超出拍號，請核對。",
                                           part_id=part_id, measures=[number]))
            except (ValueError, ZeroDivisionError, AttributeError) as error:
                issues.append(OmrIssue("invalid_duration", f"第 {number} 小節節奏資料無法解析：{error}",
                                       "error", part_id, [number]))
        duplicates = [number for number, n in Counter(numbers).items() if n > 1]
        if duplicates:
            issues.append(OmrIssue("duplicate_measure", "同聲部有重複小節編號，可能包含不同樂章。",
                                   part_id=part_id, measures=duplicates))
        parts.append({"id": part_id,
                      "name": definition.findtext("part-name", part_id) if definition is not None else part_id,
                      "identity": list(part_identity(part, definition)),
                      "measures": numbers, "note_count": count,
                      "multiple_rest": multirest,
                      "events": events_by_measure})
        total_notes += count
    for summary in parts:
        missing = all_numbers - set(summary["measures"])
        if missing and not summary["multiple_rest"]:
            ordered = sorted(missing, key=lambda n: (int(n) if n.isdigit() else 10**9, n))
            issues.append(OmrIssue("missing_measures",
                                   f"{summary['name']} 缺少其他聲部出現的小節：{', '.join(ordered)}。",
                                   "error", summary["id"], ordered))
    issues.extend(_possible_split_parts(parts, definitions))
    if not parts or not total_notes:
        issues.append(OmrIssue("empty_score", "沒有可辨識的音符，請核對原頁是否為樂譜。", "error"))
    state = "failed" if not parts or not total_notes else "partial" if issues else "ready"
    return ScoreQuality(state, parts, issues, total_notes)


def _possible_split_parts(parts: list[dict], definitions: dict) -> list[OmrIssue]:
    """Flag complementary unnamed violin aliases, never infer or apply a merge."""
    aliases = {"violin", "vln", "vl", "violino", "小提琴"}

    def family(part: dict) -> str | None:
        # Retain numbers/roman numerals: Violin I and II are distinct identities.
        name = re.sub(r"[.\s]+", "", part["name"].casefold())
        return "violin" if name in aliases else None

    found: list[OmrIssue] = []
    for i, first in enumerate(parts):
        if family(first) is None or first["multiple_rest"]:
            continue
        for second in parts[i + 1:]:
            numbers = first["measures"]
            if (family(second) != family(first) or second["multiple_rest"]
                    or len(numbers) < 4 or len(set(numbers)) != len(numbers)
                    or numbers != second["measures"]):
                continue
            programs = [d.findtext("midi-instrument/midi-program") if d is not None else None
                        for d in (definitions.get(p["id"]) for p in (first, second))]
            if all(programs) and programs[0] != programs[1]:
                continue
            active = [{n for n in numbers if p["events"].get(n)} for p in (first, second)]
            if min(map(len, active)) < 2 or active[0] & active[1]:
                continue
            sequence = [0 if n in active[0] else 1 for n in numbers if n in active[0] | active[1]]
            # A single handover resembles a system boundary; repeated alternation
            # is ordinary antiphonal writing and is deliberately not flagged.
            if sum(a != b for a, b in zip(sequence, sequence[1:])) != 1:
                continue
            evidence = {p["id"]: [n for n in numbers if n in a] for p, a in zip((first, second), active)}
            ids = [first["id"], second["id"]]
            found.append(OmrIssue(
                "possible_split_part",
                f"疑似同一小提琴跨系統被拆成聲部：{first['name']}（{ids[0]}）與 {second['name']}（{ids[1]}）"
                f"分別只在第 {'、'.join(evidence[ids[0]])}／{'、'.join(evidence[ids[1]])} 小節發聲，其餘互補休止。"
                "也可能是真正交替聲部，請對照原譜確認；未自動合併。",
                part_id=ids[0], measures=[n for n in numbers if n in active[0] | active[1]],
                related_part_ids=ids, evidence={"active_measures": evidence, "automatic_merge": False}))
    return found


def compare_scores(left: str, right: str) -> dict:
    scores = [inspect_score(left), inspect_score(right)]
    maps: list[dict[tuple, dict]] = []
    for score in scores:
        mapping: dict[tuple, dict] = {}
        for part in score.parts:
            identity = tuple(part["identity"])
            if identity in mapping or not identity[0]:
                return {"aligned": False, "differences": [], "message": "聲部身分不明，請先對照原譜。"}
            mapping[identity] = part
        maps.append(mapping)
    if not maps[0] or maps[0].keys() != maps[1].keys():
        return {"aligned": False, "differences": [], "message": "兩個結果的聲部結構不同，無法逐音自動對齊。"}
    differences = []
    for identity, first in maps[0].items():
        second = maps[1][identity]
        numbers = list(dict.fromkeys(first["measures"] + second["measures"]))
        for number in numbers:
            a = sorted(first["events"].get(number, []))
            b = sorted(second["events"].get(number, []))
            if a != b or (number in first["measures"]) != (number in second["measures"]):
                differences.append({"part": first["name"], "measure": number,
                                    "left_notes": len(a), "right_notes": len(b)})
    return {"aligned": True, "differences": differences,
            "message": "差異僅供校對，未判定哪個結果正確。"}


def file_hash(path: str | Path) -> str:
    digest = hashlib.sha256()
    with Path(path).open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()
