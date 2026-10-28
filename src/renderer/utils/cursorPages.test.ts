import {describe,it,expect} from 'vitest';
import type {OpenSheetMusicDisplay} from 'opensheetmusicdisplay';
import {bindCursorPages} from './cursorPages';

describe('renderer-scoped cursor pages',()=>{
 it('keeps two scores independent across forward/backward pages and reparenting',()=>{
  function score(){
   const element={parentElement:null as unknown};
   const pages=[0,1].map(()=>({appendChild(e:typeof element){e.parentElement=this;}}));
   const cursor={cursorElement:element,iterator:{CurrentMeasureIndex:0},currentPageNumber:1,container:pages[0],updateCurrentPage:()=>0};
   const display={cursor,GraphicSheet:{MeasureList:[1,1,2,2].map(PageNumber=>[{ParentMusicSystem:{Parent:{PageNumber}}}])},Drawer:{Backends:pages.map(p=>({getRenderElement:()=>p}))}};
   bindCursorPages(display as unknown as OpenSheetMusicDisplay);return {cursor,pages};
  }
  const a=score(),b=score();
  for(const index of [0,2,1,3,0]){
   b.cursor.iterator.CurrentMeasureIndex=index;b.cursor.updateCurrentPage();
   expect(b.cursor.cursorElement.parentElement).toBe(b.pages[index<2?0:1]);
   expect(b.cursor.container).toBe(b.cursor.cursorElement.parentElement);
   a.cursor.updateCurrentPage();expect(a.cursor.cursorElement.parentElement).toBe(a.pages[0]);
  }
 });
});
