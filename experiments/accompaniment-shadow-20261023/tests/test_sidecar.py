from __future__ import annotations

from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch

from shadow.sidecar import Sidecar


class SidecarLifecycleTests(unittest.TestCase):
    def test_cancel_during_prepare_closes_owned_child_and_log(self) -> None:
        process = MagicMock()
        process.poll.return_value = None
        process.wait.return_value = 0
        thread = MagicMock()
        thread.ident = 1
        thread.is_alive.return_value = False
        log = MagicMock()
        with patch('shadow.sidecar.subprocess.Popen', return_value=process), \
                patch('shadow.sidecar.threading.Thread', return_value=thread), \
                patch('shadow.sidecar.queue.Queue.get', side_effect=KeyboardInterrupt), \
                patch.object(Path, 'open', return_value=log):
            with self.assertRaises(KeyboardInterrupt):
                Sidecar(Path('python'), Path('worker'), Path('compiled'), Path('stderr'))
        process.terminate.assert_called_once()
        process.wait.assert_called_once()
        process.stdin.close.assert_called_once()
        log.close.assert_called_once()

    def test_spawn_failure_closes_log(self) -> None:
        log = MagicMock()
        with patch('shadow.sidecar.subprocess.Popen', side_effect=OSError('fixture')), \
                patch.object(Path, 'open', return_value=log):
            with self.assertRaises(OSError):
                Sidecar(Path('python'), Path('worker'), Path('compiled'), Path('stderr'))
        log.close.assert_called_once()


if __name__ == '__main__':
    unittest.main()
