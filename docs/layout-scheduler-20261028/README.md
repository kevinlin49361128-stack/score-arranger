# Round 7 — playback-safe score layout

## Finding and accepted fix

Round6 native packaged QA observed a bar11 missed_attack near layout controls. This round reproduced the mechanism in an isolated headless browser running the production AccompanimentWorkspace, PagedRehearsalScore, session and audio code. No real device input/output and no normal profile changed.

A synchronous OSMD whole-score render blocks the same thread as scheduler ticks. On complete Bach Invention11,100BPM:

| Operation | OSMD render | Largest tick gap | Before result |
|---|---:|---:|---|
| No operation | 0 |30.0ms|tracking|
| Manual next page |0|39.9ms|tracking|
| Collapse settings |178.7ms|201.3ms|scheduler_gap hold|
| Zoom65→100% |115.2ms|141.4ms|tracking, no late event in this timing|
| Resize1400×900→1000×760 |128.6ms|150.8ms|missed_attack hold, late=1|

This is an actual main-thread scheduling problem, not an intentional Stop, not pitch confidence, and not proof that every resize always fails. The original native failure had no timing instrumentation, so the reproduction supports the mechanism without assigning its exact blocking duration retroactively.

Product changes:
- `PagedRehearsalScore.tsx`: while playback/preparation/file/live test is active, reuse the already rendered pages and cursor mapping. Fit those pages with a CSS transform when viewport changes; never crop partial systems. Queue zoom/layout changes and explicitly state that Stop will apply them. Manual pages, return-current and auto-page still operate against existing mapping.
- `AccompanimentWorkspace.tsx`: pass lifecycle lock from running/busy/file/mic/arming states to score renderer.
- `scorePages.ts` and test: pure complete-page fit calculation and boundary checks.
- Identical layout requests do not rerender. Initial score rendering remains permitted (there are no existing pages to reuse). This does not promise that arbitrary other main-thread work cannot delay audio.
- Tiny viewport below320×180 explicitly hides with a space warning; restoring adequate size restores the last valid page. A first candidate incorrectly retained hidden visibility after restoration; reproduced in small-before.json, fixed and verified in small-after-settled.json.

No scheduler threshold,140ms lookahead,200ms lease,confidence requirement or event de-duplication was relaxed. No new follower candidate or dependency.

## Verification and denominator

- Development comparison5 operations:3/5 continued before,5/5 after; after has0 whole-score renders during active playback and0 late events. Candidate max tick gap128.8ms, so this is not a universal real-time guarantee.
- Predeclared `heldout-plan.json`: complete Bach Invention10,32 measures;92 and146BPM, operations at730 and2130ms;same5 operations=10 cases.10/10 continued,0 late; max tick gap26.9ms. These were not used to tune the fix.
- After the small-viewport restoration fix, same10 cases rerun as **regression**, not renamed independent evidence:10/10,0 late,maxgap32.7ms. Each stopped with all test contexts closed, all32 source-measure entries mapped, queued layout applied. Files heldout/final-regression JSON preserve traces.
- Immediate-start (without waiting for a rendered page) check after initial-layout guard: page appears and tracking continues,0 late. This is not artificial slow-loading or every engine load case.
- Screenshot candidate-resize.png personally inspected: complete existing page fitted, cursor aligned, pending-layout explanation visible. It temporarily reduces visual size on shrink; for newly reflowed larger notation the user must Stop. No claim this improves readability at arbitrarily tiny windows.
- Initial baseline.json was invalid for playback: scripted click lacked browser user activation, leaving context preparing. Preserved for transparency, excluded from results; baseline-active.json is the actual running baseline with Runtime userGesture on test DOM events.

## Lifecycle contract / fake stream

Production panel tested in a headless QA shell, not the packaged native window and not full-app theme. DOM file input uploads and UI controls used; test stream substitutes only device boundary, no product-store seeding.

`fake-results.json`,10 checkpoints:
1. Permission refusal, retry enabled and context closed.
2. Pending permission + Stop, then late fake stream resolution: cleaned without restarting.
3. Synthetic tones through real AudioWorklet:25 observations,15 have visible estimated cursor. Visibility changes with evidence; not15/25 accuracy.
4. Manual Stop closes stream and both contexts.
5. Silence with no reliable position, eventual automatic hold and cleanup.
6. Device-ended cleanup.
7. Leaving/re-entering workspace cleans resources and does not resume automatically.

End:6 synthetic requests,0 live tracks,11 contexts all closed,0 pending promises in test harness,0 page errors. Images tracking/silence/returned show actual headless rendering. Native packaged fake retry remains unverified after Round6 frontmostApplicationChanged. This round only read its AX state; did not steal focus or send new input to the possibly user-owned window.

The shape of this UI test shell differs from the native full app (base theme not loaded). Layout mechanism, OSMD and playback components are real; do not call it native desktop acceptance.

## Checks and release status

- Final69files/624 frontend tests pass, typecheck/lint/build pass; lint retains1 preexisting informational suggestion, build retains bundle/node:module warnings. git diff --check passes.
- Python unchanged; Round6 full1363pass/3skip still applies, not rerun as an alleged new result.
- Source changes retained, **not newly packaged or switched into the normal entry this round**. Current desktop command still points to Round6:
`/Users/kevinlin/build/score-arranger/local-20261028-accepted/app-final/mac-arm64/Score Arranger.app`
- Exact installed artifact's29 compiled hashes remain `../delivery-20261028/package-hashes.json`; source dist has since rebuilt with Round7 changes, so it is intentionally newer than that artifact. The old package remains valid and is not hot-patched while potentially running.
- Normal100%/audible entry and user data not modified this round. No real mic/speaker,new installation,upload,push or deletion.

## Next bounded step

Package this tested source and complete native isolated UI checks when focus is available, especially deferred zoom after Stop and fake-stream retry. Do not call the interrupted native attempt passed. Existing near-beat false attack,unpredictable-stop and natural acoustic closed-loop limitations are unchanged. Round7 is not MyPianist parity or the end of the22:00 work window.
