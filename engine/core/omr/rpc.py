"""讀譜工作區的無 session 副作用 RPC。"""
from __future__ import annotations

from typing import Any

from core.omr_jobs import cancel_job, job_status
from .documents import prepare_document, preview_page, select_candidate
from .engines import list_engines
from .workflow import (candidate_xml, compare_candidates, finalize_document,
                       start_document, import_edit, editable_copy, assembly_plan, reviewed_document)


def handle_omr_workflow(params: dict[str, Any]) -> Any:
    operation = params.get("operation")
    data = params.get("args") or {}
    if operation == "engines":
        return list_engines()
    if operation == "prepare":
        document = prepare_document(data["path"])
        return reviewed_document(document["document_id"])
    if operation == "start":
        return {"job_id": start_document(data)}
    if operation == "status":
        status = job_status(data["job_id"])
        if status is None:
            raise ValueError("找不到辨識作業；已完成頁面仍保留於文件中。")
        return status
    if operation == "cancel":
        return {"cancelled": cancel_job(data["job_id"])}
    if operation == "document":
        return reviewed_document(data["document_id"])
    if operation == "preview":
        return preview_page(data["document_id"], data["page"])
    if operation == "candidate":
        return candidate_xml(data["document_id"], data["page"], data["candidate_id"],
                             data.get("output_index", 0))
    if operation == "compare":
        return compare_candidates(data["document_id"], data["page"], data["left"], data["right"])
    if operation == "select":
        return select_candidate(data["document_id"], data["page"], data.get("candidate_id"),
                                data.get("excluded_reason"), data.get("output_index", 0))
    if operation == "edit":
        return import_edit(data["document_id"], data["page"], data["path"])
    if operation == "editable":
        return editable_copy(data["document_id"], data["page"], data["candidate_id"])
    if operation == "assembly":
        return assembly_plan(data["document_id"])
    if operation == "finalize":
        return finalize_document(data["document_id"], data.get("acknowledge_issues", False),
                                 data.get("mappings"))
    raise ValueError(f"不支援的讀譜操作：{operation}")
