# Round12 — accepted follower / Worklet / packaged delivery

## Adopted scope
See SCOPE.md: low MIDI<60 spectrum interpolation is the useful part from Round10, accepted ONLY together with Round11 stale-deferred cleanup. No spectral-only rejected release, no early-silence cutoff, no relaxed thresholds. Normal higher-register pooling, .75/3confirmation, .22earlyguard,4096window/20ms hop,80/20tempo unchanged. Existing boundary/staccato/layout improvements retained.

## Actual browser AudioWorklet path
Real AccompanimentWorkspace UI, native DOM file input, actual getUserMedia boundary replaced by synthetic MediaStreamAudioDestination, actual AudioWorklet/PCM/follower path. No native getUserMedia reference called. Generated64notes/16bars at120BPM includesC3adjacentnotes,repeat,low→high→low,12cent5.7Hzvibrato,harmonics and55mswrongnote. Three A4 references generate different actual frequencies, not MIDI transpose.
415/440/442 each1598frames,64/64distinct authorized note positions, no errors; allcontexts closed and0liveTracks after each. This is authorized-position coverage, NOT every frame correct or natural performance accuracy. Full frame logs retained.
Wall times UTC:41510:35:26.210–10:36:00.092;44010:36:00.126–10:36:33.806;44210:36:33.838–10:37:07.515. Three separate~34s runs, NOT continuous20–30min soak. No long soak claimed this round.
ComputeP50/P95ms:4155.2/9.6;4405.1/6.8;4425.2/5.7. DispatchgapP95~23.1–23.5ms,max26.3–30.3ms. Instrumented follower compute sum/wall~26.2–29.3%; this is main-thread function duty fraction, NOT wholemachine CPU utilization. No hardware mic latency claim.
Additional recovery:200msinputsilence→recovering/coast→tracking; explicit synthetic device-ended closes resources. Pending permission cancel+lategeneratedstream and workspace exit/return close allcontexts. Active stream prevents file changes via ancestor disabledfieldset; afterstop native DOM fileinput loads Bach, resets part choices and old position. First assertion mistakenly checked input.disabled instead of effective :disabled; retained switch.log; effective :disabled confirmedtrue and corrected switch-final passed. No product defect from that harness error.

## Layout test correction
Initial harness used select.value='.85' rather than real option'0.85', producing invalid0 request. Audio measurements remain valid but those initial layout operations are NOT counted as valid zoom coverage. Original screenshot retained. layout.mjs validates option equality and repeats with0.85, then0.65 recovery. This small harness has only workspace CSS, not full application theme; do not use it as final desktop visual proof.

## Native latest package
Actual CUA operated app-authorized QA window: restored existing isolated Bach Invention11, selected bothparts,100BPM/4countin muted start, manualnextpage/return, requested50% duringplay (65%applied untilstop), cursor visible atbar6, stopped cleanly then50%applied/2pages. Screenshot native-playing.png personally inspected. Actual window confirms QA muted and accompaniment level100%; no real sound or mic. Low-register fake-stream matrix above was headless browser, not repeated in nativeElectron this round. No claim everypage/menu was retested.

## Delivery
Exact app: /Users/kevinlin/build/score-arranger/local-20261028-accepted/app-authorized/mac-arm64/Score Arranger.app
Version0.1.119; package content verified against latest built source. manifest.json:29compiled files match app.asar plus307sample/legal resources match prior validated manifest. deep/strict codesign passes ad-hoc; NOT notarized/DeveloperID. Existing PyInstaller engine reused unchanged; no newsoftware, no quarantine/security changes.
Desktop /Users/kevinlin/Desktop/Score Arranger 正常伴奏.command and repo docs/integration-delivery-20261027/啟動正常伴奏版.command now target app-authorized, no mute argument, retain executable bits. Normal uses Rehearsal profile, QA uses Acceptance; no normal-profile data/settings writes or automatic playback. Existing100% normal preference preserved, not reopened/read this round. launcher-*.before restores app-layout if needed; prior packages/source/data retained.
Round11 final626tests/typecheck/lint/build passes apply to exactly packaged product source; this round only test/docs/launcher edits, no repeated meaningless source test run. Python unchanged (prior1363pass/3skip documented Round6), no new Python claim.

## Remaining risks
Near180msfalseattack, unpredictable abruptstop, naturalperformance/physicalmic/speaker closedloop still unvalidated. No20–30minsoak or complete nativefake-streammatrix this round. No claim MyPianist parity. Own headless/server cleaned; native QA left stopped, user windows untouched.
