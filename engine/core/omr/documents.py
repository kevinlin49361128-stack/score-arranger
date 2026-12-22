"""保存來源 PDF、頁面與辨識候選；所有 PDFium 操作皆由同一把鎖保護。"""
from __future__ import annotations

import base64
import json
import os
import re
import shutil
import threading
from pathlib import Path
from typing import Any

from .quality import file_hash

_pdf_lock = threading.Lock()
_document_lock = threading.RLock()


def omr_home() -> Path:
    root = Path(os.environ.get("SCORE_ARRANGER_OMR_HOME",
                               str(Path.home() / ".score-arranger" / "omr")))
    root.mkdir(parents=True, exist_ok=True)
    return root


def document_dir(document_id: str) -> Path:
    if not re.fullmatch(r"[a-f0-9]{64}", document_id):
        raise ValueError("無效的讀譜文件代碼")
    return omr_home() / document_id


def load_document(document_id: str) -> dict[str, Any]:
    with _document_lock:
        manifest: dict[str, Any] = json.loads((document_dir(document_id) / "manifest.json").read_text())
        return manifest


def save_document(document: dict[str, Any]) -> None:
    with _document_lock:
        path = document_dir(document["document_id"]) / "manifest.json"
        temporary = path.with_suffix(".tmp")
        temporary.write_text(json.dumps(document, ensure_ascii=False, indent=2))
        temporary.replace(path)


def prepare_document(path: str) -> dict[str, Any]:
    import pypdfium2 as pdfium

    source = Path(path).expanduser().resolve(strict=True)
    if source.suffix.lower() != ".pdf":
        raise ValueError("請選擇 PDF 樂譜")
    document_id = file_hash(source)
    root = document_dir(document_id)
    with _document_lock:
        if (root / "manifest.json").is_file():
            return load_document(document_id)
        root.mkdir(parents=True, exist_ok=True)
        original = root / "source.pdf"
        shutil.copy2(source, original)
        if file_hash(original) != document_id:
            raise ValueError("PDF 在讀取期間被修改，請重新匯入")
        with _pdf_lock, pdfium.PdfDocument(original) as pdf:
            pages = []
            for index in range(len(pdf)):
                width, height = pdf.get_page_size(index)
                pages.append({"number": index + 1, "width": width, "height": height,
                              "candidates": [], "selected_id": None, "excluded_reason": None})
        if not pages:
            raise ValueError("PDF 沒有可處理的頁面")
        document = {"document_id": document_id, "source_path": str(original),
                    "source_name": source.name, "source_sha256": document_id,
                    "page_count": len(pages), "pages": pages, "schema_version": 1}
        save_document(document)
        return document


def materialize_page(document_id: str, number: int) -> tuple[Path, Path]:
    import pypdfium2 as pdfium

    document = load_document(document_id)
    if not 1 <= number <= document["page_count"]:
        raise ValueError("頁碼超出 PDF 範圍")
    root = document_dir(document_id) / "pages" / f"{number:05d}"
    root.mkdir(parents=True, exist_ok=True)
    pdf_path, image_path = root / "source.pdf", root / "source.png"
    with _pdf_lock:
        if pdf_path.exists() and image_path.exists():
            return pdf_path, image_path
        with pdfium.PdfDocument(document["source_path"]) as original:
            with pdfium.PdfDocument.new() as single:
                single.import_pages(original, [number - 1])
                single.save(pdf_path)
            page = original[number - 1]
            width, height = page.get_size()
            scale = min(300 / 72, (16_000_000 / (width * height)) ** 0.5)
            bitmap = page.render(scale=scale)
            bitmap.to_pil().convert("RGB").save(image_path)
            bitmap.close()
            page.close()
    return pdf_path, image_path


def preview_page(document_id: str, number: int) -> str:
    from PIL import Image
    import io

    _, image = materialize_page(document_id, number)
    with Image.open(image) as original:
        original.thumbnail((1600, 2200))
        buffer = io.BytesIO()
        original.save(buffer, format="PNG")
    return "data:image/png;base64," + base64.b64encode(buffer.getvalue()).decode("ascii")


def append_candidate(document_id: str, number: int, candidate: dict[str, Any]) -> None:
    with _document_lock:
        document = load_document(document_id)
        page = document["pages"][number - 1]
        page["candidates"].append(candidate)
        if page["selected_id"] is None and candidate["state"] in {"ready", "partial"} and len(candidate["musicxml_paths"]) == 1:
            page["selected_id"] = candidate["id"]
            page["selected_output_index"] = 0
        save_document(document)


def select_candidate(document_id: str, number: int, candidate_id: str | None,
                     excluded_reason: str | None = None, output_index: int = 0) -> dict[str, Any]:
    with _document_lock:
        document = load_document(document_id)
        if not 1 <= number <= document["page_count"]:
            raise ValueError("頁碼超出 PDF 範圍")
        page = document["pages"][number - 1]
        if candidate_id is not None and not any(c["id"] == candidate_id and c["state"] in {"ready", "partial"}
                                                and 0 <= output_index < len(c["musicxml_paths"])
                                                for c in page["candidates"]):
            raise ValueError("找不到可匯入的辨識候選")
        if excluded_reason is not None and not excluded_reason.strip():
            raise ValueError("排除頁面時請註明原因，例如封面或文字說明頁")
        page["selected_id"] = candidate_id
        page["selected_output_index"] = output_index
        page["excluded_reason"] = excluded_reason
        save_document(document)
        return document
