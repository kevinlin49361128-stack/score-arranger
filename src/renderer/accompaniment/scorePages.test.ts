import {describe,it,expect} from 'vitest';
import {svgContentFits,clampPage,pageForMeasure,pageViewport,preservePageAnchor,fitExistingPage} from './scorePages';
describe('page navigation uses source-measure mapping',()=>{
 it('moves backward correctly on a repeated visit to the same source measure',()=>{
  const pages=[0,0,1,1,2,2];const unfolded=[0,1,2,3,2,3,4,5];
  expect(unfolded.map(m=>pageForMeasure(pages,m))).toEqual([0,0,1,1,1,1,2,2]);
  expect(pageForMeasure(pages,0)).toBe(0);
 });
 it('keeps the first visible source measure when zoom creates more pages',()=>{
  expect(preservePageAnchor([0,0,0,1,1,2],1,[0,0,1,2,2,3],4)).toBe(2);
 });
 it('handles fewer pages after expanding the music stand',()=>{
  expect(preservePageAnchor([0,1,2,3],3,[0,0,1,1],2)).toBe(1);
 });
 it('does not invent a page for an unmapped or invalid measure',()=>{
  expect(pageForMeasure([0,null,1],1)).toBeNull();expect(pageForMeasure([0],9)).toBeNull();expect(pageForMeasure([0],-.5)).toBeNull();
 });
 it('bounds manual turns and empty layouts',()=>{
  expect(clampPage(-1,4)).toBe(0);expect(clampPage(4,4)).toBe(3);expect(clampPage(1,0)).toBe(0);expect(clampPage(NaN,3)).toBe(0);
 });
 it('rejects a viewport too small to lay out instead of cropping content',()=>{
  expect(pageViewport(319,600)).toBeNull();expect(pageViewport(800,179)).toBeNull();expect(pageViewport(800.5,600.2)).toEqual({width:800,height:600});
 });
});

describe('pagination model invariants (not OSMD rendering)',()=>{
 for(const capacity of [1,2,3,5,8,16])for(const measures of [1,7,16,33,64]){
  it(`covers ${measures} measures at capacity ${capacity}, including last page and loop`,()=>{
   const mapping=Array.from({length:measures},(_,i)=>Math.floor(i/capacity));
   const count=Math.ceil(measures/capacity);
   const pages=Array.from({length:count},(_,page)=>mapping.flatMap((p,i)=>p===page?[i]:[]));
   expect(pages.flat()).toEqual(Array.from({length:measures},(_,i)=>i));
   expect(new Set(pages.flat()).size).toBe(measures);
   expect(pageForMeasure(mapping,measures-1)).toBe(count-1);
   const a=Math.min(2,measures-1),b=measures-1;
   expect([a,b,a].map(m=>pageForMeasure(mapping,m))).toEqual([mapping[a],mapping[b],mapping[a]]);
   for(const newCapacity of [1,4,9]){
    const next=mapping.map((_,i)=>Math.floor(i/newCapacity));
    for(let p=0;p<count;p++)expect(preservePageAnchor(mapping,p,next,Math.ceil(measures/newCapacity))).toBe(next[p*capacity]);
   }
  });
 }
});

it('compares scaled SVG content in CSS pixel space without concealing overflow',()=>{
 const view={x:0,y:0,width:1569.23,height:1021.54};
 expect(svgContentFits({x:50,y:46.58,width:1470.23,height:789.67},view,1020,664)).toBe(true);
 expect(svgContentFits({x:50,y:46,width:1700,height:790},view,1020,664)).toBe(false);
 expect(svgContentFits({x:-10,y:0,width:100,height:100},view,1020,664)).toBe(false);
});

it('fits the complete existing page while audio owns the layout lock',()=>{
 expect(fitExistingPage({width:1000,height:700},{width:700,height:600})).toBe(.7);
 expect(fitExistingPage({width:1000,height:700},{width:1200,height:350})).toBe(.5);
 expect(fitExistingPage({width:1000,height:700},{width:1400,height:900})).toBe(1);
 for(const viewport of [{width:320,height:180},{width:800,height:500},{width:1000,height:900}]){
  const scale=fitExistingPage({width:1000,height:700},viewport);
  expect(1000*scale).toBeLessThanOrEqual(viewport.width);expect(700*scale).toBeLessThanOrEqual(viewport.height);
 }
});
