/* Built renderer + actual preload, isolated main IPC responses, no user profile or engine. */
const { app, BrowserWindow, session, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const project = path.resolve(__dirname, '../..');
const output = process.env.SCORE_QA_OUTPUT || path.join(project, 'docs/timbre-four-strings-20261023/runs', `production-${new Date().toISOString().replaceAll(':', '-')}`);
if (fs.existsSync(output)) throw Error(`Refusing to overwrite ${output}`);
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'score-timbre-mic-production-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const preload = path.join(project, 'dist/main/main/preload.js');
const index = path.join(project, 'dist/renderer/index.html');
const buildFiles = [index, preload, ...fs.readdirSync(path.join(project, 'dist/renderer/assets')).filter(n => /\.(js|css)$/.test(n)).map(n => path.join(project, 'dist/renderer/assets', n))];
const hashes = () => Object.fromEntries(buildFiles.map(p => [path.relative(project, p), crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')]));
const events = { console: [], ipc: [], permissions: [], blockedRequests: [], preloadErrors: [] };
// Real built preload API, test-only main handlers. Never start the Python engine or OS integrations.
const channels = [...fs.readFileSync(preload, 'utf8').matchAll(/ipcRenderer\.invoke\(\s*"([^"]+)"/g)].map(m => m[1]);
for (const channel of new Set(channels)) ipcMain.handle(channel, async (_e, ...args) => {
  events.ipc.push({ channel, args });
  if (channel === 'llm:isAvailable') return false;
  if (channel === 'samples:localRoot') return null;
  if (channel === 'corpus:listRemote') return [];
  if (channel === 'engine:listStylePresets' || channel === 'engine:listAvailableInstruments') return { ok: true, data: [] };
  return { ok: false, error: '隔離 QA：不啟動引擎或外部整合' };
});
let win;
app.whenReady().then(async () => {
  try {
    const before = hashes();
    session.defaultSession.setPermissionRequestHandler((_w, p, cb) => { events.permissions.push(p); cb(false); });
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.webRequest.onBeforeRequest((d, cb) => {
      const protocol = new URL(d.url).protocol;
      const allowed = ['file:', 'blob:', 'data:', 'devtools:'].includes(protocol);
      if (!allowed) events.blockedRequests.push(d.url);
      cb({ cancel: !allowed });
    });
    win = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { preload, contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    win.webContents.setAudioMuted(true);
    win.webContents.on('console-message', (event, ...args) => events.console.push({ level: event.level ?? args[0], message: event.message ?? args[1] }));
    win.webContents.on('preload-error', (_event, file, error) => events.preloadErrors.push({ file, error: String(error) }));
    await win.loadFile(index);
    const result = await win.webContents.executeJavaScript(`(async()=>{
      const sleep=ms=>new Promise(r=>setTimeout(r,ms));
      const wait=async(fn,label,timeout=12000)=>{const start=performance.now();while(!await fn()){if(performance.now()-start>timeout)throw Error('Timeout '+label+' | '+document.body.textContent.slice(-2000));await sleep(25);}};
      const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
      const click=text=>{const b=button(text);if(!b||b.disabled)throw Error('Unavailable '+text);b.click();};
      const contexts=[],modules=[],producerContexts=[],tracks=[],chunks=[];let mockMicCalls=0,recorders=0, oscillator;
      const NativeContext=window.AudioContext;
      window.AudioContext=class extends NativeContext{constructor(options){super(options);contexts.push(this);}};
      const add=AudioWorklet.prototype.addModule;AudioWorklet.prototype.addModule=function(url,options){modules.push(String(url));return add.call(this,url,options);};
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
        mockMicCalls++;const context=new NativeContext({sampleRate:48000});producerContexts.push(context);
        const osc=context.createOscillator(),gain=context.createGain(),dest=context.createMediaStreamDestination();oscillator=osc;osc.frequency.value=195.997718;gain.gain.value=.25;osc.connect(gain).connect(dest);osc.start();await context.resume();
        for(const track of dest.stream.getTracks()){tracks.push(track);const stop=track.stop.bind(track);track.stop=()=>{stop();osc.stop();if(context.state!=='closed')void context.close();};}return dest.stream;
      }});
      const Recorder=window.MediaRecorder;window.MediaRecorder=class extends Recorder{constructor(stream,options){super(stream,options);recorders++;this.addEventListener('dataavailable',e=>{if(e.data.size)chunks.push(e.data);});}};
      const hash=async blob=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer()))].map(v=>v.toString(16).padStart(2,'0')).join('');
      const records=()=>new Promise((resolve,reject)=>{const request=indexedDB.open('score-arranger-timbre-v1',1);request.onsuccess=()=>{const db=request.result,tx=db.transaction('measurements','readonly'),all=tx.objectStore('measurements').getAll();all.onsuccess=()=>{resolve(all.result);db.close();};all.onerror=()=>reject(all.error);};request.onerror=()=>reject(request.error);});
      await wait(()=>button('音色分析'),'built navigation');const skip=[...document.querySelectorAll('button')].find(b=>/略過|Skip|スキップ/.test(b.textContent));skip?.click();click('音色分析');await wait(()=>button('啟用麥克風'),'built live panel');
      if(mockMicCalls)throw Error('Automatic microphone request');click('錄製逐弦測量');await wait(()=>button('開始免手測量'),'hands-free form');click('開始四弦自動巡測');
      await wait(()=>document.querySelector('.tone-handsfree.phase-countdown'),'countdown');await sleep(4000);if(recorders)throw Error('Recording during countdown');
      await wait(()=>document.querySelector('.tone-handsfree.phase-recording'),'automatic record');
      const live={frequency:document.querySelector('[aria-label="即時基頻"]').textContent,rms:document.querySelector('[aria-label="即時 RMS"]').textContent,peak:document.querySelector('[aria-label="即時峰值"]').textContent};
      for (let i=0;i<4;i++) {
        oscillator.frequency.value=[195.997718,293.664768,440,659.255114][i];
        await wait(()=>document.querySelectorAll('[aria-label="本次四弦錄音結果"] li').length===i+1,'string '+i);
      }
      await wait(()=>document.querySelector('.tone-handsfree.phase-ready'),'automatic completion');
      if(recorders!==4||!button('啟用麥克風'))throw Error('Automatic stop/mic close failed');
      await wait(()=>contexts.every(c=>c.state==='closed')&&producerContexts.every(c=>c.state==='closed'),'microphone closed');
      click('一次保存 4 條弦測量');await wait(()=>button('本批已保存'),'real worker save');const rows=(await records()).sort((a,b)=>a.created.localeCompare(b.created));if(rows.length!==4)throw Error('Expected four saved measurements');
      if(rows.map(r=>r.string).join('')!=='GDAE')throw Error('Labels');
      const originalHash=await hash(new Blob(rows.map(r=>r.original))),recordedHash=await hash(new Blob(chunks));if(originalHash!==recordedHash)throw Error('Encoded original bytes changed');
      const row=rows[0];
      if(Math.abs(row.metrics.rmsDbfs+15.0515)>1.5)throw Error('Encoded RMS implausible '+row.metrics.rmsDbfs);
      if(!row.capture||'deviceId' in row.capture)throw Error('Capture metadata');
      click('返回比較');click('返回樂譜工作區');await wait(()=>button('樂譜工作區').getAttribute('aria-current')==='page','score return');
      return {saved:await Promise.all(rows.map(async r=>({id:r.id,sha256:await hash(r.original)}))),live,mockMicCalls,recorders,modules,originalHash,recordedHash,measurement:{id:row.id,filename:row.filename,bytes:row.original.size,metrics:row.metrics,capture:row.capture},allContextsClosed:contexts.every(c=>c.state==='closed')&&producerContexts.every(c=>c.state==='closed'),allTracksEnded:tracks.every(t=>t.readyState==='ended'),scoreReturn:true,csp:document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content};
    })()`,true);
    fs.writeFileSync(path.join(output,'production-workspace.png'),(await win.webContents.capturePage()).toPNG());
    const loaded=new Promise(r=>win.webContents.once('did-finish-load',r));win.webContents.reload();await loaded;
    result.reloaded=await win.webContents.executeJavaScript(`new Promise((resolve,reject)=>{const request=indexedDB.open('score-arranger-timbre-v1',1);request.onsuccess=()=>{const db=request.result,read=db.transaction('measurements','readonly').objectStore('measurements').getAll();read.onsuccess=async()=>{const rows=await Promise.all(read.result.map(async r=>({id:r.id,sha256:[...new Uint8Array(await crypto.subtle.digest('SHA-256',await r.original.arrayBuffer()))].map(v=>v.toString(16).padStart(2,'0')).join('')})));db.close();resolve(rows);};};request.onerror=()=>reject(request.error);})`);
    result.historyReloadMatches=result.reloaded.length===4&&result.saved.every(s=>result.reloaded.some(r=>r.id===s.id&&r.sha256===s.sha256));
    result.buildHashes = before; result.buildUnchanged = JSON.stringify(before) === JSON.stringify(hashes());
    result.environment = { host: os.hostname(), electron: process.versions.electron, profile, index, actualPreload: preload, muted: true, physicalMicrophone: false, engine: 'test main IPC responses, not Python' };
    result.events = events;
    fs.writeFileSync(path.join(output, 'production-results.json'), JSON.stringify(result, null, 2)+'\n');
    console.log(JSON.stringify({ output, measurement: { id: result.measurement.id, rmsDbfs: result.measurement.metrics.rmsDbfs }, modules: result.modules, historyReloadMatches: result.historyReloadMatches, buildUnchanged: result.buildUnchanged, allContextsClosed: result.allContextsClosed, permissions: events.permissions, preloadErrors: events.preloadErrors }, null, 2));
    win.destroy();app.exit(result.historyReloadMatches&&result.buildUnchanged&&result.allContextsClosed&&!events.permissions.length&&!events.preloadErrors.length?0:1);
  } catch(error) {
    fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:String(error),stack:error.stack,events},null,2)+'\n');console.error(error);win?.destroy();app.exit(1);
  }
});
