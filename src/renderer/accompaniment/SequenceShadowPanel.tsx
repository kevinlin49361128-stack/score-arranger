import { getPlaybackPrefs } from "../stores/playbackPrefsStore";
import { useTuningGuard } from "../stores/tuningGuard";
import { AccompanimentAudio } from "./audio";
import { ShadowOutput, renderShadowOutput, shadowWav } from "./shadowOutput";
import {useEffect,useRef,useState} from "react";
import type {CompiledAccompaniment} from "./score";
import {AccompanimentSession,type SessionSnapshot,type SessionAudio} from "./session";
import {SequenceShadowFollower} from "./sequenceShadow";
/** File verification is silent; offline preview is rendered only on explicit request. */
export function SequenceShadowPanel({score,bpm,disabled,onBusyChange,onPosition,onStopReady}:{score:CompiledAccompaniment;bpm:number;disabled:boolean;onBusyChange?:(busy:boolean)=>void;onPosition?:(snapshot:SessionSnapshot|null,busy:boolean)=>void;onStopReady?:(stop:()=>void)=>void}) {
 const [enabled,setEnabled]=useState(false),[file,setFile]=useState<File|null>(null),[offset,setOffset]=useState(0),[start,setStart]=useState(0);
 const [busy,setBusy]=useState(false),[snapshot,setSnapshot]=useState<SessionSnapshot|null>(null),[message,setMessage]=useState("");
 const [liveSound,setLiveSound]=useState(false);
 const outputTuning=useRef(440);
 useTuningGuard(()=>busy||rendering||!!player.current&&!player.current.paused);
 const liveAudio=useRef<AccompanimentAudio|null>(null);
 const [preview,setPreview]=useState<string|null>(null),[rendering,setRendering]=useState(false);
 const player=useRef<HTMLAudioElement|null>(null),previewUrl=useRef<string|null>(null),output=useRef<ShadowOutput|null>(null),outputDuration=useRef(0);
 const clearPreview=()=>{player.current?.pause();if(previewUrl.current)URL.revokeObjectURL(previewUrl.current);previewUrl.current=null;setPreview(null);};
 const epoch=useRef(0),timer=useRef<ReturnType<typeof setTimeout>|null>(null),session=useRef<AccompanimentSession|null>(null);
 const ledger=useRef(new Map<string,{on:number;off:number}>()),report=useRef<unknown>(null);
 const stopRef=useRef<()=>void>(()=>{});
 function stop(reason="已停止驗證") {player.current?.pause();epoch.current++;setRendering(false);if(timer.current)clearTimeout(timer.current);timer.current=null;session.current?.stop("shadow_user_stop");ledger.current.clear();session.current=null;const oldAudio=liveAudio.current;liveAudio.current=null;void oldAudio?.dispose().catch(()=>setMessage("音訊關閉失敗，請關閉驗證頁面"));setBusy(false);setMessage(reason);}
 stopRef.current=()=>stop();
 useEffect(()=>{onStopReady?.(()=>stopRef.current());},[onStopReady]);
 useEffect(()=>{onPosition?.(snapshot,busy);},[snapshot,busy,onPosition]);
 useEffect(()=>{onBusyChange?.(busy);},[busy,onBusyChange]);
 useEffect(()=>{const hide=()=>{if(document.hidden)stopRef.current();};document.addEventListener("visibilitychange",hide);return()=>{document.removeEventListener("visibilitychange",hide);stopRef.current();if(previewUrl.current)URL.revokeObjectURL(previewUrl.current);};},[]);
 useEffect(()=>{if(disabled)stopRef.current();},[disabled]);
 useEffect(()=>{stopRef.current();clearPreview();output.current=null;setStart(0);setEnabled(false);setLiveSound(false);report.current=null;setSnapshot(null);},[score]);
 async function begin(){
  if(!file||busy||disabled)return;outputTuning.current=getPlaybackPrefs().tuningHz;stop();clearPreview();output.current=null;const id=epoch.current;setBusy(true);report.current=null;setSnapshot(null);setMessage(liveSound?"正在本機解碼；尚未播放伴奏":"正在本機解碼；全程不發聲");
  try{
   if(liveSound){const audio=new AccompanimentAudio();liveAudio.current=audio;audio.setMuted(false);audio.onError=()=>{if(id===epoch.current)stop("伴奏音訊已安全停止");};await audio.open();if(id!==epoch.current)return;}
   if(!Number.isFinite(offset)||offset<0)throw Error("請輸入有效的錄音起點");
   const decoder=new OfflineAudioContext(1,1,48000);const decoded=await decoder.decodeAudioData(await file.arrayBuffer());
   if(id!==epoch.current)return;
   if(offset>=decoded.duration)throw Error("錄音起點超出檔案範圍");
   const pcm=decoded.getChannelData(0),first=Math.floor(offset*48000),started=performance.now()/1000,startTime=(liveAudio.current?.now??0)+.3;
   const follower=new SequenceShadowFollower(score.solo,bpm,start,startTime);let clock=liveAudio.current?.now??0,next=0,sequence=0,maxLag=0,maxCompute=0,scheduledEvents=0,cancelledEvents=0;
   // Read the clock after feature work too; a cached pre-FFT time can schedule in the past.
   const sessionNow=()=>liveAudio.current?.now??(performance.now()/1000-started);
   const captured=new ShadowOutput(sessionNow);output.current=captured;
   const shadow:SessionAudio={get now(){return sessionNow();},schedule(key,pitches,on,off,velocity,sustainVelocity){liveAudio.current?.schedule(key,pitches,on,off,velocity,sustainVelocity);captured.schedule(key,pitches,on,off,velocity,sustainVelocity);scheduledEvents++;ledger.current.set(key,{on,off});},cancel(key){liveAudio.current?.cancel(key);captured.cancel(key);cancelledEvents++;ledger.current.delete(key);},cancelAll(){liveAudio.current?.cancelAll();captured.cancelAll();cancelledEvents+=ledger.current.size;ledger.current.clear();},renewLease(deadline){liveAudio.current?.renewLease(deadline);}};
   const run=new AccompanimentSession(shadow,{score,bpm,startQuarter:start,startTime,adaptive:true,evidenceGatedStarts:true,reattackOnRecovery:true,shadowFollowerFactory:()=>follower});session.current=run;
   const finish=(reason:string)=>{const activeBeforeStop=ledger.current.size;stop(reason);report.current={tuningHz:outputTuning.current,timingSchema:"beam-entry-v2",timingWarning:"onset 為舊版欄位：代表候選進入時間，不是聲學起音；available 為因果確認時間。phaseReferenceAt 是頻譜窗中心的相位參照，不是弓起音；伴奏時間另見 outputTimeline。",reason,physicalMicrophone:false,silent:!liveSound,audioStartTime:startTime,sampleRate:48000,offset,startQuarter:start,frames:sequence,scheduledEvents,cancelledEvents,activeShadowEventsBeforeStop:activeBeforeStop,activeShadowEventsAfterStop:ledger.current.size,maxDispatchLagMs:maxLag*1000,maxComputeMs:maxCompute,events:follower.events,authorizationProposals:follower.proposals,outputTimeline:captured.voices,trace:run.trace};};
   const pump=()=>{
    if(id!==epoch.current)return;
    clock=liveAudio.current?.now??(performance.now()/1000-started);outputDuration.current=clock;
    while(next+4096<=pcm.length-first&&startTime+(next+4096)/48000<=clock){
     const available=startTime+(next+4096)/48000;maxLag=Math.max(maxLag,clock-available);
     if(clock-available>.15){finish("處理落後超過150毫秒，請重新開始");return;}
     const samples=pcm.slice(first+next,first+next+4096),begin=performance.now();
     run.feed({samples,sampleRate:48000,sequence:sequence++,firstSample:next,availableTime:available,centerTime:startTime+(next+2048)/48000,rms:Math.sqrt(samples.reduce((s,x)=>s+x*x,0)/4096),onset:false});
     maxCompute=Math.max(maxCompute,performance.now()-begin);next+=960;
    }
    const state=run.tick();setSnapshot(state);
    if(state.status==="ended"||state.status==="hold"){finish(`驗證停止：${state.reason}`);return;}
    if(next+4096>pcm.length-first){finish("錄音範圍結束；不代表全譜通過");return;}
    timer.current=setTimeout(pump,10);
   };
   setMessage(liveSound?"實驗檔案伴奏中；可隨時停止，不開麥克風":"多候選檔案驗證中；排程僅記錄，不發聲");pump();
  }catch(e){if(id===epoch.current)stop(e instanceof Error?e.message:String(e));}
 }
 async function renderPreview(){
  if(busy||rendering||!output.current)return;clearPreview();const id=epoch.current;setRendering(true);
  try{const buffer=await renderShadowOutput(output.current.voices,outputDuration.current,outputTuning.current);if(id!==epoch.current)return;const url=URL.createObjectURL(shadowWav(buffer));previewUrl.current=url;setPreview(url);setMessage("離線預聽已產生；只有按播放器的播放鍵才會出聲。");}
  catch(e){if(id===epoch.current)setMessage(e instanceof Error?e.message:String(e));}finally{if(id===epoch.current)setRendering(false);}
 }
 return <fieldset aria-label="多候選靜音檔案驗證"><legend>實驗：多候選檔案驗證（預設靜音）</legend>
  <label className="acc-check"><input type="checkbox" checked={enabled} disabled={busy||disabled} onChange={e=>{if(!e.target.checked){stop();clearPreview();}setEnabled(e.target.checked);}}/>啟用本次檔案驗證（預設關閉）</label>
  {enabled&&<><p>只讀取本機檔案左聲道，不開麥克風，預設驗證不播放音訊、不保存歷史。僅支援C3–C7單音無休止／延長記號；完整反覆須先核對播放路線。信心是候選差距，不是準確率。伴奏新音需等待定位與發聲資格確認，可能落後主奏；明顯提早的下一音會先保留候選，仍可能被接近預期時點的錯音誤觸。尚未確認的未來起音不預播。</p><p>此候選另提供不發聲的麥克風觀察：自然音的定位與起音尚未驗收。診斷中的候選進入時間不等於拉弓起音；既有麥克風模式使用不同跟譜器。</p>
   <label>驗證錄音<input aria-label="驗證錄音" type="file" accept="audio/*" disabled={busy||disabled} onChange={e=>{setFile(e.target.files?.[0]??null);stop();clearPreview();output.current=null;report.current=null;setSnapshot(null);setMessage("");}}/></label>
   <label>驗證錄音起點（秒）<input aria-label="驗證錄音起點" type="number" min={0} step={.01} value={offset} disabled={busy||disabled} onChange={e=>setOffset(Number(e.target.value))}/></label>
   <label>手動定位至譜音<select aria-label="驗證手動定位" value={start} disabled={busy||disabled} onChange={e=>setStart(Number(e.target.value))}>{score.solo.map(n=><option key={n.id} value={n.quarter}>小節 {n.measure} · 展開拍 {n.quarter}</option>)}</select></label>
   <label className="acc-check"><input aria-label="實驗檔案伴奏聲音" type="checkbox" checked={liveSound} disabled={busy||disabled} onChange={e=>setLiveSound(e.target.checked)}/>實驗：按開始後播放伴奏（預設關閉；自然準確率未驗收）</label>
   <button disabled={busy||disabled||!file} onClick={()=>void begin()}>{liveSound?"開始實驗檔案伴奏":"開始靜音驗證"}</button><button disabled={!busy} onClick={()=>stop()}>{liveSound?"停止實驗檔案伴奏":"停止靜音驗證"}</button>
   <button disabled={busy||!report.current} onClick={()=>{const url=URL.createObjectURL(new Blob([JSON.stringify(report.current,null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="靜音跟奏驗證.json";a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}}>匯出本次診斷</button>
   <button disabled={busy||rendering||disabled||!output.current?.voices.length} onClick={()=>void renderPreview()}>離線產生伴奏預聽（不自動播放）</button>
   {preview&&<><p>這是剛才排程的離線重現，不是即時有聲閉迴路。按播放才出聲。</p><audio aria-label="伴奏離線預聽" ref={player} controls preload="none" src={preview}><track kind="captions"/></audio></>}
   <p role="status">{message}</p>{snapshot&&<output aria-label="靜音驗證結果">{({countin:"預備",tracking:"跟隨中",coast:"等待證據",recovering:"等待重新定位",hold:"已暫停",ended:"已完成"})[snapshot.status]} · 拍 {snapshot.quarter.toFixed(2)} · 信心 {snapshot.confidence.toFixed(2)} · 幀 {snapshot.frames} · 影子排程 {snapshot.scheduled}</output>}
  </>}
 </fieldset>;
}
