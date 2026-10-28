import { TakeAB } from "./TakeAB";
import { useEffect, useState } from "react";
import { takeStore, type RehearsalTake } from "./takes";
function Track({blob,label}:{blob:Blob;label:string}) {
  const [url,setURL]=useState('');
  useEffect(()=>{const u=URL.createObjectURL(blob);setURL(u);return()=>URL.revokeObjectURL(u);},[blob]);
  return <div><span>{label}</span>
    {/* biome-ignore lint/a11y/useMediaCaption: User-owned instrumental recording; no speech transcription or invented captions. */}
    <audio aria-label={label} controls src={url}/><a href={url} download={`${label}.${blob.type.includes('ogg')?'ogg':'webm'}`}>匯出原始錄音</a></div>;
}
export function TakesPanel({draft}:{draft:RehearsalTake|null}) {
  const [takes,setTakes]=useState<RehearsalTake[]>([]),[error,setError]=useState('');
  const [a,setA]=useState(''),[b,setB]=useState(''),[note,setNote]=useState('');
  useEffect(()=>{let active=true;void takeStore('list').then(rows=>{if(active)setTakes(rows);}).catch(()=>{if(active)setError('錄音歷史讀取失敗。');});return()=>{active=false;};},[]);
  const selected=[takes.find(t=>t.id===a),takes.find(t=>t.id===b)];
  const comparable=selected[0]&&selected[1]&&selected[0].scoreXML===selected[1].scoreXML&&selected[0].startQuarter===selected[1].startQuarter&&selected[0].endQuarter===selected[1].endQuarter&&selected[0].settings===selected[1].settings;
  return <div className="acc-history"><h2>排練錄音版本 A／B</h2>
    <p className="acc-caption">你主動勾選並開始後才錄音。琴聲與內部伴奏分軌；需耳機避免琴聲軌含伴奏漏音。編碼器啟動差異未校準，不提供精確音準／節奏評分。停止後確認保存，原始錄音不正規化。</p>
    {draft&&<><label>本次小節筆記<input value={note} maxLength={1000} onChange={e=>setNote(e.target.value)}/></label><button onClick={()=>void takeStore('save',{...draft,note}).then(rows=>{setTakes(rows);setError('已保存錄音。');}).catch(()=>setError('錄音保存失敗；可能空間不足。'))}>確認保存錄音</button><Track blob={draft.microphone} label="待保存琴聲"/><Track blob={draft.accompaniment} label="待保存伴奏"/></>}
    {(['A','B'] as const).map((slot,i)=><label key={slot}>版本 {slot}<select value={i?b:a} onChange={e=>(i?setB:setA)(e.target.value)}><option value="">請選擇</option>{takes.map(t=><option key={t.id} value={t.id}>{t.title} · {new Date(t.createdAt).toLocaleString('zh-TW')} · {t.note}</option>)}</select></label>)}
    {selected.every(Boolean)&&!comparable&&<p role="alert">兩版本的樂譜或起訖不同，不能當作同段比較。</p>}
    {comparable&&selected[0]&&selected[1]&&<TakeAB a={selected[0].microphone} b={selected[1].microphone}/>}
    {selected.map((take,i)=>take&&<div key={`${i}:${take.id}`}><h3>版本 {i?'B':'A'}</h3><Track blob={take.microphone} label={`琴聲 ${i?'B':'A'}`}/><Track blob={take.accompaniment} label={`伴奏 ${i?'B':'A'}`}/></div>)}
    <p role="status">{error}</p>
  </div>;
}
