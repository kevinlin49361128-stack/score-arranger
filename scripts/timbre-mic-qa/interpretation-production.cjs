/* Built renderer + actual preload, isolated main IPC responses, no user profile or engine. */
const { app, BrowserWindow, session, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const project = path.resolve(__dirname, '../..');
const output = process.env.SCORE_QA_OUTPUT || path.join(project, 'docs/timbre-interpretation-20261023/runs', `production-${new Date().toISOString().replaceAll(':', '-')}`);
if (fs.existsSync(output)) throw Error(`Refusing to overwrite ${output}`);
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'score-timbre-mic-production-'));
app.setPath('userData', profile);
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const preload = path.join(project, 'dist/main/main/preload.js');
const index = path.join(project, 'dist/renderer/index.html');
const buildFiles = [index, preload, ...fs.readdirSync(path.join(project, 'dist/renderer/assets')).filter(n => /\.(js|css|wav)$/.test(n)).map(n => path.join(project, 'dist/renderer/assets', n))];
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
    const result=await win.webContents.executeJavaScript(`(${fs.readFileSync(path.join(__dirname,'interpretation-production-checks.js'),'utf8')})()`,true);
    fs.writeFileSync(path.join(output,'production.png'),(await win.webContents.capturePage()).toPNG());
    result.buildUnchanged=JSON.stringify(before)===JSON.stringify(hashes());result.buildHashes=before;result.events=events;result.environment={profile,index,actualPreload:preload,host:os.hostname(),physicalMicrophone:false,muted:true};
    fs.writeFileSync(path.join(output,'production-results.json'),JSON.stringify(result,null,2)+'\n');
    console.log(JSON.stringify({output,...result,buildHashes:undefined,events:undefined},null,2));win.destroy();app.exit(result.pass&&result.buildUnchanged&&!events.permissions.length&&!events.preloadErrors.length?0:1);
  }catch(error){fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:String(error),events},null,2));console.error(error);win?.destroy();app.exit(1);}
});
