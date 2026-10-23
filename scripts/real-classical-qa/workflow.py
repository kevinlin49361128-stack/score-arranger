"""Exercise the current OMR workspace backend in an isolated document store."""
from __future__ import annotations
import json
import os
from pathlib import Path
import time
ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / "test-data/real-classical-20261023"
os.environ["SCORE_ARRANGER_OMR_HOME"] = str(DATA / "workspace-documents")
from core.omr.rpc import handle_omr_workflow

def request(operation: str, **args: object) -> object:
    return handle_omr_workflow({"operation": operation, "args": args})

def main() -> None:
    results = []
    for name in ["violin-first4", "goldberg-source-page9"]:
        document = request("prepare", path=str(DATA / (name + ".pdf")))
        started = request("start", document_id=document["document_id"], engine="audiveris", pages=[1], timeout_sec=180)
        while True:
            status = request("status", job_id=started["job_id"])
            if status["state"] != "running":
                break
            time.sleep(1)
        document = request("document", document_id=document["document_id"])
        candidate = document["pages"][0]["candidates"][-1]
        row = {"file": name, "pdf_total_pages": document["page_count"], "tested_pages": [1], "job_state": status["state"], "candidate": candidate, "assembly": request("assembly", document_id=document["document_id"])}
        try:
            # Read-only candidate retrieval; never finalize into a user score session.
            xml = request("candidate", document_id=document["document_id"], page=1, candidate_id=candidate["id"])
            destination = DATA / (name + "-workspace.musicxml")
            destination.write_text(xml)
            row["candidate_xml_bytes"] = destination.stat().st_size
        except Exception as error:
            row["error"] = str(error)
        results.append(row)
        (ROOT / "docs/real-classical-20261023/workflow-results.json").write_text(json.dumps(results, ensure_ascii=False, indent=2) + "\n")
        print(name, status["state"], candidate["state"], flush=True)

if __name__ == "__main__":
    main()
