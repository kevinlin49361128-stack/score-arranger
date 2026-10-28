async function runTimbreMicrophoneChecks(payload) {
  const qa = window.timbreMicQa, host = document.getElementById('root'), checks = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const wait = async (fn, label, timeout = 10000) => { const begin = performance.now(); while (!await fn()) { if (performance.now() - begin > timeout) throw Error('Timeout ' + label + ' | ' + host.textContent.slice(-1500)); await sleep(25); } };
  const scope = () => host.querySelector('.tone-capture') || host;
  const button = text => { const match = b => b.textContent.trim() === text || (/^[AB] · (試聽|播放中)$/.test(text) && b.textContent.trim().startsWith(text)); return [...scope().querySelectorAll('button')].find(match) || [...host.querySelectorAll('button')].find(match); };
  const click = text => { const b = button(text); if (!b || b.disabled) throw Error('Unavailable button ' + text); b.click(); };
  const field = label => scope().querySelector('[aria-label="' + label + '"]') || [...scope().querySelectorAll('label')].find(l => l.textContent.trim().startsWith(label))?.querySelector('input,select');
  const set = (label, value) => { const el = field(label); if (!el) throw Error('Missing field ' + label); Object.getOwnPropertyDescriptor(el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, String(value)); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
  const approx = (value, expected, tolerance, label) => { if (!Number.isFinite(value) || Math.abs(value - expected) > tolerance) throw Error(label + ': ' + JSON.stringify({ value, expected, tolerance })); };
  const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw Error(label + ': ' + JSON.stringify({ actual: a, expected: b })); };
  const closed = () => qa.contexts.every(c => c.state === 'closed') && qa.producers.every(p => p.stream.getTracks().every(t => t.readyState === 'ended') && p.context.state === 'closed');
  const clean = async () => { qa.unmount(); await wait(closed, 'prior audio cleanup'); qa.setWorkerDelay(0); qa.setMode('ready'); qa.setSignal({ frequency: 740, amplitude: .25, waveform: 'sine' }); qa.mount(); await wait(() => button('新增一次測量'), 'workspace'); click('新增一次測量'); await wait(() => button('啟用麥克風'), 'capture'); };
  const enable = async () => { click('啟用麥克風'); await wait(() => button('關閉麥克風'), 'live'); const now = performance.now(); await wait(() => qa.liveSamples.some(s => s.receivedAt > now && s.hz > 700), 'live pitch'); };
  const fresh = async predicate => { const time = performance.now(); await wait(() => qa.liveSamples.some(s => s.receivedAt > time + 150 && predicate(s)), 'fresh live sample'); return qa.liveSamples.at(-1); };
  const historyDigest = async () => await Promise.all((await qa.history('list')).map(async r => ({ id: r.id, filename: r.filename, bytes: r.original.size, sha256: await qa.hashBlob(r.original) })));
  const upload = async file => { const el = host.querySelector('input[type=file]'), dt = new DataTransfer(); if (!el || el.disabled) throw Error('Upload unavailable'); dt.items.add(file); el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true })); await wait(() => !el.disabled, 'file decoded'); };
  const step = async (name, action) => { if (payload.selected.length && !payload.selected.includes(name)) return; const started = performance.now(); try { const details = await action(); checks.push({ name, status: 'pass', milliseconds: performance.now() - started, details }); } catch (e) { checks.push({ name, status: 'fail', milliseconds: performance.now() - started, error: String(e), visibleText: host.textContent, state: qa.snapshot(), samples: qa.liveSamples.slice(-20) }); } finally { qa.unmount(); await wait(closed, 'case cleanup'); } };

  await step('explicit_monitor_live_levels_silence_and_clipping', async () => {
    const initialRequests = qa.requests.length, initialRecorders = qa.recorders.length, initialHistory = await historyDigest();
    await clean(); click('返回比較'); await sleep(100); eq(qa.requests.length, initialRequests, 'No automatic request'); await enable();
    const full = await fresh(s => s.hz > 700); approx(full.hz, 740, 1, 'live Hz'); approx(full.rmsDbfs, -15.0515, .12, 'live RMS dBFS'); approx(full.peakDbfs, -12.0412, .12, 'live peak dBFS');
    approx(parseFloat(field('即時基頻').textContent), 740, 1, 'displayed frequency'); approx(parseFloat(field('即時 RMS').textContent), -15.1, .2, 'displayed dBFS');
    qa.setSignal({ amplitude: .125 }); const half = await fresh(s => s.rms < .1); approx(full.rmsDbfs - half.rmsDbfs, 6.0206, .15, 'amplitude ratio dB');
    qa.setSignal({ amplitude: 0 }); const silence = await fresh(s => s.silent); if (silence.hz !== null || silence.rmsDbfs !== null) throw Error('Silence has fictitious pitch/finite dBFS');
    qa.setSignal({ amplitude: 1.1, waveform: 'square' }); const clipped = await fresh(s => s.clipped); if (!host.textContent.includes('削波')) throw Error('No clipping UI warning');
    eq(qa.recorders.length, initialRecorders, 'Monitor allocated recorder'); eq(await historyDigest(), initialHistory, 'Monitor wrote history');
    click('關閉麥克風'); await wait(closed, 'monitor disabled'); return { full, half, silence, clipped, newRequests: qa.requests.length - initialRequests, newRecorders: 0 };
  });
  await step('permission_denial_then_explicit_retry', async () => {
    await clean(); qa.setMode('deny'); click('啟用麥克風'); await wait(() => host.textContent.includes('權限'), 'denial feedback'); await wait(closed, 'denial cleanup');
    const error = host.textContent; qa.setMode('ready'); await enable(); click('關閉麥克風'); await wait(closed, 'retry cleanup'); return { error, requests: qa.requests.slice(-2) };
  });
  await step('pending_cancel_restart_late_stream_isolated', async () => {
    await clean(); qa.setMode('pending'); const pendingIndex = qa.snapshot().pending.length; click('啟用麥克風'); await wait(() => qa.snapshot().pending.length > pendingIndex, 'pending request');
    click('取消啟用麥克風'); await wait(() => button('啟用麥克風'), 'cancel state rendered'); qa.setMode('ready'); await enable(); const current = qa.producers.at(-1);
    await qa.resolvePending(pendingIndex); await sleep(150);
    if (current.stream.getTracks().some(t => t.readyState !== 'live')) throw Error('Old request killed current stream');
    const stale = qa.producers.at(-1); if (stale === current || stale.stream.getTracks().some(t => t.readyState !== 'ended')) throw Error('Stale permission stream leaked');
    await fresh(s => s.hz > 700); click('關閉麥克風'); await wait(closed, 'late request cleanup'); return { currentStops: current.stops, staleStops: stale.stops, pending: qa.snapshot().pending };
  });
  await step('record_finalize_analyze_preserves_encoded_original', async () => {
    await clean(); await enable(); const prior = await historyDigest(); await sleep(600);
    const before = qa.recorders.length; click('開始逐弦錄音'); await wait(() => qa.recorders.length === before + 1 && qa.recorders.at(-1).starts === 1, 'real recorder');
    await sleep(1600); click('停止錄音並載入'); await wait(() => host.querySelector('.tone-file') && !button('分析並保存本次測量').disabled, 'recorded file loaded');
    if (!button('關閉麥克風')) throw Error('Stopping recorder also ended monitor');
    const recorded = qa.recorders.at(-1), blob = new Blob(recorded.chunks, { type: recorded.recorder.mimeType }), nativeHash = await qa.hashBlob(blob);
    const decode = new AudioContext(), buffer = await decode.decodeAudioData(await blob.arrayBuffer()); await decode.close();
    if (buffer.duration < 1.45 || buffer.duration > 1.95) throw Error('Recording included monitor time or unexpected codec duration ' + buffer.duration);
    set('穩定長音起點', .3); set('終點', 1.3); await sleep(30); click('分析並保存本次測量'); await wait(() => host.textContent.includes('已儲存於本機'), 'analysis saved');
    const rows = await qa.history('list'), row = rows.at(-1); eq(rows.length, prior.length + 1, 'one save'); eq(await qa.hashBlob(row.original), nativeHash, 'original recorder bytes');
    approx(row.metrics.rmsDbfs, -15.0515, 1.5, 'encoded recording RMS'); approx(row.metrics.centroidHz, 740, 50, 'encoded recording centroid');
    if (!row.capture || 'deviceId' in row.capture || 'groupId' in row.capture) throw Error('Capture provenance missing or stores identifiers');
    click('關閉麥克風'); await wait(closed, 'after recording monitor cleanup');
    return { recordingSeconds: buffer.duration, mime: blob.type, originalBytes: blob.size, nativeHash, savedHash: await qa.hashBlob(row.original), metrics: row.metrics, capture: row.capture, priorHistoryPreserved: JSON.stringify((await historyDigest()).slice(0, prior.length)) === JSON.stringify(prior) };
  });
  await step('invalid_import_analysis_cancel_retry_and_original_preservation', async () => {
    await clean(); const prior = await historyDigest(); await upload(new File(['bad'], 'invalid.wav')); await wait(() => host.textContent.includes('匯入失敗'), 'invalid file');
    const wav = qa.makeWav(.125, 2); await upload(wav); await wait(() => host.textContent.includes(wav.name + ' —'), 'valid import retry');
    qa.setWorkerDelay(750); click('分析並保存本次測量'); await wait(() => button('取消分析'), 'cancel offered'); click('取消分析'); await sleep(800); eq(await historyDigest(), prior, 'cancel wrote history');
    qa.setWorkerDelay(0); click('分析並保存本次測量'); await wait(() => host.textContent.includes('已儲存於本機'), 'retry save'); const rows = await qa.history('list'), row = rows.at(-1);
    eq(rows.length, prior.length + 1, 'retry exactly one row'); eq(await qa.hashBlob(row.original), await qa.hashBlob(wav), 'import bytes preserved'); approx(row.metrics.rmsDbfs, -21.0721, .02, 'uncompressed RMS');
    eq((await historyDigest()).slice(0, prior.length), prior, 'existing measurements unchanged'); return { rows: rows.length, rmsDbfs: row.metrics.rmsDbfs, hash: await qa.hashBlob(wav), cancellationInjection: '750ms test-only delay before worker postMessage; no product algorithm mocked' };
  });
  await step('recording_leave_cancel_no_history_or_late_file', async () => {
    await clean(); await enable(); const prior = await historyDigest(); click('開始逐弦錄音'); await sleep(250); click('返回比較'); await wait(closed, 'recording leave closes all');
    await sleep(150); eq(await historyDigest(), prior, 'cancelled recording wrote history'); click('新增一次測量'); await wait(() => button('啟用麥克風'), 'reopen');
    if (host.querySelector('.tone-file')) throw Error('Cancelled recording appeared after reopen'); return { historyUnchanged: true, state: qa.snapshot() };
  });
  await step('active_escape_unmount_and_return_release_microphone', async () => {
    const cases = [];
    for (const action of ['active', 'escape', 'unmount', 'return']) {
      await clean(); if(action==='return')click('返回比較'); await enable();
      if (action === 'active') qa.setActive(false);
      if (action === 'escape') document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      if (action === 'unmount') qa.unmount();
      if (action === 'return') click('返回樂譜工作區');
      await wait(closed, action + ' cleanup'); cases.push({ action, allClosed: true });
    }
    return cases;
  });
  await step('track_ended_has_feedback_and_can_retry', async () => {
    await clean(); await enable(); qa.endLastTrack(); await wait(closed, 'disconnected tracks cleanup'); await wait(() => host.querySelector('.tone-live-message')?.textContent.includes('中斷') && button('啟用麥克風'), 'disconnection feedback and retry button'); const feedback = host.textContent;
    await enable(); await fresh(s => s.hz > 700); click('關閉麥克風'); await wait(closed, 'device retry cleanup'); return { feedback, successfulRetry: true };
  });
  await step('analysis_leave_cancel_and_history_export', async () => {
    await clean(); const prior = await historyDigest(); await upload(qa.makeWav(.1, 2)); await wait(() => button('分析並保存本次測量'), 'analysis file'); qa.setWorkerDelay(750);
    click('分析並保存本次測量'); await wait(() => button('取消分析'), 'worker active'); qa.setActive(false); await sleep(850); eq(await historyDigest(), prior, 'leaving analysis wrote history'); qa.setWorkerDelay(0);
    qa.setActive(true); await wait(() => button('返回比較'), 'visible after return'); click('返回比較'); const count = qa.downloads.length; click('匯出全部測量 JSON'); await wait(() => qa.downloads.length > count, 'export');
    const data = JSON.parse(new TextDecoder().decode(qa.downloads.at(-1).bytes)); eq(data.measurements.length, prior.length, 'export rows'); if (data.measurements.some(r => 'original' in r)) throw Error('JSON embeds original Blob');
    return { savedRows: prior.length, exportRows: data.measurements.length, cancellationInjection: '750ms worker-message delay' };
  });
  await step('ab_playback_gain_microphone_handoff_and_original_download', async () => {
    await clean(); click('返回比較'); const records = await qa.history('list'), before = await historyDigest();
    if (records.length < 2) throw Error('Requires recorded and imported fixtures from prior cases');
    set('比較 A', records[0].id); set('比較 B', records[1].id); await sleep(50); click('RMS 匹配試聽'); await sleep(30); click('A · 試聽');
    await wait(() => qa.gains.at(-1)?.context.state === 'running' && button('A · 播放中'), 'matched playback');
    const played = qa.gains.at(-1), expectedGain = Math.min(records[0].metrics.rms, records[1].metrics.rms) / records[0].metrics.rms;
    approx(played.gain.gain.value, expectedGain, .001, 'RMS attenuation gain');
    await enable(); await wait(() => played.context.state === 'closed', 'microphone stops AB playback');
    if (!button('A · 試聽')?.disabled || !button('B · 試聽')?.disabled) throw Error('AB enabled during live microphone');
    click('關閉麥克風'); await wait(closed, 'AB handoff cleanup');
    const details = host.querySelector('details.tone-conditions'); details.open = true;
    const count = qa.downloads.length; click('另存原始音訊'); await wait(() => qa.downloads.length > count, 'original download');
    const exportedHash = await qa.hashBlob(new Blob([qa.downloads.at(-1).bytes])); eq(exportedHash, await qa.hashBlob(records[0].original), 'original download bytes');
    eq(await historyDigest(), before, 'AB/download mutated originals');
    return { expectedGain, appliedGain: played.gain.gain.value, exportedHash, monitorBlockedPlayback: true };
  });
  qa.unmount(); await wait(closed, 'final cleanup'); qa.mount(); await wait(() => button('新增一次測量'), 'final screenshot');
  return { checks, history: await historyDigest(), allContextsClosed: closed(), state: qa.snapshot(), liveSamples: qa.liveSamples, liveStates: qa.liveStates };
}
