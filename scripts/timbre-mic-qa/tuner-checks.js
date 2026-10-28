async function runTunerChecks() {
 const qa=window.timbreMicQa,checks=[];
 const wait=async(fn)=>{const t=performance.now();while(!await fn()){if(performance.now()-t>8000)throw Error('Timeout '+document.body.textContent);await new Promise(r=>setTimeout(r,40));}};
 const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
 const direction=()=>document.querySelector('[aria-label="調音方向"]')?.textContent;
 qa.setMode('ready');qa.setSignal({frequency:440,amplitude:.25,waveform:'sine'});qa.mount();await wait(()=>button('啟用麥克風'));button('啟用麥克風').click();
 try {
  await wait(()=>direction()?.includes('已對準'));
  for(const [cents,text] of [[-25,'調高'],[0,'已對準'],[25,'調低']]){qa.setSignal({frequency:440*2**(cents/1200)});await wait(()=>direction()?.includes(text));checks.push({name:text,status:'pass',details:{direction:direction(),cents:document.querySelector('[aria-label="調音偏差"]').textContent}});}
  qa.setSignal({amplitude:0});await wait(()=>document.querySelector('[aria-label="調音偏差"]')?.textContent==='—');checks.push({name:'silence_removes_direction',status:'pass'});
 }catch(error){checks.push({name:'tuner_ui',status:'fail',error:String(error)});}
 qa.unmount();await wait(()=>qa.contexts.every(c=>c.state==='closed')&&qa.producers.every(p=>p.context.state==='closed'));
 qa.mount();await wait(()=>button('啟用麥克風'));
 return {checks,history:[],allContextsClosed:qa.contexts.every(c=>c.state==='closed'),state:qa.snapshot()};
}
