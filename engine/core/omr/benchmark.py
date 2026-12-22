"""Offline evaluation of user-reviewed candidates; never downloads or invents truth."""
from __future__ import annotations

import argparse
from collections import Counter
from fractions import Fraction
import json
from pathlib import Path
from typing import Any


def events(path: str, part_mapping: dict[str, str] | None = None, by_index: bool = False) -> Counter:
    from music21 import converter, stream
    score = converter.parse(path, forceSource=True)
    if not isinstance(score, stream.Score):
        raise ValueError("比對檔案不是單一樂譜")
    result: Counter = Counter()
    names: set[str] = set()
    for index, part in enumerate(score.parts):
        name = f"part-{index + 1}" if by_index else str(part.partName or f"part-{index + 1}")
        name = (part_mapping or {}).get(name, name)
        if name in names:
            raise ValueError("聲部名稱重複，請在 part_mapping 使用可唯一識別的聲部")
        names.add(name)
        for event in part.flatten().notes:
            for pitch in event.pitches:
                result[(name, str(Fraction(event.offset)), str(Fraction(event.quarterLength)), pitch.midi)] += 1
    return result


def compare(reference: str, candidate: str, mapping: dict[str, str] | None = None,
            by_index: bool = False) -> dict[str, Any]:
    truth, predicted = events(reference, by_index=by_index), events(candidate, mapping, by_index)
    correct = sum((truth & predicted).values())
    expected, count = sum(truth.values()), sum(predicted.values())
    loose_t = Counter((k[0], k[2], k[3]) for k in truth.elements())
    loose_p = Counter((k[0], k[2], k[3]) for k in predicted.elements())
    loose = sum((loose_t & loose_p).values())
    return {"reference_events": expected, "candidate_events": count, "exact_matches": correct,
            "missing_or_changed": expected-correct, "extra_or_changed": count-correct,
            "exact_event_f1": 2*correct/(expected+count) if expected+count else 1.0,
            "offset_free_f1": 2*loose/(expected+count) if expected+count else 1.0,
            "definition": "exact: 聲部、絕對起音、時值及音高完全相同；offset_free: 不計起音 (弱起/小節編號差異時與 exact 差距大)；皆非感知品質分數"}


def run(manifest: Path) -> dict[str, Any]:
    data = json.loads(manifest.read_text())
    rows=[]
    for item in data["pages"]:
        if not item.get("ground_truth") or not item.get("reviewed"):
            rows.append({"id":item["id"],"state":"awaiting_reviewed_ground_truth"});continue
        for candidate in item.get("candidates",[]):
            try:
                result=compare(str(manifest.parent/item["ground_truth"]),str(manifest.parent/candidate["musicxml"]),candidate.get("part_mapping"),bool(item.get("match_parts_by_index")))
                rows.append({"id":item["id"],"engine":candidate["engine"],"state":"evaluated",**result,
                             "correction_minutes":candidate.get("correction_minutes"),"elapsed_seconds":candidate.get("elapsed_seconds")})
            except Exception as error:
                rows.append({"id":item["id"],"engine":candidate["engine"],"state":"error","error":str(error)})
    return {"schema_version":1,"synthetic":data.get("synthetic",False),"results":rows}


if __name__=="__main__":
    parser=argparse.ArgumentParser(description="比較人工核對的 OMR 頁面，不執行模型或上傳檔案")
    parser.add_argument("manifest",type=Path);parser.add_argument("--output",type=Path,required=True)
    args=parser.parse_args();args.output.write_text(json.dumps(run(args.manifest),ensure_ascii=False,indent=2))
