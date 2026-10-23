/* Decode the same real sources and rerun the current follower on frozen inputs.
 * Isolated profile, muted output, media permission denied; no product changes. */
const {app, BrowserWindow, session} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const out = path.join(__dirname, 'artifacts');
const report = path.join(root, 'docs/matchmaker-probe-20261023');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'score-matchmaker-')));
app.whenReady().then(async () => {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  const win = new BrowserWindow({show: false, webPreferences: {sandbox: true, contextIsolation: true}});
  win.webContents.setAudioMuted(true);
  try {
    await win.loadURL('http://127.0.0.1:5173/');
    const frozen = JSON.parse(fs.readFileSync(path.join(root, 'docs/real-classical-fixes-20261023/comparison-initial.json')));
    const old = JSON.parse(fs.readFileSync(path.join(root, 'docs/real-classical-fixes-20261023/follower-comparison.json')));
    const results = [];
    for (const track of frozen.tracks) {
      const arrangement = JSON.parse(fs.readFileSync(path.join(root, `test-data/real-classical-20261023/fixes/arrangement-mov${track.movement}.json`)));
      const result = await win.webContents.executeJavaScript(`(async () => {
        let micCalls=0; Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{micCalls++;throw Error('microphone prohibited');}});
        const {OnlineScoreFollower}=await import('/utils/onlineFollower.ts');
        const {prepareFollowMelody}=await import('/utils/scoreFollower.ts');
        const track=${JSON.stringify(track)}, plan=prepareFollowMelody(${JSON.stringify(arrangement)},true);
        const raw=await (await fetch('/@fs/${root}/test-data/real-classical-20261023/'+track.filename)).arrayBuffer();
        const ctx=new AudioContext({sampleRate:48000}), decoded=await ctx.decodeAudioData(raw); await ctx.close();
        const pcm=decoded.getChannelData(0).slice(0,48000*60), bytes=new Uint8Array(pcm.buffer);
        let binary=''; for(let i=0;i<bytes.length;i+=32768) binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
        const follower=new OnlineScoreFollower(plan.melody),trace=[];let hint=1;
        for(const sample of track.frames) {
          const position=follower.update([sample],hint); if(position.confidence>=.5)hint=position.measure;
          const t=sample.t/1000;
          if(Math.floor(t*30)%30===0)trace.push({t,measure:position.measure,confidence:position.confidence});
        }
        return {movement:track.movement,filename:track.filename,rate:decoded.sampleRate,channels:decoded.numberOfChannels,
          samples:pcm.length,pcmBase64:btoa(binary),trace,firstRepeat:track.firstRepeat,warning:plan.warning,
          plan:plan.melody,micCalls,mode:'causal frozen Pitchy frames; PCM decoded first channel at 48k; no real-time mic'};
      })()`);
      const pcm = Buffer.from(result.pcmBase64, 'base64'); delete result.pcmBase64;
      fs.writeFileSync(path.join(out, `mov${track.movement}-48k.f32`), pcm);
      result.pcmSha256 = crypto.createHash('sha256').update(pcm).digest('hex');
      const expected = old.find(row => row.movement === track.movement).productAfter.trace;
      result.matchesPreviousFinalTrace = result.trace.every((r,i) => r.measure===expected[i].measure && r.confidence===expected[i].confidence && r.t===expected[i].t) && result.trace.length===expected.length;
      if (!result.matchesPreviousFinalTrace || result.micCalls) throw Error('baseline changed or mic requested');
      results.push(result);
    }
    fs.writeFileSync(path.join(report, 'baseline.json'), JSON.stringify(results,null,2)+'\n');
    console.log(JSON.stringify(results.map(({plan,trace,...r})=>({...r,planNotes:plan.length,tracePoints:trace.length})),null,2));
    win.destroy();app.exit(0);
  } catch (error) { console.error(error); win.destroy();app.exit(1); }
});
