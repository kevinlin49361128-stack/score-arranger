import type {OpenSheetMusicDisplay} from 'opensheetmusicdisplay';

/** OSMD's cursor uses document.getElementById('osmdCanvasPageN'), which
 * collides when another score is mounted. Resolve pages from this renderer.
 * Keep its internal container in sync so reset/dispose remain valid.
 */
export function bindCursorPages(display:OpenSheetMusicDisplay):void {
 const cursor=display.cursor;
 if(!cursor)return;
 cursor.updateCurrentPage=()=>{
  const index=Math.max(0,Math.min(cursor.iterator.CurrentMeasureIndex,display.GraphicSheet.MeasureList.length-1));
  const measure=display.GraphicSheet.MeasureList[index]?.find(m=>m?.ParentMusicSystem?.Parent);
  const page=measure?.ParentMusicSystem.Parent.PageNumber??1;
  const container=display.Drawer.Backends[page-1]?.getRenderElement();
  if(container){
   if(cursor.cursorElement.parentElement!==container)container.appendChild(cursor.cursorElement);
   // Compatibility boundary for OSMD's private container (see Cursor.d.ts).
   (cursor as unknown as {container:HTMLElement}).container=container;
   cursor.currentPageNumber=page;
  }
  return page;
 };
}
