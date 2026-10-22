"""可取消的外部辨識程序；日誌寫檔以免管線緩衝區阻塞。"""
from __future__ import annotations

import os
import atexit
import signal
import subprocess
import threading
import time
from pathlib import Path

from core.omr_jobs import OmrCancelled

_active: dict[subprocess.Popen, threading.Event] = {}
_active_lock = threading.Lock()


def shutdown_processes() -> None:
    with _active_lock:
        active = list(_active.items())
    for process, cancel in active:
        cancel.set()
        try:
            process.wait(timeout=4)
        except subprocess.TimeoutExpired:
            if os.name == "nt":
                subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                               stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
            else:
                try:
                    os.killpg(process.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
            process.wait(timeout=2)


atexit.register(shutdown_processes)


def run_process(command: list[str], log_path: Path, cancel: threading.Event,
                timeout: float = 600, env: dict[str, str] | None = None,
                cwd: str | None = None) -> int:
    if cancel.is_set():
        raise OmrCancelled()
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("w", encoding="utf-8") as log:
        process = subprocess.Popen(command, stdout=log, stderr=subprocess.STDOUT,
                                   env=env, cwd=cwd, start_new_session=os.name != "nt")
        with _active_lock:
            _active[process] = cancel
        start = time.monotonic()
        try:
            while process.poll() is None:
                if cancel.wait(0.15):
                    raise OmrCancelled()
                if time.monotonic() - start > timeout:
                    raise TimeoutError(f"辨識超過 {timeout:g} 秒；可重試本頁或更換引擎。")
            if cancel.is_set():
                raise OmrCancelled()
            return process.returncode
        finally:
            if process.poll() is None:
                if os.name == "nt":
                    subprocess.run(["taskkill", "/PID", str(process.pid), "/T", "/F"],
                                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=False)
                else:
                    try:
                        os.killpg(process.pid, signal.SIGTERM)
                    except ProcessLookupError:
                        pass
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    if os.name != "nt":
                        try:
                            os.killpg(process.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                    else:
                        process.kill()
                    process.wait(timeout=2)
            with _active_lock:
                _active.pop(process, None)
