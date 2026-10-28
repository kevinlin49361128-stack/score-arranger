const {app,BrowserWindow,session}=require('electron'),fs=require('fs'),os=require('os'),path=require('path');
app.setPath('userData',fs.mkdtempSync(path.join(os.tmpdir(),'score-sound-start-ui-')));app.commandLine.appendSwitch('mute-audio');
app.whenReady().then(()=>{session.defaultSession.setPermissionRequestHandler((_w,_p,cb)=>cb(false));const w=new BrowserWindow({width:1300,height:900,title:'音樂 App 起奏 UI 隔離測試'});w.webContents.setAudioMuted(true);w.loadURL('http://localhost:5173/@fs/Users/kevinlin/樂譜改編/experiments/sound-start-ui-20261026/index.html');});
app.on('window-all-closed',()=>app.quit());
