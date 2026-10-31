import { useEffect, useState } from 'react';
import { warnings,formatLevel } from './comparison';
import type { Measurement } from './storage';
import { complete,comparisonIssues,pairSessions,readSessions,saveSession,sessionRows,strings,type TestSession } from './sessions';
const sampleDate=(value:string)=>Number.isFinite(Date.parse(value))?new Date(value).toLocaleString('zh-TW'):'未知';
export function SessionComparison({records,onPair}:{records:Measurement[];onPair:(a:string,b:string)=>void}) {
 const [error,setError]=useState('');
 const [sessions,setSessions]=useState<TestSession[]>(()=>{try{return readSessions(localStorage);}catch{return [];}});
 useEffect(()=>{try{setSessions(readSessions(localStorage));}catch(e){setError(String(e));}},[records]);
 const [draft,setDraft]=useState<TestSession|null>(null);
 const [selection,setSelection]=useState(()=>{try{const v=JSON.parse(localStorage.getItem('timbre.session-selection.v1')||'{}');return {a:typeof v?.a==='string'?v.a:'',b:typeof v?.b==='string'?v.b:''};}catch{return {a:'',b:''};}});
 const select=(slot:'a'|'b',id:string)=>{const next={...selection,[slot]:id};setSelection(next);try{localStorage.setItem('timbre.session-selection.v1',JSON.stringify(next));}catch{setError('選擇無法保存；測試紀錄不受影響。');}};
 const a=sessions.find(s=>s.id===selection.a),b=sessions.find(s=>s.id===selection.b);
 const newDraft=(source?:TestSession)=>setDraft({id:crypto.randomUUID(),created:new Date().toISOString(),label:source?`${source.label}（修訂）`:'',takes:{...source?.takes}});
 const save=()=>{if(!draft)return;try{saveSession(localStorage,{...draft,label:draft.label.trim()||new Date(draft.created).toLocaleString('zh-TW')});setSessions(readSessions(localStorage));setDraft(null);setError('');}catch(e){setError(String(e));}};
 const pairs=pairSessions(a,b,records);
 const conditionIssues=comparisonIssues(a,b,records);
 const full=conditionIssues.length===0&&complete(a,records)&&complete(b,records)&&a?.id!==b?.id&&pairs.every(p=>p.compatible);
 const center=(s:TestSession|undefined)=>{const values=sessionRows(s,records).map(r=>r?.metrics.rmsDbfs);return values.every(v=>typeof v==='number'&&Number.isFinite(v))?(values as number[]).reduce((x,y)=>x+y,0)/4:null;};
 const ca=center(a),cb=center(b);
 return <section aria-label="四弦測試與前後比較" className="tone-conditions">
 <h2>四弦測試：兩次完整錄製逐弦比較</h2>
 <p>先完成四弦採樣並保存，再明確建立一次測試。舊單筆均為未分組；不按日期猜測。組合紀錄不會重存或修改錄音。</p>
 <button disabled={!!draft} onClick={()=>newDraft()}>建立四弦測試／手動歸組</button>
 {draft&&<fieldset><legend>測試草稿 · {sessionRows(draft,records).filter(Boolean).length}/4 弦</legend>
 <label>測試名稱<input value={draft.label} onChange={e=>setDraft({...draft,label:e.target.value})}/></label>
 {strings.map(s=><label key={s}>{s} 弦（重錄後選新採樣）<select value={draft.takes[s]||''} onChange={e=>setDraft({...draft,takes:{...draft.takes,[s]:e.target.value||undefined}})}><option value="">尚未錄製</option>{records.filter(r=>r.string===s&&!r.reference).map(r=><option key={r.id} value={r.id}>{r.sessionLabel || '未命名批次'} · {r.filename} · {new Date(r.created).toLocaleString('zh-TW')} · {r.pitch} · {r.dynamic} · A4 {r.tuningHz??440}</option>)}</select></label>)}
 <p>重錄請先保存新的單弦採樣，再選入此草稿；原採樣保留。取消只丟棄分組草稿。</p>
 <button onClick={save}>保存{complete(draft,records)?'完整':'未完成'}測試</button><button onClick={()=>setDraft(null)}>取消分組</button></fieldset>}
 {(['a','b'] as const).map(slot=><label key={slot}>測試 {slot.toUpperCase()}<select value={selection[slot]} onChange={e=>select(slot,e.target.value)}><option value="">選擇一次四弦測試</option>{sessions.map(s=><option key={s.id} value={s.id}>{s.label} · {complete(s,records)?'完整':'不完整'}</option>)}</select></label>)}
 {a&&<><h3>單次測試 A：四弦相對電平</h3><p>不同空弦音高，僅觀察本次設定下的電平，不推斷音色優劣。缺弦不計整體平衡。</p><ul>{sessionRows(a,records).map((r,i)=><li key={strings[i]}>{strings[i]}：{r?`${formatLevel(r.metrics.rmsDbfs)} dBFS`:'缺資料'}</li>)}</ul><button disabled={!!draft} onClick={()=>newDraft(a)}>修訂 A／替換單弦（另存新版本）</button></>}
 {b&&<button disabled={!!draft} onClick={()=>newDraft(b)}>修訂 B／替換單弦（另存新版本）</button>}
 <h3>兩次測試前後比較</h3>{conditionIssues.map(issue=><p role="status" key={issue}>{issue}</p>)}
 {!full&&<p role="status">尚不能提供完整四弦總結：請選兩次不同、四弦齊全且各對音高與 A4 一致的測試。缺弦不可由其他弦替代。</p>}
 {pairs.map(p=><div key={p.string}><strong>{p.string} ↔ {p.string}</strong>{!p.a||!p.b?<p>缺少採樣，無法比較</p>:<><p>{p.a.pitch} / {p.b.pitch} · A4 {p.a.tuningHz??440}/{p.b.tuningHz??440} Hz · {p.compatible?'可檢視同弦':p.a.id===p.b.id?'沿用同一採樣，不是兩次錄製':'音高或標準音不同，不能直接比較'}</p>{warnings(p.a,p.b,'strings').map(w=><p key={w}>{w}</p>)}<p>採樣時間 A：{sampleDate(p.a.created)}；B：{sampleDate(p.b.created)}。換弦日期：{p.a.profile.changed||'未填'} / {p.b.profile.changed||'未填'}。</p><p>音型／奏法：{p.a.technique} / {p.b.technique}；力度：{p.a.dynamic} / {p.b.dynamic}；位置：{p.a.profile.distance||'未知'} / {p.b.profile.distance||'未知'}；輸入：{p.a.profile.microphone||'未知'} / {p.b.profile.microphone||'未知'}；增益：{p.a.profile.gain||'未知'} / {p.b.profile.gain||'未知'}</p><p>RMS：{formatLevel(p.a.metrics.rmsDbfs)} → {formatLevel(p.b.metrics.rmsDbfs)} dBFS；頻譜重心：{p.a.metrics.centroidHz.toFixed(0)} → {p.b.metrics.centroidHz.toFixed(0)} Hz。僅描述差異，不代表改善；每弦一次採樣沒有重測信心。音高／音量波動及 cents 未保存在此舊指標中，無資料。</p><button disabled={!p.compatible||a?.id===b?.id} onClick={()=>onPair(p.a!.id,p.b!.id)}>檢視 {p.string} 同弦頻譜與 A/B 試聽</button></>}</div>)}
 {full&&ca!==null&&cb!==null&&<><h3>四弦相對平衡變化</h3><p>各弦相對該次四弦平均 dBFS 的變化；非聲壓校準，也未消除運弓、房間和錄音條件影響。</p><ul>{pairs.map(p=><li key={p.string}>{p.string}：{((p.b!.metrics.rmsDbfs!-cb)-(p.a!.metrics.rmsDbfs!-ca)).toFixed(1)} dB</li>)}</ul></>}
 {error&&<p role="alert">{error}</p>}
 </section>;
}
