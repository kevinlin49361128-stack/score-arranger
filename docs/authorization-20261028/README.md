# Round11 — stale early-proposal authorization

## Diagnosis (corrects Round10 tentative attribution)
Round10 described120ms as evidence/confidence accumulation based only on event timestamps. New per-frame internal timeline disproves that explanation: candidate at.685333s already had3confirmations andconfidence.997; `deferred=1` still forced waiting until.825333. Baseline had no such stale marker and authorized.705333. The marker came from the earlier70ms wrongnote, remained after reliable return to note0, then incorrectly applied to a new on-time note1 hypothesis. This is not acoustic onset-pairing mismatch, window latency, or necessary confidence accumulation.

## Small state repair / ablation
Clear only deferred marker when best index equals already-authorized cursor,>=3consecutive confirmations,confidence>=.75. Log rollback; do NOT reset beam, alter onset/tempo/threshold, or authorize new note. Later early hypotheses still pass original early-evidence guard. Separately compare baseline, spectral-only, state-only and joint candidate. Fixed criteria and new holdout authored in PLAN.md before looking at new results.
Original regression confirmed-event lag: baseline149.778ms, spectral-only269.778ms,joint129.778ms. Same authored truth.555556s and same hypothesis entry.605333s. No physical microphone or scheduler output claim from these timestamps.

## Scope
New96cases are synthetic (3A4×MIDI50/54/57/79×113/151BPM×semitone/vibrato/wrong/repeat); previous54+96 now development regression, not independent. Confidence is not probability of correctness. Old52causal decoder/scheduler tests are baseline regression. Existing near180ms falseattack and unforeseeable stops remain separate known limitations.

## Completed new holdout / development
Joint96/96complete,0missed/288notes,0duplicates,0confirmations earlier than truth−50ms. P50/P95/max confirmation lag125.333/134.360/150.631ms. Baseline and state-only each44misses/288,244confirmed,P95conditional507.982ms. High MIDI79 no >20ms added confirmation lag. Spectral-only new96 also0misses but max294.360ms; joint improves its unnecessary authorization wait. Previous54 and96 development cases allcomplete in joint. All predefined numerical gates met in synthetic set; no acoustic generalization claim.

## Validation interruptions retained
First integrated full suite624pass/2timeout (626total), both5000ms test timeouts while large causal experiment ran concurrently. No musical assertion failed in this attempt. Source update also caused Vite validation page reload and `runner is not defined` after 11th old long run. Preserve tests.log and causal/error.txt; resume script skips existing outputs, imports fixed snapshots and finishes only missing outputs. Do not treat first attempt as full pass. No normal application was affected; only own isolated validation browser. Final serial check recorded separately below.

## Final decision / checks
ACCEPT joint source repair: predefined96-case gates met, all previous54+96 development regressions complete,52decoded-audio causal scheduler runs finished with identical musical metrics baseline vs joint. Per-run event IDs normalized only by ignoring transport epoch prefix; timings and score positions retained. Known near180ms falseattack count1 remains1, no claim solved.
Product `sequenceShadow.ts` now includes low-register interpolation and reliable-return deferred clearing; new `authorizationRecovery.test.ts`2 regressions. Final isolated full run70files/626tests pass; typecheck/lint/build pass. Initial2timeouts retained in tests.log, serial successful in tests-serial.log; no timeout configuration increased. Python unchanged, not rerun.
Normal desktop command/package intentionally remains Round8 app-layout; this source improvement has NOT been delivered in that package yet. Do not claim desktop/native/microphone validation for this round. Next bounded milestone: package and isolated UI file/fake-stream regression before updating normal entry. Source backup sequenceShadow.before.ts preserves exact pre-round implementation without discarding earlier boundary/layout/staccato work. No push/commit/install or user-profile writes.
