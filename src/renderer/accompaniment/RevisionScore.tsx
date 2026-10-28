import {bindCursorPages} from '../utils/cursorPages';
import {seekNotationCursor} from '../utils/scoreCursor';
import { useEffect, useRef, useState } from "react";
import { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
export interface ScoreAnnotation {part:string;measure:string;layer:string;text:string}
/** Render annotations into a disposable XML copy, never into the source. */
export function annotatedXML(xml:string,notes:ScoreAnnotation[],visibleLayers?:string[]):string {
 const doc=new DOMParser().parseFromString(xml,"application/xml");
 if(visibleLayers){for(const tag of ['fingering','up-bow','down-bow'])if(!visibleLayers.includes(tag==='fingering'?'指法':'弓法'))for(const element of Array.from(doc.getElementsByTagName(tag)))element.remove();}
 if(doc.querySelector('parsererror'))throw Error('樂譜 XML 無法解析。');
 for(const n of notes){
  const part=Array.from(doc.getElementsByTagName('part')).find(p=>p.getAttribute('id')===n.part);
  const measure=part&&Array.from(part.children).find(m=>m.localName==='measure'&&m.getAttribute('number')===n.measure);
  if(!measure)throw Error(`找不到註記位置：${n.part} 小節 ${n.measure}`);
  const direction=doc.createElementNS(doc.documentElement.namespaceURI,'direction');direction.setAttribute('placement','above');
  const type=doc.createElementNS(doc.documentElement.namespaceURI,'direction-type'),words=doc.createElementNS(doc.documentElement.namespaceURI,n.layer==='排練字母'?'rehearsal':'words');
  words.textContent=n.layer==='排練字母'?n.text:`${n.layer}：${n.text}`;
  type.appendChild(words);direction.appendChild(type);
  const firstNote=Array.from(measure.children).find(c=>c.localName==='note');measure.insertBefore(direction,firstNote??null);
 }
 return new XMLSerializer().serializeToString(doc);
}
export function RevisionScore({xml,label,sourceMeasureIndex=0,relativeQuarter=0,navigation=false,cursorVisible=true}:{xml:string;label:string;sourceMeasureIndex?:number;relativeQuarter?:number;navigation?:boolean;cursorVisible?:boolean}) {
 const [autoFollow,setAutoFollow]=useState(true),[zoom,setZoom]=useState(.65);
 const follow=useRef(autoFollow);follow.current=autoFollow;
 const scale=useRef(zoom);scale.current=zoom;
 function scrollToCursor(){
  const root=host.current,cursor=scoreRef.current?.cursor?.cursorElement;if(!root||!cursor)return;
  const a=root.getBoundingClientRect(),b=cursor.getBoundingClientRect();
  if(b.top<a.top||b.bottom>a.bottom||b.left<a.left||b.right>a.right)root.scrollTo({top:root.scrollTop+b.top-a.top-root.clientHeight/3,left:Math.max(0,root.scrollLeft+b.left-a.left-30),behavior:"auto"});
 }
 const scoreRef=useRef<OpenSheetMusicDisplay|null>(null);
 const position=useRef({sourceMeasureIndex,relativeQuarter,cursorVisible});position.current={sourceMeasureIndex,relativeQuarter,cursorVisible};
 function moveCursor(){
  const display=scoreRef.current;if(!display?.cursor)return;
  const cursor=display.cursor,p=position.current;
  cursor.CursorOptions={type:1,color:'#008fce',alpha:.85,follow:false};
  cursor.cursorElement.style.zIndex='10';
  cursor.cursorElement.setAttribute('aria-label',`${label}逐音位置游標`);
  seekNotationCursor(cursor,p.sourceMeasureIndex,p.relativeQuarter,p.cursorVisible);
  if(navigation&&follow.current)scrollToCursor();
 }
 useEffect(()=>{moveCursor();},[sourceMeasureIndex,relativeQuarter,cursorVisible]);
 const host=useRef<HTMLElement>(null);const [error,setError]=useState('');
 useEffect(()=>{
  const root=host.current;if(!root)return;
  const container=document.createElement('div');if(navigation)container.style.minWidth='520px';root.replaceChildren(container);
  const display=new OpenSheetMusicDisplay(container,{autoResize:false,backend:'svg',drawTitle:false,drawComposer:false,followCursor:false});
  let cancelled=false;
  void display.load(xml).then(()=>{if(cancelled)return;display.Zoom=scale.current;display.render();bindCursorPages(display);scoreRef.current=display;moveCursor();setError('');}).catch(e=>{if(!cancelled)setError(String(e));});
  return()=>{cancelled=true;if(scoreRef.current===display)scoreRef.current=null;display.clear();container.remove();};
 },[xml]);
 useEffect(()=>{const display=scoreRef.current;if(display){display.Zoom=zoom;display.render();bindCursorPages(display);moveCursor();}},[zoom]);
 useEffect(()=>{const root=host.current;if(!root||!navigation)return;let frame=0;const observer=new ResizeObserver(()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{const display=scoreRef.current;if(display){display.render();bindCursorPages(display);moveCursor();}});});observer.observe(root);return()=>{observer.disconnect();cancelAnimationFrame(frame);};},[navigation]);
 return <section aria-label={label}><h3>{label}</h3>{navigation&&<div className="acc-row"><label>譜面縮放 <select aria-label="排練譜面縮放" value={zoom} onChange={e=>setZoom(Number(e.target.value))}>{[.5,.65,.85,1].map(z=><option key={z} value={z}>{Math.round(z*100)}%</option>)}</select></label><button onClick={()=>{setAutoFollow(true);scrollToCursor();}}>回到目前位置</button><label><input type="checkbox" checked={autoFollow} onChange={e=>{setAutoFollow(e.target.checked);if(e.target.checked)scrollToCursor();}}/>自動捲譜</label></div>}{error&&<p role="alert">{error}</p>}<section ref={host} tabIndex={navigation?0:undefined} aria-label={navigation?"可捲動排練樂譜":undefined} onWheel={()=>{if(navigation)setAutoFollow(false);}} onPointerDown={()=>{if(navigation)setAutoFollow(false);}} onKeyDown={e=>{if(navigation&&["ArrowDown","ArrowUp","ArrowLeft","ArrowRight","PageDown","PageUp","Home","End"].includes(e.key))setAutoFollow(false);}} style={{background:'white',color:'black',overflow:'auto',maxHeight:480,minWidth:0,maxWidth:'100%',overscrollBehavior:'contain'}}/></section>;
}
