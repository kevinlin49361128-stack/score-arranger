"""按聲部身分接譜，保留原 MusicXML；無法對齊時要求人工指定。"""
from __future__ import annotations

import copy
import tempfile
from pathlib import Path
from typing import Any
from xml.etree import ElementTree as ET

from core.ir import Score
from core.omr.quality import part_identity, read_score_xml
from core.parser import parse_musicxml


class OmrMappingRequired(ValueError):
    """聲部或樂章結構需要人工核對，不能依位置猜測。"""


def stitch_xml_files(chunk_paths: list[str], out_path: str,
                     mappings: dict[str, str] | None = None) -> list[dict[str, Any]]:
    if not chunk_paths:
        raise ValueError("無頁面可拼接")
    trees = [read_score_xml(path) for path in chunk_paths]
    base = copy.deepcopy(trees[0])
    base_parts = {part.get("id", ""): part for part in base.findall("part")}
    definitions = {part.get("id", ""): part for part in base.findall("part-list/score-part")}
    identities: dict[tuple[str, ...], list[str]] = {}
    for part_id, part in base_parts.items():
        identities.setdefault(part_identity(part, definitions.get(part_id)), []).append(part_id)
        for measure in list(part.findall("measure")):
            part.remove(measure)
    first_movement = trees[0].findtext("movement-title")
    number = 1
    provenance: list[dict[str, Any]] = []
    for file_index, root in enumerate(trees):
        movement = root.findtext("movement-title")
        if first_movement and movement and first_movement != movement:
            raise OmrMappingRequired("頁面包含不同樂章，請分別匯入，避免合併後遺失樂章邊界。")
        source_definitions = {p.get("id", ""): p for p in root.findall("part-list/score-part")}
        assignments: dict[str, ET.Element] = {}
        for part in root.findall("part"):
            source_id = part.get("id", "")
            target_id = (mappings or {}).get(f"{file_index}:{source_id}")
            if target_id is None:
                if file_index == 0:
                    target_id = source_id
                else:
                    identity = part_identity(part, source_definitions.get(source_id))
                    matches = identities.get(identity, [])
                    if len(matches) != 1 or not identity[0]:
                        raise OmrMappingRequired(f"第 {file_index + 1} 段的聲部 {source_id} 無法唯一對齊；請指定聲部對應。")
                    target_id = matches[0]
            if target_id not in base_parts or target_id in assignments:
                raise OmrMappingRequired("聲部對應重複或指向不存在的聲部；不會丟棄多出的聲部。")
            assignments[target_id] = part
        if assignments.keys() != base_parts.keys():
            raise OmrMappingRequired(f"第 {file_index + 1} 段有隱藏或缺少的聲部；請校正或分段匯入，不會自動補休止。")
        measure_lists = {part_id: part.findall("measure") for part_id, part in assignments.items()}
        numbers = [[m.get("number") for m in measures] for measures in measure_lists.values()]
        if any(values != numbers[0] for values in numbers[1:]):
            raise OmrMappingRequired(f"第 {file_index + 1} 段的聲部小節不一致，請先校正缺漏。")
        for index, source_number in enumerate(numbers[0]):
            pickup = file_index == 0 and index == 0 and (
                source_number == "0" or next(iter(measure_lists.values()))[index].get("implicit") == "yes")
            target_number = 0 if pickup else number
            for part_id, measures in measure_lists.items():
                measure = copy.deepcopy(measures[index])
                source_id = assignments[part_id].get("id", "")
                source_definition = source_definitions.get(source_id)
                target_definition = definitions.get(part_id)
                if source_definition is not None and target_definition is not None:
                    original_instruments = source_definition.findall("score-instrument")
                    target_instruments = target_definition.findall("score-instrument")
                    for reference in measure.findall(".//instrument"):
                        source_instrument = next((i for i in original_instruments if i.get("id") == reference.get("id")), None)
                        if source_instrument is None:
                            raise OmrMappingRequired("音符的樂器代碼找不到定義，請先校正。")
                        matches = [i for i in target_instruments if i.findtext("instrument-name") == source_instrument.findtext("instrument-name")]
                        if len(matches) != 1:
                            raise OmrMappingRequired("聲部內的樂器切換無法對齊，請先校正。")
                        reference.set("id", matches[0].get("id", ""))
                measure.set("number", str(target_number))
                if not pickup:
                    measure.attrib.pop("implicit", None)
                if file_index > 0 and index == 0:
                    layout = measure.find("print")
                    if layout is None:
                        layout = ET.Element("print")
                        measure.insert(0, layout)
                    layout.set("new-page", "yes")
                base_parts[part_id].append(measure)
            provenance.append({"file_index": file_index, "source_measure": source_number,
                               "measure": target_number})
            if not pickup:
                number += 1
    ET.ElementTree(base).write(out_path, encoding="utf-8", xml_declaration=True)
    return provenance


def stitch_scores(chunk_paths: list[str]) -> Score:
    with tempfile.TemporaryDirectory(prefix="omr-stitch-") as temporary:
        path = str(Path(temporary) / "score.musicxml")
        stitch_xml_files(chunk_paths, path)
        return parse_musicxml(path)


def stitch_to_musicxml(chunk_paths: list[str], out_path: str) -> str:
    stitch_xml_files(chunk_paths, out_path)
    return out_path
