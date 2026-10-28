import { ResearchReference } from "./ResearchReference";
import { getPlaybackPrefs } from "../stores/playbackPrefsStore";
import { useTuningGuard } from "../stores/tuningGuard";
import { useEffect, useRef, useState } from "react";
import { analyzeBackground, suggestBackground } from "./backgroundAnalysis";
import { pitchHz } from "./analysis";
import type { Measurement } from "./storage";
import { referenceCatalog, referenceSource, referenceAttribution } from "./references";
export function ReferenceLibrary({onAdd,disabled}:{onAdd:(row:Measurement)=>void;disabled:boolean}){
 const [selected,setSelected]=useState<string>(referenceCatalog[0].id),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 const [file,setFile]=useState<File|null>(null),[pitch,setPitch]=useState("A4"),[source,setSource]=useState(""),[credit,setCredit]=useState(""),[license,setLicense]=useState("個人本機參考；未核實再散布授權");
 useTuningGuard(()=>busy);
 const controller=useRef<AbortController|null>(null),context=useRef<AudioContext|null>(null);
 useEffect(()=>()=>{controller.current?.abort();if(context.current?.state!=="closed")void context.current?.close();},[]);
 async function load(custom=false){
  if(busy||disabled)return;
  const entry=referenceCatalog.find(r=>r.id===selected)!;
  const task=new AbortController();controller.current=task;setBusy(true);setMessage("正在本機解碼與複核參考錄音…");
  let decoder:AudioContext|null=null;
  try{
   const tuningHz=custom?getPlaybackPrefs().tuningHz:440;
   const target=pitchHz(custom?pitch:entry.pitch,tuningHz);
   if(custom&&(!file||!source.trim()||!credit.trim()))throw Error("請選擇音檔並填入來源與演奏／錄音署名");
   const blob=custom?file!:await fetch(entry.url,{signal:task.signal}).then(r=>{if(!r.ok)throw Error("參考檔載入失敗");return r.blob();});
   if(!blob.size||blob.size>100*1024*1024)throw Error("請使用非空且小於 100 MB 的音訊");
   const bytes=await blob.arrayBuffer();
   const hash=[...new Uint8Array(await crypto.subtle.digest("SHA-256",bytes))].map(b=>b.toString(16).padStart(2,"0")).join("");
   if(!custom&&hash!==entry.sha256)throw Error("參考檔完整性不符，未加入比較");
   if(task.signal.aborted)return;
   decoder=new AudioContext();context.current=decoder;
   const buffer=await decoder.decodeAudioData(bytes);
   if(buffer.duration<1||buffer.duration>180)throw Error("參考檔請使用 1 至 180 秒、含單音長音的錄音");
   const samples=buffer.getChannelData(0).slice();
   const segment=await suggestBackground(samples,buffer.sampleRate,task.signal);
   if(Math.abs(1200*Math.log2(segment.hz/target))>80)throw Error("可用區段音高與標記不符；請核對音高或改用單音檔");
   const metrics=await analyzeBackground(samples,buffer.sampleRate,segment.start,segment.end,target,task.signal);
   if(task.signal.aborted)return;
   onAdd({tuningHz,id:custom?`reference-${hash}-${pitch}-${tuningHz}`:entry.id,created:new Date().toISOString(),profile:{instrument:custom?"使用者提供的外部參考":"VSCO 2 獨奏小提琴（非名琴；型號未提供）",strings:"未提供",changed:"",bow:"",microphone:"",distance:"",gain:"",room:""},string:"未標記",pitch:custom?pitch:entry.pitch,dynamic:custom?"未標記":"p（來源標記）",technique:custom?"未標記":"Arco Vib（來源標記）",notes:"外部錄音，不能與本機直接比較琴的響度／品質",sessionLabel:"外部參考",filename:custom?file!.name:`${entry.id}.wav`,original:blob,metrics,reference:{kind:custom?"user":"sample",source:custom?source:referenceSource,license:custom?license:"CC0-1.0",attribution:custom?credit:referenceAttribution,sha256:hash}});
   setMessage("已設為比較 B，可使用下方原音量／RMS 匹配試聽；未寫入你的測量歷史。");
  }catch(error){if(!task.signal.aborted)setMessage(`未加入：${String(error)}`);}
  finally{if(decoder&&decoder.state!=="closed")await decoder.close();if(context.current===decoder)context.current=null;if(controller.current===task){controller.current=null;setBusy(false);}}
 }
 return <details className="tone-reference"><summary>參考音色庫 · 開放樣本／名琴研究來源</summary>
  {disabled&&<p>錄音或收音期間暫停載入參考，請先關閉麥克風。</p>}
  <p>內建為真實小提琴取樣錄音，不是名琴或品質標準。錄音可能經製作處理，原始增益未知；跨設備僅供聽感與頻譜觀察。</p>
  <label>離線參考 <select aria-label="離線參考" disabled={busy} value={selected} onChange={e=>setSelected(e.target.value)}>{referenceCatalog.map(r=><option key={r.id} value={r.id}>VSCO 2 · {r.pitch} · p · 運弓揉弦 · CC0</option>)}</select></label>
  <button disabled={busy||disabled} onClick={()=>void load()}>載入參考並設為 B</button>
  <p className="tone-caption">{referenceAttribution}。琴型、實際弦別、弓、距離與增益未提供。<a href={referenceSource} target="_blank" rel="noreferrer">原始來源與授權</a></p>
  <details><summary>匯入自己的合法參考檔（只在本機）</summary><div className="tone-form-grid">
   <label>參考音檔<input type="file" accept="audio/*" disabled={busy} onChange={e=>setFile(e.target.files?.[0]??null)}/></label>
   <label>音高<input value={pitch} disabled={busy} onChange={e=>setPitch(e.target.value)}/></label>
   <label>來源 URL／取得方式<input value={source} disabled={busy} onChange={e=>setSource(e.target.value)}/></label>
   <label>演奏／錄音署名<input value={credit} disabled={busy} onChange={e=>setCredit(e.target.value)}/></label>
   <label>授權註記<input value={license} disabled={busy} onChange={e=>setLicense(e.target.value)}/></label>
  </div><button disabled={busy||disabled||!file} onClick={()=>void load(true)}>分析本機參考並設為 B</button><p>只保存本次工作區記憶體中的參考，不上傳、不自動散布；需包含至少一秒可辨識單音。</p></details>
  {busy&&<button onClick={()=>{controller.current?.abort();setMessage("已取消參考載入");}}>取消參考載入</button>}<p role="status">{message}</p>
  <ResearchReference/><h3>其他名琴研究：尚未提供音檔</h3><p>Stradivari 比較研究有聲音附件，但目前附件來源無法取得、個別音檔授權尚未核實。此項不能試聽，不以 VSCO 樣本冒充名琴。<a href="https://doi.org/10.1121/10.0009320" target="_blank" rel="noreferrer">研究來源</a></p>
  <p>Good-sounds 為另一研究候選，CC BY-NC 4.0，非名琴；本版未隨程式打包。<a href="https://www.upf.edu/web/mtg/good-sounds" target="_blank" rel="noreferrer">來源與限制</a></p>
 </details>;
}
