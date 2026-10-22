"""Run a local proposal experiment; no source score is modified."""
import argparse
import json
from pathlib import Path
import sys
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from core.phrase_solver import Choice,PhraseTask,solve

parser=argparse.ArgumentParser(description="局部樂句分配實驗，不自動套用")
parser.add_argument("input",type=Path)
parser.add_argument("--backend",choices=["cp-sat","exhaustive"],default="cp-sat")
parser.add_argument("--output",type=Path,required=True)
args=parser.parse_args()
data=json.loads(args.input.read_text())
tasks=[PhraseTask(t["phrase_id"],t["start"],t["end"],tuple(Choice(**c) for c in t["choices"])) for t in data["phrases"]]
args.output.write_text(json.dumps({"synthetic":data.get("synthetic",False),**solve(tasks,backend=args.backend)},ensure_ascii=False,indent=2))
