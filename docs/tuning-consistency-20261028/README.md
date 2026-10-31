# Round 9 — concert pitch consistency (2026-10-28)

No product implementation changed, no package rebuild. Normal app/100% preferences and recordings untouched. Tests use existing dependencies and an isolated muted headless profile, never physical microphone/speaker.

## Results and denominators
- 3 A4 references ×6 pitches (C3,G3,D4,A4,E5,A5) ×3 timbres =54 authored synthetic cases. Each tuner case25 frames,1350/1350 accepted. Stable/harmonic-rich maximum per-case P95 absolute error0.03773cents; 5Hz modest vibrato maximum15.04076cents (instantaneous deviation is intentional, not tuning bias). Harmonic variant second harmonic1.4×fundamental, third0.5×; plain amplitude.02, other variants.12; no clipping. Not real instrument accuracy.
- Same54 cases feed actual causal SequenceShadowFollower using4096-sample/48kHz windows,20ms hops, three ascending whole-tone notes at120BPM. Final properly vibrato-modulated sequence matrix:47/54 confirm all3;7/54 FAIL. All3 references C3 plain and vibrato fail (6);415 G3 vibrato skips middle event [0,2] (1). Failure is retained, NOT reported as pass. Initial experiment had vibrato only in tuner input and reused non-vibrato sequence; initial-matrix.json/log retained and superseded by final-diagnostic.json.
- This bounded fixture does not establish onset accuracy, score-wide completion, real violin/viola quality, or closed-loop responsiveness. Confirmation counts are not accuracy percentages.
-18 OfflineAudioContext renders from production renderShadowOutput (3 references×6 pitches): all nonzero RMS and expected pitch, max absolute frequency error0.04862cents. PCM actually rendered and analyzed, no speakers. This is shadow renderer, not every Tone/VSCO instrument; existing scheduleTracks tests check those pitch routing parameters, not fresh sampled-instrument PCM.
- Real TuningControl DOM selections415→442→440 survive Page.reload using actual isolated localStorage. Missing/invalid stored values select440. Global A4 is app preference, not a .sarr per-project setting; loading legacy project does not rewrite score MIDI.
- Actual AccompanimentWorkspace DOM: all3 references start/stop; changing A4 while active is vetoed with instruction to stop; after stop change succeeds, contexts close. Second observation waits for visible cursor (first count-in samples correctly had cursor hidden; retained workspace-countin.json). Same fixture score identities retained. These are headless interaction checks, not desktop/physical input.
- Existing full regression624/624; typecheck/lint pass. New strict diagnostic deliberately fails; kept under experiments, outside passing product regression, not hidden by lowering the criterion. No product changes, Round8 build/signature remains current.

## Root-cause evidence / next target
Final diagnostic initial C3 spectrum evidence:415Hz C3=1, C#3=.9746,D3=.9398;440 D3=.7000;442 D3=.7304. FFT bins48k/4096=11.71875Hz; ±1-bin peak pooling broadens evidence. Low-note neighbor ambiguity is a plausible measured feature-resolution bottleneck, not a proved sole explanation for every missed transition. Higher harmonics help these particular C3 cases. Next bounded work: compare low-register candidate evidence with independent heldout sequences and negative near-beat notes, preserving false-attack protections; do not simply lower confidence thresholds. G3 vibrato skip additionally needs event trace, not an A4 constant patch.

## Existing route review / limits
- PlaybackControls→scheduleTracks applies exact1200log2(A4/440) detune to internal synth/sample path. AccompanimentAudio snapshots A4 and synthesizes exact A4×2^((MIDI−69)/12). Sequence and pitch monitor snapshot same preference; score cursor uses score identity/time independent of tuning.
- MIDI export intentionally keeps numeric MIDI note semantics; no tuning message exported. UI states external instruments must set A4 separately. This is a limitation, not universal MIDI concert-pitch delivery.
- Timbre session comparisons retain per-measurement A4, legacy missing means440; existing tests cover all9 pairings and reject mixed-baseline direct comparisons. No new user session was created.
- Four-string tuner auto mode is violin G/D/A/E; C3 tested via explicit target for range diagnostics, not claiming a viola-specific automatic tuner UI.
- No new natural audio set or physical mic test. Existing real-sample stereo tests rerun in624 suite but are not calibrated415/442 references.

## Reproduce
`SCORE_TUNING_REPORT=docs/tuning-consistency-20261028/final-diagnostic.json npx vitest run --config experiments/tuning-consistency-20261028/vitest.config.mts` (expected FAIL until follower limitation repaired).
Headless scripts: run.mjs (offline render/persistence), workspace.mjs (active guard/cursor), legacy.mjs (missing/corrupt storage). Use existing local5200 Vite configuration and isolated profile, CDP helper; no install required. Reports and exact parameters retained alongside logs. Own QA server/browser stopped after run; native QA fromRound8 remains safely stopped. No user app restart.
