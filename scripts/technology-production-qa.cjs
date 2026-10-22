const {app,BrowserWindow}=require('electron');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{pathToFileURL}=require('node:url');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-production-qa-')));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,sandbox:true}});win.webContents.setAudioMuted(true);
 try{
  const assets=path.resolve('dist/renderer/assets'),names=fs.readdirSync(assets);
  const worker=pathToFileURL(path.join(assets,names.find(n=>n.startsWith('analysis.worker-')))).href;
  const capture=pathToFileURL(path.join(assets,names.find(n=>n.startsWith('pitch-capture.worklet-')))).href;
  await win.loadFile(path.resolve('dist/renderer/index.html'));
  const result=await win.webContents.executeJavaScript(`(async()=>{
    const result=await new Promise((resolve,reject)=>{
      const worker=new Worker(${JSON.stringify(worker)},{type:'module'}),samples=new Float32Array(16000);for(let i=0;i<samples.length;i++)samples[i]=.5*Math.sin(2*Math.PI*440*i/16000);
      const timer=setTimeout(()=>{worker.terminate();reject(Error('production worker timeout'));},10000);
      worker.onmessage=e=>{clearTimeout(timer);worker.terminate();if(e.data.error)reject(Error(e.data.error));else resolve(e.data.result);};worker.onerror=reject;
      worker.postMessage({kind:'analyze',samples,rate:16000,start:0,end:1,fundamental:440});
    });
    if(Math.abs(result.rmsDbfs+9.0309)>.01)throw Error('production worker RMS');
    const context=new AudioContext();await context.audioWorklet.addModule(${JSON.stringify(capture)});
    const osc=context.createOscillator(),capture=new AudioWorkletNode(context,'score-pitch-capture'),gain=context.createGain();gain.gain.value=0;
    osc.connect(capture).connect(gain).connect(context.destination);osc.start();await context.resume();
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('production capture timeout')),5000);capture.port.onmessage=e=>{if(e.data.frame.length===2048){clearTimeout(timer);resolve();}};});
    osc.stop();capture.port.close();await context.close();return {fileProtocol:location.protocol==='file:',workerRms:result.rmsDbfs,worklet:true,physicalMicrophoneUsed:false};
  })()`);
  console.log(JSON.stringify(result,null,2));app.exit(0);
 }catch(error){console.error(error);app.exit(1);}
});
