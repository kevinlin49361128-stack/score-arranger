/** Source-measure and quarter-note positioning shared by every OSMD playback view.
 * Select the last notated vertical event at/before the time: never anticipate a note.
 * Rests and chords share OSMD's real event columns; no pixel interpolation.
 */
export interface NotationCursor {
 iterator: {EndReached:boolean;CurrentMeasureIndex:number;CurrentRelativeInMeasureTimestamp:{RealValue:number}};
 reset():void;next():void;previous():void;show():void;hide():void;
}
export function seekNotationCursor(c:NotationCursor,measure:number,quarter:number,visible=true):boolean {
 if(!visible||!Number.isInteger(measure)||measure<0||!Number.isFinite(quarter)||quarter<0){c.hide();return false;}
 const after=()=>c.iterator.CurrentMeasureIndex>measure||(c.iterator.CurrentMeasureIndex===measure&&c.iterator.CurrentRelativeInMeasureTimestamp.RealValue*4>quarter+1e-7);
 if(c.iterator.EndReached||after())c.reset();
 let steps=0;
 while(!c.iterator.EndReached&&steps++<100000&&!after()){
  const m=c.iterator.CurrentMeasureIndex,q=c.iterator.CurrentRelativeInMeasureTimestamp.RealValue;
  c.next();
  if(!c.iterator.EndReached&&m===c.iterator.CurrentMeasureIndex&&q===c.iterator.CurrentRelativeInMeasureTimestamp.RealValue&&steps>99999){c.hide();return false;}
 }
 if(steps>=100000){c.hide();return false;}
 c.previous();
 if(c.iterator.CurrentMeasureIndex!==measure||after()){c.hide();return false;}
 c.show();return true;
}
export function scorePositionVisible(running:boolean,status:string|undefined,countdown:number):boolean {
 return running&&status==='tracking'&&countdown===0;
}
