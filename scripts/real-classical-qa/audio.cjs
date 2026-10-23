/* Real licensed recordings in an isolated Electron profile. No hardware input. */
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const http = require('node:http');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const data = path.join(root, 'test-data/real-classical-20261023');
const report = path.join(root, 'docs/real-classical-20261023');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'score-real-audio-')));
const allowed = new Set(['violin-john-garner_bwv1002_mov2.mp3', 'violin-john-garner_bwv1002_mov6.mp3', 'violin-mov2-first90.wav', 'piano-var4.flac', 'piano-var4.mp3', 'follow-mov2.json', 'follow-mov6.json']);
const server = http.createServer((req, res) => {
  const name = decodeURIComponent(req.url.slice(1));
  if (!allowed.has(name)) { res.writeHead(404); res.end(); return; }
  res.setHeader('Access-Control-Allow-Origin', 'http://127.0.0.1:5173');
  fs.createReadStream(path.join(data, name)).pipe(res);
});
app.whenReady().then(async () => {
  // Deny any actual media permission even if application code requests it.
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const win = new BrowserWindow({ show: false, width: 1440, height: 1024, webPreferences: { contextIsolation: true, sandbox: true } });
  win.webContents.setAudioMuted(true);
  try {
    await win.loadURL('http://127.0.0.1:5173/');
    const result = await win.webContents.executeJavaScript(`(async () => {
      const base='http://127.0.0.1:${port}/';
      let micCalls=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{micCalls++;throw Error('Real microphone prohibited by QA');}});
      const {analyzeBackground,suggestBackground}=await import('/timbre/backgroundAnalysis.ts');
      const {matchGain}=await import('/timbre/analysis.ts');
      const {PitchDetector}=await import('/@fs/${root}/node_modules/.vite/deps/pitchy.js');
      const {OnlineScoreFollower}=await import('/utils/onlineFollower.ts');
      const {default:React}=await import('/@fs/${root}/node_modules/.vite/deps/react.js');
      const {default:{createRoot}}=await import('/@fs/${root}/node_modules/.vite/deps/react-dom_client.js');
      const {TimbreWorkspace}=await import('/timbre/TimbreWorkspace.tsx');
      const {history}=await import('/timbre/storage.ts');
      const names=${JSON.stringify([...allowed].filter(n => !n.endsWith('.json')))};
      const buffers={},files={},observations=[];
      const digest=async blob=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(v=>v.toString(16).padStart(2,'0')).join('');
      for(const name of names){
        const blob=await (await fetch(base+name)).blob();files[name]=new File([blob],name);
        const context=new AudioContext();const b=await context.decodeAudioData(await blob.arrayBuffer());await context.close();buffers[name]=b;
        const samples=b.getChannelData(0), suggestion=await suggestBackground(samples,b.sampleRate);
        const metrics=await analyzeBackground(samples,b.sampleRate,suggestion.start,suggestion.end,suggestion.hz||440);
        const frameSize=2048,detector=PitchDetector.forFloat32Array(frameSize),pitchTrace=[];
        for(let t=suggestion.start;t+frameSize/b.sampleRate<suggestion.end;t+=.05){const frame=samples.slice(Math.floor(t*b.sampleRate),Math.floor(t*b.sampleRate)+frameSize);const [hz,c]=detector.findPitch(frame,b.sampleRate);pitchTrace.push({t,hz:c>=.85&&hz>30&&hz<4000?hz:null,clarity:c});}
        const peaks=[...metrics.spectrum].sort((a,b)=>b.power-a.power).slice(0,6);
        observations.push({file:name,bytes:blob.size,sha256:await digest(blob),duration:b.duration,rate:b.sampleRate,channels:b.numberOfChannels,suggestion,metrics:{rms:metrics.rms,rmsDbfs:metrics.rmsDbfs,peak:metrics.peak,peakDbfs:metrics.peakDbfs,centroidHz:metrics.centroidHz,harmonics:metrics.harmonics,warnings:metrics.warnings,peaks},pitchTrace});
      }
      const follow=[];
      for(const movement of [2,6]){
        const reference=await (await fetch(base+'follow-mov'+movement+'.json')).json();
        const b=buffers[movement===2?'violin-mov2-first90.wav':'violin-john-garner_bwv1002_mov6.mp3'];
        const samples=b.getChannelData(0),detector=PitchDetector.forFloat32Array(2048),follower=new OnlineScoreFollower(reference.unexpanded),trace=[];
        let hint=1,previous=0;
        const duration=Math.min(60,b.duration);
        for(let t=2048/b.sampleRate;t<duration;t+=1/30){
          const end=Math.floor(t*b.sampleRate),frame=samples.slice(end-2048,end),[hz,clarity]=detector.findPitch(frame,b.sampleRate);
          let sum=0;for(const x of frame)sum+=x*x;const rms=Math.sqrt(sum/frame.length),onset=rms>previous*1.7&&rms>.003;previous=rms;
          const midi=clarity>=.85&&hz>30&&hz<4000?Math.round(69+12*Math.log2(hz/440)):null;
          const predicted=follower.update([{t:t*1000,midi,hz,cents:0,clarity,onset,rms}],hint);if(predicted.confidence>=.5)hint=predicted.measure;
          if(Math.floor(t*30)%30===0){const expected=reference.notes.find(n=>t>=n.start&&t<n.end);trace.push({t,measure:predicted.measure,confidence:predicted.confidence,midi,referenceMeasure:expected?.measure??null,referenceMidi:expected?.midi??null});}
        }
        follow.push({movement,duration,mode:'offline real-file frames into existing Pitchy and OnlineScoreFollower; not a hardware or UI file-follow feature',reference:'estimated alignments; no accuracy metric',trace});
      }
      const host=document.createElement('div');document.body.replaceChildren(host);const ui=createRoot(host);ui.render(React.createElement(TimbreWorkspace));
      const wait=async fn=>{for(let i=0;i<400;i++){if(await fn())return;await new Promise(r=>setTimeout(r,30));}throw Error('UI timeout '+host.innerText.slice(-600));};
      const click=text=>{const button=[...host.querySelectorAll('button')].find(b=>b.textContent.includes(text)&&!b.disabled);if(!button)throw Error('missing '+text);button.click();};
      const set=(label,value)=>{const wrapper=[...host.querySelectorAll('label')].find(x=>x.textContent.trim().startsWith(label));const input=wrapper?.querySelector('input');if(!input)throw Error('missing field '+label);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));};
      await wait(()=>host.querySelector('button'));click('小提琴逐弦');await wait(()=>host.querySelector('.tone-main'));click('新增一次測量');await wait(()=>host.querySelector('input[type=file]'));
      const upload=async name=>{const input=host.querySelector('input[type=file]'),transfer=new DataTransfer();transfer.items.add(files[name]);input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));await wait(()=>!input.disabled);};
      await upload('violin-john-garner_bwv1002_mov2.mp3');await wait(()=>host.textContent.includes('匯入失敗'));const fullFileRejection=host.querySelector('[role=status]').textContent;
      const uiSaved=[];
      for(const name of ['violin-mov2-first90.wav','violin-john-garner_bwv1002_mov6.mp3','piano-var4.flac','piano-var4.mp3']){
        await upload(name);await wait(()=>host.textContent.includes(name+' —'));
        set('測量批次名稱','公開素材測試 '+name);set('演奏者／其他錄音條件','授權網路錄音；弦別、琴與錄音鏈未知，非 Kevin 的小提琴。鋼琴不適用弦別。');
        click('建議穩定長音區段');await wait(()=>host.textContent.includes('已選取建議'));
        click('分析並保存');await wait(()=>host.textContent.includes('已儲存於本機'));
        const records=await history('list');const saved=records.find(r=>r.filename===name);if(!saved)throw Error('missing saved recording');
        if(await digest(saved.original)!==await digest(files[name]))throw Error('original modified');
        uiSaved.push({filename:name,id:saved.id,start:saved.metrics.start,end:saved.metrics.end,originalHash:await digest(saved.original)});
      }
      click('返回比較');await wait(()=>!host.querySelector('.tone-capture'));
      const records=await history('list');
      const selects=['A','B'].map(x=>host.querySelector('select[aria-label="比較 '+x+'"]'));
      selects.forEach((s,i)=>{s.value=records[i].id;s.dispatchEvent(new Event('change',{bubbles:true}));});await new Promise(r=>setTimeout(r,80));
      const matching=[];
      for(const pair of [[0,1],[2,3]]){
        const chosen=pair.map(i=>records[i]),target=Math.min(...chosen.map(r=>r.metrics.rms));
        const rendered=[];
        for(const r of chosen){const b=buffers[r.filename],n=Math.floor((r.metrics.end-r.metrics.start)*b.sampleRate),context=new OfflineAudioContext(1,n,b.sampleRate),source=context.createBufferSource(),gain=context.createGain();
          source.buffer=b;gain.gain.value=matchGain(target,r.metrics.rms,r.metrics.peak);source.connect(gain).connect(context.destination);source.start(0,r.metrics.start,r.metrics.end-r.metrics.start);
          const out=await context.startRendering();let sum=0;for(const x of out.getChannelData(0))sum+=x*x;
          // Offline mono downmix includes both channels; distinguish it from first-channel RMS.
          rendered.push({file:r.filename,gain:gain.gain.value,firstChannelExpectedDbfs:20*Math.log10(r.metrics.rms*gain.gain.value),monoDownmixRenderedDbfs:20*Math.log10(Math.sqrt(sum/n))});
        }
        matching.push({pair:chosen.map(r=>r.filename),rendered});
      }
      const gainLog=[],startLog=[];const createGain=AudioContext.prototype.createGain,createSource=AudioContext.prototype.createBufferSource;
      AudioContext.prototype.createGain=function(){const node=createGain.call(this);gainLog.push(node);return node;};
      AudioContext.prototype.createBufferSource=function(){const node=createSource.call(this),start=node.start.bind(node);node.start=(...args)=>{startLog.push(args);return start(...args);};return node;};
      click('原音量');await wait(()=>[...host.querySelectorAll('button')].some(b=>b.textContent==='原音量'&&b.getAttribute('aria-pressed')==='true'));click('A · 試聽');await wait(()=>startLog.length===1);click('停止試聽');
      click('RMS 匹配試聽');await wait(()=>[...host.querySelectorAll('button')].some(b=>b.textContent==='RMS 匹配試聽'&&b.getAttribute('aria-pressed')==='true'));click('B · 試聽');await wait(()=>startLog.length===2);click('停止試聽');
      const playback={gainValues:gainLog.map(n=>n.gain.value),starts:startLog};
      const expectedGain=matchGain(Math.min(records[0].metrics.rms,records[1].metrics.rms),records[1].metrics.rms,records[1].metrics.peak);
      if(Math.abs(playback.gainValues[0]-1)>1e-6 || Math.abs(playback.gainValues[1]-expectedGain)>1e-6)throw Error('Actual UI gain mismatch');
      AudioContext.prototype.createGain=createGain;AudioContext.prototype.createBufferSource=createSource;
      if(micCalls!==0)throw Error('unexpected physical microphone request');
      window.__realQa={observations,follow,uiSaved,matching,playback,fullFileRejection,micCalls,isolatedProfile:true,realRecordings:true};
      return window.__realQa;
    })()`);
    await win.webContents.capturePage().then(img => fs.writeFileSync(path.join(report, 'audio-ui.png'), img.toPNG()));
    win.reload();await new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    const stored=await win.webContents.executeJavaScript(`import('/timbre/storage.ts').then(async ({history})=>(await history('list')).map(r=>({filename:r.filename,size:r.original.size})))`);
    if(stored.length!==4)throw Error('history reload count');result.reloaded=stored;
    for(const row of result.observations){const expected=crypto.createHash('sha256').update(fs.readFileSync(path.join(data,row.file))).digest('hex');if(expected!==row.sha256)throw Error('source hash mismatch');}
    fs.writeFileSync(path.join(report,'audio-results.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify({files:result.observations.map(r=>({file:r.file,duration:r.duration,rate:r.rate,suggestion:r.suggestion})),saved:stored.length,micCalls:result.micCalls,playback:result.playback},null,2));
    win.destroy();server.close();app.exit(0);
  } catch(error){console.error(error);win.destroy();server.close();app.exit(1);}
});
