import { useMemo, useState } from "react";
import { unfoldManualRoute, originalDisplayIndex } from "./scoreRevision";
import { VisualNoteEditor } from "./VisualNoteEditor";
import { RevisionScore, annotatedXML } from "./RevisionScore";
import { compileAccompaniment } from "./score";

export function downloadPracticeFile(text: string, name: string, type = "application/json") {
  const url=URL.createObjectURL(new Blob([text],{type}));
  const a=document.createElement("a"); a.href=url; a.download=name; a.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}
/** Edits an explicit practice copy only; never writes the source file or engine IR. */
export function RevisionsPanel({ xml, solo, accompaniment, bpm, mainNotesOnly, apply, sourceMeasureIndex=0, relativeQuarter=0,cursorVisible=true }: {
  xml:string; solo:string; accompaniment:string; bpm:number; mainNotesOnly:boolean; apply:(xml:string)=>void;sourceMeasureIndex?:number;relativeQuarter?:number;cursorVisible?:boolean;
}) {
  const [visibleLayers,setVisibleLayers]=useState(["指法","弓法","排練字母","小節筆記"]);
  const [original] = useState(xml);
  const [showScore,setShowScore]=useState(false);
  const [draft,setDraft]=useState(xml), [versions,setVersions]=useState<string[]>([]);
  const [message,setMessage]=useState("");
  const [routeText,setRouteText]=useState("");
  const [layer,setLayer]=useState("指法"),[measure,setMeasure]=useState("1"),[text,setText]=useState("");
  const [notes,setNotes]=useState<Array<{part:string;measure:string;layer:string;text:string}>>([]);
  const preview=useMemo(()=>{try{return {xml:annotatedXML(draft,notes.filter(n=>visibleLayers.includes(n.layer)),visibleLayers),error:""};}catch(e){return {xml:"",error:String(e)};}},[draft,notes,visibleLayers]);
  const originalCursorIndex=useMemo(()=>originalDisplayIndex(xml,original,sourceMeasureIndex),[xml,original,sourceMeasureIndex]);
  function validate() {
    return compileAccompaniment(draft,solo,accompaniment,{bpm,...(mainNotesOnly?{gracePolicy:"notated-main-notes" as const}:{})});
  }
  return <details><summary>校對與室內樂註記（排練副本）</summary>
    <p className="acc-caption">此編輯器直接校對 MusicXML，適合熟悉格式者。支援音高、時值、延音線及單 voice／staff；一、二房依編譜器驗證。D.C.／D.S. 等複雜路線需明確填入下方演奏順序、展開副本並核對；不會自動猜測。變更不寫回原譜。套用前先檢查，最多保留本次 20 份復原副本。</p>
    <div className="acc-row">{["指法","弓法","排練字母","小節筆記"].map(name=><label key={name}><input type="checkbox" checked={visibleLayers.includes(name)} onChange={e=>setVisibleLayers(a=>e.target.checked?[...a,name]:a.filter(x=>x!==name))}/>{name}圖層</label>)}</div>
    <button onClick={()=>setShowScore(v=>!v)}>{showScore?'收起譜面對照':'顯示譜面對照'}</button>
    {showScore&&<div className="revision-score-grid"><RevisionScore cursorVisible={cursorVisible && originalCursorIndex !== undefined} sourceMeasureIndex={originalCursorIndex} relativeQuarter={relativeQuarter} xml={original} label="載入時原譜"/>{preview.xml?<RevisionScore cursorVisible={cursorVisible} sourceMeasureIndex={sourceMeasureIndex} relativeQuarter={relativeQuarter} xml={preview.xml} label="待套用副本與註記"/>:<p role="alert">{preview.error}</p>}</div>}
    <label>人工演奏路線<input aria-label="人工演奏路線" value={routeText} onChange={e=>setRouteText(e.target.value)} placeholder="例：1,2,3,1,2,4"/></label>
    <p className="acc-caption">輸入來源小節的順序位置（從1起算，含弱起小節），不是印刷小節號。適用人工核對的 D.C.／D.S.／Coda、巢狀或多房路線。展開將移除副本中的跳段指示，按順序複製所有聲部；請核對預覽後再套用。連線斷裂或時值錯誤仍會拒絕。</p>
    <button disabled={!routeText.trim()} onClick={()=>{try{setDraft(unfoldManualRoute(draft,routeText));setMessage(`已建立路線副本：${routeText}。原譜不變，尚未套用；請檢查全部聲部與連線。`);}catch(e){setMessage(String(e));}}}>建立路線預覽副本</button>
    <button onClick={()=>{setDraft(xml);setMessage('已取消尚未套用的修改。');}}>取消待套用修改</button>
    <VisualNoteEditor xml={draft} onChange={setDraft}/>
    <label>排練 MusicXML<textarea aria-label="排練 MusicXML" rows={8} value={draft} onChange={e=>setDraft(e.target.value)}/></label>
    <div className="acc-row"><button onClick={()=>{try{const s=validate();setMessage(`檢查通過：主奏 ${s.solo.length}、伴奏 ${s.accompaniment.length} 事件，${s.duration} 拍。${s.warnings.join(' ')}`);}catch(e){setMessage(String(e));}}}>檢查副本</button>
    <button onClick={()=>{try{validate();setVersions(v=>[...v,xml].slice(-20));apply(draft);setMessage("已套用排練副本，原檔不變。");}catch(e){setMessage(String(e));}}}>套用副本</button>
    <button disabled={!versions.length} onClick={()=>{const previous=versions.at(-1)!;apply(previous);setDraft(previous);setVersions(v=>v.slice(0,-1));}}>復原副本</button>
    <button onClick={()=>downloadPracticeFile(xml,"rehearsal-revision.musicxml","application/vnd.recordare.musicxml+xml")}>匯出修訂譜</button>
    <button onClick={()=>{const doc=new DOMParser().parseFromString(xml,"application/xml");for(const p of Array.from(doc.querySelectorAll("part, score-part"))) if(p.getAttribute("id")!==solo)p.remove();downloadPracticeFile(new XMLSerializer().serializeToString(doc),"solo-part.musicxml","application/vnd.recordare.musicxml+xml");}}>匯出主奏分譜</button></div>
    <p role="status">{message}</p>
    <label>註記層<select value={layer} onChange={e=>setLayer(e.target.value)}>{['指法','弓法','排練字母','小節筆記'].map(x=><option key={x}>{x}</option>)}</select></label>
    <label>譜面小節<input value={measure} onChange={e=>setMeasure(e.target.value)}/></label>
    <label>註記文字<input maxLength={500} value={text} onChange={e=>setText(e.target.value)}/></label>
    <button disabled={!text.trim()||!measure.trim()} onClick={()=>{setNotes(n=>[...n,{part:solo,measure,layer,text:text.trim()}]);setText('');}}>加入主奏註記</button>
    <ul>{notes.map((n,i)=><li key={i}>{n.measure} · {n.layer} · {n.text}<button onClick={()=>setNotes(a=>a.filter((_,j)=>j!==i))}>移除註記 {i+1}</button></li>)}</ul>
    <button disabled={!preview.xml} onClick={()=>downloadPracticeFile(preview.xml,"annotated-rehearsal.musicxml","application/vnd.recordare.musicxml+xml")}>匯出帶註記樂譜</button>
    <button onClick={()=>downloadPracticeFile(JSON.stringify({schema:1,xml,notes},null,2),'rehearsal-annotations.json')}>匯出分層註記與譜</button>
    <div className="acc-row"><button onClick={()=>{try{localStorage.setItem("score-arranger.accompaniment.annotations.v1",JSON.stringify({xml,notes}));setMessage("已保存本機註記副本。");}catch{setMessage("註記保存失敗。");}}}>保存註記</button><button onClick={()=>{try{
      const saved=JSON.parse(localStorage.getItem("score-arranger.accompaniment.annotations.v1")||"null");
      if(saved?.xml!==xml || (!Array.isArray(saved.notes)||saved.notes.length>1000||saved.notes.some((n:unknown)=>!n||typeof n!=="object"||["part","measure","layer","text"].some(k=>typeof (n as Record<string,unknown>)[k]!=="string"))))throw Error("沒有此版本樂譜的註記，請先載入相同排練副本。");
      setNotes(saved.notes);setMessage("已載入註記。");
    }catch(e){setMessage(String(e));}}}>載入註記</button></div>
    <p className="acc-caption">註記按聲部及譜面小節分層，請保存或匯出；可在譜面對照中查看，匯出帶註記譜不會覆蓋原檔。</p>
  </details>;
}
