const {app,BrowserWindow,session}=require('electron');const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.resolve(__dirname,'../..'),out=path.join(root,'docs/sequence-timing-20261025/live-ui-final.json');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-shadow-')));app.commandLine.appendSwitch('mute-audio');
let win;const results=[];const wait=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{try{
 session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));session.defaultSession.setPermissionCheckHandler(()=>false);
 session.defaultSession.webRequest.onBeforeRequest((d,cb)=>{const u=new URL(d.url);cb({cancel:!['127.0.0.1','localhost'].includes(u.hostname)&&!['blob:','data:','file:','devtools:'].includes(u.protocol)});});
 win=new BrowserWindow({show:false,webPreferences:{contextIsolation:true,backgroundThrottling:false}});win.webContents.setAudioMuted(true);const run=s=>win.webContents.executeJavaScript(s,true);
 await win.loadURL('http://127.0.0.1:5173/@fs/'+root+'/scripts/accompaniment-qa/index.html');for(let i=0;i<100&&!await run('Boolean(window.accompanimentQa)');i++)await wait(100);
 await wait(800);
 await run(`window.shadowHelpers={click(t){const b=[...document.querySelectorAll('button')].find(x=>x.textContent===t);if(!b||b.disabled)throw Error('button '+t);b.click();},set(label,value){const e=document.querySelector('[aria-label="'+label+'"]');Object.getOwnPropertyDescriptor(e.tagName==='SELECT'?HTMLSelectElement.prototype:HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('change',{bubbles:true}));e.dispatchEvent(new Event('input',{bubbles:true}));},async file(file){const e=document.querySelector('[aria-label="驗證錄音"]');const dt=new DataTransfer();dt.items.add(file);e.files=dt.files;e.dispatchEvent(new Event('change',{bubbles:true}));}};shadowHelpers.click('載入示範');`);await wait(300);

 await run(`document.querySelector('[aria-label="多候選靜音檔案驗證"] input').click()`);await wait(150);
 const defaultOff=await run(`document.querySelector('[aria-label="實驗檔案伴奏聲音"]').checked===false`);if(!defaultOff)throw Error('live default not off');
 await run(`(async()=>{await shadowHelpers.file(await accompanimentQa.makeWav(8));})()`);await wait(100);
 await run(`document.querySelector('[aria-label="實驗檔案伴奏聲音"]').click()`);await wait(100);await run(`shadowHelpers.click('開始實驗檔案伴奏')`);await wait(1600);await run(`shadowHelpers.click('停止實驗檔案伴奏')`);await wait(400);
 const stopped=await run(`({closed:accompanimentQa.contexts.every(c=>c.state==='closed'),calls:accompanimentQa.audioEvents.filter(e=>e.method==='schedule').length,mic:accompanimentQa.microphone().calls})`);if(!stopped.closed||!stopped.calls||stopped.mic)throw Error(JSON.stringify(stopped));results.push({case:'explicit-live-output-stop',pass:true,stopped});
 await run(`shadowHelpers.click('開始實驗檔案伴奏')`);await wait(9800);await run(`shadowHelpers.click('匯出本次診斷')`);await wait(150);
 const report=JSON.parse((await run(`accompanimentQa.downloads.filter(d=>d.name==='靜音跟奏驗證.json').at(-1)`)).text);
 if(report.timingSchema!=='beam-entry-v2'||report.events.some(e=>e.acousticOnset!==null||e.confirmedAt!==e.available||e.hypothesisEnteredAt!==e.onset))throw Error('timing diagnostic schema');
 const safety=await run(`({closed:accompanimentQa.contexts.every(c=>c.state==='closed'),calls:accompanimentQa.audioEvents.filter(e=>e.method==='schedule').length,mic:accompanimentQa.microphone().calls})`);
 if(report.frames<100||report.silent!==false||report.activeShadowEventsAfterStop!==0||!safety.closed||safety.mic)throw Error('live retry failed');results.push({case:'explicit-live-output-retry',pass:true,report,safety,windowMuted:win.webContents.isAudioMuted(),processMuteSwitch:app.commandLine.hasSwitch('mute-audio')});
 fs.writeFileSync(path.join(root,'docs/sequence-timing-20261025/output-panel.png'),(await win.webContents.capturePage()).toPNG());
 fs.writeFileSync(out,JSON.stringify({passed:true,results},null,2));
 }catch(e){fs.writeFileSync(out,JSON.stringify({passed:false,error:String(e),body:win?await win.webContents.executeJavaScript('document.body.innerText'):null,results},null,2));process.exitCode=1;}finally{win?.destroy();app.quit();}});
