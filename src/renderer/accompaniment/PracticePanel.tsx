import { useState } from "react";
import { practiceMidi } from "./practiceExport";
import type { CompiledAccompaniment } from "./score";
import { measureStarts, type PracticeSettings } from "./practice";
export function PracticePanel({ score, value, onChange, start, onStart }: {
  score: CompiledAccompaniment; value: PracticeSettings; onChange: (value: PracticeSettings) => void;
  start: number; onStart: (quarter: number) => void;
}) {
  const [exportError,setExportError]=useState("");
  const measures = measureStarts(score);
  const patch = (change: Partial<PracticeSettings>) => onChange({ ...value, ...change });
  return <><legend>分段與預設速度</legend>
    <label>起始小節<select aria-label="起始小節" value={start} onChange={e => onStart(Number(e.target.value))}>
      <option value={start}>目前拍點 {start}</option>{measures.map(m => <option key={m.quarter} value={m.quarter}>{m.label}</option>)}
    </select></label>
    <label>結束邊界（不含）<select aria-label="結束邊界" value={value.end || score.duration} onChange={e => patch({ end: Number(e.target.value) })}>
      {measures.filter(m => m.quarter > start).map(m => <option key={m.quarter} value={m.quarter}>{m.label} 之前</option>)}<option value={score.duration}>樂譜結尾</option>
    </select></label>
    <div className="acc-pair">{([['rounds','輪數',1,20],['rest','輪間休息（秒）',0,60],['increment','每輪增加 BPM',0,30]] as const).map(([key,label,min,max]) => <label key={key}>{label}<input aria-label={label} type="number" min={min} max={max} value={value[key]} onChange={e => patch({ [key]: Number(e.target.value) })}/></label>)}</div>
    {([['soloLevel','主奏示範音量'],['accompanimentLevel','伴奏音量']] as const).map(([key,label]) => <label key={key}>{label} {Math.round(value[key]*100)}%<input aria-label={label} type="range" min={0} max={1} step={0.05} value={value[key]} onChange={e => patch({[key]:Number(e.target.value)})}/></label>)}
    <p className="acc-caption">0% 為靜音。跟奏請保持主奏示範靜音並使用耳機。循環與速度圖僅供固定速度模式；預備拍每輪重算。</p>
    <div className="acc-row">{(['solo','accompaniment','both'] as const).map((role,i)=><button key={role} onClick={()=>{try{
      const bytes=practiceMidi(score,start,{...value,end:value.end||score.duration},score.bpm,role);
      const url=URL.createObjectURL(new Blob([new Uint8Array(bytes)],{type:"audio/midi"}));const a=document.createElement('a');a.href=url;a.download=`practice-${role}.mid`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);setExportError('');
    }catch(e){setExportError(String(e));}}}>匯出{['主奏','伴奏','雙聲部'][i]}段落 MIDI</button>)}</div>
    <p className="acc-caption">段落 MIDI 只匯出所選範圍一次，含預設速度與停頓的時間結果；保留譜面力度，不含混音音量、輪間休息或裝飾音。</p><p role="status">{exportError}</p>
    <details><summary>預設速度圖（非即時跟隨）</summary>
      <label className="acc-check"><input type="checkbox" checked={!!value.timedFermatas} onChange={e=>patch({timedFermatas:e.target.checked})}/>以速度圖決定延長記號時值，不等待手動恢復</label>
      <p className="acc-caption">拍點使用展開後四分音符；勾選漸變會線性變速至下一點。停頓在該拍起音前；延長音請在其範圍降低速度，再設回原速。</p>
      {value.tempo.map((p,i) => <div key={i} className="acc-row">
        {(['quarter','bpm','pause'] as const).map((key,j) => <label key={key}>{['拍點','BPM','停頓秒'][j]}<input type="number" aria-label={`速度點 ${i+1} ${key}`} value={p[key]} step={key==='bpm'?1:0.25} onChange={e => patch({tempo:value.tempo.map((q,k)=> k===i?{...q,[key]:Number(e.target.value)}:q)})}/></label>)}
        <label><input type="checkbox" checked={p.ramp} onChange={e=>patch({tempo:value.tempo.map((q,k)=>k===i?{...q,ramp:e.target.checked}:q)})}/>漸變</label>
        <button onClick={()=>patch({tempo:value.tempo.filter((_,k)=>k!==i)})}>移除速度點 {i+1}</button>
      </div>)}
      <svg viewBox="0 0 300 90" role="img" aria-label="預設速度圖"><path d="M 10 5 V 75 H 295" stroke="currentColor" fill="none"/>
        {value.tempo.filter(p=>Number.isFinite(p.quarter)&&Number.isFinite(p.bpm)).map((p,i)=> <circle key={i} cx={10+Math.max(0,Math.min(1,p.quarter/score.duration))*280} cy={75-Math.max(0,Math.min(1,(p.bpm-30)/210))*65} r="4" fill="#f0bd55"><title>{p.quarter} 拍 · {p.bpm} BPM · 停頓 {p.pause} 秒</title></circle>)}
      </svg>
      <button onClick={()=>patch({tempo:[...value.tempo,{quarter:start,bpm:score.bpm,ramp:false,pause:0}]})}>新增速度點</button>
    </details>
  </>;
}
