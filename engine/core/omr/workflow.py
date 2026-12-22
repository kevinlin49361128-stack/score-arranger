"""PDF 逐頁辨識、候選保留、校對與匯入。"""
from __future__ import annotations

import json
import shutil
import copy
import time
import uuid
from dataclasses import asdict
from pathlib import Path
from typing import Any

from core.omr_jobs import OmrCancelled, OmrJob, start_job, update_job
from core.omr_stitch import stitch_xml_files
from .documents import (append_candidate, document_dir, load_document, materialize_page,
                        prepare_document)
from .engines import engine_info, transcribe_page
from .quality import compare_scores, file_hash, inspect_score, read_score_xml, part_identity

PIPELINE_VERSION = "2"  # refreshed quality checks; preserve old candidates on retry


def reviewed_document(document_id: str) -> dict[str, Any]:
    """Recheck older candidates for display, without rewriting stored history."""
    document = load_document(document_id)
    for page in document["pages"]:
        for candidate in page["candidates"]:
            if candidate["state"] not in {"ready", "partial"}:
                continue
            qualities = []
            for path in candidate["musicxml_paths"]:
                quality = inspect_score(path)
                serialized = quality.to_dict()
                for part in serialized["parts"]:
                    part.pop("events", None)
                qualities.append(serialized)
                for issue in quality.to_dict()["issues"]:
                    if issue not in candidate["issues"]:
                        candidate["issues"].append(issue)
                if quality.state == "failed":
                    candidate["state"] = "failed"
            candidate["quality"] = qualities
            if candidate["issues"] and candidate["state"] == "ready":
                candidate["state"] = "partial"
    return document


def start_document(params: dict[str, Any]) -> str:
    engine = str(params.get("engine", "audiveris"))
    info = engine_info(engine)
    if not info.available:
        raise ValueError(info.hint or f"{info.name} 尚未安裝")
    if params.get("document_id"):
        document = load_document(str(params["document_id"]))
    else:
        document = prepare_document(str(params["path"]))
    page_numbers = params.get("pages")
    if page_numbers is None:
        page_numbers = [p["number"] for p in document["pages"] if not p["excluded_reason"]]
    if not isinstance(page_numbers, list) or not page_numbers or any(
            not isinstance(n, int) or isinstance(n, bool) or not 1 <= n <= document["page_count"]
            for n in page_numbers):
        raise ValueError("請選擇有效頁碼")
    pages = sorted(set(page_numbers))
    timeout = min(3600, max(10, float(params.get("timeout_sec", 600))))
    return start_job(lambda job: _recognize(job, document["document_id"], engine, pages,
                                           bool(params.get("force", False)), timeout))


def _recognize(job: OmrJob, document_id: str, engine: str, pages: list[int],
               force: bool, timeout: float) -> dict[str, Any]:
    info = asdict(engine_info(engine))
    key = json.dumps({"pipeline": PIPELINE_VERSION, "engine": info, "dpi": 300,
                      "pixel_limit": 16_000_000}, sort_keys=True)
    update_job(job, document_id=document_id, chunks_total=len(pages))
    for done, number in enumerate(pages):
        if job.cancel_event.is_set():
            raise OmrCancelled()
        update_job(job, current_page=number, message=f"辨識第 {number} 頁", chunks_done=done)
        page = load_document(document_id)["pages"][number - 1]
        cached = next((c for c in reversed(page["candidates"])
                       if c.get("cache_key") == key and c["state"] in {"ready", "partial"}
                       and c.get("output_hashes") and all(Path(p).is_file() and file_hash(p) == digest
                           for p, digest in c["output_hashes"].items())), None)
        if cached and not force:
            update_job(job, chunks_done=done + 1, message=f"第 {number} 頁使用已保存結果")
            continue
        candidate_id = uuid.uuid4().hex
        output = document_dir(document_id) / "pages" / f"{number:05d}" / "candidates" / candidate_id
        output.mkdir(parents=True, exist_ok=True)
        candidate: dict[str, Any] = {"id": candidate_id, "page": number, "engine": engine,
                                    "engine_info": info, "cache_key": key, "state": "failed",
                                    "musicxml_paths": [], "native_paths": [], "issues": [],
                                    "quality": [], "created_at": time.time(), "elapsed_sec": 0,
                                    "log_path": str(output / "engine.log")}
        started = time.monotonic()
        try:
            pdf, image = materialize_page(document_id, number)
            result = transcribe_page(engine, pdf, image, output, job.cancel_event, timeout)
            candidate.update(result)
            if not result["musicxml_paths"]:
                tail = Path(result["log_path"]).read_text(errors="replace")[-1800:]
                raise ValueError("本頁未產出 MusicXML。" + tail)
            candidate["state"] = "ready"
            for path in result["musicxml_paths"]:
                quality = inspect_score(path).to_dict()
                for part in quality["parts"]:
                    part.pop("events", None)
                candidate["quality"].append(quality)
                candidate["issues"].extend(quality["issues"])
            if any(q["state"] == "failed" for q in candidate["quality"]):
                candidate["state"] = "failed"
            if result["exit_code"] or result["engine_warnings"]:
                candidate["issues"].append({"code": "engine_warning", "severity": "error",
                                             "message": "引擎回報例外或警告；即使可開啟也可能缺譜。"})
            if result["truncated"]:
                candidate["issues"].append({"code": "truncated", "severity": "error",
                                             "message": "模型輸出達到長度上限，內容可能被截斷。"})
            if len(result["musicxml_paths"]) > 1:
                candidate["issues"].append({"code": "multiple_outputs", "severity": "warning",
                                             "message": "本頁產生多份樂譜，需逐份核對並選擇樂章。"})
            for warning in result.get("metadata", {}).get("conversion_warnings", []):
                candidate["issues"].append({"code": "conversion_warning", "severity": "warning", "message": warning})
            if candidate["issues"] and candidate["state"] != "failed":
                candidate["state"] = "partial"
            candidate["output_hashes"] = {p: file_hash(p) for p in result["musicxml_paths"]}
        except OmrCancelled:
            candidate["state"] = "cancelled"
            candidate["issues"].append({"code": "cancelled", "severity": "warning", "message": "本頁已取消，沒有取代原候選。"})
            candidate["elapsed_sec"] = round(time.monotonic() - started, 2)
            append_candidate(document_id, number, candidate)
            raise
        except Exception as error:
            candidate["state"] = "failed"
            candidate["issues"].append({"code": "recognition_failed", "severity": "error", "message": str(error)})
        candidate["elapsed_sec"] = round(time.monotonic() - started, 2)
        append_candidate(document_id, number, candidate)
        update_job(job, chunks_done=done + 1)
    return load_document(document_id)


def find_candidate(document_id: str, page: int, candidate_id: str) -> dict[str, Any]:
    document = load_document(document_id)
    if not 1 <= page <= document["page_count"]:
        raise ValueError("頁碼超出範圍")
    candidate: dict[str, Any] | None = next(
        (c for c in document["pages"][page - 1]["candidates"] if c["id"] == candidate_id), None)
    if candidate is None:
        raise ValueError("找不到辨識候選")
    return candidate


def candidate_xml(document_id: str, page: int, candidate_id: str, output_index: int = 0) -> str:
    from xml.etree import ElementTree as ET
    candidate = find_candidate(document_id, page, candidate_id)
    paths = candidate["musicxml_paths"]
    if not 0 <= output_index < len(paths):
        raise ValueError("找不到指定樂譜輸出")
    root = read_score_xml(paths[output_index])
    context: dict[tuple[str, ...], dict[tuple[str, str], ET.Element]] = {}
    for previous in load_document(document_id)["pages"][:page - 1]:
        if previous["excluded_reason"]:
            continue
        selected = next((c for c in previous["candidates"] if c["id"] == previous["selected_id"]), None)
        if selected is None:
            context.clear()
            continue
        tree = read_score_xml(selected["musicxml_paths"][previous.get("selected_output_index", 0)])
        if root.findtext("movement-title") and tree.findtext("movement-title") and root.findtext("movement-title") != tree.findtext("movement-title"):
            context.clear()
            continue
        definitions = {p.get("id"): p for p in tree.findall("part-list/score-part")}
        keys = [part_identity(p, definitions.get(p.get("id"))) for p in tree.findall("part")]
        for part, key in zip(tree.findall("part"), keys):
            if not key[0] or keys.count(key) != 1:
                context.pop(key, None)
                continue
            values = context.setdefault(key, {})
            for item in part.findall("measure/attributes/*"):
                if item.tag in {"divisions", "key", "time", "clef", "staves", "transpose"}:
                    values[(item.tag, item.get("number", ""))] = item
    definitions = {p.get("id"): p for p in root.findall("part-list/score-part")}
    for part in root.findall("part"):
        key = part_identity(part, definitions.get(part.get("id")))
        measure = part.find("measure")
        if key not in context or measure is None:
            continue
        attributes = measure.find("attributes")
        if attributes is None:
            attributes = ET.Element("attributes")
            measure.insert(0, attributes)
        for (tag, _), value in context[key].items():
            if attributes.find(tag) is None:
                for (kind, _number), item in context[key].items():
                    if kind == tag:
                        attributes.append(copy.deepcopy(item))
    return '<?xml version="1.0" encoding="utf-8"?>\n' + ET.tostring(root, encoding="unicode")


def import_edit(document_id: str, page: int, path: str) -> dict[str, Any]:
    document = load_document(document_id)
    if not 1 <= page <= document["page_count"]:
        raise ValueError("頁碼超出範圍")
    source = Path(path).expanduser().resolve(strict=True)
    quality = inspect_score(source).to_dict()
    if quality["state"] == "failed":
        raise ValueError("修正版沒有可匯入的樂譜內容")
    candidate_id = uuid.uuid4().hex
    root = document_dir(document_id) / "pages" / f"{page:05d}" / "candidates" / candidate_id
    root.mkdir(parents=True)
    destination = root / ("corrected" + source.suffix)
    shutil.copy2(source, destination)
    for part in quality["parts"]:
        part.pop("events", None)
    append_candidate(document_id, page, {
        "id": candidate_id, "page": page, "engine": "manual", "state": quality["state"],
        "musicxml_paths": [str(destination)], "native_paths": [], "issues": quality["issues"],
        "quality": [quality], "created_at": time.time(), "elapsed_sec": 0,
        "output_hashes": {str(destination): file_hash(destination)}, "source_edit": str(source),
    })
    return load_document(document_id)


def editable_copy(document_id: str, page: int, candidate_id: str) -> dict[str, str]:
    candidate = find_candidate(document_id, page, candidate_id)
    paths = [p for p in candidate["native_paths"] if p.endswith(".omr")] or candidate["musicxml_paths"]
    if not paths:
        raise ValueError("這個候選沒有可供編輯的檔案")
    root = document_dir(document_id) / "edits" / uuid.uuid4().hex
    root.mkdir(parents=True)
    target = root / Path(paths[0]).name
    shutil.copy2(paths[0], target)
    return {"path": str(target)}


def assembly_plan(document_id: str) -> dict[str, Any]:
    from .quality import part_identity
    document = load_document(document_id)
    segments: list[dict[str, Any]] = []
    targets = []
    identities: dict[tuple[str, ...], list[str]] = {}
    for page in document["pages"]:
        if page["excluded_reason"]:
            continue
        candidate = next((c for c in page["candidates"] if c["id"] == page["selected_id"]), None)
        if candidate is None or not candidate["musicxml_paths"]:
            continue
        root = read_score_xml(candidate["musicxml_paths"][page.get("selected_output_index", 0)])
        definitions = {p.get("id", ""): p for p in root.findall("part-list/score-part")}
        first = not segments
        parts = []
        for part in root.findall("part"):
            part_id = part.get("id", "")
            definition = definitions.get(part_id)
            identity = part_identity(part, definition)
            name = definition.findtext("part-name", part_id) if definition is not None else part_id
            if first:
                targets.append({"id": part_id, "name": name})
                identities.setdefault(identity, []).append(part_id)
            matches = identities.get(identity, [])
            parts.append({"key": f"{len(segments)}:{part_id}", "id": part_id, "name": name,
                          "suggested": part_id if first else matches[0] if len(matches) == 1 else None})
        segments.append({"page": page["number"], "parts": parts})
    return {"targets": targets, "segments": segments}


def compare_candidates(document_id: str, page: int, left: str, right: str) -> dict[str, Any]:
    a, b = [find_candidate(document_id, page, c) for c in (left, right)]
    if len(a["musicxml_paths"]) != 1 or len(b["musicxml_paths"]) != 1:
        return {"aligned": False, "differences": [], "message": "請先分別核對多份樂譜輸出。"}
    return compare_scores(a["musicxml_paths"][0], b["musicxml_paths"][0])


def finalize_document(document_id: str, acknowledge_issues: bool = False,
                      mappings: dict[str, str] | None = None) -> dict[str, Any]:
    document = load_document(document_id)
    paths: list[str] = []
    selections: list[dict[str, Any]] = []
    issues: list[dict[str, Any]] = []
    for page in document["pages"]:
        if page["excluded_reason"]:
            selections.append({"page": page["number"], "excluded_reason": page["excluded_reason"]})
            issues.append({"code": "excluded_page", "message": f"第 {page['number']} 頁已排除：{page['excluded_reason']}"})
            continue
        candidate = next((c for c in page["candidates"] if c["id"] == page["selected_id"]), None)
        if candidate is None or candidate["state"] not in {"ready", "partial"}:
            raise ValueError(f"第 {page['number']} 頁尚無可用結果；請重讀或註明排除原因。")
        index = page.get("selected_output_index", 0)
        if len(candidate["musicxml_paths"]) > 1:
            issues.append({"code": "selected_output", "message": f"第 {page['number']} 頁只匯入明確選取的第 {index + 1} 份輸出，其餘仍保存。"})
        path = candidate["musicxml_paths"][index]
        quality = inspect_score(path)
        for issue in quality.to_dict()["issues"] + candidate["issues"]:
            tagged = {**issue, "page": page["number"]}
            if tagged not in issues:
                issues.append(tagged)
        paths.append(path)
        selections.append({"page": page["number"], "candidate_id": candidate["id"],
                           "engine": candidate["engine"], "output_index": index,
                           "path": path, "sha256": file_hash(path)})
    if not paths:
        raise ValueError("沒有可匯入的樂譜頁")
    if issues and not acknowledge_issues:
        raise ValueError("有缺漏、警告或排除頁面，請先核對並確認保留這些問題。")
    root = document_dir(document_id) / "exports"
    root.mkdir(exist_ok=True)
    name = Path(document["source_name"]).stem
    destination = root / f"{name}-辨識-{uuid.uuid4().hex[:8]}.musicxml"
    if len(paths) == 1:
        from xml.etree import ElementTree as ET
        ET.ElementTree(read_score_xml(paths[0])).write(destination, encoding="utf-8", xml_declaration=True)
        measure_map = []
    else:
        measure_map = stitch_xml_files(paths, str(destination), mappings)
    manifest = {"document_id": document_id, "source_path": document["source_path"],
                "selections": selections, "issues": issues, "measure_map": measure_map,
                "part_mappings": mappings or {},
                "acknowledged": acknowledge_issues, "musicxml_path": str(destination)}
    provenance = destination.with_suffix(".omr.json")
    provenance.write_text(json.dumps(manifest, ensure_ascii=False, indent=2))
    return {"musicxml_path": str(destination), "provenance_path": str(provenance), "issues": issues}
