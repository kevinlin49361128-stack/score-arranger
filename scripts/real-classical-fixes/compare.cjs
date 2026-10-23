/* Same licensed files, pitch frames and reference for before/after. No hardware. */
const {app,BrowserWindow}=require('electron');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const root=path.resolve(__dirname,'../..'),report=path.join(root,'docs/real-classical-fixes-20261023');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-fixes-compare-')));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,sandbox:true}});win.webContents.setAudioMuted(true);
 try{
  await win.loadURL('http://127.0.0.1:5173/');
  const result=await win.webContents.executeJavaScript(`(async()=>{
   const base='/@fs/${root}/test-data/real-classical-20261023/';
   const {PitchDetector}=await import('/@fs/${root}/node_modules/.vite/deps/pitchy.js');
   const {OnlineScoreFollower:Before}=await import(base+'fixes/onlineFollower.baseline.ts');
   const {OnlineScoreFollower:After}=await import('/utils/onlineFollower.ts');
   const {suggestSegment:beforeSegment}=await import(base+'fixes/segment.baseline.ts');
   const {suggestBackground}=await import('/timbre/backgroundAnalysis.ts');
   let micCalls=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{micCalls++;throw Error('Prohibited');}});
   const tracks=[],segments=[];
   for(const movement of [2,6]){
    const filename=movement===2?'violin-mov2-first90.wav':'violin-john-garner_bwv1002_mov6.mp3';
    const raw=await (await fetch(base+filename)).arrayBuffer(),context=new AudioContext();const b=await context.decodeAudioData(raw);await context.close();
    const samples=b.getChannelData(0),rate=b.sampleRate,reference=await (await fetch(base+'follow-mov'+movement+'.json')).json(),frames=[];
    const detector=PitchDetector.forFloat32Array(2048);let previous=0;
    for(let t=2048/rate;t<60;t+=1/30){
     const end=Math.floor(t*rate),frame=samples.slice(end-2048,end),[hz,clarity]=detector.findPitch(frame,rate);let sum=0;for(const x of frame)sum+=x*x;
     const rms=Math.sqrt(sum/frame.length),onset=rms>previous*1.7&&rms>.003;previous=rms;
     frames.push({t:t*1000,hz,midi:clarity>=.85&&hz>30&&hz<4000?Math.round(69+12*Math.log2(hz/440)):null,cents:0,clarity,onset,rms});
    }
    let firstRepeat=60;for(let i=1;i<reference.notes.length;i++){if(reference.notes[i].measure<reference.notes[i-1].measure){firstRepeat=reference.notes[i].start;break;}}
    const run=(Follower,oracle=false,melody=reference.unexpanded)=>{
     const follower=new Follower(melody),trace=[];let hint=1,lastTruth=-1;
     for(const sample of frames){const t=sample.t/1000,truthIndex=reference.notes.findIndex(n=>t>=n.start&&t<n.end),truth=reference.notes[truthIndex];
      const input=oracle?{...sample,midi:truth?.midi??null,clarity:truth?1:0,onset:truthIndex!==lastTruth}:sample;lastTruth=truthIndex;
      const predicted=follower.update([input],hint);if(predicted.confidence>=.5)hint=predicted.measure;
      if(Math.floor(t*30)%30===0)trace.push({t,measure:predicted.measure,confidence:predicted.confidence,midi:input.midi,referenceMeasure:truth?.measure??null});
     }
     const score=until=>{const rows=trace.filter(r=>r.t<until&&r.referenceMeasure!==null);const errors=rows.map(r=>Math.abs(r.measure-r.referenceMeasure));return {positions:rows.length,absoluteMeasureErrorMean:errors.reduce((a,b)=>a+b,0)/rows.length,withinOneMeasure:errors.filter(v=>v<=1).length};};
     return {trace,all60:score(60),beforeFirstRepeat:score(firstRepeat)};
    };
    tracks.push({movement,filename,rate,firstRepeat,frameCount:frames.length,sourceOffset:reference.source_offset_seconds,reference:'same estimated alignment; positions are diagnostics, not accuracy or live delay',before:run(Before),after:run(After),oracleBefore:run(Before,true),oracleAfter:run(After,true),frames});
    const before=beforeSegment(samples,rate);let after;
    try{after=await suggestBackground(samples,rate);}catch(error){after={rejected:String(error)};}
    const knownBad=movement===2?[61.4,62.4]:[15.4,16.4];let badGate;
    try{badGate=await suggestBackground(samples.slice(Math.round(knownBad[0]*rate),Math.round(knownBad[1]*rate)),rate);}catch(error){badGate={rejected:String(error)};}
    segments.push({filename,before,after,knownBad,knownBadAfter:badGate});
   }
   return {tracks,segments,micCalls,mode:'offline per-frame simulation, not wall-clock streaming; identical detected frames passed to both followers'};
  })()`);
  fs.writeFileSync(path.join(report,'comparison.json'),JSON.stringify(result,null,2)+'\n');
  console.log(JSON.stringify({tracks:result.tracks.map(t=>({movement:t.movement,firstRepeat:t.firstRepeat,before:t.before.all60,after:t.after.all60,prefixBefore:t.before.beforeFirstRepeat,prefixAfter:t.after.beforeFirstRepeat,oracleBefore:t.oracleBefore.beforeFirstRepeat,oracleAfter:t.oracleAfter.beforeFirstRepeat})),segments:result.segments},null,2));
  win.destroy();app.exit(0);
 }catch(error){console.error(error);win.destroy();app.exit(1);}
});
