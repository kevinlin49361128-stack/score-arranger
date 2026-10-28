import {describe,it,expect} from "vitest";
import {SequenceCaptureAdapter} from "./sequenceCapture";
import {SequenceShadowFollower} from "./sequenceShadow";
import {experimentalPosition,experimentalCursorVisible} from "./experimentalPosition";
import {rehearsalPosition} from "./rehearsalPosition";
import {seekNotationCursor} from "../utils/scoreCursor";
import type {SessionSnapshot} from "./session";

function grid(){
 const columns=[[0,0],[0,1],[0,2],[0,3],[1,0],[1,1],[1,2],[1,3],[2,0],[2,1]];
 let i=0,visible=false;
 return {get index(){return i;},get visible(){return visible;},get iterator(){return {EndReached:i>=columns.length,CurrentMeasureIndex:columns[Math.min(i,columns.length-1)][0],CurrentRelativeInMeasureTimestamp:{RealValue:columns[Math.min(i,columns.length-1)][1]/4}};},reset(){i=0;},next(){i++;},previous(){i=Math.max(0,i-1);},show(){visible=true;},hide(){visible=false;}};
}
describe("causal input to shared notation position contract",()=>{
 it("passes fake native 2048-sample frames through the real capture adapter and follower without a microphone",()=>{
  const notes=[69,72,71,76].map((pitch,i)=>({id:`n${i}`,sourceId:`n${i}`,occurrence:0,measure:"1",quarter:i,duration:1,pitches:[pitch],velocity:80}));
  const adapter=new SequenceCaptureAdapter(0),follower=new SequenceShadowFollower(notes,120,0,0),cursor=grid();
  const visibleColumns=new Set<number>();
  for(let k=0;k<100;k++){
   const first=k*960,samples=Float32Array.from({length:2048},(_,j)=>{const t=(first+j)/48000,index=Math.min(3,Math.floor(t*2)),hz=440*2**((notes[index].pitches[0]-69)/12);return .1*Math.sin(2*Math.PI*hz*t);});
   const frames=adapter.push({samples,sequence:k,firstSample:first,sampleRate:48000,availableTime:(first+2048)/48000,centerTime:(first+1024)/48000,rms:.07,onset:false});
   for(const frame of frames){
    const state=follower.update(frame),snapshot={...state,frames:k,played:0,late:0,scheduled:0} as SessionSnapshot;
    const position=experimentalPosition(null,"mic",snapshot,true)!;
    seekNotationCursor(cursor,0,state.quarter,experimentalCursorVisible(position));
    if(cursor.visible)visibleColumns.add(cursor.index);
   }
  }
  expect([...visibleColumns].sort()).toEqual([0,1,2,3]);
  const stopped=experimentalPosition(null,"mic",{status:"tracking",quarter:3,confidence:1} as SessionSnapshot,true)!;
  stopped.busy=false;seekNotationCursor(cursor,0,3,experimentalCursorVisible(stopped));expect(cursor.visible).toBe(false);
 });
 it("maps repeat visits, rest/chord columns, tied continuation, reverse seek and restart using source positions",()=>{
  // Hand-authored score grid: m1 repeated quarter notes, m2 rest/chord/tie columns,
  // m3 is the next page. Traversal visits m1,m2,m1,m2,m3.
  const visits=[0,1,0,1,2].map((sourceIndex,i)=>({sourceIndex,occurrence:i,label:String(sourceIndex+1),quarter:i*4,duration:4}));
  const cursor=grid();
  for(const [q,want] of [[.2,0],[1.2,1],[4.2,4],[5.2,5],[7.8,7],[8.2,0],[13.2,5],[16.2,8],[17.2,9],[2.2,2],[0,0]]){
   const m=rehearsalPosition(visits,q)!;seekNotationCursor(cursor,m.sourceIndex,q-m.quarter);expect(cursor.index).toBe(want);
  }
  // Paused/cancelled route does not move a note; resume uses the supplied position.
  seekNotationCursor(cursor,1,2,false);expect(cursor.visible).toBe(false);
  seekNotationCursor(cursor,1,2,true);expect(cursor.index).toBe(6);
 });
});
