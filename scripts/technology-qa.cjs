/* Isolated local integration QA: synthetic audio only, never physical microphone. */
const {app,BrowserWindow}=require('electron');
const fs=require('node:fs');const os=require('node:os');const path=require('node:path');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-technology-qa-')));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1200,height:850,webPreferences:{contextIsolation:true,sandbox:true}});
 win.webContents.setAudioMuted(true);
 try {
  await win.loadURL('http://127.0.0.1:5173/timbre/preview.html');
  const result=await win.webContents.executeJavaScript(`(async()=>{
    const wait=async fn=>{for(let i=0;i<150;i++){if(fn())return;await new Promise(r=>setTimeout(r,30));}throw Error('QA timeout');};
    const {analyzeBackground,suggestBackground}=await import('/timbre/backgroundAnalysis.ts');
    const rate=16000,samples=new Float32Array(rate*2);for(let i=0;i<samples.length;i++)samples[i]=.5*Math.sin(2*Math.PI*440*i/rate);
    const metrics=await analyzeBackground(samples,rate,0,2,440),suggestion=await suggestBackground(samples,rate);
    if(Math.abs(metrics.rmsDbfs+9.0309)>.01 || Math.abs(suggestion.hz-440)>2 || samples[1]===0)throw Error('Worker data/metrics');
    const {PitchMonitor}=await import('/utils/pitchMonitor.ts');
    const synth=new AudioContext(),osc=synth.createOscillator(),dest=synth.createMediaStreamDestination();osc.frequency.value=740;osc.connect(dest);osc.start();
    let microphoneCalls=0;Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{microphoneCalls++;return dest.stream;}});
    const monitor=new PitchMonitor(),received=[];monitor.onSample(s=>received.push(s));
    if(microphoneCalls!==0)throw Error('automatic microphone');
    await monitor.start();await wait(()=>received.some(s=>s.hz && Math.abs(s.hz-740)<5));await monitor.stop();
    if(microphoneCalls!==1 || !dest.stream.getTracks().every(t=>t.readyState==='ended'))throw Error('capture lifecycle');
    osc.stop();await synth.close();
    const lateContext=new AudioContext(),lateDestination=lateContext.createMediaStreamDestination();let allow;
    Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:()=>new Promise(resolve=>{allow=resolve;})});
    const late=new PitchMonitor(),pending=late.start();await late.stop();allow(lateDestination.stream);
    let cancelled=false;try{await pending;}catch{cancelled=true;}
    if(!cancelled || !lateDestination.stream.getTracks().every(t=>t.readyState==='ended'))throw Error('late permission cancellation');
    await lateContext.close();
    const restartContext=new AudioContext(),restartOsc=restartContext.createOscillator(),restartDest=restartContext.createMediaStreamDestination();restartOsc.frequency.value=660;restartOsc.connect(restartDest);restartOsc.start();
    const cloned=[];Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{const stream=restartDest.stream.clone();cloned.push(stream);return stream;}});
    const restarted=new PitchMonitor(),restartSamples=[];restarted.onSample(s=>restartSamples.push(s));
    await restarted.start();await wait(()=>restartSamples.some(s=>s.hz && Math.abs(s.hz-660)<5));
    const oldClose=restarted.stop();await restarted.start();await oldClose;restartSamples.length=0;
    await wait(()=>restartSamples.some(s=>s.hz && Math.abs(s.hz-660)<5));
    if(!cloned[0].getTracks().every(t=>t.readyState==='ended') || !cloned[1].getTracks().every(t=>t.readyState==='live'))throw Error('restart stream ownership');
    await restarted.stop();restartOsc.stop();restartDest.stream.getTracks().forEach(t=>t.stop());await restartContext.close();
    const {exportScoreTiming}=await import('/utils/pdfExport.ts');
    const xml='<?xml version="1.0"?><score-partwise version="4.0"><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>1</divisions><key><fifths>0</fifths></key><time><beats>2</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><note id="n1"><pitch><step>C</step><octave>5</octave></pitch><duration>1</duration><type>quarter</type></note><note id="n2"><pitch><step>D</step><octave>5</octave></pitch><duration>1</duration><type>quarter</type></note></measure></part></score-partwise>';
    const timing=await exportScoreTiming(xml);if(!timing.events.some(e=>e.on?.length))throw Error('timemap empty');
    const {default:React}=await import('/@fs/${process.cwd()}/node_modules/.vite/deps/react.js');
    const {default:ReactDOM}=await import('/@fs/${process.cwd()}/node_modules/.vite/deps/react-dom_client.js');
    const {useSessionStore}=await import('/stores/sessionStore.ts');
    const {MidiExportDialog}=await import('/components/MidiExportDialog.tsx');
    const exports=[];window.scoreArranger={exportFileDialog:async()=>'/tmp/qa.mid',engine:{midiExportOptionsVersion:1,exportTargetMidi:async(path,options)=>{exports.push({path,options});return {ok:true,data:{exported_to:path,size_bytes:102}};}}};
    useSessionStore.setState({sourcePath:'/tmp/qa-source.musicxml',targetMusicXML:null});
    const host=document.createElement('div');document.body.append(host);const root=ReactDOM.createRoot(host);root.render(React.createElement(MidiExportDialog,{onClose:()=>root.unmount()}));
    await wait(()=>host.querySelector('dialog[open]'));
    const checkboxes=host.querySelectorAll('input[type=checkbox]');checkboxes.forEach(c=>c.click());
    const button=[...host.querySelectorAll('button')].find(b=>b.textContent.includes('選擇位置'));button.click();
    await wait(()=>host.textContent.includes('MIDI 已匯出'));
    if(exports.length!==1 || !exports[0].options.expression || !exports[0].options.expand_repeats || exports[0].options.source_path!=='/tmp/qa-source.musicxml')throw Error('MIDI options');
    root.unmount();host.remove();
    return {workerRmsDbfs:metrics.rmsDbfs,suggestedHz:suggestion.hz,workletSamples:received.length,physicalMicrophoneUsed:false,latePermissionCancellation:true,rapidRestart:true,timingEvents:timing.events.length,midiOptions:exports[0].options};
  })()`);
  console.log(JSON.stringify(result,null,2));
  app.exit(0);
 }catch(error){console.error(error);app.exit(1);}
});
