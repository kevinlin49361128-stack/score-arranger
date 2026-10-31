import {expect,it} from 'vitest';
import {AccompanimentSession} from './session';
import {SequenceShadowFollower} from './sequenceShadow';
import {ShadowOutput} from './shadowOutput';
function replay(bpm:number,gate:number){
 const beat=60/bpm,start=.3;
 const notes=Array.from({length:6},(_,i)=>({id:String(i),sourceId:String(i),occurrence:0,measure:'1',quarter:i,duration:1,pitches:[69+i%2*2],velocity:80}));
 let now=0,next=0,seq=0;const ledger=new ShadowOutput(()=>now),follower=new SequenceShadowFollower(notes,bpm,0,start);
 const session=new AccompanimentSession({get now(){return now;},schedule:(...args)=>ledger.schedule(...args),cancel:id=>ledger.cancel(id),cancelAll:()=>ledger.cancelAll()},{score:{title:'staccato',bpm,duration:6,solo:notes,accompaniment:notes.map(n=>({...n,pitches:[57]})),parts:[],warnings:[]},bpm,startQuarter:0,startTime:start,adaptive:true,evidenceGatedStarts:true,reattackOnRecovery:true,shadowFollowerFactory:()=>follower});
 for(now=0;now<start+6*beat+.15;now+=.01){
  while(start+(next+4096)/48000<=now+1e-9){
   const samples=Float32Array.from({length:4096},(_,j)=>{const t=(next+j)/48000,i=Math.floor(t/beat);if(i>=6||t%beat>beat*gate)return 0;const phase=2*Math.PI*440*2**((notes[i].pitches[0]-69)/12)*t;return Math.round(.1*(Math.sin(phase)+.25*Math.sin(2*phase))*32767)/32768;});
   session.feed({samples,sampleRate:48000,sequence:seq++,firstSample:next,availableTime:start+(next+4096)/48000,centerTime:start+(next+2048)/48000,rms:0,onset:false});next+=960;
  }session.tick();
 }session.stop();
 return {events:follower.events,voices:ledger.voices.filter(v=>Math.min(v.off,v.cancelledAt??Infinity)>v.on)};
}
it('does not pre-omit a future unconfirmed onset during staccato recovery',()=>{
 const {events,voices}=replay(120,.72);expect(events.map(e=>e.index)).toEqual([0,1,2,3,4,5]);expect(voices.map(v=>v.id.split(':')[1])).toEqual(['0','1','2','3','4','5']);
});
it.each([[100,.78],[144,.8]])('independent staccato %s BPM gate %s', (bpm,gate)=>{
 const {events,voices}=replay(bpm,gate);expect(events).toHaveLength(6);expect(voices).toHaveLength(6);expect(new Set(voices.map(v=>v.id)).size).toBe(6);
});
