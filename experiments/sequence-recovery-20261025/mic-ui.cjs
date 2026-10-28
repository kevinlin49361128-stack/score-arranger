const {app,BrowserWindow,session}=require('electron'),fs=require('fs'),path=require('path'),os=require('os');
const root=path.resolve(__dirname,'../..'),out=path.join(root,'docs/sequence-recovery-20261025/mic-ui.json');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-mock-mic-')));app.commandLine.appendSwitch('mute-audio');let win;const results=[],wait=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{try{
 session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.defaultSession.setPermissionCheckHandler(()=>false);
 win=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false}});win.webContents.setAudioMuted(true);
 const run=s=>win.webContents.executeJavaScript(s,true);await win.loadURL('http://127.0.0.1:5173/@fs/'+root+'/scripts/accompaniment-qa/index.html');await wait(1000);
 await run(`window.clickText=t=>{const e=[...document.querySelectorAll('button')].find(e=>e.textContent===t);if(!e||e.disabled)throw Error('button '+t);e.click();};clickText('載入示範');`);await wait(300);
 const initial=await run(`({checked:document.querySelector('[aria-label="啟用麥克風觀察"]').checked,calls:accompanimentQa.microphone().calls})`);if(initial.checked||initial.calls)throw Error('not default off');
 await run(`window.fake={calls:0,stops:0,mode:'stream',streams:[],sources:[],pending:null};Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
 fake.calls++;if(fake.mode==='deny')throw new DOMException('mock refusal','NotAllowedError');
 const c=new AudioContext({sampleRate:48000});await c.resume();const destination=c.createMediaStreamDestination(),source=c.createBufferSource();source.buffer=await c.decodeAudioData(await (await accompanimentQa.makeWav(8)).arrayBuffer());source.connect(destination);source.start(c.currentTime+.55);
 const track=destination.stream.getAudioTracks()[0],original=track.stop.bind(track);track.stop=()=>{fake.stops++;original();source.disconnect();void c.close();};fake.streams.push(destination.stream);fake.sources.push(c);
 if(fake.mode==='pending')return await new Promise(resolve=>{fake.pending=()=>resolve(destination.stream);});return destination.stream;
 }});document.querySelector('[aria-label="啟用麥克風觀察"]').click();`);await wait(100);
 await run(`clickText('開始麥克風觀察')`);await wait(2700);
 const active=await run(`({text:document.querySelector('[aria-label="麥克風觀察結果"]')?.textContent,frames:accompanimentQa.deliveredFrames.length,body:document.querySelector('[aria-label="多候選麥克風觀察"]').innerText,synth:accompanimentQa.audioEvents.filter(e=>e.method==='schedule').length})`);
 if(active.frames<50||!active.text||active.synth)throw Error(JSON.stringify(active));
 await run(`clickText('停止麥克風觀察')`);await wait(200);results.push({case:'fake-stream-real-worklet-follower-stop',pass:true,active});
 await run(`clickText('開始麥克風觀察')`);await wait(1800);await run(`clickText('停止麥克風觀察')`);await wait(200);results.push({case:'retry-new-epoch',pass:true});
 await run(`fake.mode='pending';clickText('開始麥克風觀察')`);await wait(300);await run(`clickText('停止麥克風觀察');fake.pending()`);await wait(300);
 const stopped=await run(`({calls:fake.calls,stops:fake.stops,ended:fake.streams.every(s=>s.getTracks().every(t=>t.readyState==='ended')),closed:accompanimentQa.contexts.every(c=>c.state==='closed'),synth:accompanimentQa.audioEvents.filter(e=>e.method==='schedule').length,originalMicCalls:accompanimentQa.microphone().calls})`);if(!stopped.ended||!stopped.closed||stopped.synth||stopped.originalMicCalls)throw Error(JSON.stringify(stopped));results.push({case:'cancel-pending-permission-stops-late-fake-stream',pass:true,stopped});
 await run(`fake.mode='deny';clickText('開始麥克風觀察')`);await wait(300);const denied=await run(`document.querySelector('[aria-label="多候選麥克風觀察"]').innerText`);if(!denied.includes('被拒絕'))throw Error(denied);results.push({case:'mock-denial-no-fallback',pass:true});
 fs.writeFileSync(out,JSON.stringify({passed:true,physicalMicrophone:false,hardwareOutput:false,results},null,2));
 }catch(e){fs.writeFileSync(out,JSON.stringify({passed:false,error:String(e),results,body:win?await win.webContents.executeJavaScript('document.body.innerText'):null},null,2));process.exitCode=1;}finally{win?.destroy();app.quit();}});
