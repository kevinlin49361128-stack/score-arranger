# 2026-10-28 Round 8 — deferred layout / packaged verification

## Accepted changes
- Reuses Round 7 render lock, boundary and staccato fixes; no rejected follower candidates.
- Zoom select explicitly marks pending choice, separately displays last successfully applied percentage. Last request wins. New XML discards queued choice and inherits only applied preference; errors do not claim success.
- Stopped microphone-observation output now says 已停止（最後位置）, not stale 觀察中. No actual microphone was used.

## Evidence
| Scope | Result |
|---|---|
| Controlled component DOM | check.mjs/results.json: multiple requests, stop, score change, invalid XML, recovery, unmount/reentry pass |
| Real workspace headless | integration.mjs/integration.json: natural completion, pending fake permission cancel/late resolution, silence hold, workspace exit pass |
| Fake-stream regression | fake-run.mjs/fake-results.json: refusal/retry, late stream, tones, stop text, silence, device loss and workspace cleanup pass; initial test copied with incorrect import failed before execution, corrected import then passed |
| Native latest packaged app | Loaded complete existing Bach Invention 11 via UI; selected two parts, started muted fixed playback, requested 85%, saw current65/pending85 and continued cursor; next page/return/stop worked |
| Oversize layout | Native 85% after stop exceeded available page bounds and showed explicit error, not success. Selecting65 restored full3-page score. This remains a supported error/recovery, not proof85fits every window |
| Native fake stream | Native chooser imported sequence-16bars.musicxml; selected violin/viola; fake refusal then retry produced estimated cursor; stopped at q12.87/320frames with correct stopped text. 2 synthetic requests, 3 contexts closed, no errors. Buffer ended callback not delivered before closed context; not evidence of live audio |
| Engineering | 69 files/624 frontend tests pass; typecheck/lint/build pass (existing informational lint/chunk warnings). Python unchanged; prior Round6 engine1363pass/3skip not rerun |

Screenshots personally inspected: pending.png (headless component), packaged-pending.png and packaged-fake.png (native app). The latter displays confidence, which is NOT accuracy. No natural/live acoustic performance claim.

## Artifact / integrity
App: /Users/kevinlin/build/score-arranger/local-20261028-accepted/app-layout/mac-arm64/Score Arranger.app
Version0.1.119. Fresh renderer/main, reused unchanged freshly frozen Round6 engine. package-hashes.json:29 compiled files match app.asar. signature.log: codesign --verify --deep --strict passes; ad-hoc only, not Apple notarization. Build retained extended attributes; no Gatekeeper/quarantine changes.
Both normal commands now point to app-layout, remain executable and use SCORE_ARRANGER_REHEARSAL=1, unset acceptance, no mute argument. launcher-0.before/launcher-1.before provide rollback to app-final. Normal user profile was NOT opened or modified; existing100% preference preserved, not falsely reverified as a current normal-profile UI observation. QA displayed100% while globally muted in separate Acceptance profile.

## Limits / state
No physical mic/speaker, no normal user app restart or settings change, no install/upload/delete. Native QA stopped safely; normal entry not automatically launched. Headless tests do not establish real microphone latency. Known near-beat false attack and unpredictable stop limits unchanged. Full inherited page/cursor suite was not repeated on every native screen this round; targeted packaging regression above is exact coverage.
