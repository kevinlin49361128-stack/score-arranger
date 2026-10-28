"""Bounded causal PCM transport and explicit clock-domain contracts (stdlib)."""
from __future__ import annotations

from collections import deque
from dataclasses import dataclass
import math
import threading


@dataclass(frozen=True)
class Packet:
    epoch: int
    sequence: int
    first_sample: int
    sample_rate: int
    count: int
    pcm: bytes

    @property
    def end_sample(self) -> int:
        return self.first_sample + self.count

    def validate(self) -> None:
        integers = (self.epoch, self.sequence, self.first_sample, self.sample_rate, self.count)
        if any(type(x) is not int for x in integers):
            raise ValueError("non_integer_envelope")
        if self.epoch < 1 or min(self.sequence, self.first_sample) < 0:
            raise ValueError("invalid_envelope")
        if not 8000 <= self.sample_rate <= 192000 or not 1 <= self.count <= 19200:
            raise ValueError("invalid_pcm_size_or_rate")
        if not isinstance(self.pcm, bytes) or len(self.pcm) != self.count * 4:
            raise ValueError("invalid_pcm_bytes")


class BoundedInbox:
    """One consumer, at most capacity queued packets plus one in flight.

    Bounds both item count and source-time span; overload drops oldest pending
    data. Sequence/sample gaps survive into the receiving PCMStream.
    """

    def __init__(self, epoch: int, sample_rate: int, capacity: int = 3,
                 max_samples: int = 4800) -> None:
        if min(epoch, sample_rate, capacity, max_samples) <= 0:
            raise ValueError("invalid_queue_policy")
        self.epoch, self.sample_rate = epoch, sample_rate
        self.capacity, self.max_samples = capacity, max_samples
        self._queue: deque[Packet] = deque()
        self._condition = threading.Condition()
        self._closed = False
        self._sequence = -1
        self._end = 0
        self.drops: list[dict[str, int | str]] = []
        self.high_water_items = 0
        self.high_water_samples = 0

    def put(self, packet: Packet) -> None:
        packet.validate()
        with self._condition:
            if self._closed:
                raise ValueError("queue_closed")
            if packet.epoch != self.epoch or packet.sample_rate != self.sample_rate:
                raise ValueError("wrong_epoch_or_rate")
            if packet.sequence <= self._sequence or packet.first_sample < self._end:
                raise ValueError("duplicate_or_out_of_order")
            if packet.count > self.max_samples:
                raise ValueError("packet_exceeds_time_budget")
            while self._queue and (len(self._queue) >= self.capacity or
                                   packet.end_sample - self._queue[0].first_sample > self.max_samples):
                old = self._queue.popleft()
                self.drops.append({"sequence": old.sequence, "first_sample": old.first_sample,
                                   "end_sample": old.end_sample, "reason": "overload_drop_oldest"})
            self._queue.append(packet)
            self._sequence, self._end = packet.sequence, packet.end_sample
            self.high_water_items = max(self.high_water_items, len(self._queue))
            span = self._queue[-1].end_sample - self._queue[0].first_sample
            self.high_water_samples = max(self.high_water_samples, span)
            self._condition.notify()

    def get(self) -> Packet | None:
        with self._condition:
            while not self._queue and not self._closed:
                self._condition.wait()
            return self._queue.popleft() if self._queue else None

    def close(self, *, discard: bool = False) -> None:
        with self._condition:
            if discard:
                self._queue.clear()
            self._closed = True
            self._condition.notify_all()


@dataclass(frozen=True)
class ClockBridge:
    """Explicit affine conversion. This is a tested contract, not calibration.

    Coefficients must be supplied by a measured bridge. The file replay uses a
    single parent monotonic clock, so it needs no child-clock subtraction.
    """
    source_domain: str
    target_domain: str
    offset: float
    scale: float
    uncertainty_seconds: float
    valid_until_source: float
    epoch: int

    def convert(self, value: float, *, source_domain: str, epoch: int,
                max_uncertainty: float = .01) -> tuple[float, float]:
        numbers = (value, self.offset, self.scale, self.uncertainty_seconds,
                   self.valid_until_source, max_uncertainty)
        if not all(math.isfinite(v) for v in numbers) or self.scale <= 0:
            raise ValueError("invalid_clock_bridge")
        if (epoch != self.epoch or source_domain != self.source_domain or
                value > self.valid_until_source or self.uncertainty_seconds < 0 or
                self.uncertainty_seconds > max_uncertainty):
            raise ValueError("stale_or_uncertain_clock_bridge")
        return value * self.scale + self.offset, self.uncertainty_seconds
