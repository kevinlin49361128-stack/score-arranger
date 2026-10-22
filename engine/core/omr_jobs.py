"""C3: 背景 OMR 作業 — 非阻塞執行 + 進度 + 取消。

引擎主迴圈是循序的, 但 omr_start 起一條背景執行緒後「立刻回傳」, 主迴圈
即可繼續服務 omr_status / omr_cancel 輪詢 (不需改主迴圈的併發模型)。
作業狀態存共享 registry, 由 lock 保護 (背景緒寫、主緒讀)。

進度由分頁 (chunk) 完成數提供 (見 omr_stitch / audiveris chunked runner) ——
不必去 parse Audiveris log 的格式, 較穩。
"""
from __future__ import annotations

import copy
import threading
import uuid
from dataclasses import dataclass, field
from typing import Any, Callable, Optional


class OmrCancelled(Exception):
    """使用者取消 OMR 作業。"""


@dataclass
class OmrJob:
    job_id: str
    state: str = "running"  # running | done | error | cancelled
    chunks_done: int = 0
    chunks_total: int = 0
    result_path: Optional[str] = None
    error: Optional[str] = None
    result: Optional[dict[str, Any]] = None
    document_id: Optional[str] = None
    current_page: Optional[int] = None
    message: str = "等待辨識"
    phase: str = "queued"
    cancel_event: threading.Event = field(default_factory=threading.Event)


_jobs: "dict[str, OmrJob]" = {}
_lock = threading.Lock()
_runner_lock = threading.Lock()
_JOB_KEEP = 8  # 已結束作業留最近幾個, registry 不無限長大


def update_job(job: OmrJob, **changes: Any) -> None:
    with _lock:
        for key, value in changes.items():
            if key not in {"chunks_done", "chunks_total", "document_id", "current_page", "message", "phase"}:
                raise ValueError(f"不支援的作業欄位：{key}")
            setattr(job, key, value)


def start_job(run: Callable[[OmrJob], str | dict[str, Any]]) -> str:
    """起一個背景 OMR 作業。

    run(job) 執行實際 OMR: 可讀 job.cancel_event 判斷取消、更新
    job.chunks_done/total 回報進度, 回傳結果路徑。回傳 job_id。
    """
    job = OmrJob(job_id=uuid.uuid4().hex[:12])
    with _lock:
        _jobs[job.job_id] = job
        _gc_locked()

    def _worker() -> None:
        acquired = False
        try:
            while not acquired:
                if job.cancel_event.is_set():
                    raise OmrCancelled()
                acquired = _runner_lock.acquire(timeout=0.1)
            update_job(job, phase="processing", message="準備頁面")
            result = run(job)
            with _lock:
                if job.cancel_event.is_set():
                    job.state = "cancelled"
                    job.phase = "cancelled"
                    job.message = "已取消；完成的頁面已保留"
                else:
                    if isinstance(result, str):
                        job.result_path = result
                    else:
                        job.result = result
                        job.result_path = result.get("musicxml_path")
                    job.state = "done"
                    job.phase = "done"
                    job.message = "辨識完成，請核對結果"
        except OmrCancelled:
            with _lock:
                job.state = "cancelled"
                job.phase = "cancelled"
                job.message = "已取消；完成的頁面已保留"
        except Exception as e:  # noqa: BLE001 — 背景緒須吞例外, 經 status 回報
            with _lock:
                job.state = "error"
                job.error = f"{type(e).__name__}: {e}"
                job.phase = "error"
        finally:
            if acquired:
                _runner_lock.release()

    threading.Thread(target=_worker, daemon=True).start()
    return job.job_id


def job_status(job_id: str) -> Optional[dict[str, Any]]:
    with _lock:
        job = _jobs.get(job_id)
        if job is None:
            return None
        progress = (
            job.chunks_done / job.chunks_total if job.chunks_total else 0.0
        )
        return {
            "state": job.state,
            "chunks_done": job.chunks_done,
            "chunks_total": job.chunks_total,
            "progress": round(progress, 4),
            "result_path": job.result_path,
            "error": job.error,
            "job_id": job.job_id,
            "result": copy.deepcopy(job.result),
            "document_id": job.document_id,
            "current_page": job.current_page,
            "message": job.message,
            "phase": job.phase,
        }


def cancel_job(job_id: str) -> bool:
    """要求取消 (set cancel_event); 實際中止由 runner 在安全點處理。"""
    with _lock:
        job = _jobs.get(job_id)
        if job is None or job.state != "running":
            return False
        job.cancel_event.set()
        return True


def _gc_locked() -> None:
    """已結束作業只留最近 _JOB_KEEP 個 (呼叫端須持 _lock)。"""
    finished = [j for j in _jobs.values() if j.state != "running"]
    for j in finished[:-_JOB_KEEP] if len(finished) > _JOB_KEEP else []:
        _jobs.pop(j.job_id, None)
