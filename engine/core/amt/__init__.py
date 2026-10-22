"""AMT (Automatic Music Transcription) — 音訊 → MusicXML.

支援 Spotify basic-pitch (Apache 2.0) 與可選的隔離 Transkun 鋼琴實驗。
尚無本專案實錄準確率基準；不承諾混合管弦樂轉譜。
"""

from .basic_pitch import (
    AMTError,
    BasicPitchStatus,
    audio_to_musicxml,
    detect_basic_pitch,
)

__all__ = [
    "AMTError",
    "BasicPitchStatus",
    "audio_to_musicxml",
    "detect_basic_pitch",
]
