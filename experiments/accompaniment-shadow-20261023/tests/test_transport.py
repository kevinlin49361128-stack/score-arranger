from __future__ import annotations

from io import BytesIO
import json
import struct
import unittest

from shadow.protocol import read_packet, write_packet
from shadow.transport import BoundedInbox, ClockBridge, Packet


def packet(seq: int, *, start: int | None = None, count: int = 1600, epoch: int = 1) -> Packet:
    return Packet(epoch, seq, seq * 1600 if start is None else start, 48000, count, b'\0' * count * 4)


class TransportTests(unittest.TestCase):
    def test_overload_drops_oldest_and_preserves_source_time(self) -> None:
        queue = BoundedInbox(1, 48000)
        for seq in range(10):
            queue.put(packet(seq))
        queue.close()
        remaining = [queue.get(), queue.get(), queue.get()]
        self.assertEqual([p.sequence for p in remaining], [7, 8, 9])
        self.assertEqual([p.first_sample for p in remaining], [11200, 12800, 14400])
        self.assertEqual(len(queue.drops), 7)
        self.assertEqual(queue.high_water_samples, 4800)
        self.assertIsNone(queue.get())

    def test_time_span_bound_not_only_item_count(self) -> None:
        queue = BoundedInbox(1, 48000)
        queue.put(packet(0))
        queue.put(packet(1, start=48000))
        self.assertEqual(len(queue.drops), 1)
        self.assertEqual(queue.get().first_sample, 48000)

    def test_rejected_envelopes_have_no_side_effects(self) -> None:
        queue = BoundedInbox(1, 48000)
        queue.put(packet(0))
        for bad in [packet(0), packet(1, start=0), packet(1, epoch=2), packet(1, count=4801)]:
            with self.assertRaises(ValueError):
                queue.put(bad)
        queue.put(packet(1))
        self.assertEqual(queue.get().sequence, 0)
        self.assertEqual(queue.get().sequence, 1)
        queue.close(discard=True)
        with self.assertRaises(ValueError):
            queue.put(packet(2))

    def test_wire_large_indices_round_trip_without_float(self) -> None:
        original = packet(0, start=2**62 + 17)
        wire = BytesIO()
        write_packet(wire, original)
        write_packet(wire, None)
        wire.seek(0)
        self.assertEqual(read_packet(wire), original)
        self.assertIsNone(read_packet(wire))

    def test_invalid_or_truncated_wire(self) -> None:
        for wire in [b'', struct.pack('!I', 99999), struct.pack('!I', 1) + b'{']:
            with self.assertRaises((ValueError, json.JSONDecodeError)):
                read_packet(BytesIO(wire))
        header = {'version': 1, 'type': 'pcm', 'epoch': 1, 'sequence': 0,
                  'first_sample': 1.5, 'sample_rate': 48000, 'count': 1}
        raw = json.dumps(header).encode()
        with self.assertRaisesRegex(ValueError, 'sample_index'):
            read_packet(BytesIO(struct.pack('!I', len(raw)) + raw + b'\0' * 4))

    def test_clock_domains_drift_expiry_and_epoch(self) -> None:
        bridge = ClockBridge('capture', 'output', 2, 1.0001, .002, 100, 1)
        converted, uncertainty = bridge.convert(50, source_domain='capture', epoch=1)
        self.assertAlmostEqual(converted, 52.005)
        self.assertEqual(uncertainty, .002)
        for kwargs in [{'source_domain': 'wall', 'epoch': 1},
                       {'source_domain': 'capture', 'epoch': 2},
                       {'source_domain': 'capture', 'epoch': 1, 'max_uncertainty': .001}]:
            with self.assertRaises(ValueError):
                bridge.convert(50, **kwargs)
        with self.assertRaises(ValueError):
            bridge.convert(101, source_domain='capture', epoch=1)


if __name__ == '__main__':
    unittest.main()
