/** Run with node_modules/.bin/electron scripts/timbre-qa.cjs while Vite serves localhost:5173.
 * Isolated temporary browser profile; microphone is stubbed, never opened. */
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'score-timbre-qa-'));
app.setPath('userData', temp);
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, width:1440, height:1024, useContentSize:true, webPreferences: { contextIsolation: true, sandbox: true } });
  win.webContents.setAudioMuted(true);
  try {
    await win.loadURL('http://127.0.0.1:5173/');
    const result = await win.webContents.executeJavaScript(`(async () => {
      const {default: React} = await import('/@fs/${process.cwd()}/node_modules/.vite/deps/react.js');
      const {default: {createRoot}} = await import('/@fs/${process.cwd()}/node_modules/.vite/deps/react-dom_client.js');
      const {TimbreWorkspace} = await import('/timbre/TimbreWorkspace.tsx');
      const {history} = await import('/timbre/storage.ts');
      const host = document.createElement('div'); document.body.replaceChildren(host); createRoot(host).render(React.createElement(TimbreWorkspace));
      const wait = async test => { for(let i=0;i<100;i++){if(test())return;await new Promise(r=>setTimeout(r,30));} throw Error('UI timeout: '+document.body.innerText.slice(-1000)); };
      const click = text => { const b = [...host.querySelectorAll('button')].find(b=>b.textContent.includes(text) && !b.disabled); if(!b || b.disabled)throw Error('button unavailable: '+text); b.click(); };
      await wait(()=>host.querySelector('button')); click('小提琴逐弦');await wait(()=>host.querySelector('.tone-main'));click('新增一次測量'); await wait(()=>host.querySelector('input[type=file]'));
      let micCalls=0;
      const makeWav = amplitude => { const rate=48000,n=rate*2,raw=new ArrayBuffer(44+n*2),v=new DataView(raw); const str=(o,s)=>{[...s].forEach((c,i)=>v.setUint8(o+i,c.charCodeAt(0)));};str(0,'RIFF');v.setUint32(4,36+n*2,true);str(8,'WAVE');str(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);str(36,'data');v.setUint32(40,n*2,true);for(let i=0;i<n;i++)v.setInt16(44+2*i,Math.round(amplitude*32767*Math.sin(2*Math.PI*740*i/rate)),true);return new File([raw],'synthetic.wav',{type:'audio/wav'}); };
      const upload = async file => { const input=host.querySelector('input[type=file]'), data=new DataTransfer();data.items.add(file); input.files=data.files;input.dispatchEvent(new Event('change',{bubbles:true}));await wait(()=>!input.disabled); };
      for(const amplitude of [.5,.25,0]) { await upload(makeWav(amplitude));await wait(()=>host.textContent.includes('synthetic.wav —'));click('分析並保存');await wait(()=>host.textContent.includes('已儲存於本機')); }
      let records=(await history('list')).sort((a,b)=>a.created.localeCompare(b.created));if(records.length!==3)throw Error('history count');
      if(Math.abs(records[0].metrics.rmsDbfs-records[1].metrics.rmsDbfs-6.0206)>.01)throw Error('decoded WAV amplitude');
      if(records[2].metrics.rmsDbfs!==null)throw Error('silence JSON');
      await upload(new File(['invalid'],'invalid.wav',{type:'audio/wav'}));await wait(()=>host.textContent.includes('匯入失敗'));
      await upload(makeWav(.1));await wait(()=>host.textContent.includes('synthetic.wav —'));click('分析並保存');await wait(()=>host.textContent.includes('已儲存於本機'));
      records=(await history('list')).sort((a,b)=>a.created.localeCompare(b.created)); if(records.length!==4)throw Error('recovery save');
      click('返回比較');await wait(()=>!host.querySelector('.tone-capture'));const selects=['A','B'].map(name=>host.querySelector('select[aria-label="比較 '+name+'"]'));selects.forEach((select,i)=>{select.value=records[i].id;select.dispatchEvent(new Event('change',{bubbles:true}));}); await wait(()=>host.textContent.includes('同音高比較'));
      click('RMS 匹配試聽');await wait(()=>host.querySelector('.tone-play'));click('A · 試聽');await new Promise(r=>setTimeout(r,150));click('停止試聽');
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{micCalls++;throw Error('QA simulated permission denial');}});
      click('新增一次測量');await wait(()=>host.querySelector('input[type=file]'));click('主動開始');await wait(()=>host.textContent.includes('QA simulated permission denial'));if(micCalls!==1)throw Error('mic flow');
      click('返回比較');await wait(()=>!host.querySelector('.tone-capture'));click('小提琴逐弦');await wait(()=>!host.querySelector('table'));click('小提琴逐弦');await wait(()=>host.querySelector('table'));click('新增一次測量');await wait(()=>host.querySelector('input[type=file]'));if((await history('list')).length!==4)throw Error('toggle history');
      const synth=new AudioContext(), osc=synth.createOscillator(), dest=synth.createMediaStreamDestination();osc.frequency.value=740;osc.connect(dest);osc.start();
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{micCalls++;return dest.stream;}});
      click('主動開始');await wait(()=>host.textContent.includes('錄音中；'));await new Promise(r=>setTimeout(r,1200));click('停止錄音');await wait(()=>host.textContent.includes('逐弦錄音-') && !host.querySelector('input[type=file]').disabled);osc.stop();await synth.close();
      click('分析並保存');await wait(()=>host.textContent.includes('已儲存於本機'));if((await history('list')).length!==5)throw Error('synthetic recording save');
      const persisted=await history('list');if(!persisted.every(r=>r.original instanceof Blob && r.original.size>0))throw Error('original blob persistence');
      click('返回比較');await wait(()=>!host.querySelector('.tone-capture'));
      const fixture=(await history('list')).sort((a,b)=>a.created.localeCompare(b.created));
      for(let i=0;i<fixture.length;i++){const r=fixture[i];r.stage=i<2?'before':i===2?'baseline':'after';r.sessionLabel=i<2?'合成測試・換弦前':i===2?'合成靜音':'合成測試・換弦後';r.profile={...r.profile,bow:'合成測試',microphone:'合成 WAV',distance:'不適用',gain:'數位產生',room:'無實體錄音',strings:i<2?'Evah E（合成示範）':'測試配置 B（合成示範）'};await history('put',r);}
      click('小提琴逐弦');await wait(()=>!host.querySelector('.tone-main'));click('小提琴逐弦');await wait(()=>host.querySelector('.tone-main'));
      // Storage changes from outside React are deliberately loaded by remount, not hidden polling.
      const mount=document.createElement('div');document.body.replaceChildren(mount);const qaRoot=createRoot(mount);qaRoot.render(React.createElement(TimbreWorkspace));await wait(()=>mount.querySelector('button'));
      mount.querySelector('button').click();await wait(()=>mount.querySelector('.tone-session'));
      const button=[...mount.querySelectorAll('button')].find(b=>b.textContent==='換弦前後');button.click();await wait(()=>mount.querySelector('h1').textContent==='換弦前後比較');
      const qaSelects=['A','B'].map(name=>mount.querySelector('select[aria-label="比較 '+name+'"]'));
      qaSelects.forEach((select,i)=>{const option=[...select.options].find(o=>o.textContent.includes(i?'換弦後':'換弦前'));select.value=option.value;select.dispatchEvent(new Event('change',{bubbles:true}));});
      await wait(()=>mount.querySelector('.tone-check'));if(!mount.textContent.includes('2 次'))throw Error('repeat stats');
      return { measurements:5, dbfsDelta:records[0].metrics.rmsDbfs-records[1].metrics.rmsDbfs, checks:['WAV decode','silence','invalid recovery','repeated saves','A/B playback','permission denial','synthetic recording','before/after groups','repeat ranges','legacy history'] };

    })()`);
    fs.writeFileSync(path.join(os.tmpdir(),'score-timbre-redesign.png'), (await win.webContents.capturePage()).toPNG());
    win.reload();
    await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    const persistedCount = await win.webContents.executeJavaScript(`import('/timbre/storage.ts').then(async ({history}) => (await history('list')).length)`);
    if (persistedCount !== 5) throw Error('history after reload');
    result.checks.push('history after page reload');
    console.log(JSON.stringify(result,null,2));
    await win.webContents.executeJavaScript(`document.querySelector('.timbre-launch')?.click()`);
    fs.writeFileSync(path.join(os.tmpdir(),'score-timbre-qa.png'), (await win.webContents.capturePage()).toPNG());
    win.destroy(); app.exit(0);
  } catch(error) { console.error(error); win.destroy(); app.exit(1); }
});
