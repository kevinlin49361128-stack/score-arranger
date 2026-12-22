"""Optional isolated piano AMT CLI. Requires explicit local weights, never downloads."""
from __future__ import annotations
import os
from pathlib import Path
import shutil
import tempfile
import threading
from typing import Any
from core.omr.process import run_process

def status() -> dict[str, Any]:
    executable=os.environ.get("SCORE_ARRANGER_TRANSKUN") or shutil.which("transkun")
    weight=os.environ.get("SCORE_ARRANGER_TRANSKUN_WEIGHT","")
    config=os.environ.get("SCORE_ARRANGER_TRANSKUN_CONF","")
    available=bool(executable and Path(executable).is_file() and os.access(executable,os.X_OK)
                   and weight and config and Path(weight).is_file() and Path(config).is_file())
    return {"available":available,"version":None,"missing":[] if available else ["transkun／本機權重設定"],
            "install_hints":{} if available else {"transkun":"實驗鋼琴引擎；請在獨立環境安裝官方 Transkun，設定 SCORE_ARRANGER_TRANSKUN、SCORE_ARRANGER_TRANSKUN_WEIGHT、SCORE_ARRANGER_TRANSKUN_CONF。主程式不下載模型。"}}

def transcribe(audio_path: str, output_dir: str | None=None) -> str:
    if not status()["available"]:raise RuntimeError(status()["install_hints"]["transkun"])
    source=Path(audio_path).resolve(strict=True)
    if source.suffix.lower() not in {".wav",".mp3",".m4a",".flac",".ogg",".aac"}:raise ValueError("不支援的錄音格式")
    output=Path(output_dir or tempfile.mkdtemp(prefix="score-transkun-"));output.mkdir(parents=True,exist_ok=True)
    midi=output/"original-transcription.mid"
    command=[os.environ.get("SCORE_ARRANGER_TRANSKUN") or shutil.which("transkun") or "",str(source),str(midi),
             "--weight",os.environ["SCORE_ARRANGER_TRANSKUN_WEIGHT"],"--conf",os.environ["SCORE_ARRANGER_TRANSKUN_CONF"],"--device","cpu"]
    env={**os.environ,"HF_HUB_OFFLINE":"1","TRANSFORMERS_OFFLINE":"1"}
    code=run_process(command,output/"transkun.log",threading.Event(),600,env)
    if code!=0 or not midi.is_file() or midi.stat().st_size==0:raise RuntimeError("Transkun 未完成；請檢查本機輸出日誌")
    from music21 import converter
    score=converter.parse(str(midi));path=output/"transcription.musicxml";score.write("musicxml",fp=str(path))
    return str(path)
