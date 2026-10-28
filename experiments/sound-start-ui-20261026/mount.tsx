import React from 'react';
import {createRoot} from 'react-dom/client';
import {AccompanimentWorkspace} from '../../src/renderer/accompaniment/AccompanimentWorkspace';
import {AccompanimentAudio,type AudioFrame} from '../../src/renderer/accompaniment/audio';
import {getPlaybackPrefs} from '../../src/renderer/stores/playbackPrefsStore';
let kind='silence',toneAt=Infinity,live:FakeAudio|null=null;
class FakeAudio extends AccompanimentAudio {
  private handle:ReturnType<typeof setInterval>|null=null;
  override get now(){return performance.now()/1000;}
  override get sampleRate(){return 48000;}
  override async open(){}
  override setMuted(){}
  override schedule(){}
  override cancel(){}
  override cancelAll(){}
  override renewLease(){}
  override async startMic(feed:(f:AudioFrame)=>void){
    if(kind==='denied')throw Error('模擬：收音權限拒絕（未請求實體裝置）');
    live=this;let sequence=0;
    this.handle=setInterval(()=>{
      const firstSample=Math.floor((this.now-2048/48000)*48000),a4=getPlaybackPrefs().tuningHz;
      const samples=Float32Array.from({length:2048},(_,i)=>{const t=(firstSample+i)/48000;return t<toneAt?0:.15*Math.sin(2*Math.PI*a4*2**(5/12)*t);});
      feed({samples,sampleRate:48000,firstSample,sequence:sequence++,availableTime:(firstSample+2048)/48000,centerTime:(firstSample+1024)/48000,rms:Math.sqrt(samples.reduce((s,v)=>s+v*v,0)/2048),onset:false});
    },20);
  }
  override stopInput(){if(this.handle)clearInterval(this.handle);this.handle=null;if(live===this)live=null;}
  override async dispose(){this.stopInput();}
}
function Harness(){const [shown,setShown]=React.useState(true);return <><aside style={{padding:12,background:'#fff',color:'#111'}}>隔離 UI 測試：所有收音／輸出均為假資料，無裝置 API。<button onClick={()=>{kind='silence';toneAt=Infinity;}}>模擬安靜</button><button onClick={()=>{kind='tone';toneAt=performance.now()/1000;}}>送入 D5</button><button onClick={()=>{kind='denied';}}>下次模擬拒絕</button><button onClick={()=>live?.onError?.(Error('模擬裝置中斷'))}>模擬裝置中斷</button><button onClick={()=>setShown(v=>!v)}>切換工作區</button></aside>{shown&&<AccompanimentWorkspace active onReturnToScore={()=>setShown(false)} createAudio={()=>new FakeAudio()}/>}</>}
createRoot(document.getElementById('root')!).render(<Harness/>);
