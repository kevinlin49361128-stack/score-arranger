/** Page indices are OSMD layout results, not guessed screen coordinates. */
export function clampPage(page:number,count:number):number {
 return Math.max(0,Math.min(Math.max(0,count-1),Number.isFinite(page)?Math.trunc(page):0));
}
export function pageForMeasure(pages:readonly (number|null)[],measure:number):number|null {
 return Number.isInteger(measure)&&measure>=0 ? pages[measure]??null : null;
}
export function preservePageAnchor(oldPages:readonly (number|null)[],oldPage:number,newPages:readonly (number|null)[],count:number):number {
 const measure=oldPages.indexOf(oldPage);
 return clampPage(measure>=0 ? pageForMeasure(newPages,measure)??oldPage : oldPage,count);
}
export function pageViewport(width:number,height:number):{width:number;height:number}|null {
 if(!Number.isFinite(width)||!Number.isFinite(height)||width<320||height<180)return null;
 return {width:Math.floor(width),height:Math.floor(height)};
}

export function svgContentFits(box:{x:number;y:number;width:number;height:number},view:{x:number;y:number;width:number;height:number},width:number,height:number):boolean {
 const sx=view.width?width/view.width:1,sy=view.height?height/view.height:1;
 return (box.x-view.x)*sx>=-2&&(box.y-view.y)*sy>=-2&&(box.x+box.width-view.x)*sx<=width+2&&(box.y+box.height-view.y)*sy<=height+2;
}

/** Fit every point of an already laid-out page without cropping or repartitioning. */
export function fitExistingPage(page:{width:number;height:number},viewport:{width:number;height:number}):number {
 if(![page.width,page.height,viewport.width,viewport.height].every(v=>Number.isFinite(v)&&v>0))return 1;
 return Math.min(1,viewport.width/page.width,viewport.height/page.height);
}
