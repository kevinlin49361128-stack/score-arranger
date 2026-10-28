import { useMemo, useState } from "react";
import { setNoteTechnique, swapNotePart } from "./scoreRevision";
interface Entry {part:string;index:number;measure:string;label:string}
export function VisualNoteEditor({xml,onChange}:{xml:string;onChange:(xml:string)=>void}) {
 const [selected,setSelected]=useState(0),[error,setError]=useState('');
 const [finger,setFinger]=useState(''),[bow,setBow]=useState(''),[target,setTarget]=useState('');
 const parts=useMemo(()=>Array.from(new DOMParser().parseFromString(xml,'application/xml').getElementsByTagName('part')).map(p=>p.getAttribute('id')??''),[xml]);
 function revision(action:()=>string){try{onChange(action());setError('已更新待套用副本，請預覽並檢查後套用；原譜不變。');}catch(e){setError(String(e));}}
 const entries=useMemo(()=>{
  const doc=new DOMParser().parseFromString(xml,'application/xml'),rows:Entry[]=[];
  for(const part of Array.from(doc.getElementsByTagName('part'))){
   Array.from(part.getElementsByTagName('note')).forEach((note,index)=>{
    const pitch=note.querySelector('pitch'),measure=note.parentElement?.getAttribute('number')??'';
    rows.push({part:part.getAttribute('id')??'',index,measure,label:`${part.getAttribute('id')} · 小節 ${measure} · 音符 ${index+1} · ${pitch?.textContent?.replace(/\s+/g,'')??'休止'}`});
   });
  }return rows.slice(0,4096);
 },[xml]);
 function edit(operation:(doc:Document,note:Element)=>void){
  try{
   const doc=new DOMParser().parseFromString(xml,'application/xml'),entry=entries[selected];
   if(!entry)throw Error('請先選擇音符。');
   const part=Array.from(doc.getElementsByTagName('part')).find(p=>p.getAttribute('id')===entry.part)!;
   const note=part.getElementsByTagName('note')[entry.index];operation(doc,note);
   onChange(new XMLSerializer().serializeToString(doc));setError('變更只在待套用副本；請查看譜面並檢查後套用。');
  }catch(e){setError(String(e));}
 }
 function transpose(delta:number){edit((doc,note)=>{
  const pitch=note.querySelector('pitch');if(!pitch)throw Error('休止符不能升降音高。');
  const step=pitch.querySelector('step')!,octave=pitch.querySelector('octave')!,alter=pitch.querySelector('alter');
  const semitones:Record<string,number>={C:0,D:2,E:4,F:5,G:7,A:9,B:11};
  const midi=12*(Number(octave.textContent)+1)+semitones[step.textContent??'']+Number(alter?.textContent??0)+delta;
  if(!Number.isInteger(midi)||midi<0||midi>127)throw Error('音高超出範圍。');
  const names=['C','C','D','D','E','F','F','G','G','A','A','B'];step.textContent=names[midi%12];octave.textContent=String(Math.floor(midi/12)-1);
  alter?.remove();if([1,3,6,8,10].includes(midi%12)){const a=doc.createElementNS(doc.documentElement.namespaceURI,'alter');a.textContent='1';pitch.insertBefore(a,octave);}
  note.querySelector('accidental')?.remove();
 });}
 return <div><label>校對音符<select aria-label="校對音符" value={selected} onChange={e=>setSelected(Number(e.target.value))}>{entries.map((n,i)=><option key={`${n.part}:${n.index}`} value={i}>{n.label}</option>)}</select></label>
  <div className="acc-row"><button onClick={()=>transpose(-1)}>降低半音</button><button onClick={()=>transpose(1)}>提高半音</button>
  {([-1,1] as const).map(direction=><button key={direction} onClick={()=>edit((_doc,note)=>{
    const d=note.querySelector('duration'),type=note.querySelector('type');if(!d||!type)throw Error('此音符缺少可編輯的時值或為裝飾音。');
    const types=['128th','64th','32nd','16th','eighth','quarter','half','whole','breve'];const next=types.indexOf(type.textContent??'')+direction;
    const duration=Number(d.textContent)*(direction===1?2:.5);if(next<0||next>=types.length||!Number.isInteger(duration)||duration<=0)throw Error('時值超出目前 divisions 可精確表示的範圍。');
    d.textContent=String(duration);type.textContent=types[next];
  })}>{direction===1?'時值加倍':'時值減半'}</button>)}
  </div>
  <div className="acc-row"><label>逐音指法<select aria-label="逐音指法" value={finger} onChange={e=>setFinger(e.target.value)}><option value="">無／清除</option>{['0','1','2','3','4'].map(v=><option key={v}>{v}</option>)}</select></label>
  <label>逐音弓法<select aria-label="逐音弓法" value={bow} onChange={e=>setBow(e.target.value)}><option value="">無／清除</option><option value="up-bow">上弓</option><option value="down-bow">下弓</option></select></label>
  <button onClick={()=>revision(()=>{const n=entries[selected];if(!n)throw Error('請選擇音符。');return setNoteTechnique(xml,n.part,n.index,finger,bow);})}>設定此音指法／弓法</button></div>
  <div className="acc-row"><label>互換目標聲部<select aria-label="互換目標聲部" value={target} onChange={e=>setTarget(e.target.value)}><option value="">請選擇</option>{parts.map(p=><option key={p}>{p}</option>)}</select></label><button disabled={!target} onClick={()=>revision(()=>{const n=entries[selected];if(!n)throw Error('請選擇音符。');return swapNotePart(xml,n.part,n.index,target);})}>互換同時值音符／休止</button></div>
  <p className="acc-caption">互換保留兩聲部的起音與時值；只支援同小節同拍點、單一 voice／staff，含連線或和弦時明確拒絕。指法與弓法寫入選定音符的 MusicXML technical，不改音高。</p>
  <p role="status">{error}</p><p className="acc-caption">時值修改可能造成小節長度不一致；檢查未通過前不會套用。連結線、聲部與跳段可在下方進階 XML 校對，未支援語法會被拒絕。</p>
 </div>;
}
