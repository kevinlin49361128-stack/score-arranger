"""Local runtime guard; dependency installation is a separate explicit step."""
from __future__ import annotations

import os
from pathlib import Path
import sys
from typing import Any

HERE = Path(__file__).resolve().parent
os.environ.setdefault("MPLCONFIGDIR", str(HERE / "cache/matplotlib"))
os.environ.setdefault("NUMBA_CACHE_DIR", str(HERE / "cache/numba"))
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
network_attempts: list[str] = []


def audit(event: str, arguments: tuple[Any, ...]) -> None:
    if event in ("socket.connect", "socket.getaddrinfo"):
        network_attempts.append(event)
        raise RuntimeError("Network is disabled for isolated Matchmaker probes")


sys.addaudithook(audit)
