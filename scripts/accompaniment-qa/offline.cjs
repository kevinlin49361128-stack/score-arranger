/* Actual product synthesis into OfflineAudioContext. No microphone or speaker. */
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const project = path.resolve(__dirname, '../..');
const output = process.env.SCORE_QA_OUTPUT || path.join(__dirname, 'artifacts', `offline-${new Date().toISOString().replaceAll(':', '-')}`);
if (fs.existsSync(output)) throw Error(`Refusing to overwrite ${output}`);
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'score-accompaniment-offline-')));
app.commandLine.appendSwitch('mute-audio');
const base = process.env.SCORE_QA_BASE_URL || 'http://127.0.0.1:5173';
const hash = () => crypto.createHash('sha256').update(fs.readFileSync(path.join(project, 'src/renderer/accompaniment/audio.ts'))).digest('hex');
let win;
app.whenReady().then(async () => {
  try {
    session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true } });
    win.webContents.setAudioMuted(true);
    await win.loadURL(`${base}/@fs/${path.join(__dirname, 'index.html')}`);
    const before = hash();
    const result = await win.webContents.executeJavaScript(`(async()=>{
      const {AccompanimentAudio}=await import('/accompaniment/audio.ts');
      const rate=48000,duration=.5,checks=[];
      const metrics=(pcm,start=0,end=duration)=>{let sum=0,peak=0,n=0;for(let i=Math.floor(start*rate);i<Math.min(pcm.length,Math.floor(end*rate));i++){sum+=pcm[i]**2;peak=Math.max(peak,Math.abs(pcm[i]));n++;}return {samples:n,rms:Math.sqrt(sum/n),peak};};
      const render=async(setup)=>{
        const offline=new OfflineAudioContext(1,rate*duration,rate);
        const facade={get currentTime(){return offline.currentTime},sampleRate:rate,destination:offline.destination,state:'running',audioWorklet:{addModule:async()=>{}},resume:async()=>{},close:async()=>{},createGain:offline.createGain.bind(offline),createOscillator:offline.createOscillator.bind(offline)};
        const audio=new AccompanimentAudio(()=>facade);await audio.open();
        await setup(audio,offline);const rendered=await offline.startRendering();const pcm=rendered.getChannelData(0);
        await audio.dispose();return {pcm,remaining:audio.activeCount};
      };
      const unleased=await render(async audio=>audio.schedule('unleased',[69],.02,.4,80));
      checks.push({name:'no_lease_is_silent',pass:metrics(unleased.pcm).peak===0&&unleased.remaining===0,...metrics(unleased.pcm)});
      const normal=await render(async audio=>{audio.renewLease(.45);audio.schedule('normal',[69],.02,.3,80);});
      const signal=metrics(normal.pcm,.05,.25),tail=metrics(normal.pcm,.35,.5);
      const crossing=[];for(let i=Math.floor(.06*rate);i<Math.floor(.24*rate);i++)if(normal.pcm[i]<=0&&normal.pcm[i+1]>0)crossing.push(i);
      const hz=rate*(crossing.length-1)/(crossing.at(-1)-crossing[0]);
      checks.push({name:'actual_synthesis_pitch_level_and_release',pass:signal.rms>.001&&signal.peak<1&&tail.peak===0&&Math.abs(hz-440)<1&&normal.remaining===0,signal,tail,measuredHz:hz});
      const expired=await render(async audio=>{audio.renewLease(.2);audio.schedule('long-note',[69],.02,.45,100);});
      const beforeExpiry=metrics(expired.pcm,.05,.18),afterExpiry=metrics(expired.pcm,.21,.49);
      checks.push({name:'lease_expires_on_audio_clock_without_renderer_callback',pass:beforeExpiry.rms>.001&&afterExpiry.peak===0&&expired.remaining===0,beforeExpiry,afterExpiry,leaseDeadline:.2});
      const future=await render(async audio=>{audio.renewLease(.45);audio.schedule('cancel-before-start',[69],.2,.4,80);audio.cancel('cancel-before-start');});
      checks.push({name:'cancel_future_note_is_silent',pass:metrics(future.pcm).peak===0&&future.remaining===0,...metrics(future.pcm)});
      const overlap=await render(async(audio,offline)=>{
        audio.renewLease(.45);audio.schedule('first',[69],.02,.4,80);audio.schedule('second',[69],.04,.45,80);
        void offline.suspend(.15).then(()=>{audio.cancel('first');return offline.resume();});
        void offline.suspend(.25).then(()=>{audio.cancelAll();return offline.resume();});
      });
      const surviving=metrics(overlap.pcm,.18,.23),afterCancel=metrics(overlap.pcm,.28,.49);
      checks.push({name:'same_pitch_handles_are_independent_and_cancel_all_mutes',pass:surviving.rms>.001&&afterCancel.peak===0&&overlap.remaining===0,surviving,afterCancel});
      return {sampleRate:rate,durationPerCase:duration,cases:checks,limitations:['Actual WebAudio oscillators/gains rendered offline; no physical audio device output','Injected context facade supplies the offline clock and bypasses worklet loading because these are synthesis-only tests','No microphone, acoustic end-to-end latency, or timbre realism claim']};
    })()`);
    result.audioSourceSha256 = before; result.codeUnchanged = before === hash();
    fs.writeFileSync(path.join(output, 'offline-results.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ output, ...result }, null, 2));
    win.destroy(); app.exit(result.codeUnchanged && result.cases.every(x => x.pass) ? 0 : 1);
  } catch(error) { console.error(error);fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:String(error),stack:error.stack},null,2)+'\n');win?.destroy();app.exit(1); }
});
