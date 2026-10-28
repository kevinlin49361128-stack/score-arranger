/* New-round, isolated UI regression; never opens the user's app/profile or devices. */
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const project = path.resolve(__dirname, '../..');
const fixtureDir = path.join(project, 'test-data/k423-20261023');
const output = process.env.SCORE_QA_OUTPUT || path.join(project, 'docs/accompaniment-k423-20261023/runs', new Date().toISOString().replaceAll(':', '-'));
if (fs.existsSync(output)) throw Error('Refusing to overwrite ' + output);
fs.mkdirSync(output, { recursive: true });
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'score-k423-qa-'));
app.setPath('userData', path.join(profile, 'profile'));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('mute-audio');
const base = process.env.SCORE_QA_BASE_URL || 'http://127.0.0.1:5173';
const hash = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const hashes = () => Object.fromEntries(fs.readdirSync(path.join(project, 'src/renderer/accompaniment')).filter(n => /\.(ts|tsx|js|css)$/.test(n) && !n.includes('.test.')).map(n => [n, hash(path.join(project, 'src/renderer/accompaniment', n))]));
const events = { console: [], errors: [], permissionRequests: [], blockedRequests: [] };
let win;
const run = code => win.webContents.executeJavaScript(code, true);
app.whenReady().then(async () => {
  try {
    const k423Path = path.join(fixtureDir, 'k423-m1-opening-3bars.musicxml');
    const k458Path = path.join(fixtureDir, 'k458-corpus.musicxml');
    const payload = { k423: fs.readFileSync(k423Path, 'utf8'), k458: fs.readFileSync(k458Path, 'utf8'), transcription: JSON.parse(fs.readFileSync(path.join(fixtureDir, 'transcription-notes.json'), 'utf8')), selectedCases: (process.env.SCORE_QA_CASES || '').split(',').filter(Boolean) };
    const before = hashes(), fixturesBefore = { k423: hash(k423Path), k458: hash(k458Path) };
    session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => { events.permissionRequests.push(permission); done(false); });
    session.defaultSession.setPermissionCheckHandler(() => false);
    session.defaultSession.webRequest.onBeforeRequest((details, done) => {
      const url = new URL(details.url), allowed = ['127.0.0.1', 'localhost'].includes(url.hostname) || ['blob:', 'data:', 'file:', 'devtools:'].includes(url.protocol);
      if (!allowed) events.blockedRequests.push(details.url);
      done({ cancel: !allowed });
    });
    win = new BrowserWindow({ show: false, width: 1440, height: 1000, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    win.webContents.setAudioMuted(true);
    win.webContents.on('console-message', (e, ...args) => events.console.push({ level: e.level ?? args[0], message: e.message ?? args[1] }));
    win.webContents.on('render-process-gone', (_e, details) => events.errors.push(details));
    await win.loadURL(`${base}/@fs/${path.join(__dirname, 'index.html')}`);
    const start = Date.now();
    while (!await run('Boolean(window.accompanimentQa)')) {
      if (Date.now() - start > 20000) throw Error('QA module not ready');
      await new Promise(r => setTimeout(r, 50));
    }
    const result = await run(`(${fs.readFileSync(path.join(__dirname, 'k423-checks.js'), 'utf8')})(${JSON.stringify(payload)})`);
    fs.writeFileSync(path.join(output, 'workspace.png'), (await win.webContents.capturePage()).toPNG());
    await run('window.accompanimentQa.unmount()');
    const loaded = new Promise(resolve => win.webContents.once('did-finish-load', resolve));
    win.webContents.reload(); await loaded;
    result.historyReloaded = await run("localStorage.getItem('score-arranger.accompaniment.v1')");
    result.historyReloadMatches = result.history === result.historyReloaded;
    result.codeHashes = before;
    result.codeUnchanged = JSON.stringify(before) === JSON.stringify(hashes());
    result.fixtureHashes = fixturesBefore;
    result.fixturesUnchanged = fixturesBefore.k423 === hash(k423Path) && fixturesBefore.k458 === hash(k458Path);
    result.environment = { host: os.hostname(), platform: process.platform, electron: process.versions.electron, chromium: process.versions.chrome, profile, project, base, muted: true, physicalMicrophone: false, realTimePerformerTest: false };
    result.events = events;
    fs.writeFileSync(path.join(output, 'results.json'), JSON.stringify(result, null, 2) + '\n');
    const failure = result.checks.some(c => c.status !== 'pass') || !result.historyReloadMatches || !result.codeUnchanged || !result.fixturesUnchanged || !result.allContextsClosed || events.permissionRequests.length;
    console.log(JSON.stringify({ output, checks: result.checks.map(({ name, status, error }) => ({ name, status, error })), historyReloadMatches: result.historyReloadMatches, codeUnchanged: result.codeUnchanged, allContextsClosed: result.allContextsClosed, permissions: events.permissionRequests }, null, 2));
    win.destroy(); app.exit(failure ? 1 : 0);
  } catch (e) {
    fs.writeFileSync(path.join(output, 'failure.json'), JSON.stringify({ error: String(e), stack: e.stack, events }, null, 2) + '\n');
    console.error(e); win?.destroy(); app.exit(1);
  }
});
