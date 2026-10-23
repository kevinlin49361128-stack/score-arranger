"""Released API and dependency import probe, networking disabled."""
from __future__ import annotations

import hashlib
import inspect
import json
from pathlib import Path
import sys
import time

import runtime

started = time.perf_counter()
import matchmaker
import numpy as np
import partitura
from partitura.utils.fluidsynth import HAS_FLUIDSYNTH
from matchmaker.dp.oltw_arzt import OnlineTimeWarpingArztFrame
from matchmaker.features.audio import ChromagramProcessor

from adapter import CausalChroma, FeatureConfig

ROOT = Path(__file__).resolve().parents[2]
REPORT = ROOT / "docs/matchmaker-probe-20261023"
cfg = FeatureConfig()
x = (.1*np.sin(2*np.pi*440*np.arange(cfg.window)/cfg.sample_rate)).astype(np.float32)
official, timestamp = ChromagramProcessor(sample_rate=48000, hop_length=1600, n_fft=3200)((x, 3200/48000))
assert official.shape == (1, 12) and np.all(np.isfinite(official))
assert timestamp == 3200/48000
counts = []
for movement in (2, 6):
    score = partitura.load_musicxml(str(ROOT / f"test-data/real-classical-20261023/violin-mov{movement}.musicxml"))
    counts.append({"movement": movement, "parts": len(score.parts), "notes": len(score.note_array()),
                   "part_name": score.parts[0].part_name})
assert [c["notes"] for c in counts] == [380, 299]
installed_source = Path(inspect.getfile(OnlineTimeWarpingArztFrame))
previous = ROOT / "docs/accompaniment-architecture-20261023/sources/matchmaker-dp-oltw_arzt.py"
result = {
    "python": sys.version, "executable": sys.executable, "matchmaker": matchmaker.__version__,
    "api": str(inspect.signature(OnlineTimeWarpingArztFrame)),
    "installed_api_sha256": hashlib.sha256(installed_source.read_bytes()).hexdigest(),
    "matches_fixed_tag_source": installed_source.read_bytes() == previous.read_bytes(),
    "partitura": partitura.__version__, "score_counts": counts,
    "official_chroma": {"shape": list(official.shape), "dominant_pitch_class": int(np.argmax(official[0])),
                         "timestamp_passthrough": timestamp, "tuning": "official window-local auto-estimate; smoke only"},
    "replay_feature": {"config": cfg.__dict__, "hash": cfg.digest,
                       "dominant_pitch_class": int(np.argmax(CausalChroma(cfg)(x))),
                       "tuning": "fixed zero; checked against librosa center=False"},
    "native_fluidsynth_available": HAS_FLUIDSYNTH,
    "soundfont_downloaded": False,
    "runtime_network_attempts": runtime.network_attempts,
    "warm_cache_import_and_smoke_seconds": time.perf_counter()-started,
    "status": "pass",
}
assert result["matches_fixed_tag_source"] and not runtime.network_attempts
(REPORT / "smoke.json").write_text(json.dumps(result, indent=2)+"\n")
print(json.dumps(result, indent=2))
