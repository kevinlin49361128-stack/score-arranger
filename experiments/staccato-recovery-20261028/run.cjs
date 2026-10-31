const {app,BrowserWindow,session}=require('electron'),fs=require('fs'),path=require('path');const root=process.cwd(),D=path.resolve('docs/staccato-recovery-20261028');app.setPath('userData',path.join(D,'profile'));app.commandLine.appendSwitch('mute-audio');let win;
app.whenReady().then(async()=>{try{
 session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.defaultSession.setPermissionCheckHandler(()=>false);win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});win.webContents.setAudioMuted(true);await win.loadURL('http://127.0.0.1:5199/docs/integration-delivery-20261027/round36/index.html');const ev=s=>win.webContents.executeJavaScript(s,true);
 await ev(`(async()=>{window.tempo=await import('/experiments/staccato-recovery-20261028/tempo.js');window.neg=await import('/experiments/staccato-recovery-20261028/negative.js');window.release=await import('/experiments/staccato-recovery-20261028/release.js');window.old=(await import('/experiments/staccato-recovery-20261028/baselineSession.ts')).AccompanimentSession;window.next=(await import('/src/renderer/accompaniment/session.ts')).AccompanimentSession;})()`);
 for(const group of ['release','tempo','negative']){
  const out=path.join(D,group);fs.mkdirSync(out,{recursive:true});let specs;
  if(group==='release')specs=JSON.parse(fs.readFileSync('docs/release-tail-20261028/locked.json')).cases;
  if(group==='tempo')specs=[...await ev('tempo.specs'),...JSON.parse(fs.readFileSync('docs/boundary-eval-20261028/locked.json')).heldout,...JSON.parse(fs.readFileSync('docs/boundary-eval-20261028/supplement-lock.json')).specs];
  if(group==='negative')specs=[...await ev('neg.cases'),...JSON.parse(fs.readFileSync('docs/boundary-eval-20261028/locked.json')).extraNegative,{id:'long_subdivision',subdivision:true}];
  for(const spec of specs)for(const variant of ['old','next']){
   const file=path.join(out,`${spec.id}-${variant}.json`);if(fs.existsSync(file))throw Error('Refuse overwrite '+file);let result;
   if(group==='tempo')result=await ev(`(async()=>{const spec=${JSON.stringify(spec)},f=tempo.generate(spec);for(const index of spec.missing??[]){const n=f.truth[index];f.bytes.fill(0,44+Math.round(n.start*48000)*2,44+Math.round(n.end*48000)*2);}const result=await tempo.run(f.bytes,f.notes,spec.bpm[0],f.truth,undefined,window.${variant});return {spec,truth:f.truth,result};})()`);
   else result=await ev(`${group==='negative'?'neg.check':'release.run'}(${JSON.stringify(spec)},window.${variant})`);
   fs.writeFileSync(file,JSON.stringify(result));console.log(group,spec.id,variant,group==='tempo'?result.result.unsounded:group==='release'?result.unique:result.falseFutureAttacks.length);
  }
 }
}catch(e){console.error(e);fs.writeFileSync(path.join(D,'error.txt'),String(e));process.exitCode=1;}finally{win?.destroy();app.quit();}});
