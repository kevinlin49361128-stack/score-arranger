/* Isolated real browser/audio UI test; no physical device API is called. */
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const project = path.resolve(__dirname, '../..');
const output = process.env.SCORE_QA_OUTPUT || path.join(project, 'docs/timbre-interpretation-20261023/runs', new Date().toISOString().replaceAll(':', '-'));
if (fs.existsSync(output)) throw Error('Refusing overwrite ' + output);
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'score-timbre-mic-qa-'));
app.setPath('userData', path.join(profile, 'profile'));
app.commandLine.appendSwitch('mute-audio');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
const base = process.env.SCORE_QA_BASE_URL || 'http://127.0.0.1:5173';
const codeHashes = () => Object.fromEntries(fs.readdirSync(path.join(project, 'src/renderer/timbre')).filter(n => /\.(ts|tsx|js|css)$/.test(n) && !n.includes('.test.')).concat('../audio/pitch-capture.worklet.js').map(n => [n, crypto.createHash('sha256').update(fs.readFileSync(path.join(project, 'src/renderer/timbre', n))).digest('hex')]));
const events = { console: [], errors: [], permissionRequests: [], blockedRequests: [] };
let win;
const run = code => win.webContents.executeJavaScript(code, true);
app.whenReady().then(async () => {
  try {
    const before = codeHashes();
    session.defaultSession.setPermissionRequestHandler((_w, permission, done) => { events.permissionRequests.push(permission); done(false); });
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.webRequest.onBeforeRequest((details, done) => {
      const u = new URL(details.url), allowed = ['127.0.0.1', 'localhost'].includes(u.hostname) || ['file:', 'blob:', 'data:', 'devtools:'].includes(u.protocol);
      if (!allowed) events.blockedRequests.push(details.url);
      done({ cancel: !allowed });
    });
    win = new BrowserWindow({ show: false, width: 1440, height: 1100, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    win.webContents.setAudioMuted(true);
    win.webContents.on('console-message', (e, ...args) => events.console.push({ level: e.level ?? args[0], message: e.message ?? args[1] }));
    win.webContents.on('render-process-gone', (_e, details) => events.errors.push(details));
    await win.loadURL(`${base}/@fs/${path.join(__dirname, 'index.html')}`);
    const start = Date.now();
    while (!await run('Boolean(window.timbreMicQa)')) { if (Date.now() - start > 20000) throw Error('QA entry did not load'); await new Promise(r => setTimeout(r, 50)); }
    const payload = { selected: (process.env.SCORE_QA_CASES || '').split(',').filter(Boolean) };
    const result = await run(`(${fs.readFileSync(path.join(__dirname, 'interpretation-checks.js'), 'utf8')})(${JSON.stringify(payload)})`);
    fs.writeFileSync(path.join(output, 'workspace.png'), (await win.webContents.capturePage()).toPNG());
    await run('window.timbreMicQa.unmount()');
    const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve)); win.webContents.reload(); await loaded;
    const reloaded = await run(`import('/timbre/storage.ts').then(async({history})=>{const records=await history('list');return await Promise.all(records.map(async r=>({id:r.id,filename:r.filename,bytes:r.original.size,sha256:[...new Uint8Array(await crypto.subtle.digest('SHA-256',await r.original.arrayBuffer()))].map(v=>v.toString(16).padStart(2,'0')).join('')})));})`);
    result.reloaded = reloaded;
    result.historyReloadMatches = JSON.stringify(result.history) === JSON.stringify(reloaded);
    result.codeHashes = before; result.codeUnchanged = JSON.stringify(before) === JSON.stringify(codeHashes());
    result.environment = { host: os.hostname(), electron: process.versions.electron, chromium: process.versions.chrome, project, profile, base, physicalMicrophone: false, producer: 'Real WebAudio oscillator → MediaStreamDestination, no speaker connection', muted: true };
    result.events = events;
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ output, checks: result.checks.map(({ name, status, error }) => ({ name, status, error })), historyReloadMatches: result.historyReloadMatches, codeUnchanged: result.codeUnchanged, allContextsClosed: result.allContextsClosed, permissions: events.permissionRequests }, null, 2));
    win.destroy(); app.exit(result.checks.every(c => c.status === 'pass') && result.historyReloadMatches && result.codeUnchanged && result.allContextsClosed && !events.permissionRequests.length ? 0 : 1);
  } catch (e) {
    fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(e), stack: e.stack, events }, null, 2) + '\n');
    console.error(e); win?.destroy(); app.exit(1);
  }
});
