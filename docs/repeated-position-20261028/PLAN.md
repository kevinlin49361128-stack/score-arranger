# Round15 locked candidate
Before testing: source remains unchanged. Snapshot baseline + candidate in experiments.
Candidate has two guards, no 0.75 threshold/window/tempo change:
- A jump over an intermediate note to the same pitch cannot be established before full score-derived elapsed time of the skipped path. Pitch evidence alone cannot distinguish equal pitches.
- Same-pitch +1 must consume an onset strictly after that hypothesis entered, not reuse its original attack.
Development: Round14 30 cases, exact source generator and scheduler/render.
New holdout: A4 415/440/442 × MIDI48/55/74 × beat .37/.63 × sustained/vibrato/rearticulate/missing/reenter/early/accelerate/ornament =144 cases. Held note/vibrato must not create another score occurrence without onset; actual rearticulation should progress. Missing event must not be invented just to complete score. Compare baseline and candidate, no tuning after seeing results.
Adoption gate: no additional false/missing/duplicate event in old cases; no material >20ms confirmation regression for matched correct events; holdout no new false/missing event. If rejected, preserve results and do not package. Worklet/full product regression only needed if candidate survives these gates.
