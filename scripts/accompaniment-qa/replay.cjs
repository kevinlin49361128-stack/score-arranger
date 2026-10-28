/* Causal file-frame diagnostics. No device, synthesis, UI history, or future labels. */
const { app, BrowserWindow, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const project = path.resolve(__dirname, '../..');
const output = process.env.SCORE_QA_OUTPUT || path.join(__dirname, 'artifacts', `replay-${new Date().toISOString().replaceAll(':', '-')}`);
if (fs.existsSync(output)) throw Error(`Refusing to overwrite ${output}`);
fs.mkdirSync(output, { recursive: true });
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'score-accompaniment-replay-')));
app.commandLine.appendSwitch('mute-audio');
const base = process.env.SCORE_QA_BASE_URL || 'http://127.0.0.1:5173';
const movement=process.env.SCORE_QA_MOVEMENT === "6" ? 6 : 2;
const stereoInput=process.env.SCORE_QA_STEREO === "1";
const relativeSources = [
  stereoInput ? `docs/follower-pitch-20261025/pcm/mov${movement}-stereo.f32` : `experiments/matchmaker-20261023/artifacts/mov${movement}-48k.f32`,
  movement===6 ? "experiments/matchmaker-20261023/artifacts/score-mov6.json" : "experiments/accompaniment-shadow-20261023/artifacts/validation-v2/bach-mov2-fast/compiled.json",
  'src/renderer/accompaniment/follower.ts',
  'src/renderer/accompaniment/audio.ts',
];
const hashes = () => Object.fromEntries(relativeSources.map(p => [p, crypto.createHash('sha256').update(fs.readFileSync(path.join(project, p))).digest('hex')]));
let win;
app.whenReady().then(async () => {
  try {
    session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    win = new BrowserWindow({ show: false, webPreferences: { contextIsolation: true, sandbox: true, backgroundThrottling: false } });
    win.webContents.setAudioMuted(true);
    await win.loadURL(`${base}/@fs/${path.join(__dirname, 'index.html')}`);
    const before = hashes();
    const result = await win.webContents.executeJavaScript(`(async()=>{
      window.accompanimentQa?.unmount();
      const {AdaptiveFollower}=await import('/accompaniment/follower.ts');
      const {PitchDetector}=await import('/@fs/${project}/node_modules/.vite/deps/pitchy.js');
      const root='/@fs/${project}/';
      const input=new Float32Array(await (await fetch(root+'${relativeSources[0]}')).arrayBuffer());
      const pcm=${stereoInput}?Float32Array.from({length:input.length/2},(_,i)=>input[i*2]):input;
      const right=${stereoInput}?Float32Array.from({length:input.length/2},(_,i)=>input[i*2+1]):null;
      const raw=await (await fetch(root+'${relativeSources[1]}')).json();
      const rational=x=>Number(x.numerator)/Number(x.denominator);
      const notes=raw.events ? raw.events.filter(n=>n.measure_ordinal<7).map(n=>({id:n.id,sourceId:n.id,occurrence:0,measure:String(n.measure),quarter:n.quarter,duration:n.duration_quarter,pitches:n.midi===null?[]:[n.midi],velocity:80})) : raw.violin_events.filter(n=>rational(n.duration_quarter)>0).map((n,i)=>({id:n.event_id,sourceId:n.source_note_ids.join('|'),occurrence:i,measure:n.measure_label,quarter:rational(n.traversal_quarter),duration:rational(n.duration_quarter),pitches:n.pitches,velocity:80,fermata:n.kind==='fermata'}));
      const rate=48000,size=2048,hop=960,duration=${movement===6?20:60};
      const detector=PitchDetector.forFloat32Array(size),frames=[];
      let lastRms=0;
      for(let end=size;end<=Math.min(pcm.length,duration*rate);end+=hop){
        const samples=pcm.slice(end-size,end);let squared=0;for(const v of samples)squared+=v*v;
        const rms=Math.sqrt(squared/size),[hz,clarity]=detector.findPitch(samples,rate);
        frames.push({samples,secondarySamples:right?.slice(end-size,end),sampleRate:rate,sequence:frames.length,firstSample:end-size,centerTime:(end-size/2)/rate,availableTime:end/rate,rms,onset:rms>.003&&rms>lastRms*1.6,hz,clarity});lastRms=rms;
      }
      const percentile=(values,p)=>{const a=[...values].sort((a,b)=>a-b);return a.length?a[Math.min(a.length-1,Math.floor(p*a.length))]:null;};
      const passes=[];
      for(const arm of ['exact_start_zero','causal_first_expected_pitch','causal_first_expected_pitch_silent_recovery',...(${stereoInput}?['causal_first_expected_pitch_stereo']:[])]){
        let follower=arm==='exact_start_zero'?new AdaptiveFollower(notes,raw.quarter_bpm,0,0):null;
        let startTime=follower?0:null;const trace=[],computations=[];let previousStatus=null;
        const transitions=[];
        for(const frame of frames){
          if(!follower){
            const midi=frame.hz>0?69+12*Math.log2(frame.hz/440):null;
            if(frame.rms<.003||frame.clarity<.85||midi===null||Math.abs(midi-notes[0].pitches[0])>.6)continue;
            startTime=frame.centerTime;follower=new AdaptiveFollower(notes,raw.quarter_bpm,0,startTime,{silentRecovery:arm.endsWith("silent_recovery")||arm.endsWith("_stereo"),stereoEvidence:arm.endsWith("_stereo")});
          }
          const start=performance.now(),state=follower.update(frame),elapsed=performance.now()-start;
          if(state.status!=='hold'&&state.status!=='ended')computations.push(elapsed);
          const row={time:frame.availableTime,...state,midi:frame.hz>0?Math.round(69+12*Math.log2(frame.hz/440)):null,clarity:frame.clarity};trace.push(row);
          if(state.status!==previousStatus){transitions.push(row);previousStatus=state.status;}
        }
        const counts={};for(const row of trace)counts[row.status]=(counts[row.status]||0)+1;
        passes.push({arm,startTime,frames:trace.length,counts,transitions,firstHold:trace.find(t=>t.status==='hold')??null,activeFrameCompute:{samples:computations.length,p50:percentile(computations,.5),p95:percentile(computations,.95),max:computations.length?Math.max(...computations):null},trace});
      }
      // Evaluation data are deliberately fetched only after every pass above.
      const alignment=await(await fetch(root+'test-data/real-classical-20261023/follow-mov${movement}.json')).json();
      for(const pass of passes){
        const points=[];for(let sec=1;sec<duration;sec++){
          const predicted=pass.trace.find(t=>t.time>=sec),truth=alignment.notes.find(n=>sec>=n.start&&sec<n.end);
          if(!predicted||!truth)continue;
          const note=notes.find(n=>predicted.quarter>=n.quarter&&predicted.quarter<n.quarter+n.duration);
          if(note)points.push({time:sec,status:predicted.status,measure:Number(note.measure),estimatedMeasure:truth.measure,absoluteDifference:Math.abs(Number(note.measure)-truth.measure)});
        }
        pass.estimatedMeasureDiagnostic={points:points.length,meanAbsoluteDifference:points.length?points.reduce((sum,p)=>sum+p.absoluteDifference,0)/points.length:null,withinOne:points.filter(p=>p.absoluteDifference<=1).length,trace:points};
      }
      return {source:'John Garner — Bach BWV 1002 mov${movement}, existing CC BY 3.0 recording',referenceScope:'${movement===6?'Only first seven measures before the first ending; single-pass diagnostic, no claim on repeated route':'Existing movement 2 reference'}',inputChannels:${stereoInput?2:1},uniqueRecordings:1,durationSeconds:duration,sampleRate:rate,frameSize:size,hopSamples:hop,inputFrames:frames.length,scoreEvents:notes.length,passes,limitations:['Offline per-frame simulation; not wall-clock streaming or hardware latency','Estimated dataset alignment is evaluation-only and is not manual ground truth','Causal arm is a diagnostic harness aid, not a product feature','Single violin reference-only; no viola output','Processing time counts active follower frames only; terminal hold frames do no work']};
    })()`);
    const after = hashes();
    result.hashes = before; result.sourcesUnchanged = JSON.stringify(before) === JSON.stringify(after);
    fs.writeFileSync(path.join(output, 'replay-results.json'), JSON.stringify(result, null, 2) + '\n');
    console.log(JSON.stringify({ output, sourcesUnchanged: result.sourcesUnchanged, inputFrames: result.inputFrames, passes: result.passes.map(({arm,startTime,counts,firstHold,activeFrameCompute,estimatedMeasureDiagnostic}) => ({arm,startTime,counts,firstHold,activeFrameCompute,estimatedMeasureDiagnostic:{points:estimatedMeasureDiagnostic.points,meanAbsoluteDifference:estimatedMeasureDiagnostic.meanAbsoluteDifference,withinOne:estimatedMeasureDiagnostic.withinOne}})) }, null, 2));
    win.destroy(); app.exit(result.sourcesUnchanged ? 0 : 1);
  } catch(error) { console.error(error); fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({error:String(error),stack:error.stack},null,2)+'\n');win?.destroy();app.exit(1); }
});
