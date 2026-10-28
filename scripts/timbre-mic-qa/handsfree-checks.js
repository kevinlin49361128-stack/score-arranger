async function runHandsFreeChecks(payload) {
  const qa = window.timbreMicQa, host = document.getElementById('root'), checks = [];
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const wait = async (fn, label, timeout = 14000) => { const t = performance.now(); while (!await fn()) { if (performance.now() - t > timeout) throw Error('Timeout ' + label + ' | ' + host.textContent.slice(0,2300)); await sleep(30); } };
  const button = text => [...host.querySelectorAll('button')].find(b => b.textContent.trim() === text);
  const click = text => { const b = button(text); if (!b || b.matches(':disabled')) throw Error('Unavailable ' + text); b.click(); };
  const phase = value => Boolean(host.querySelector('.tone-handsfree.phase-' + value));
  const closed = () => qa.contexts.every(c => c.state === 'closed') && qa.producers.every(p => p.context.state === 'closed' && p.stream.getTracks().every(t => t.readyState === 'ended'));
  const digest = async () => await Promise.all((await qa.history('list')).map(async r=>({id:r.id,filename:r.filename,bytes:r.original.size,sha256:await qa.hashBlob(r.original)})));
  const eq = (a,b,label) => {if(JSON.stringify(a)!==JSON.stringify(b)) throw Error(label+JSON.stringify({a,b}));};
  const clean = async () => {qa.unmount();await wait(closed,'cleanup');qa.setMode('ready');qa.setWorkerDelay(0);qa.setSignal({frequency:740,amplitude:.25,waveform:'sine'});qa.mount();await wait(()=>button('新增一次測量'),'mounted');click('新增一次測量');await wait(()=>button('開始免手測量'),'form');};
  const step = async (name,run) => {if(payload.selected.length&&!payload.selected.includes(name))return;try{const t=performance.now();const details=await run();checks.push({name,status:'pass',milliseconds:performance.now()-t,details});}catch(e){checks.push({name,status:'fail',error:String(e),state:qa.snapshot(),visibleText:host.textContent});}finally{qa.unmount();await wait(closed,'case released');}};
  await step('one_click_countdown_auto_record_stop_review_save_reload',async()=>{
    await clean();const prior=await digest(), n=qa.recorders.length, started=performance.now();click('開始免手測量');await wait(()=>phase('countdown'),'countdown');
    if(!host.querySelector('.tone-capture-fields').disabled)throw Error('Conditions mutable during capture');
    await sleep(4000);eq(qa.recorders.length,n,'No countdown recording');
    // No further UI interaction until completion: actual five-second countdown and audio clock.
    await wait(()=>phase('ready'),'automatic completion');await wait(closed,'automatic microphone close');
    eq(qa.recorders.length,n+1,'Single recording');eq(await digest(),prior,'No automatic history commit');
    const elapsed=performance.now()-started, text=host.querySelector('.tone-file').textContent;
    if(elapsed<8800||!text.includes('秒'))throw Error('Invalid duration');
    const inputs=[...host.querySelectorAll('label')], read=label=>Number(inputs.find(x=>x.textContent.startsWith(label)).querySelector('input').value);
    const selected={start:read('穩定長音起點'),end:read('終點')};if(Math.abs(selected.end-selected.start-1)>.01)throw Error('No automatic stable selection');
    click('分析並保存本次測量');await wait(async()=>(await qa.history('list')).length===prior.length+1,'save');
    const rows=await qa.history('list'), saved=rows.at(-1), recorder=qa.recorders[n];
    const originalHash=await qa.hashBlob(saved.original), nativeHash=await qa.hashBlob(new Blob(recorder.chunks));eq(originalHash,nativeHash,'Original unchanged');
    return {elapsed,selected,bytes:saved.original.size,rmsDbfs:saved.metrics.rmsDbfs,originalHash,nativeHash};
  });
  await step('broken_take_discarded_and_automatically_retried',async()=>{
    await clean();const prior=await digest(), n=qa.recorders.length;click('開始免手測量');await wait(()=>phase('recording'),'recording');await sleep(350);
    qa.setSignal({frequency:880});await wait(()=>phase('waiting')&&host.textContent.includes('捨棄'),'rejected changed pitch');
    if(host.querySelector('.tone-file'))throw Error('Failed take loaded');eq(await digest(),prior,'Failed take history');
    qa.setSignal({frequency:740});await wait(()=>phase('ready'),'automatic retry completion');await wait(closed,'retry closed');
    eq(qa.recorders.length,n+2,'Exactly one rejected and one accepted take');eq(await digest(),prior,'Still needs review');return {attempts:2,historyUnchanged:true};
  });
  await step('wrong_pitch_noise_silence_clipping_do_not_start',async()=>{
    await clean();const n=qa.recorders.length;qa.setSignal({amplitude:0});click('開始免手測量');await wait(()=>phase('waiting'),'waiting');
    for(const signal of [{amplitude:0},{amplitude:.25,frequency:880},{amplitude:1.1,frequency:740,waveform:'square'}]){qa.setSignal(signal);await sleep(1400);eq(qa.recorders.length,n,'Invalid signal started recording');}
    click('取消免手測量');await wait(closed,'cancel');return {recordersCreated:0};
  });
  await step('cancel_pending_and_countdown_drops_late_permission',async()=>{
    await clean();qa.setMode('pending');const p=qa.snapshot().pending.length;click('開始免手測量');await wait(()=>phase('arming'),'arming');click('取消免手測量');await wait(()=>phase('cancelled'),'cancel');
    await qa.resolvePending(p);await wait(closed,'late stream disposed');qa.setMode('ready');click('開始免手測量');await wait(()=>phase('countdown'),'retry countdown');click('取消免手測量');await wait(closed,'countdown cancel');return {lateStreamReleased:true};
  });
  await step('denial_retries_and_track_ended_during_countdown',async()=>{
    await clean();qa.setMode('deny');click('開始免手測量');await wait(()=>phase('error'),'denial state');qa.setMode('ready');click('開始免手測量');await wait(()=>phase('countdown'),'retry');qa.endLastTrack();await wait(()=>phase('error'),'device disconnected');await wait(closed,'ended cleanup');return {retryAllowed:true};
  });
  await step('leave_during_recording_does_not_load_or_save',async()=>{
    await clean();const prior=await digest();click('開始免手測量');await wait(()=>phase('recording'),'recording');qa.setActive(false);await wait(closed,'leave');await sleep(150);qa.setActive(true);await wait(()=>button('開始免手測量'),'return');
    if(host.querySelector('.tone-file'))throw Error('Cancelled recording loaded');eq(await digest(),prior,'Leave changed history');return {historyUnchanged:true};
  });
  await step('cancel_post_recording_worker_preserves_previous_file',async()=>{
    await clean();const prior=await digest();qa.setWorkerDelay(1500);click('開始免手測量');await wait(()=>phase('processing')&&button('啟用麥克風'),'processing and mic closed');
    click('取消免手測量');await sleep(1700);eq(phase('cancelled'),true,'Cancellation remains');if(host.querySelector('.tone-file'))throw Error('Late accepted file');eq(await digest(),prior,'Analysis cancellation saved');qa.setWorkerDelay(0);return {workerDelayMs:1500,historyUnchanged:true};
  });
  await step('silence_timeout_closes_microphone_without_recording',async()=>{
    await clean();qa.setSignal({amplitude:0});const n=qa.recorders.length,prior=await digest();click('開始免手測量');await wait(()=>phase('timeout'),'real 65-second timeout',70000);await wait(closed,'timeout release');eq(qa.recorders.length,n,'Silent recording');eq(await digest(),prior,'Timeout history');return {realCountdownAndWaitSeconds:65,recordersCreated:0};
  });
  qa.unmount();await wait(closed,'final');qa.mount();await wait(()=>button('新增一次測量'),'snapshot');click('新增一次測量');await wait(()=>button('開始免手測量'),'ready');
  return {checks,history:await digest(),allContextsClosed:closed(),state:qa.snapshot()};
}
