"""Versioned JSON header + bounded little-endian float32 PCM bytes.

No pickle, no remote listener; used only over this prototype's child stdin.
"""
from __future__ import annotations

import json
import struct
from typing import BinaryIO

from .transport import Packet

MAX_HEADER = 4096


def _read_exact(stream: BinaryIO, length: int) -> bytes:
    chunks = bytearray()
    while len(chunks) < length:
        chunk = stream.read(length - len(chunks))
        if not chunk:
            raise ValueError("truncated_frame")
        chunks.extend(chunk)
    return bytes(chunks)


def write_packet(stream: BinaryIO, packet: Packet | None) -> None:
    if packet is None:
        header = {"version": 1, "type": "stop"}
    else:
        packet.validate()
        header = {"version": 1, "type": "pcm", "epoch": packet.epoch,
                  "sequence": packet.sequence, "first_sample": str(packet.first_sample),
                  "sample_rate": packet.sample_rate, "count": packet.count}
    raw = json.dumps(header, separators=(",", ":")).encode()
    stream.write(struct.pack("!I", len(raw)))
    stream.write(raw)
    if packet:
        stream.write(packet.pcm)
    stream.flush()


def read_packet(stream: BinaryIO) -> Packet | None:
    length = struct.unpack("!I", _read_exact(stream, 4))[0]
    if not 1 <= length <= MAX_HEADER:
        raise ValueError("invalid_header_size")
    data = json.loads(_read_exact(stream, length))
    if not isinstance(data, dict) or data.get("version") != 1:
        raise ValueError("unsupported_protocol")
    if data.get("type") == "stop" and set(data) == {"version", "type"}:
        return None
    keys = {"version", "type", "epoch", "sequence", "first_sample", "sample_rate", "count"}
    if set(data) != keys or data["type"] != "pcm":
        raise ValueError("invalid_header")
    sample = data["first_sample"]
    count = data["count"]
    if (not isinstance(sample, str) or not sample.isascii() or not sample.isdecimal()
            or len(sample) > 32 or (len(sample) > 1 and sample.startswith("0"))):
        raise ValueError("invalid_sample_index")
    if type(count) is not int or not 1 <= count <= 19200:
        raise ValueError("invalid_sample_count")
    packet = Packet(data["epoch"], data["sequence"], int(sample), data["sample_rate"],
                    count, _read_exact(stream, count * 4))
    packet.validate()
    return packet
