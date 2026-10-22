/* Real built preload + IPC + Python; native save dialog is stubbed to a QA folder. */
const electron=require('electron'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'score-midi-ipc-'));
electron.app.setPath('userData',path.join(directory,'profile'));
electron.dialog.showSaveDialog=async()=>({canceled:false,filePath:path.join(directory,'original.mid')});
let tested=false;
electron.app.on('browser-window-created',(_event,win)=>{
 win.hide();win.webContents.setAudioMuted(true);
 win.webContents.once('did-finish-load',async()=>{
  if(tested)return;tested=true;
  try{
   const result=await win.webContents.executeJavaScript(`(async()=>{
     const api=window.scoreArranger;
     if(api.engine.midiExportOptionsVersion!==1)throw Error('old preload');
     const file=await api.exportFileDialog('midi');
     const response=await api.engine.exportTargetMidi(file,{source_path:'corpus:bach/bwv66.6',expression:true,expand_repeats:true});
     if(!response.ok)throw Error(response.error);return response.data;
   })()`);
   const bytes=fs.readFileSync(path.join(directory,'original.mid'));
   if(bytes.subarray(0,4).toString()!=='MThd')throw Error('not MIDI');
   console.log('REAL_IPC_QA '+JSON.stringify({...result,header:'MThd',isolatedProfile:true}));
   electron.app.quit();
  }catch(error){console.error(error);electron.app.exit(1);}
 });
});
require(path.resolve('dist/main/main/index.js'));
