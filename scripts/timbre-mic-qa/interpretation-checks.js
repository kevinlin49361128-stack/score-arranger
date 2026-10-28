async function runInterpretationChecks(){
 const qa=window.timbreMicQa,checks=[],sleep=ms=>new Promise(r=>setTimeout(r,ms));
 const wait=async(fn,label)=>{const t=performance.now();while(!await fn()){if(performance.now()-t>15000)throw Error('Timeout '+label+' '+document.body.textContent.slice(-1000));await sleep(25);}};
 const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
 const click=text=>{const b=button(text);if(!b||b.disabled)throw Error('Unavailable '+text);b.click();};
 const set=(label,value)=>{const el=document.querySelector(`[aria-label="${label}"]`);Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('change',{bubbles:true}));};
 const digest=async()=>await Promise.all((await qa.history('list')).map(async r=>({id:r.id,filename:r.filename,bytes:r.original.size,sha256:await qa.hashBlob(r.original)})));
 const {analyze}=await import('/timbre/analysis.ts');
 const samples=Float32Array.from({length:48000},(_,i)=>.2*Math.sin(2*Math.PI*195.997718*i/48000));
 const own={id:'qa-own-g3',created:'2026-10-23T00:00:00Z',sessionLabel:'QA',profile:{instrument:'synthetic QA',strings:'test',changed:'',bow:'bow',microphone:'mic',distance:'1m',gain:'fixed',room:'room'},string:'G',pitch:'G3',dynamic:'mf',technique:'long',notes:'synthetic only',filename:'qa.wav',original:qa.makeWav(.2,1,195.997718),metrics:analyze(samples,48000,0,1,195.997718)};
 await qa.history('put',own);qa.mount();await wait(()=>document.querySelector('[aria-label="比較 A"] option[value="qa-own-g3"]'),'history');set('比較 A',own.id);await sleep(50);
 const prior=JSON.stringify(await digest());
 const step=async(name,fn)=>{try{checks.push({name,status:'pass',details:await fn()});}catch(error){checks.push({name,status:'fail',error:String(error)});}};
 document.querySelector('.tone-reference').open=true;
 await step('three_real_cc0_references_verified_and_history_isolated',async()=>{
  const details=[];
  for(const id of ['vsco-g3-p','vsco-a4-p','vsco-e5-p']){
   set('離線參考',id);await sleep(30);click('載入參考並設為 B');await wait(()=>document.querySelector('[aria-label="比較 B"]').value===id,'reference '+id);
   const state=document.querySelector('[aria-label="音色解讀"]').textContent;
   if(id==='vsco-g3-p'&&!state.includes('外部參考'))throw Error('Missing cross-chain caution');
   if(id!=='vsco-g3-p'&&!state.includes('音高不同'))throw Error('Missing pitch gate');
   document.querySelector('.tone-conditions').open=true;
   const downloads=document.querySelectorAll('.tone-conditions button');[...downloads].filter(b=>b.textContent==='另存原始音訊').at(-1).click();await wait(()=>qa.downloads.some(d=>d.filename===id+'.wav'),'original download');
   const item=qa.downloads.find(d=>d.filename===id+'.wav');details.push({id,bytes:item.bytes.byteLength,sha256:await qa.hashBlob(new Blob([item.bytes]))});
   if(JSON.stringify(await digest())!==prior)throw Error('Reference entered user history');
  }
  return details;
 });
 await step('rms_matched_reference_listening_and_report_export',async()=>{
  set('離線參考','vsco-g3-p');await sleep(30);click('載入參考並設為 B');await wait(()=>document.querySelector('[aria-label="比較 B"]').value==='vsco-g3-p','G loaded');
  click('RMS 匹配試聽');const play=[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('B · 試聽'));play.click();await wait(()=>qa.gains.length>0,'gain');await wait(()=>qa.contexts.every(c=>c.state==='closed'),'play ended');
  const gain=qa.gains.at(-1).gain.gain.value;if(gain>1||gain<=0)throw Error('Unsafe gain '+gain);
  click('匯出本次解讀 JSON');await wait(()=>qa.downloads.some(d=>d.filename==='timbre-interpretation.json'),'export');
  const report=JSON.parse(new TextDecoder().decode(qa.downloads.find(d=>d.filename==='timbre-interpretation.json').bytes));
  if(report.references.length!==1||report.references[0].license!=='CC0-1.0'||report.ids[0]!==own.id)throw Error('Missing provenance');
  return {gain,report};
 });
 await step('cancel_reference_worker_then_retry_without_late_selection',async()=>{
  qa.setWorkerDelay(500);set('離線參考','vsco-a4-p');await sleep(30);const count=qa.workers.length;click('載入參考並設為 B');await wait(()=>qa.workers.length>count,'worker started');click('取消參考載入');await wait(()=>!button('載入參考並設為 B').disabled,'cancelled');await sleep(600);
  if(document.querySelector('[aria-label="比較 B"]').value!=='vsco-g3-p')throw Error('Late reference replaced selection');qa.setWorkerDelay(0);click('載入參考並設為 B');await wait(()=>document.querySelector('[aria-label="比較 B"]').value==='vsco-a4-p','retry');return {cancelled:true,retry:true};
 });
 await step('change_mode_clears_external_reference_and_same_file_reloads_once',async()=>{
  click('換弦前後');await sleep(50);if(document.querySelector('[aria-label="比較 B"]').value!=='')throw Error('Reference retained in change mode');
  click('載入參考並設為 B');await wait(()=>document.querySelector('[aria-label="比較 B"]').value==='vsco-a4-p','reload');
  if(document.querySelectorAll('[aria-label="比較 B"] option[value="vsco-a4-p"]').length!==1)throw Error('Duplicate reference');return {unique:true};
 });
 await step('custom_local_reference_invalid_file_then_valid_without_history_write',async()=>{
  const section=document.querySelector('.tone-reference');section.querySelector('details').open=true;
  const field=prefix=>[...section.querySelectorAll('label')].find(l=>l.textContent.startsWith(prefix)).querySelector('input');
  const input=(prefix,value)=>{const el=field(prefix);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));};
  const upload=file=>{const dt=new DataTransfer();dt.items.add(file);field('參考音檔').files=dt.files;field('參考音檔').dispatchEvent(new Event('change',{bubbles:true}));};
  input('音高','A4');input('來源 URL','QA 自產合成測試');input('演奏／錄音署名','QA oscillator');upload(new File(['invalid'],'invalid.wav',{type:'audio/wav'}));await sleep(30);
  const priorB=document.querySelector('[aria-label="比較 B"]').value;click('分析本機參考並設為 B');await wait(()=>section.textContent.includes('未加入：'),'invalid rejected');if(document.querySelector('[aria-label="比較 B"]').value!==priorB)throw Error('Invalid file replaced selection');
  upload(qa.makeWav(.2,2,440));await sleep(30);click('分析本機參考並設為 B');await wait(()=>document.querySelector('[aria-label="比較 B"]').value.startsWith('reference-'),'custom reference accepted');
  if(JSON.stringify(await digest())!==prior)throw Error('Custom reference changed history');return {invalidRejected:true,validLoaded:true};
 });
 qa.unmount();await wait(()=>qa.contexts.every(c=>c.state==='closed'),'cleanup');qa.mount();await wait(()=>button('新增一次測量'),'remount');
 if(JSON.stringify(await digest())!==prior)checks.push({name:'history_unchanged',status:'fail'});else checks.push({name:'history_unchanged',status:'pass'});
 return {checks,history:await digest(),allContextsClosed:qa.contexts.every(c=>c.state==='closed'),state:qa.snapshot()};
}
