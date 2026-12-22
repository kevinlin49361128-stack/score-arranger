"""OMR 引擎登錄與獨立程序介面。"""
from __future__ import annotations

import json
import hashlib
import os
import sys
import threading
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from .audiveris import _audiveris_env, detect_audiveris
from .homr_engine import detect_homr
from .process import run_process


@dataclass
class EngineInfo:
    id: str
    name: str
    available: bool
    version: str | None
    description: str
    hint: str
    experimental: bool = False
    model: str | None = None
    revision: str | None = None
    settings_sha256: str | None = None


def engine_home(engine: str) -> Path:
    return Path(os.environ.get("SCORE_ARRANGER_OMR_ENGINES",
                               str(Path.home() / ".score-arranger" / "omr-engines"))) / engine


def neural_config(engine: str) -> dict[str, Any]:
    if engine not in {"smt", "legato"}:
        raise ValueError("不支援的模型引擎")
    path = engine_home(engine) / "installation.json"
    return json.loads(path.read_text()) if path.is_file() else {}


def engine_info(engine: str) -> EngineInfo:
    if engine == "audiveris":
        status = detect_audiveris()
        return EngineInfo(engine, "Audiveris", status.available, status.version,
                          "一般印刷樂譜；可保留原生編輯檔。",
                          "；".join(status.install_hints.values()))
    if engine == "homr":
        homr_status = detect_homr()
        return EngineInfo(engine, "homr", homr_status.available, homr_status.version,
                          "逐頁影像辨識；匯入後需校對。",
                          "；".join(homr_status.install_hints.values()), True)
    if engine not in {"smt", "legato"}:
        raise ValueError(f"不支援的 OMR 引擎：{engine}")
    config = neural_config(engine)
    python = config.get("python", "")
    repository = config.get("repository", "")
    model_dir = config.get("model_dir", "")
    available = bool(config.get("verified") and Path(python).is_file()
                     and Path(repository).is_dir() and Path(model_dir, "config.json").is_file()
                     and list(Path(model_dir).glob("*.safetensors")))
    hint = config.get("unavailable_reason") or (
        "尚未安裝鋼琴整頁模型，請依 OMR 安裝文件建立獨立環境。" if engine == "smt"
        else "需先取得 LEGATO 與 Llama 模型存取權，並設定獨立執行環境。")
    return EngineInfo(engine, "SMT／SMT++" if engine == "smt" else "LEGATO",
                      available, config.get("code_revision"),
                      "實驗：整頁鋼琴譜，不適用任意管弦樂總譜。" if engine == "smt"
                      else "實驗：多種印刷編制，保留原始 ABC 供校對。",
                      "" if available else hint, True, config.get("model"), config.get("model_revision"),
                      hashlib.sha256(json.dumps(config, sort_keys=True).encode()).hexdigest())


def list_engines() -> list[dict[str, Any]]:
    return [asdict(engine_info(engine)) for engine in ("audiveris", "homr", "smt", "legato")]


def transcribe_page(engine: str, pdf: Path, image: Path, output: Path,
                    cancel: threading.Event, timeout: float) -> dict[str, Any]:
    output.mkdir(parents=True, exist_ok=True)
    log = output / "engine.log"
    native: list[str] = []
    metadata: dict[str, Any] = {}
    if engine == "audiveris":
        status = detect_audiveris()
        if not status.available or not status.audiveris_path:
            raise RuntimeError("Audiveris 尚未安裝或無法啟動")
        command = [status.audiveris_path, "-batch", "-export", "-output", str(output), "--", str(pdf)]
        code = run_process(command, log, cancel, timeout, _audiveris_env())
        native = [str(p) for p in output.rglob("*.omr")]
    elif engine == "homr":
        import shutil
        homr_status = detect_homr()
        if not homr_status.available or not homr_status.homr_path:
            raise RuntimeError("homr 尚未安裝或無法啟動")
        local_image = output / "input.png"
        shutil.copy2(image, local_image)
        code = run_process([homr_status.homr_path, str(local_image)], log, cancel, timeout)
    else:
        config = neural_config(engine)
        if not engine_info(engine).available:
            raise RuntimeError(engine_info(engine).hint)
        base = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parents[2]))
        worker = base / "omr_workers" / "recognize.py"
        command = [config["python"], str(worker), "--engine", engine,
                   "--config", str(engine_home(engine) / "installation.json"),
                   "--image", str(image), "--output", str(output)]
        code = run_process(command, log, cancel, timeout)
        meta_path = output / "prediction.json"
        if meta_path.is_file():
            metadata = json.loads(meta_path.read_text())
            native = [str(output / name) for name in metadata.get("native_files", [])]
        if code == 0:
            try:
                _convert_prediction(engine, output, metadata)
            except Exception as error:
                metadata["conversion_error"] = str(error)
                metadata.setdefault("conversion_warnings", []).append(f"轉成 MusicXML 失敗：{error}")
                (output / "prediction.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2))
                with log.open("a") as stream:
                    stream.write(f"\nConversion ERROR: {error}\n")
    paths = sorted({str(p) for ext in ("*.mxl", "*.musicxml", "*.xml") for p in output.rglob(ext)
                    if p.is_file() and p.stat().st_size > 0})
    log_text = log.read_text(errors="replace")
    problems = [line.strip() for line in log_text.splitlines()
                if any(word in line for word in (" WARN ", " ERROR ", "Exception", "flagged as invalid"))]
    return {"musicxml_paths": paths, "native_paths": native,
            "exit_code": code, "log_path": str(log), "engine_warnings": problems,
            "truncated": bool(metadata.get("truncated")), "metadata": metadata}


def _convert_prediction(engine: str, output: Path, metadata: dict[str, Any]) -> None:
    import warnings
    from music21 import converter

    if engine == "smt":
        native = output / "prediction.krn"
        with warnings.catch_warnings(record=True) as caught:
            score = converter.parse(str(native), format="humdrum", forceSource=True)
            score.write("musicxml", fp=str(output / "prediction.musicxml"))
        metadata["conversion_warnings"] = [str(w.message) for w in caught]
    # LEGATO 的 worker 直接呼叫 abc2xml，不使用會裁短／補休止的 cleanup_abc。
    (output / "prediction.json").write_text(json.dumps(metadata, ensure_ascii=False, indent=2))
