const {app,BrowserWindow,session}=require('electron'),fs=require('fs'),path=require('path');
const root=process.cwd(),D=path.join(root,'docs/phase-ambiguity-20261028');
app.setPath('userData',path.join(D,'profile'));app.commandLine.appendSwitch('mute-audio');let win;
app.whenReady().then(async()=>{try{
 session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.defaultSession.setPermissionCheckHandler(()=>false);
 win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});win.webContents.setAudioMuted(true);
 await win.loadURL('http://127.0.0.1:5199/docs/integration-delivery-20261027/round36/index.html');
 const ev=s=>win.webContents.executeJavaScript(s,true);
 await ev(`(async()=>{window.runner=await import('/experiments/boundary-eval-20261028/runner.js');window.neg=await import('/experiments/phase-ambiguity-20261028/negative.js');window.old=(await import('/experiments/phase-ambiguity-20261028/baseline.ts')).SequenceShadowFollower;window.next=(await import('/experiments/phase-ambiguity-20261028/candidate.ts')).SequenceShadowFollower;})()`);
 const lock=JSON.parse(fs.readFileSync(path.join(D,'locked.json')));
 for(const pair of lock.pairs)for(const legit of [false,true])for(const variant of ['old','next']){
  const spec={id:pair.id+(legit?'_accelerate':'_interference'),...(legit?{legit:true,early:pair.early,step:pair.early/3}:{transient:pair.span,at:pair.early}),prefixEnd:pair.early+pair.span};
  const result=await ev(`neg.check(${JSON.stringify(spec)},window.${variant})`);fs.writeFileSync(path.join(D,`pair-${spec.id}-${variant}.json`),JSON.stringify({spec,result}));console.log(spec.id,variant,result.onsets.map(x=>x.sourceOn));
 }
 const specs=await ev('runner.specs');
 for(const spec of specs)for(const variant of ['old','next']){
  const dest=path.join(D,`${spec.id}-${variant}.json`);if(fs.existsSync(dest))throw Error('Refuse overwrite '+dest);
  const result=await ev(`(async()=>{const f=runner.generate(${JSON.stringify(spec)});const result=await runner.run(f.bytes,f.notes,${spec.bpm[0]},f.truth,window.${variant});return {spec:${JSON.stringify(spec)},truth:f.truth,result};})()`);
  fs.writeFileSync(dest,JSON.stringify(result));console.log(spec.id,variant,result.result.p95QuarterError,result.result.unsounded,result.result.duplicateOccurrences);
 }
 const priorLock=JSON.parse(fs.readFileSync(path.join(root,'docs/boundary-eval-20261028/locked.json')));
 for(const spec of [...await ev('neg.cases'),...priorLock.extraNegative,{id:'long_subdivision',subdivision:true}])for(const variant of ['old','next']){
  const result=await ev(`neg.check(${JSON.stringify(spec)},window.${variant})`);fs.writeFileSync(path.join(D,`negative-${spec.id}-${variant}.json`),JSON.stringify(result));console.log('negative',spec.id,variant,result.falseFutureAttacks.length);
 }
}catch(e){console.error(e);fs.writeFileSync(path.join(D,'error.txt'),String(e));process.exitCode=1;}finally{win?.destroy();app.quit();}});
