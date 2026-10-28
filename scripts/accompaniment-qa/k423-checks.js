async function k423Checks(payload) {
  const qa = window.accompanimentQa, host = document.getElementById('root'), checks = [];
  const { compileAccompaniment, listScoreParts } = await import('/accompaniment/score.ts');
  const { openingExcerpt } = await import('/accompaniment/excerpt.ts');
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const wait = async (fn, label, timeout = 12000) => { const start = performance.now(); while (!await fn()) { if (performance.now() - start > timeout) throw Error('Timeout ' + label + ' | ' + host.textContent.slice(-1800)); await sleep(25); } };
  const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  const click = text => { const b = button(text); if (!b || b.disabled) throw Error('Unavailable button ' + text); b.click(); };
  const field = label => host.querySelector('[aria-label="' + label + '"]') || [...host.querySelectorAll('label')].find(l => l.textContent.trim().startsWith(label))?.querySelector('input,select');
  const set = (label, value) => { const el = field(label); if (!el) throw Error('Missing field ' + label); Object.getOwnPropertyDescriptor(el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype, 'value').set.call(el, String(value)); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
  const eq = (actual, expected, label) => { if (JSON.stringify(actual) !== JSON.stringify(expected)) throw Error(label + ': ' + JSON.stringify({ actual, expected })); };
  const rejects = fn => { try { fn(); } catch (e) { return String(e); } throw Error('Expected rejection'); };
  const clean = async () => { qa.unmount(); await wait(() => qa.contexts.every(c => c.state === 'closed'), 'cleanup'); qa.mount(); await wait(() => button('載入示範'), 'workspace'); await sleep(40); qa.clearAudioEvents(); };
  const upload = async (xml, name = 'qa.musicxml') => { const f = field('MusicXML 樂譜檔案'), data = new DataTransfer(); data.items.add(new File([xml], name)); f.files = data.files; f.dispatchEvent(new Event('change', { bubbles: true })); await sleep(100); const parts = listScoreParts(xml); set('主奏聲部', parts[0].id); set('伴奏聲部', parts[1].id); await sleep(50); };
  const exportResult = async () => { const count = qa.downloads.length; click('匯出本次紀錄'); await wait(() => qa.downloads.length > count, 'export'); return JSON.parse(qa.downloads.at(-1).text); };
  const step = async (name, fn) => { if (payload.selectedCases.length && !payload.selectedCases.includes(name)) return; const start = performance.now(); try { checks.push({ name, status: 'pass', milliseconds: performance.now() - start, details: await fn() }); checks.at(-1).milliseconds = performance.now() - start; } catch (e) { checks.push({ name, status: 'fail', milliseconds: performance.now() - start, error: String(e), visibleText: host.textContent, audioEvents: qa.audioEvents }); } finally { qa.unmount(); await wait(() => qa.contexts.every(c => c.state === 'closed'), 'step cleanup'); } };
  const part = (id, octave, steps) => `<part id="${id}">${steps.map((s, i) => `<measure number="${i + 1}">${i === 0 ? '<attributes><divisions>4</divisions><time><beats>1</beats><beat-type>4</beat-type></time></attributes><barline location="left"><repeat direction="forward"/></barline>' : ''}${i >= 2 ? `<barline location="left"><ending number="${i - 1}" type="start"/></barline>` : ''}<note id="${id}-${i}"><pitch><step>${s}</step><octave>${octave}</octave></pitch><duration>4</duration><type>quarter</type></note>${i === 2 ? '<barline location="right"><ending number="1" type="stop"/><repeat direction="backward" times="2"/></barline>' : i === 3 ? '<barline location="right"><ending number="2" type="discontinue"/></barline>' : ''}</measure>`).join('')}</part>`;
  const repeated = `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Violin</part-name></score-part><score-part id="P2"><part-name>Viola</part-name></score-part></part-list>${part('P1', 5, ['C', 'D', 'E', 'F'])}${part('P2', 4, ['C', 'E', 'G', 'A'])}</score-partwise>`;
  const graceXML = repeated.replace('<note id="P1-1">', '<note id="qa-grace"><grace slash="yes"/><pitch><step>C</step><octave>5</octave></pitch><type>eighth</type></note><note id="P1-1">');
  const noEndings = xml => xml.replace(/<ending\b[^>]*\/>/g, '');

  await step('synthetic_first_second_ending_route_and_identity', async () => {
    const score = compileAccompaniment(repeated, 'P1', 'P2');
    eq(score.solo.map(n => n.measure), ['1', '2', '3', '1', '2', '4'], 'expanded route');
    eq(score.solo.map(n => n.quarter), [0, 1, 2, 3, 4, 5], 'quarter positions');
    eq(score.solo.map(n => n.pitches), [[72], [74], [76], [72], [74], [77]], 'solo pitches');
    eq(score.accompaniment.map(n => n.pitches), [[60], [64], [67], [60], [64], [69]], 'accompaniment pitches');
    eq(score.duration, 6, 'duration'); eq(score.solo[0].sourceId, score.solo[3].sourceId, 'repeat source identity');
    if (new Set(score.solo.map(n => n.id)).size !== 6) throw Error('Occurrence IDs collide');
    return { kind: 'synthetic notation, not Mozart', score };
  });
  await step('unsafe_ending_structures_rejected', async () => {
    const unpaired = rejects(() => compileAccompaniment(repeated.replaceAll('<ending number="2" type="discontinue"/>', ''), 'P1', 'P2'));
    const mismatch = rejects(() => compileAccompaniment(repeated.replace(part('P2', 4, ['C', 'E', 'G', 'A']), noEndings(part('P2', 4, ['C', 'E', 'G', 'A']))), 'P1', 'P2'));
    return { unpaired, mismatch };
  });
  await step('grace_opt_in_retains_notation_without_added_time', async () => {
    const defaultError = rejects(() => compileAccompaniment(graceXML, 'P1', 'P2'));
    const score = compileAccompaniment(graceXML, 'P1', 'P2', { gracePolicy: 'notated-main-notes' });
    eq(score.duration, 6, 'duration with grace'); eq(score.solo.length, 6, 'scheduled main notes');
    const graces = score.solo.filter(n => n.graceBefore?.length);
    eq(graces.length, 2, 'grace retained on repeated note'); eq(graces.map(n => n.graceBefore[0].pitches), [[72], [72]], 'grace pitches');
    if (!score.warnings.some(w => /裝飾/.test(w))) throw Error('Missing explicit grace warning');
    return { defaultError, score };
  });
  await step('k423_independent_m3_and_three_bar_compilation', async () => {
    const parts = listScoreParts(payload.k423), score = compileAccompaniment(payload.k423, parts[0].id, parts[1].id, { gracePolicy: 'notated-main-notes' });
    eq(score.duration, 12, 'three complete 4/4 measures');
    const m3 = score.solo.filter(n => n.measure === '3');
    eq(m3.map(n => n.pitches), [79, 78, 84, 83, 83, 81, 81, 79, 79, 78, 78, 76, 76, 74, 74, 72].map(n => [n]), 'independently visually reviewed violin m3');
    eq(m3.map(n => n.duration), Array(16).fill(.25), 'm3 sixteenth rhythm');
    const defaultError = rejects(() => compileAccompaniment(payload.k423, parts[0].id, parts[1].id));
    for (const [id, notes] of [[parts[0].id, score.solo], [parts[1].id, score.accompaniment]]) {
      const expected = payload.transcription.events.filter(e => e.part === id && e.kind !== 'grace').map(e => ({measure: String(e.measure), quarter: e.quarter, duration: e.duration_quarters, pitches: e.midi}));
      eq(notes.map(n => ({measure: n.measure, quarter: n.quarter, duration: n.duration, pitches: n.pitches})), expected, 'transcribed metric events '+id);
    }
    eq(score.solo.flatMap(n => n.graceBefore ?? []).map(g => g.pitches), [[74], [74], [74]], 'three retained D5 grace notes');
    return { basis: 'Manual first 3 bars of legal public-domain PDF; m3 separately visually reviewed; no real recording or endings in this excerpt', defaultError, score };
  });
  await step('k458_full_rejection_explicit_opening_compilation', async () => {
    const parts = listScoreParts(payload.k458), fullError = rejects(() => compileAccompaniment(payload.k458, parts[0].id, parts[1].id, { gracePolicy: 'notated-main-notes' }));
    const excerpt = openingExcerpt(payload.k458, 8), score = compileAccompaniment(excerpt.xml, parts[0].id, parts[1].id, { gracePolicy: 'notated-main-notes' });
    eq(score.duration, 21.5, 'pickup plus seven full measures');
    eq([...new Set(score.solo.map(n => n.measure))], ['0','1','2','3','4','5','6','7'], 'eight source measures');
    eq(listScoreParts(excerpt.xml), parts, 'all parts retained');
    const parser = new DOMParser(), original = parser.parseFromString(payload.k458,'application/xml'), copy = parser.parseFromString(excerpt.xml,'application/xml');
    const noteSignature = doc => [...doc.querySelectorAll('part')].map(p => [...p.children].filter(e=>e.localName==='measure').slice(0,8).map(m=>[...m.children].filter(e=>e.localName==='note').map(n=>n.outerHTML)));
    eq(noteSignature(copy),noteSignature(original),'retained original note notation');
    return { fullError, parts, title: score.title, duration: score.duration, soloNotes: score.solo.length, accompanimentNotes: score.accompaniment.length, excerpt, warnings: score.warnings, basis: 'Actual corpus XML; original full score remains refused, explicit opening copy only' };
  });
  await step('external_score_resets_demo_mode_and_grace_choice', async () => {
    await clean(); click('載入示範'); await sleep(50); eq(field('排練模式').value, 'demo', 'demo mode');
    await upload(graceXML); eq(field('排練模式').value, 'fixed', 'external mode reset');
    const box = field('裝飾音採主音練習'); if (!box || box.checked || !button('開始排練').disabled) throw Error('Grace accepted without explicit choice');
    box.click(); await sleep(50); if (button('開始排練').disabled) throw Error('Explicit fixed main-note choice did not enable');
    await upload(graceXML, 'other-grace.musicxml'); if (field('裝飾音採主音練習').checked || !button('開始排練').disabled) throw Error('Grace choice leaked into new score');
    return { mode: field('排練模式').value, explicitChoiceReset: true, microphone: qa.microphone() };
  });
  await step('grace_mode_gate_prevents_audio_and_microphone', async () => {
    await clean(); await upload(graceXML); field('裝飾音採主音練習').click(); await sleep(50);
    const contextCount = qa.contexts.length, micCount = qa.microphone().calls, modes = [];
    for (const mode of ['demo', 'file', 'mic']) {
      set('排練模式', mode); await sleep(50);
      if (!field('裝飾音採主音練習')?.disabled) throw Error('Grace choice enabled in ' + mode);
      if (mode === 'mic') { const h = field('已使用耳機，主奏聲部為單音'); if (!h.checked) h.click(); await sleep(50); }
      const b = button(mode === 'mic' ? '啟動麥克風跟奏' : '開始排練'); if (!b?.disabled) throw Error('Grace score can start in ' + mode);
      modes.push({ mode, error: host.querySelector('[role=alert]')?.textContent });
    }
    eq(qa.contexts.length, contextCount, 'audio contexts'); eq(qa.microphone().calls, micCount, 'microphone calls');
    return { modes, contextsAdded: 0, microphoneCallsAdded: 0 };
  });
  await step('k423_button_fixed_complete_export_history_retry', async () => {
    await clean(); click('載入 K423 短段'); await wait(() => field('主奏聲部')?.options.length >= 2, 'K423 parts');
    eq(field('排練模式').value, 'fixed', 'K423 fixed');
    const roles = { solo: field('主奏聲部').value, accompaniment: field('伴奏聲部').value };
    if (roles.solo === roles.accompaniment) throw Error('Identical roles');
    if (!button('開始排練').disabled || field('裝飾音採主音練習').checked) throw Error('K423 grace automatically accepted');
    field('裝飾音採主音練習').click(); set('預備拍', 0); set('速度（BPM）', 120); await sleep(50);
    click('開始排練'); await wait(() => !button('停止').disabled, 'running'); await wait(() => button('停止').disabled, 'three-bar completion', 14000);
    const data = await exportResult(), expected = data.score.accompaniment.filter(n => n.pitches.length && n.quarter + n.duration > data.record.startQuarter).length;
    eq(data.record.reason, 'complete', 'complete reason'); eq(data.record.played, expected, 'played accompaniment count');
    if (qa.audioEvents.some(e => ['startMic', 'startFile'].includes(e.method))) throw Error('Fixed mode started input');
    const schedules = qa.audioEvents.filter(e => e.method === 'schedule');
    if (!schedules.length) throw Error('No WebAudio schedules');
    click('保存本次結果'); await sleep(50); const history = localStorage.getItem('score-arranger.accompaniment.v1'); click('保存本次結果'); await sleep(30); eq(localStorage.getItem('score-arranger.accompaniment.v1'), history, 'idempotent save');
    click('開始排練'); await wait(() => !button('停止').disabled, 'retry'); click('停止'); await wait(() => qa.contexts.every(c => c.state === 'closed'), 'retry stop');
    return { roles, record: data.record, expected, score: data.score, schedules, microphone: qa.microphone(), history: JSON.parse(history) };
  });
  await step('k458_explicit_excerpt_fixed_stop_restore', async () => {
    await clean(); click('載入示範'); await sleep(50); await upload(payload.k458, 'mozart-k458-movement1.musicxml');
    eq(field('排練模式').value, 'fixed', 'K458 reset from demo');
    if (!button('開始排練').disabled) throw Error('Unsupported full K458 accepted');
    const originalError=host.querySelector('[role=alert]')?.textContent, roles=[field('主奏聲部').value,field('伴奏聲部').value];
    click('先測試前 8 個譜面小節'); await sleep(100);
    eq([field('主奏聲部').value,field('伴奏聲部').value],roles,'excerpt keeps roles');
    if (!host.textContent.includes('0–7') || !host.textContent.includes('弱起')) throw Error('Missing explicit pickup/range description');
    if (!button('開始排練').disabled || field('裝飾音採主音練習').checked) throw Error('Excerpt grace did not require choice');
    field('裝飾音採主音練習').click(); set('預備拍', 0); await sleep(50); click('開始排練'); await wait(() => qa.audioEvents.some(e => e.method === 'schedule'), 'K458 schedule');
    await sleep(300); click('停止'); await wait(() => qa.contexts.every(c => c.state === 'closed'), 'K458 stop');
    if (qa.audioEvents.some(e => e.method === 'startFile')) throw Error('K458 rendered as long synthetic demo');
    const data=await exportResult(); eq(data.score.duration,21.5,'export excerpt duration');
    click('還原完整排練譜'); await sleep(100);
    eq([field('主奏聲部').value,field('伴奏聲部').value],roles,'restore keeps roles');
    if(!button('開始排練').disabled || field('裝飾音採主音練習').checked)throw Error('Restore did not clear grace option/unsafe full score');
    return { originalError, restoredError:host.querySelector('[role=alert]')?.textContent, record:data.record, schedules:qa.audioEvents.filter(e=>e.method==='schedule'), fullMovementPerformance:false };
  });
  qa.mount('workbench'); await wait(() => button('自動伴奏'), 'workbench'); click('自動伴奏'); await wait(() => button('載入示範'), 'final workspace'); if(button('載入 K423 短段'))click('載入 K423 短段'); await sleep(100);
  return { checks, microphone: qa.microphone(), allContextsClosed: qa.contexts.every(c => c.state === 'closed'), history: localStorage.getItem('score-arranger.accompaniment.v1') };
}
