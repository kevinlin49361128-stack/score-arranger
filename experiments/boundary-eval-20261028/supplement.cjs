const {app,BrowserWindow,session}=require('electron'),fs=require('fs'),path=require('path');
const root=process.cwd(),D=path.join(root,'docs/boundary-eval-20261028');
app.setPath('userData',path.join(D,'profile'));app.commandLine.appendSwitch('mute-audio');let win;
app.whenReady().then(async()=>{try{
 session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.defaultSession.setPermissionCheckHandler(()=>false);
 win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});win.webContents.setAudioMuted(true);
 await win.loadURL('http://127.0.0.1:5199/docs/integration-delivery-20261027/round36/index.html');
 const ev=s=>win.webContents.executeJavaScript(s,true);
 await ev(`(async()=>{window.runner=await import('/experiments/boundary-eval-20261028/runner.js');window.neg=await import('/experiments/boundary-eval-20261028/negative.js');window.old=(await import('/experiments/boundary-eval-20261028/baseline.ts')).SequenceShadowFollower;window.next=(await import('/src/renderer/accompaniment/sequenceShadow.ts')).SequenceShadowFollower;})()`);
 const specs=[{id:'missing23',bpm:Array(64).fill(116),missing:[23]},{id:'missing23_24',bpm:Array(64).fill(128),missing:[23,24]}];
 fs.writeFileSync(path.join(D,'supplement-lock.json'),JSON.stringify({specs,extra:[{id:'long_subdivision',subdivision:true}],frozenBeforeRun:true},null,2),{flag:'wx'});
 for(const spec of specs)for(const variant of ['old','next']){
  const dest=path.join(D,`${spec.id}-${variant}.json`);if(fs.existsSync(dest))throw Error('Refuse overwrite '+dest);
  const result=await ev(`(async()=>{const spec=${JSON.stringify(spec)},f=runner.generate(spec);for(const index of spec.missing){const n=f.truth[index];f.bytes.fill(0,44+Math.round(n.start*48000)*2,44+Math.round(n.end*48000)*2);}const result=await runner.run(f.bytes,f.notes,spec.bpm[0],f.truth,window.${variant});return {spec,truth:f.truth,result};})()`);
  fs.writeFileSync(dest,JSON.stringify(result));console.log(spec.id,variant,result.result.p95QuarterError,result.result.unsounded,result.result.duplicateOccurrences);
 }
 for(const variant of ['old','next']){const result=await ev(`neg.check({id:'long_subdivision',subdivision:true},window.${variant})`);fs.writeFileSync(path.join(D,`negative-long_subdivision-${variant}.json`),JSON.stringify(result));console.log('subdivision',variant,result.onsets.length);}
}catch(e){console.error(e);fs.writeFileSync(path.join(D,'supplement-error.txt'),String(e));process.exitCode=1;}finally{win?.destroy();app.quit();}});
