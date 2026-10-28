"""A local binary pipe to the isolated Python follower; bounded pending PCM."""
from __future__ import annotations

import json
from pathlib import Path
import queue
import subprocess
import threading
import time
from typing import Any

from .protocol import write_packet
from .transport import BoundedInbox, Packet


class Sidecar:
    def __init__(self, python: Path, worker: Path, compiled: Path, stderr: Path,
                 *, stall_sequence: int = -1, stall_ms: float = 200,
                 crash_sequence: int = -1) -> None:
        self.inbox = BoundedInbox(1, 48000)
        self.results: queue.Queue[dict[str, Any]] = queue.Queue()
        self.error: str | None = None
        self.done = threading.Event()
        self._closed = False
        self._stderr = stderr.open('x')
        try:
            self.process = subprocess.Popen(
                [str(python), str(worker), '--compiled', str(compiled),
                 '--stall-sequence', str(stall_sequence), '--stall-ms', str(stall_ms),
                 '--crash-sequence', str(crash_sequence)],
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=self._stderr)
        except BaseException:
            self._stderr.close()
            raise
        # One background owner for pipe round-trips. Parent can keep producing
        # while a slow child computes; unlike the earlier synchronous probe.
        self._ready: queue.Queue[dict[str, Any]] = queue.Queue(maxsize=1)
        self._thread = threading.Thread(target=self._serve, name='shadow-pipe', daemon=True)
        try:
            self._thread.start()
            self.ready = self._ready.get(timeout=60)
        except queue.Empty:
            self.close(abort=True)
            raise RuntimeError('sidecar_prepare_timeout')
        except BaseException:
            self.close(abort=True)
            raise
        if self.ready.get('type') != 'ready':
            self.close(abort=True)
            raise RuntimeError(f'sidecar_prepare_failed: {self.ready}')

    def _read(self) -> dict[str, Any]:
        assert self.process.stdout is not None
        raw = self.process.stdout.readline(1024 * 1024 + 1)
        if not raw or len(raw) > 1024 * 1024:
            raise RuntimeError('sidecar_eof_or_oversized_response')
        value = json.loads(raw)
        if not isinstance(value, dict) or value.get('type') == 'fault':
            raise RuntimeError(f'sidecar_fault: {value}')
        return value

    def _serve(self) -> None:
        prepared = False
        try:
            self._ready.put(self._read())
            prepared = True
            assert self.process.stdin is not None
            while (packet := self.inbox.get()) is not None:
                dispatched = time.perf_counter()
                write_packet(self.process.stdin, packet)
                result = self._read()
                received = time.perf_counter()
                if (result.get('type') != 'result' or result.get('sequence') != packet.sequence
                        or result.get('epoch') != packet.epoch):
                    raise RuntimeError('sidecar_response_mismatch')
                result.update({'parent_dispatch_clock': dispatched, 'parent_receive_clock': received,
                               'parent_clock_domain': 'parent_perf_counter',
                               'pipe_roundtrip_ms': (received-dispatched)*1000})
                self.results.put(result)
            write_packet(self.process.stdin, None)
            if self._read().get('type') != 'stopped':
                raise RuntimeError('sidecar_missing_stop_ack')
        except Exception as error:
            self.error = f'{type(error).__name__}: {error}'
            self.inbox.close(discard=True)
            if not prepared:
                self._ready.put({'type': 'fault', 'reason': self.error})
            self.results.put({'type': 'fault', 'reason': self.error})
        finally:
            # The final result/fault is queued before this signal. Consumers
            # can safely wait for done AND an empty queue at source EOF.
            self.done.set()

    def put(self, packet: Packet) -> None:
        self.inbox.put(packet)

    def drain(self) -> list[dict[str, Any]]:
        values = []
        while True:
            try:
                values.append(self.results.get_nowait())
            except queue.Empty:
                return values

    def close(self, *, abort: bool = False) -> None:
        if self._closed:
            return
        self._closed = True
        self.inbox.close(discard=abort)
        if abort and self.process.poll() is None:
            self.process.terminate()
        if self._thread.ident is not None:
            self._thread.join(timeout=10)
        if self._thread.is_alive() or self.process.poll() is None:
            try:
                self.process.wait(timeout=2)
            except subprocess.TimeoutExpired:
                self.process.terminate()
                try:
                    self.process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    self.process.kill()
                    self.process.wait(timeout=2)
        for pipe in (self.process.stdin, self.process.stdout):
            if pipe:
                pipe.close()
        self._stderr.close()
