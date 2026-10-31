# Round 10 — low-register evidence ablation

## Candidate and decision
Isolated candidate only, not product/normal package. For MIDI<60 replace ±1-bin max pooling with linear interpolation of whitened spectrum. Same4096 samples/48kHz window (85.333ms),20ms hop, onset detector, beam cost, confidence .75 and3-confirmation rule. No added lookahead or longer window. Baseline is current accepted product incl boundary/staccato fixes.
Do not merge yet: substantial aggregate improvement but a measured120ms confirmation regression in one independent wrong-note case. No parameter retuning after holdout.

## Root cause separation
- Prior54 matrix47complete→candidate54complete. Low C3 periodicity tuner was already accurate; raw low-note spectral evidence retained almost equal support for adjacent semitones. This supports frequency-bin/peak-pooling ambiguity, not an A4 constant bug or dominant octave error. Window resolution11.71875Hz; widening window would add observation delay and was not attempted.
-96 locked discrete holdout cases =3A4×4startpitches49/53/58/76×2BPM108/137×4types(semitone,vibrato,shortwrongnote,reattack). Baseline63/96complete,39missed/288 authored notes; candidate96/96complete,0missed. Both0duplicates and0confirmations more than50ms before authored onset. These are confirmation events, not sounded accompaniment events.
-Conditional confirmed-event absolute lag P50/P95:baseline125.333/507.377ms (249events); candidate125.333/149.421ms(288events). Denominators differ: cannot treat conditional summary alone as proof of improvement.
-Concrete regression: A4=442,start MIDI58,BPM108,70ms wrongnextnote at.31s. Event1 hypothesis enters at.605333s BOTH; baseline confirms.705333 vs candidate.825333. Truth.555556s gives149.778→269.778ms lag. Thus extra120ms occurs after candidate proposal in evidence/confidence accumulation, not additional audio window, onset timestamp, or scheduler wait. Source thresholds unchanged.
-High register MIDI76 discrete cases unchanged in algorithm branch; complete comparison retained in holdout.json. Do not generalize to allhighnotes without broader tests.

## Glide correction and limits
Initial glide generator used f(t)*t phase and therefore did NOT produce intended pitch ramp. It is excluded from discrete truth metrics. glide.test.ts integrates exponential frequency correctly and24paired glides are retained in glide-corrected.json. No discrete onset ground truth exists for this gradual slide: `early` relative to nominal step grid is NOT falseattack accuracy. Candidate recognizes more transitions, but deciding intended note change vs expressive slide needs a separate behavior contract. This is not evidence of musician intent recognition.
All recordings here are synthetic, acceleration offline causal simulation; no microphone, speaker or real instrument test. Concurrent process workload contaminated computeP95; do not use those values as realtime performance. Exact algorithm has unchanged input window/hop and extra lowbin interpolation only, but isolated CPU benchmark remains necessary before adoption.

## Reproduction
`npx vitest run --config experiments/low-register-20261028/vitest.config.mts experiments/low-register-20261028/holdout.test.ts`
`npx vitest run --config experiments/low-register-20261028/vitest.config.mts experiments/low-register-20261028/glide.test.ts`
Development uses SCORE_TUNING_REPORT env. Snapshot baseline.ts/candidate.ts and PLAN.md preserve fixed choice/parameters. Harness assertions mainly ensure execution; musical metric failures are explicitly counted above, not hidden by the process pass flag.

## Next viable layer
Preserve multiple low-frequency candidates but distinguish spectral support from confidence accumulated across the transition. The identical hypothesis-entered timestamp with later authorization gives a concrete targeted next investigation. Do not globally loosen threshold, remove wrong-note protection or increase timeout. Product source and normal launcher unchanged this round.

## Completed causal scheduler regression
12 existing64-note tempo cases×2 variants, plus14negative cases×2 =52 causal decoded-audio runs. All12paired long-run musical metrics identical (position error, confirmed/unsounded/duplicate, large jumps, recovery andconfirmation). All14negative onset/tail time arrays identical after excluding per-run transport-epoch ID prefixes; IDs intentionally differ for separate sessions. Includes near180ms false attack unchanged at1.362s vs1.5truth, and unavoidable subdivision-stop known issue unchanged. These are prior baselines, not new holdouts. See causal-summary.json and rawJSON. No new audible output.

After other compute tests finished, warmed same-process100alternating measurements per variant: baseline feature P50/P95=6.428/7.480ms;candidate6.331/7.763ms. P95increase0.283ms on this machine, not hardware end-to-end latency nor statistical performance guarantee. Window acquisition unchanged85.333ms. This minor feature cost does not explain120ms authorization regression.
Final decision: retain candidate isolated and reject product adoption this round; quantify tradeoff rather than claim every-case improvement. Normal app remains Round8, no rebuild required. No product edits this round; Round9's624/typecheck/lint product regression still refers to unchanged product. Own hidden Electron and Vite ended; no user windows closed.
