async function checkReferencesProduction(){
 const wait=async(fn,label)=>{const t=performance.now();while(!await fn()){if(performance.now()-t>12000)throw Error('Timeout '+label+' '+document.body.textContent);await new Promise(r=>setTimeout(r,25));}};
 const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text),click=text=>{const b=button(text);if(!b||b.disabled)throw Error('Unavailable '+text);b.click();};
 const contexts=[],Native=AudioContext;window.AudioContext=class extends Native{constructor(options){super(options);contexts.push(this);}};
 const downloads=[];HTMLAnchorElement.prototype.click=function(){if(this.download&&this.href.startsWith('blob:')){const name=this.download;void fetch(this.href).then(r=>r.arrayBuffer()).then(bytes=>downloads.push({name,bytes}));}};
 const hash=async bytes=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
 await wait(()=>button('音色分析'),'navigation');[...document.querySelectorAll('button')].find(b=>/略過|Skip|スキップ/.test(b.textContent))?.click();click('音色分析');await wait(()=>document.querySelector('.tone-reference'),'library');document.querySelector('.tone-reference').open=true;
 const expected={'vsco-g3-p':'c52d8ef3e2882984c09da1b7c7ef40b82e997bc78cfdd380fe167bbcb94b03de','vsco-a4-p':'0d05607b46b78690893006d5aa7923ac304c7fb497df1e96536dc88ac5ac487f','vsco-e5-p':'c60c3bcfc64ea00ebf8d97b16f2876c892393839a017a945c5e557359b6369a4'},verified=[];
 for(const id of Object.keys(expected)){
  const el=document.querySelector('[aria-label="離線參考"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,id);el.dispatchEvent(new Event('change',{bubbles:true}));await new Promise(r=>setTimeout(r,30));click('載入參考並設為 B');await wait(()=>document.querySelector('[aria-label="比較 B"]').value===id,id);
  document.querySelector('.tone-conditions').open=true;[...document.querySelectorAll('.tone-conditions button')].find(b=>b.textContent.trim()==='另存原始音訊').click();await wait(()=>downloads.some(d=>d.name===id+'.wav'),'download');const item=downloads.find(d=>d.name===id+'.wav'),actual=await hash(item.bytes);if(actual!==expected[id])throw Error('WAV differs');verified.push({id,sha256:actual,bytes:item.bytes.byteLength});
 }
 const play=[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith('B · 試聽'));play.click();await wait(()=>contexts.some(c=>c.state==='running'),'play');await wait(()=>contexts.every(c=>c.state==='closed'),'play ended');
 const historyCount=await new Promise((resolve,reject)=>{const r=indexedDB.open('score-arranger-timbre-v1',1);r.onsuccess=()=>{const db=r.result,q=db.transaction('measurements','readonly').objectStore('measurements').count();q.onsuccess=()=>{resolve(q.result);db.close();};q.onerror=()=>reject(q.error);};});if(historyCount!==0)throw Error('Reference wrote user history');
 click('樂譜工作區');await wait(()=>button('樂譜工作區').getAttribute('aria-current')==='page','score return');return {pass:true,verified,historyCount,allContextsClosed:contexts.every(c=>c.state==='closed'),scoreReturn:true};
}
