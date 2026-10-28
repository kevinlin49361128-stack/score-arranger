/* Derived reports only: immutable raw run directories stay untouched. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const project = path.resolve(__dirname, '../..');
const root = path.join(__dirname, 'artifacts');
const docs = path.join(project, 'docs/accompaniment-app-20261023');
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const relative = file => path.relative(project, file);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const save = (name, data) => fs.writeFileSync(path.join(docs, name), JSON.stringify(data, null, 2)+'\n');
const entries = fs.readdirSync(root).sort();
const runs = [];
for (const name of entries.filter(n => n.startsWith('ui-'))) {
  const file = path.join(root, name, 'ui-results.json');
  if (!fs.existsSync(file)) {
    const fail = path.join(root, name, 'failure.json');
    if (fs.existsSync(fail)) runs.push({ run: name, setupFailure: read(fail).error });
    continue;
  }
  const d = read(file);
  const checks = d.checks.map(({ visibleText, details, diagnostic, ...check }) => ({
    ...check,
    ...(details ? { details: Object.fromEntries(Object.entries(details).filter(([k]) => !['audioEvents', 'captured', 'delivered'].includes(k))) } : {}),
    ...(diagnostic ? { diagnostic: { record: diagnostic.record, capturedTail: diagnostic.captured.slice(-5), deliveredTail: diagnostic.delivered.slice(-5) } } : {}),
  }));
  runs.push({ run: name, artifact: relative(file), sha256: hash(file), checks, codeUnchanged: d.codeUnchanged ?? null,
    historyReloadMatches: d.historyReloadMatches, allContextsClosed: d.allContextsClosed,
    actualPermissionRequests: d.events.permissionRequests.length, consoleErrors: d.events.console.filter(e => e.level === 'error').length });
}
const inventory = { schema: 2, host: 'KevindeMacBook-Pro.local', physicalMicrophone: false, audibleOutput: false,
  scope: 'Isolated Electron, actual React/WebAudio; main engine bridge stub, not full Python integration',
  setupFailures: runs.filter(r => 'setupFailure' in r).length,
  executedChecks: runs.reduce((sum,r) => sum+(r.checks?.length??0),0),
  passedChecks: runs.reduce((sum,r) => sum+(r.checks?.filter(c => c.status==='pass').length??0),0), runs };
save('qa-run-inventory.json', inventory);
const replays = entries.filter(n => n.startsWith('replay-')).map(n => path.join(root, n, 'replay-results.json')).filter(fs.existsSync).map(file => {
  const d=read(file);
  return { artifact: relative(file), artifactSha256: hash(file), sourcesUnchanged: d.sourcesUnchanged, hashes: d.hashes, inputFrames: d.inputFrames,
    passes: d.passes.map(({ trace, estimatedMeasureDiagnostic: { trace: estimatedTrace, ...diagnostic }, ...p }) => ({ ...p, estimatedMeasureDiagnostic: diagnostic,
      recoveryConfirmedFrames: trace.filter(t=>t.reason==='confirmed_single_note_recovery').length,
      recoveryPendingFrames: trace.filter(t=>t.reason==='single_note_recovery_pending').length })) };
});
save('replay-comparison.json', { schema: 2, uniqueRecordings: 1, durationSeconds: 60, sampleRate: 48000, frameSize: 2048, hopSamples: 960,
  mode: 'Offline causal per-frame simulation, not wall-clock streaming or microphone test',
  evaluation: 'Estimated dataset alignment fetched only after all replay passes. No manually reviewed beat ground truth.',
  sourceReport: '../real-classical-20261023/sources.json', runs: replays });
const production = entries.filter(n => n.startsWith('production-')).map(n => path.join(root, n, 'production-results.json')).filter(fs.existsSync).map(file => {
  const d = read(file);
  return { artifact: relative(file), sha256: hash(file), record: d.record, modules: d.modules,
    buildUnchanged: d.buildUnchanged, allContextsClosed: d.allContextsClosed, historyReloadMatches: d.historyReloadMatches,
    mockMicCalls: d.mockMicCalls, mockMicrophoneError: d.mockMicrophoneError, scoreReturn: d.scoreReturn,
    actualPermissionRequests: d.events.permissions, permissionDecision: 'All real permissions denied by isolated test main',
    preloadErrors: d.events.preloadErrors, consoleErrors: d.events.console.filter(e=>e.level==='error'), blockedRequests: d.events.blockedRequests };
});
save('production-comparison.json', { schema: 1, actualBuiltPreload: true, mainIPC: 'Isolated responses, no Python engine', runs: production });
console.log(JSON.stringify({ executedChecks: inventory.executedChecks, passedChecks: inventory.passedChecks, setupFailures: inventory.setupFailures, replayCandidates: replays.length }));
