const {app,BrowserWindow,session}=require('electron'),fs=require('fs'),path=require('path');
const root=process.cwd(),D=path.join(root,'docs/authorization-20261028/causal');
app.setPath('userData',path.join(D,'profile'));app.commandLine.appendSwitch('mute-audio');let win;
app.whenReady().then(async()=>{try{
 session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.defaultSession.setPermissionCheckHandler(()=>false);
 win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});win.webContents.setAudioMuted(true);
 await win.loadURL('http://127.0.0.1:5200/docs/integration-delivery-20261027/round36/index.html');
 const ev=s=>win.webContents.executeJavaScript(s,true);
 await ev(`(async()=>{window.runner=await import('/experiments/boundary-eval-20261028/runner.js');window.neg=await import('/experiments/boundary-eval-20261028/negative.js');window.old=(await import('/experiments/low-register-20261028/baseline.ts')).SequenceShadowFollower;window.next=(await import('/experiments/authorization-20261028/joint.ts')).SequenceShadowFollower;})()`);
 const lock=JSON.parse(fs.readFileSync(path.join(root,'docs/boundary-eval-20261028/locked.json'))),specs=[...await ev('runner.specs'),...lock.heldout];
 for(const spec of specs)for(const variant of ['old','next']){
  const dest=path.join(D,`${spec.id}-${variant}.json`);if(fs.existsSync(dest))continue;
  const result=await ev(`(async()=>{const f=runner.generate(${JSON.stringify(spec)});const result=await runner.run(f.bytes,f.notes,${spec.bpm[0]},f.truth,window.${variant});return {spec:${JSON.stringify(spec)},truth:f.truth,result};})()`);
  fs.writeFileSync(dest,JSON.stringify(result));console.log(spec.id,variant,result.result.p95QuarterError,result.result.unsounded,result.result.duplicateOccurrences);
 }
 const cases=[...await ev('neg.cases'),...lock.extraNegative];
 for(const spec of cases)for(const variant of ['old','next']){
  if(fs.existsSync(path.join(D,`negative-${spec.id}-${variant}.json`)))continue;
  const result=await ev(`neg.check(${JSON.stringify(spec)},window.${variant})`);fs.writeFileSync(path.join(D,`negative-${spec.id}-${variant}.json`),JSON.stringify(result));console.log('negative',spec.id,variant,result.falseFutureAttacks.length);
 }
}catch(e){console.error(e);fs.writeFileSync(path.join(D,'resume-error.txt'),String(e));process.exitCode=1;}finally{win?.destroy();app.quit();}});
