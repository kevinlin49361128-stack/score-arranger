const {app,BrowserWindow,session}=require('electron');const fs=require('fs'),path=require('path'),os=require('os');const root=path.resolve(__dirname,'../..');app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-offline-')));app.commandLine.appendSwitch('mute-audio');let win;app.whenReady().then(async()=>{try{
 session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.defaultSession.setPermissionCheckHandler(()=>false);
 win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});win.webContents.setAudioMuted(true);await win.loadURL('http://127.0.0.1:5173/@fs/'+root+'/scripts/accompaniment-qa/index.html');await new Promise(r=>setTimeout(r,1000));
 const result=await win.webContents.executeJavaScript(`(async()=>{
 const {ShadowOutput,renderShadowOutput,shadowWav}=await import(${JSON.stringify('/@fs/'+root+'/src/renderer/accompaniment/shadowOutput.ts')});
 const {AccompanimentSession}=await import(${JSON.stringify('/@fs/'+root+'/src/renderer/accompaniment/session.ts')});
 let now=0;const ledger=new ShadowOutput(()=>now),audio={get now(){return now;},schedule:(...x)=>ledger.schedule(...x),cancel:id=>ledger.cancel(id),cancelAll:()=>ledger.cancelAll()};
 const note=(i)=>({id:String(i),sourceId:String(i),occurrence:0,measure:String(1+(i/4|0)),quarter:i,duration:1,pitches:[69],velocity:80});const notes=Array.from({length:8},(_,i)=>note(i));const score={duration:8,bpm:120,solo:notes,accompaniment:notes,measures:[],parts:[],title:'QA',warnings:[]};
 const run=new AccompanimentSession(audio,{score,bpm:120,startQuarter:0,startTime:.3,adaptive:false,tempo:[{quarter:0,bpm:120,ramp:false,pause:0},{quarter:4,bpm:180,ramp:false,pause:0}]});
 for(now=0;now<2.9;now+=.01)run.tick();run.stop('test_stop');const stop=now;
 const restart=new AccompanimentSession(audio,{score,bpm:180,startQuarter:6,startTime:3.3,adaptive:false});for(now=3;now<4.2;now+=.01)restart.tick();restart.stop('test_end');
 const buffer=await renderShadowOutput(ledger.voices,4.3),pcm=buffer.getChannelData(0),rate=buffer.sampleRate;
 const rms=(a,b)=>{const s=pcm.slice(Math.round(a*rate),Math.round(b*rate));return Math.sqrt(s.reduce((v,x)=>v+x*x,0)/s.length);};
 const crossings=(a,b)=>{let count=0;for(let i=Math.round(a*rate)+1;i<Math.round(b*rate);i++)if(pcm[i-1]<=0&&pcm[i]>0)count++;return count/(b-a);};
 const valid=ledger.voices.filter(v=>Math.min(v.off,v.cancelledAt??Infinity)>v.on);
 const metrics={rate,stop,voices:ledger.voices,survivingNotes:valid.length,activeAfterStop:ledger.activeCount,initialSilence:rms(0,.25),soundingRms:rms(.35,.55),stopGapRms:rms(3.0,3.25),restartRms:rms(3.35,3.5),tailRms:rms(4.2,4.3),frequencyHz:crossings(.35,.55),tempoOnsets:valid.map(v=>v.on),microphone:accompanimentQa.microphone()};
 if(metrics.initialSilence>1e-8||metrics.stopGapRms>1e-8||metrics.tailRms>1e-8||metrics.soundingRms<.01||metrics.restartRms<.01||Math.abs(metrics.frequencyHz-440)>10||metrics.activeAfterStop!==0)throw Error(JSON.stringify(metrics));
 const bytes=new Uint8Array(await shadowWav(buffer).arrayBuffer());return {metrics,wav:Array.from(bytes)};
 })()`,true);
 fs.writeFileSync(path.join(root,'docs/final-accompaniment-20261025/offline-output.json'),JSON.stringify(result.metrics,null,2));fs.writeFileSync(path.join(__dirname,'artifacts/offline-output.wav'),Buffer.from(result.wav));
 }catch(e){fs.writeFileSync(path.join(root,'docs/final-accompaniment-20261025/offline-error-v2.txt'),String(e));process.exitCode=1;}finally{win?.destroy();app.quit();}});
