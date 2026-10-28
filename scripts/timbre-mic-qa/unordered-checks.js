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
  await step('single_tone_one_second_no_extra_stability_hold',async()=>{
    await clean();const n=qa.recorders.length,t=performance.now();click('開始免手測量');await wait(()=>phase('ready'),'one-second completion',11000);await wait(closed,'mic close');
    const elapsed=performance.now()-t;if(elapsed>7600||elapsed<5900)throw Error('Expected 5s prep + about 1s capture, got '+elapsed);
    const recorder=qa.recorders[n],blob=new Blob(recorder.chunks);const ctx=new AudioContext();const audio=await ctx.decodeAudioData(await blob.arrayBuffer());await ctx.close();
    if(audio.duration<.85||audio.duration>1.3)throw Error('Duration '+audio.duration);
    return {elapsed,decodedSeconds:audio.duration,bytes:blob.size};
  });
  await step('one_start_four_strings_then_one_atomic_save',async()=>{
    await clean();const prior=await digest(),n=qa.recorders.length;qa.setSignal({frequency:659.255114});click('開始四弦自動巡測');
    const plan=[['E',659.255114],['G',195.997718],['A',440],['D',293.664768]];
    for(let i=0;i<plan.length;i++){
      qa.setSignal({frequency:plan[i][1]});
      await wait(()=>host.querySelectorAll('[aria-label="本次四弦錄音結果"] li').length===i+1,'accepted '+plan[i][0],11000);
      eq(await digest(),prior,'No background history write');
      if(i===0){const count=qa.recorders.length;await sleep(1300);if(qa.recorders.length!==count)throw Error('Completed E recorded again');}
    }
    await wait(()=>phase('ready')&&closed(),'four complete');eq(qa.recorders.length,n+4,'One recorder per string');
    click('一次保存 4 條弦測量');await wait(()=>button('本批已保存'),'batch saved');const rows=(await qa.history('list')).filter(r=>!prior.some(p=>p.id===r.id));
    eq(rows.map(r=>[r.string,r.pitch]),[['E','E5'],['G','G3'],['A','A4'],['D','D4']],'Order and labels');
    const results=[];for(let i=0;i<4;i++) {const nativeHash=await qa.hashBlob(new Blob(qa.recorders[n+i].chunks)),storedHash=await qa.hashBlob(rows[i].original);eq(nativeHash,storedHash,'Encoded original');results.push({string:rows[i].string,seconds:rows[i].metrics.end-rows[i].metrics.start,rmsDbfs:rows[i].metrics.rmsDbfs,nativeHash,storedHash});}
    if(!button('本批已保存').disabled)throw Error('Duplicate save enabled');
    return {count:rows.length,results};
  });
  await step('cancel_after_first_string_keeps_draft_without_history_write',async()=>{
    await clean();const prior=await digest();qa.setSignal({frequency:195.997718});click('開始四弦自動巡測');await wait(()=>host.querySelectorAll('[aria-label="本次四弦錄音結果"] li').length===1,'first draft');
    click('取消免手測量');await wait(closed,'cancel all tracks');eq(await digest(),prior,'Cancelled batch history');
    if(!button('一次保存 1 條弦測量')||button('一次保存 1 條弦測量').disabled)throw Error('Completed draft not available');return {draftsRetained:1,historyUnchanged:true};
  });
  await step('wrong_pitch_discards_then_retries_without_another_click',async()=>{
    await clean();const prior=await digest(),n=qa.recorders.length;qa.setSignal({frequency:195.997718});click('開始四弦自動巡測');
    await wait(()=>phase('recording'),'first attempt');qa.setSignal({frequency:800});await wait(()=>phase('waiting'),'wrong pitch rejection');
    if(host.querySelectorAll('[aria-label="本次四弦錄音結果"] li').length)throw Error('Wrong pitch accepted');
    qa.setSignal({frequency:195.997718});await wait(()=>host.querySelectorAll('[aria-label="本次四弦錄音結果"] li').length===1,'automatic retry');
    if(qa.recorders.length<n+2)throw Error('No recorder retry');
    click('取消免手測量');await wait(closed,'cancel retry run');eq(await digest(),prior,'No retry history write');
    click('開始四弦自動巡測');await wait(()=>phase('countdown'),'restart');
    if(host.querySelectorAll('[aria-label="本次四弦錄音結果"] li').length)throw Error('Old draft leaked into restarted batch');
    click('取消免手測量');await wait(closed,'cancel restarted run');eq(await digest(),prior,'No restarted history write');
    return {automaticRetry:true,restart:true,historyUnchanged:true};
  });
  await step('batch_transaction_failure_rolls_back_all_rows',async()=>{
    await clean();const rows=await qa.history('list'),prior=await digest();if(!rows.length)throw Error('Need fixture');
    let rejected=false;try{await qa.history('putMany',[{...rows[0],id:'qa-atomic-valid'}, {...rows[0],id:'qa-atomic-invalid',uncloneable:()=>{}}]);}catch{rejected=true;}
    if(!rejected)throw Error('Expected clone failure');eq(await digest(),prior,'Atomic rollback');return {rejected,historyUnchanged:true};
  });
  qa.unmount();await wait(closed,'final');qa.mount();await wait(()=>button('新增一次測量'),'snapshot');click('新增一次測量');await wait(()=>button('開始免手測量'),'ready');
  return {checks,history:await digest(),allContextsClosed:closed(),state:qa.snapshot()};
}
