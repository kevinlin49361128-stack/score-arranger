/* Manually selected sustained cadences in real performances; no hardware input. */
const {app,BrowserWindow}=require('electron');const fs=require('node:fs');const path=require('node:path');const os=require('node:os');
const root=path.resolve(__dirname,'../..'),data=path.join(root,'test-data/real-classical-20261023'),report=path.join(root,'docs/real-classical-20261023');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-real-probes-')));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,sandbox:true}});win.webContents.setAudioMuted(true);
 try{
  await win.loadURL('http://127.0.0.1:5173/');
  const rows=[];
  for(const probe of [{file:'violin-john-garner_bwv1002_mov2.mp3',start:186.6,end:187.6,midi:78},{file:'violin-john-garner_bwv1002_mov6.mp3',start:104.3,end:105.3,midi:83}]){
   const base64=fs.readFileSync(path.join(data,probe.file)).toString('base64');
   const result=await win.webContents.executeJavaScript(`(async()=>{
    const spec=${JSON.stringify(probe)},context=new AudioContext(),raw=Uint8Array.from(atob('${base64}'),c=>c.charCodeAt(0));
    const buffer=await context.decodeAudioData(raw.buffer);await context.close();
    const {analyzeBackground}=await import('/timbre/backgroundAnalysis.ts');const {PitchDetector}=await import('/@fs/${root}/node_modules/.vite/deps/pitchy.js');
    const data=buffer.getChannelData(0),rate=buffer.sampleRate,expected=440*2**((spec.midi-69)/12),detector=PitchDetector.forFloat32Array(8192),pitches=[];
    for(let t=spec.start;t+8192/rate<spec.end;t+=.1){const [hz,clarity]=detector.findPitch(data.slice(Math.floor(t*rate),Math.floor(t*rate)+8192),rate);pitches.push({t,hz,clarity,centsFromReference:1200*Math.log2(hz/expected)});}
    const measured=pitches.map(p=>p.hz).sort((a,b)=>a-b)[Math.floor(pitches.length/2)];
    const metrics=await analyzeBackground(data,rate,spec.start,spec.end,measured);
    return {...spec,expectedHz:expected,reference:'score pitch known; cadence timing manually selected inside estimated annotation, not a calibrated pitch standard',rate,pitches,metrics:{rmsDbfs:metrics.rmsDbfs,peakDbfs:metrics.peakDbfs,centroidHz:metrics.centroidHz,harmonics:metrics.harmonics,warnings:metrics.warnings,peaks:[...metrics.spectrum].sort((a,b)=>b.power-a.power).slice(0,8)}};
   })()`);rows.push(result);
  }
  fs.writeFileSync(path.join(report,'sustained-probes.json'),JSON.stringify(rows,null,2)+'\n');console.log(JSON.stringify(rows,null,2));win.destroy();app.exit(0);
 }catch(error){console.error(error);win.destroy();app.exit(1);}
});
