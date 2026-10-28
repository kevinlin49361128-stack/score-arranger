import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {OpenSheetMusicDisplay} from 'opensheetmusicdisplay';
import {bindCursorPages} from '../utils/cursorPages';
import {seekNotationCursor} from '../utils/scoreCursor';
import {svgContentFits,clampPage,pageForMeasure,pageViewport,preservePageAnchor} from './scorePages';

/** Real OSMD pages; never crop strips out of an endless score. */
export function PagedRehearsalScore({xml,label,sourceMeasureIndex=0,relativeQuarter=0,followPosition=false,cursorVisible=true}:{xml:string;label:string;sourceMeasureIndex?:number;relativeQuarter?:number;followPosition?:boolean;cursorVisible?:boolean}){
 const host=useRef<HTMLElement>(null),display=useRef<OpenSheetMusicDisplay|null>(null);
 const [page,setPage]=useState(0),[count,setCount]=useState(0),[zoom,setZoom]=useState(.65),[autoPage,setAutoPage]=useState(true),[error,setError]=useState('');
 const current=useRef({page,zoom,autoPage,sourceMeasureIndex,relativeQuarter,followPosition,cursorVisible});current.current={page,zoom,autoPage,sourceMeasureIndex,relativeQuarter,followPosition,cursorVisible};
 const map=useRef<Array<number|null>>([]),layout=useRef<()=>void>(()=>{});
 function showPage(value:number){
  const d=display.current;if(!d)return;
  const next=clampPage(value,d.Drawer.Backends.length);current.current.page=next;setPage(next);
  d.Drawer.Backends.forEach((b,i)=>{const node=b.getRenderElement();node.style.display=i===next?'block':'none';node.setAttribute('aria-hidden',String(i!==next));});
 }
 function moveCursor(){
  const d=display.current;if(!d?.cursor)return;
  const c=d.cursor,p=current.current;
  c.CursorOptions={type:1,color:'#008fce',alpha:.85,follow:false};
  c.cursorElement.style.zIndex='10';
      c.cursorElement.setAttribute('aria-label','逐音位置游標');
  seekNotationCursor(c,p.sourceMeasureIndex,p.relativeQuarter,p.cursorVisible);
  const target=pageForMeasure(map.current,p.sourceMeasureIndex);
  if(p.autoPage&&p.followPosition&&target!==null)showPage(target);
 }
 // Update cursor and visible page before paint, alongside the new measure label.
 useLayoutEffect(()=>{moveCursor();},[sourceMeasureIndex,relativeQuarter,followPosition,cursorVisible]);
 useEffect(()=>{
  const root=host.current;if(!root)return;
  const container=document.createElement('div');root.replaceChildren(container);
  const d=new OpenSheetMusicDisplay(container,{autoResize:false,backend:'svg',drawTitle:false,drawComposer:false,followCursor:false,pageFormat:'A4_P'});
  let disposed=false,loaded=false,raf=0;
  const render=()=>{
   if(disposed||!loaded)return;
   const size=pageViewport(root.clientWidth,root.clientHeight);
   if(!size){setError('譜架空間不足：請收起設定或放大視窗（譜區至少 320 × 180）。不裁切樂譜。');container.style.visibility='hidden';return;}
   try{
    container.style.width=`${size.width}px`;container.style.visibility='visible';
    const old=map.current,oldPage=current.current.page;
    d.Drawer?.Backends.forEach(b=>{b.getRenderElement().style.display='block';});
    d.Zoom=current.current.zoom;d.setCustomPageFormat(size.width,size.height);d.render();display.current=d;bindCursorPages(d);
    map.current=d.GraphicSheet.MeasureList.map(staves=>{const m=staves.find(m=>m?.ParentMusicSystem?.Parent);return m?m.ParentMusicSystem.Parent.PageNumber-1:null;});
    const total=d.Drawer.Backends.length;setCount(total);
    // Reject an oversized system instead of silently hiding any notes.
    const tooLarge=d.Drawer.Backends.some(b=>{
     const svg=b.getRenderElement().querySelector('svg');if(!svg)return true;
     const box=svg.getBBox(),view=svg.viewBox.baseVal;
     // getBBox is in SVG user units, not CSS pixels; OSMD changes viewBox with zoom.
     return b.width>size.width+2||b.height>size.height+2||!svgContentFits(box,view,b.width,b.height);
    });
    if(tooLarge){container.style.visibility='hidden';setError('目前縮放下有譜系超出此頁。請降低譜面縮放、收起設定或放大視窗；內容沒有被裁切當成完整頁。');}
    else {setError('');container.style.visibility='visible';}
    showPage(preservePageAnchor(old,oldPage,map.current,total));moveCursor();
    root.dataset.pageCount=String(total);root.dataset.measurePages=JSON.stringify(map.current);
   }catch(e){container.style.visibility='hidden';setError(e instanceof Error?e.message:String(e));}
  };
  layout.current=render;
  void d.load(xml).then(()=>{if(disposed)return;loaded=true;render();}).catch(e=>{if(!disposed)setError(String(e));});
  const observer=new ResizeObserver(()=>{cancelAnimationFrame(raf);raf=requestAnimationFrame(render);});observer.observe(root);
  return()=>{disposed=true;observer.disconnect();cancelAnimationFrame(raf);layout.current=()=>{};if(display.current===d)display.current=null;d.clear();container.remove();};
 },[xml]);
 useEffect(()=>{layout.current();},[zoom]);
 function turn(delta:number){setAutoPage(false);current.current.autoPage=false;showPage(current.current.page+delta);}
 return <section className="acc-paged-score" aria-label={label}>
  <div className="acc-page-controls"><button disabled={page<=0} onClick={()=>turn(-1)}>上一頁</button><output aria-live="polite">第 {count?page+1:0} / {count} 頁</output><button disabled={page>=count-1} onClick={()=>turn(1)}>下一頁</button>
   <button disabled={!count} onClick={()=>{const target=pageForMeasure(map.current,current.current.sourceMeasureIndex);if(target!==null)showPage(target);}}>回目前頁</button>
   <label>譜面縮放 <select aria-label="排練譜面縮放" value={zoom} onChange={e=>setZoom(Number(e.target.value))}>{[.5,.65,.85,1].map(v=><option key={v} value={v}>{Math.round(v*100)}%</option>)}</select></label>
   <label><input type="checkbox" checked={autoPage} onChange={e=>{setAutoPage(e.target.checked);current.current.autoPage=e.target.checked;if(e.target.checked)moveCursor();}}/>演奏自動翻頁</label>
  </div>
  <p className="acc-page-help">手動翻頁會關閉自動翻頁；只在播放或可靠定位時自動換頁。左右鍵／Page Up、Page Down 翻頁。</p>
  <div className="acc-page-stage">{error&&<p className="acc-page-error" role="alert">{error}</p>}
  <section className="acc-page-viewport" ref={host} tabIndex={0} aria-label="固定排練譜架" onKeyDown={e=>{
   if(['ArrowRight','PageDown','ArrowLeft','PageUp','ArrowUp','ArrowDown','Home','End'].includes(e.key)){e.preventDefault();if(['ArrowRight','PageDown'].includes(e.key))turn(1);if(['ArrowLeft','PageUp'].includes(e.key))turn(-1);}
  }}/></div>
 </section>;
}
