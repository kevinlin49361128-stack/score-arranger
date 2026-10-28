/* Built renderer + actual preload, isolated main IPC responses, no user profile or engine. */
const { app, BrowserWindow, session, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const project = path.resolve(__dirname, '../..');
const output = process.env.SCORE_QA_OUTPUT || path.join(project, 'docs/accompaniment-k423-20261023/runs', `production-${new Date().toISOString().replaceAll(':', '-')}`);
if (fs.existsSync(output)) throw Error(`Refusing to overwrite ${output}`);
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'score-k423-production-'));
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
      const button=text=>[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===text);
      const wait=async(fn,label,timeout=15000)=>{const start=performance.now();while(!await fn()){if(performance.now()-start>timeout)throw Error('Timeout '+label+' | '+document.body.textContent.slice(-1800));await sleep(25);}};
      const click=text=>{const b=button(text);if(!b||b.disabled)throw Error('Unavailable '+text);b.click();};
      const field=label=>document.querySelector('[aria-label="'+label+'"]')||[...document.querySelectorAll('label')].find(l=>l.textContent.trim().startsWith(label))?.querySelector('input,select');
      const set=(label,value)=>{const el=field(label);if(!el)throw Error('Missing '+label);Object.getOwnPropertyDescriptor(el.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(el,String(value));el.dispatchEvent(new Event(el.tagName==='SELECT'?'change':'input',{bubbles:true}));};
      const contexts=[],modules=[],downloads=[],oscillators=[];let mockMicCalls=0;
      const NativeAudioContext=window.AudioContext;window.AudioContext=class extends NativeAudioContext{constructor(options){super(options);contexts.push(this);}createOscillator(){const node=super.createOscillator(),entry={started:false,ended:false,stopped:false};oscillators.push(entry);const start=node.start.bind(node),stop=node.stop.bind(node);node.start=(time)=>{entry.started=true;entry.startTime=time;return start(time);};node.stop=(time)=>{entry.stopped=true;entry.stopTime=time;return stop(time);};node.addEventListener('ended',()=>entry.ended=true);return node;}};
      const add=AudioWorklet.prototype.addModule;AudioWorklet.prototype.addModule=function(url,options){modules.push(String(url));return add.call(this,url,options);};
      Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{mockMicCalls++;throw new DOMException('QA 裝置拒絕，沒有開啟實體麥克風','NotAllowedError');}});
      const anchorClick=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download&&this.href.startsWith('blob:')){const name=this.download;void fetch(this.href).then(r=>r.text()).then(text=>downloads.push({name,text}));return;}return anchorClick.call(this);};
      await wait(()=>button('自動伴奏'),'built workbench');
      const skip=[...document.querySelectorAll('button')].find(b=>/略過|Skip|スキップ/.test(b.textContent));skip?.click();
      click('自動伴奏');await wait(()=>button('載入 K423 短段'),'built K423 entry');click('載入 K423 短段');await wait(()=>field('主奏聲部')?.options.length>=2,'K423 parts');
      if(field('主奏聲部').value!=='K423-Vln'||field('伴奏聲部').value!=='K423-Vla'||field('排練模式').value!=='fixed')throw Error('Incorrect K423 roles/mode');
      if(field('裝飾音採主音練習').checked||!button('開始排練').disabled)throw Error('K423 grace bypass');
      field('裝飾音採主音練習').click();field('發出伴奏聲音').click();set('預備拍',0);set('速度（BPM）',120);await sleep(50);click('開始排練');await wait(()=>!button('停止').disabled,'running');await wait(()=>button('停止').disabled,'complete',14000);
      click('匯出本次紀錄');await wait(()=>downloads.length===1,'export');const exported=JSON.parse(downloads[0].text);
      if(exported.record.reason!=='complete'||exported.record.played!==11||!exported.record.emittedSound||exported.score.duration!==12)throw Error('Built K423 incomplete '+JSON.stringify(exported.record));
      if(oscillators.length!==14||oscillators.some(o=>!o.started||!o.stopped))throw Error('Actual synthesis pitch count/lifecycle '+JSON.stringify(oscillators));
      click('保存本次結果');await sleep(30);const history=localStorage.getItem('score-arranger.accompaniment.v1');if(!history)throw Error('No built history');
      set('排練模式','mic');await sleep(30);field('已使用耳機，主奏聲部為單音').click();await sleep(30);
      if(!button('啟動麥克風跟奏').disabled||mockMicCalls)throw Error('Grace/polyphonic source mic gate failed');
      await wait(()=>contexts.every(c=>c.state==='closed'),'contexts closed');
      click('回到樂譜');await wait(()=>button('樂譜工作區').getAttribute('aria-current')==='page','score return');
      return {record:exported.record,score:exported.score,history,modules,oscillators,mockMicCalls,microphoneBlockedForGrace:true,contextCount:contexts.length,allContextsClosed:contexts.every(c=>c.state==='closed'),scoreReturn:true,preloadAvailable:typeof window.scoreArranger.engine.toMusicXML==='function',csp:document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content};
    })()`, true);
    fs.writeFileSync(path.join(output, 'production-workspace.png'), (await win.webContents.capturePage()).toPNG());
    const reload = new Promise(r => win.webContents.once('did-finish-load', r)); win.reload(); await reload;
    result.historyReloadMatches = await win.webContents.executeJavaScript(`localStorage.getItem('score-arranger.accompaniment.v1')===${JSON.stringify(result.history)}`);
    result.buildHashes = before; result.buildUnchanged = JSON.stringify(before) === JSON.stringify(hashes());
    result.environment = { host: os.hostname(), electron: process.versions.electron, profile, index, actualPreload: preload, muted: true, physicalMicrophone: false, engine: 'test main IPC responses, not Python' };
    result.events = events;
    fs.writeFileSync(path.join(output, 'production-results.json'), JSON.stringify(result, null, 2)+'\n');
    console.log(JSON.stringify({ output, record: result.record, modules: result.modules, historyReloadMatches: result.historyReloadMatches, buildUnchanged: result.buildUnchanged, allContextsClosed: result.allContextsClosed, permissions: events.permissions, preloadErrors: events.preloadErrors }, null, 2));
    win.destroy();app.exit(result.historyReloadMatches&&result.buildUnchanged&&result.allContextsClosed&&!events.permissions.length&&!events.preloadErrors.length?0:1);
  } catch(error) {
    fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:String(error),stack:error.stack,events},null,2)+'\n');console.error(error);win?.destroy();app.exit(1);
  }
});
