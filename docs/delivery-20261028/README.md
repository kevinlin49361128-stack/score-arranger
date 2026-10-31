# Round 6 — accepted boundary/staccato delivery, 2026-10-28

## Delivered artifact

- Source product changes: only `sequenceShadow.ts` anchor-boundary correction and `session.ts` evidence-gated recovery omission correction. Two regression test files. Rejected phase/silence candidates remain outside product imports.
- App: `/Users/kevinlin/build/score-arranger/local-20261028-accepted/app-final/mac-arm64/Score Arranger.app` (0.1.119, local accepted build; version number intentionally unchanged).
- Normal entry: `/Users/kevinlin/Desktop/Score Arranger 正常伴奏.command`, also repository `docs/integration-delivery-20261027/啟動正常伴奏版.command`. Both executable, now reference this exact new artifact. No normal app was launched/restarted by this update.
- Normal launch unsets `SCORE_ARRANGER_ACCEPTANCE`, sets `SCORE_ARRANGER_REHEARSAL=1`; no mute flag. Existing `Score Arranger Rehearsal` userData untouched. Existing/default accompaniment level 1 is unchanged; packaged QA visibly showed 100%, but this round did not open the normal user's settings to re-assert their current persisted value.
- Separate `QA強制靜音.command` sets acceptance=1, unsets rehearsal. QA userData stays `Score Arranger Acceptance`; main process appends mute-audio and sets webContents audio muted. Neither entry starts playback automatically. Existing isolated launch modes deny real media permission.
- Rollback: restore the two `launcher-*.before` contents to their respective paths (chmod 755). Previous round33-integrity package remains intact. Installed `/Applications` app and user histories/recordings not modified.

## Build integrity

Fresh PyInstaller 6.20.0 frozen engine from existing Python 3.14 environment; no dependency installation. Official electron-builder 26.8.1 / Electron 42.3.0 / arm64 dir target with publish=never and local ad-hoc identity.

First two packaging attempts failed EEXIST on Python symlink: combining default config with an overriding extraResources array copied the engine twice. The final build uses a standalone full JSON configuration, not merged arrays. Prior failed outputs retained, not deleted. No product code changed to address this packaging issue.

The existing afterPack hook would clear xattrs; local build replaces it with a no-op that preserves attributes. No quarantine, Gatekeeper, system security or credentials changed. New package passes `codesign --verify --deep --strict`; signature says adhoc, TeamIdentifier unset. **Not notarized, not Developer ID signed.** Early signature probe during still-active signing was incomplete; final `signature.log` is the post-completion result.

`package-hashes.json`: all 29 current dist/main and dist/renderer files match app.asar SHA256; no nested dist/installers. `resource-hashes.json`: 307 bundled sample/legal files recorded. Actual frozen engine successfully parsed and arranged the complete local Bach score in the native app. Final available disk approximately 21 GiB; no old build deletion.

## Actual packaged UI matrix

Native CUA mouse/keyboard and native file chooser, not fake IPC or a browser-only page. Window title explicitly QA 強制靜音. No physical mic/speaker used. Instrumentation via localhost CDP only observed audio lifecycle and supplied a fully synthetic media boundary; it did not import scores via application APIs or seed product state.

| Entry/behavior | Observed this round | Limit |
|---|---|---|
| Original score | Existing 24-bar cursor fixture played, visible within-bar blue cursor; Stop cleared playback | Not every boundary replayed this round |
| Complete score import/arrange | Native chooser loaded existing `engine/core/sample_scores/bach_invention_11.musicxml`, complete 23 measures; packaged Python produced violin+piano arrangement with 9 reported issues | Arrangement quality not manually re-engraved/graded |
| Arranged/original dual score | Both blue cursors present while arranged playback advanced to bar 5; stopped and switched workspace | Screenshot `arranged-playing.png`; open file menu partially overlays original top-left |
| Fixed rehearsal | Both original parts selected; 100 BPM, 4 count-in beats, accompaniment level100%, master QA mute. Manual next page held position; Return Current restored matching page. Settings collapse changes 3-page to2-page layout. Sidebar scroll left score fixed | First pass stopped at bar11/q42.54 with missed_attack during nearby layout operations. Not a full uninterrupted pass; root cause not conclusively isolated |
| Fixed rehearsal retry | Ran from beginning with revision previews open to final bar23 fermata; correctly stopped with explicit manual-restart instruction | Does not claim sustain past fermata or whole-song automatic completion |
| Revision dual score | Both original and pending-copy within-bar cursors observed at bar4 alongside main score cursor | `revision-playing.png`; long unnamed instrument IDs crowd the narrow preview |
| File sequence follower | Native chooser selected existing16-bar score and32s synthetic fixed.wav;120BPM. Completed64 beats,1597 frames,64 shadow events; at bar9 actual estimated cursor and confidence label observed | Fixed synthetic audio is not rubato or natural/physical validation. screenshot `file-follow.png` |
| Live experimental panel | Enabled explicitly; synthetic NotAllowedError produced refusal message and closed context | Retry attempt returned CUA `frontmostApplicationChanged`. Read-only probe confirms requests still1: tone-stream retry did NOT execute. Do not count live tracking/cancel/retry as passed this round |
| Zoom / rapid retry / remaining cancel cases | Prior same-source round5 evidence retained | New packaged zoom selection, live tone/low-confidence/stop and rapid click matrix not completed after focus change. No attempt to steal focus or bypass the tool failure |

The complete Bach source is existing music21/Huron repository material, with its original electronic-editor copyright metadata retained. No new score/audio downloaded or redistributed outside the existing package workflow. This is not K423 and not evidence of complete K458 support.

## Audio/lifecycle evidence

`bach-render-lifecycle.json`: second fixed run created280 oscillator nodes, context closed at57.9787s, no requests to real mic, no observed page errors/unhandled rejections. One node's ended callback was not delivered before closed-context inspection; do not infer a live audio resource from that counter alone. No long-task entries during this instrumented full retry. First interrupted run was before instrumentation, so no precise blocking-duration attribution is available.

`final-runtime-state.json`: both instrumented contexts closed, synthetic requests=1 (refusal), no page errors. Later setup had68/116/90/55ms long tasks, but these do not establish the cause of the earlier missed attack.

Nonzero offline PCM proof for the exact accepted source remains `../staccato-recovery-20261028/render-proof.json`: previously omitted staccato events' windows RMS0→~0.050926. Packaged source hash is verified; **this round did not produce a fresh PCM capture from the packaged app**, nor listen to speakers. UI/nonzero source-render/lifecycle are distinct evidence.

## Checks

- Accepted source frontend:69files/623tests passed (`../staccato-recovery-20261028/tests.log`), typecheck/lint/build passed. Existing informational lint and bundle warnings retained.
- Python full suite from engine cwd:1363passed/3skipped,81.67% coverage,148.10s (`python-engine-cwd.log`). An initial run from repo root produced5failures due cwd-relative fixtures/child module paths,1358passed; preserved in `python-tests.log`, not hidden.
- Skips: optional OR-Tools unavailable; real Audiveris minimal-PDF integration lacks tests/fixtures/sample.pdf (exact re-probe in skip-reasons.log); server suggestion test has no applicable octave-shift issue in its generated arrangement. No dependency installed to force these through.
- git diff --check passed. No commits/push/deploy.

## Next concrete work

1. When desktop focus is available, finish packaged fake-tone input→Worklet→cursor→low-confidence/stop/retry/navigation cleanup. No real permission needed, do not count the failed click.
2. Reproduce the fixed playback/layout missed_attack with performance timing before choosing any change. Do not increase timeout or remove safety stop without causal evidence. Existing accepted follower fixes remain separately verified.
3. Natural/real-mic acoustic closed-loop, near-beat180ms false attack, unpredictable mid-note stop/subdivision limitation remain unpassed. This delivery is not MyPianist parity.

The QA app was left idle after focus changed, with all observed contexts closed. It was not forcibly terminated because the user may have taken focus. Normal/installed app unaffected. This is round6 delivery, not completion of the22:00 autonomous-work objective.
