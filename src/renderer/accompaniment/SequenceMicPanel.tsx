import {experimentalStatus} from './experimentalPosition';
import { useTuningGuard } from "../stores/tuningGuard";
import {useEffect,useRef,useState} from 'react';
import {AccompanimentAudio} from './audio';
import {SequenceCaptureAdapter} from './sequenceCapture';
import {SequenceShadowFollower} from './sequenceShadow';
import {AccompanimentSession,type SessionSnapshot} from './session';
import type {CompiledAccompaniment} from './score';
/** Explicit opt-in observation only. No recording, persistence or synthesizer output. */
export function SequenceMicPanel({score,bpm,disabled,onBusyChange,onPosition,onStopReady}:{score:CompiledAccompaniment;bpm:number;disabled:boolean;onBusyChange:(busy:boolean)=>void;onPosition?:(snapshot:SessionSnapshot|null,busy:boolean)=>void;onStopReady?:(stop:()=>void)=>void}){
 const [enabled,setEnabled]=useState(false),[busy,setBusy]=useState(false),[start,setStart]=useState(0),[message,setMessage]=useState(''),[snapshot,setSnapshot]=useState<SessionSnapshot|null>(null);
 useTuningGuard(()=>busy);
 const generation=useRef(0),audio=useRef<AccompanimentAudio|null>(null),run=useRef<AccompanimentSession|null>(null),timer=useRef<ReturnType<typeof setInterval>|null>(null),stopRef=useRef<()=>void>(()=>{});
 function stop(reason='已停止觀察；沒有保存錄音'){
  generation.current++;if(timer.current)clearInterval(timer.current);timer.current=null;run.current?.stop();run.current=null;
  const old=audio.current;audio.current=null;void old?.dispose().catch(()=>setMessage('音訊關閉失敗，請關閉工作區'));setBusy(false);setMessage(reason);
 }
 stopRef.current=()=>stop();
 useEffect(()=>{onStopReady?.(()=>stopRef.current());},[onStopReady]);
 useEffect(()=>{onPosition?.(snapshot,busy);},[snapshot,busy,onPosition]);
 useEffect(()=>{onBusyChange(busy);},[busy,onBusyChange]);
 useEffect(()=>{if(disabled)stopRef.current();},[disabled]);
 useEffect(()=>{stopRef.current();setEnabled(false);setStart(0);setSnapshot(null);},[score]);
 useEffect(()=>{const hide=()=>{if(document.hidden)stopRef.current();};document.addEventListener('visibilitychange',hide);return()=>{document.removeEventListener('visibilitychange',hide);stopRef.current();onBusyChange(false);};},[onBusyChange]);
 async function begin(){
  if(!enabled||busy||disabled)return;stop();const id=generation.current;setBusy(true);setSnapshot(null);setMessage('準備收音；等待裝置授權，不錄製、不發聲');
  const a=new AccompanimentAudio(()=>new AudioContext({sampleRate:48000,latencyHint:'interactive'}));audio.current=a;a.setMuted(true);
  a.onError=e=>{if(id===generation.current)stop(e.message);};
  try{
   if(!Number.isFinite(bpm)||bpm<30||bpm>240)throw Error("請設定30–240之間的有效速度");
   // Validate score before requesting microphone access.
   new SequenceShadowFollower(score.solo,bpm,start,0);
   await a.open();if(id!==generation.current)return;
   if(a.sampleRate!==48000)throw Error('此實驗僅支援48kHz音訊時鐘；未啟動麥克風');
   let adapter:SequenceCaptureAdapter|null=null;
   await a.startMic(frame=>{
    if(id!==generation.current||!adapter)return;
    try{for(const f of adapter.push(frame))run.current?.feed(f);}catch(e){stop(e instanceof Error?e.message:'收音資料中斷');}
   });
   if(id!==generation.current)return;
   adapter=new SequenceCaptureAdapter(a.now+.5);
   const follower=new SequenceShadowFollower(score.solo,bpm,start,adapter.startTime);
   // Schedule only an in-memory shadow ledger, never AccompanimentAudio.schedule.
   const ledger=new Set<string>();
   run.current=new AccompanimentSession({get now(){return a.now;},schedule(key){ledger.add(key);},cancel(key){ledger.delete(key);},cancelAll(){ledger.clear();}},
    {score,bpm,startQuarter:start,startTime:adapter.startTime,adaptive:true,evidenceGatedStarts:true,reattackOnRecovery:true,shadowFollowerFactory:()=>follower});
   setMessage('收音觀察中；預備半秒後從指定音開始。定位未驗收，不播放伴奏、不保存音訊。');
   timer.current=setInterval(()=>{if(id!==generation.current)return;const state=run.current?.tick();if(state){setSnapshot(state);if(state.status==='hold'||state.status==='ended')stop('觀察已停止，請核對位置後重新開始');}},10);
  }catch(e){if(id===generation.current)stop(e instanceof Error?e.message:'無法啟動觀察');}
 }
 return <fieldset aria-label="多候選麥克風觀察"><legend>實驗：現場定位觀察（不發聲、不錄製）</legend>
  <label><input aria-label="啟用麥克風觀察" type="checkbox" checked={enabled} disabled={busy||disabled} onChange={e=>setEnabled(e.target.checked)}/>啟用本次觀察（預設關閉）</label>
  {enabled&&<><p>僅單音、C3–C7，無休止與延長記號；指定起點及接近的速度。自然定位仍未驗收，這不是已驗收的現場伴奏。按開始才請求麥克風；不錄製、不保存、不播放。</p>
   <label>開始音<select aria-label="觀察開始音" value={start} disabled={busy||disabled} onChange={e=>setStart(Number(e.target.value))}>{score.solo.map(n=><option key={n.id} value={n.quarter}>小節{n.measure} · 拍{n.quarter}</option>)}</select></label>
   <button disabled={busy||disabled} onClick={()=>void begin()}>開始麥克風觀察</button><button disabled={!busy} onClick={()=>stop()}>停止麥克風觀察</button>
   <p role="status">{message}</p>{snapshot&&<output aria-label="麥克風觀察結果">拍 {snapshot.quarter.toFixed(2)} · 信心 {snapshot.confidence.toFixed(2)} · 幀 {snapshot.frames} · {experimentalStatus({source:'mic',snapshot,busy})}</output>}
  </>}
 </fieldset>;
}
