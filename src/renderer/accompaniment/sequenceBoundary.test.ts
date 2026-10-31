import { expect, it } from 'vitest';
import { SequenceShadowFollower } from './sequenceShadow';

function run(duration: number, change: number, nextDuration: number, bpm = 120, origin = 0, pitch = 69) {
 const notes = [
  {id:'a',sourceId:'a',occurrence:0,measure:'1',quarter:0,duration,pitches:[pitch],velocity:80},
  {id:'b',sourceId:'b',occurrence:0,measure:'1',quarter:duration,duration:nextDuration,pitches:[pitch+2],velocity:80},
 ];
 const f = new SequenceShadowFollower(notes,bpm,0,origin,440);
 const rows=[];
 for(let k=0;k<Math.ceil((change+.4)/.02);k++) {
  const first=k*960, t=(first+4096)/48000;
  const samples=Float32Array.from({length:4096},(_,j)=>{
   const time=(first+j)/48000, hz=440*2**(((time<change?pitch:pitch+2)-69)/12);
   return .1*(Math.sin(2*Math.PI*hz*time)+.25*Math.sin(4*Math.PI*hz*time));
  });
  f.update({samples,sequence:k,firstSample:first,sampleRate:48000,availableTime:origin+t,centerTime:origin+(first+2048)/48000,rms:.07,onset:false});
  rows.push({t:origin+t,...f.tick(origin+t)});
 }
 return {rows,events:f.events};
}
it('expires the displayed anchor using its own duration, not a pending next note',()=>{
 const cases=[{duration:.5,change:.12,next:4},{duration:1,change:.52,next:4},{duration:1,change:.55,next:.25}];
 for(const c of cases){
  const result=run(c.duration,c.change,c.next);
  const invalid=result.rows.filter(r=>r.anchorQuarter===0&&r.t>=c.duration*.5+.12&&['tracking','coast'].includes(r.status));
  expect(invalid,JSON.stringify({c,invalid})).toEqual([]);
 }
});

// Locked after the minimal fix, before running these independent parameter cases.
// These are deterministic PCM holdouts, not natural-performance ground truth.
it.each([
 {bpm:90,duration:1,late:.073,next:3,origin:11,pitch:62},
 {bpm:156,duration:1.5,late:.09,next:.5,origin:0,pitch:74},
 {bpm:104,duration:.75,late:.061,next:2,origin:3.7,pitch:67},
])('independent boundary replay $bpm BPM / $duration beats',c=>{
 const change=c.duration*60/c.bpm+c.late;
 const {rows,events}=run(c.duration,change,c.next,c.bpm,c.origin,c.pitch);
 expect(events.map(e=>e.index)).toEqual([0,1]);
 expect(events[1].confirmedAt).toBeGreaterThanOrEqual(c.origin+change);
 expect(rows.filter(r=>r.anchorQuarter===0&&r.t>=c.origin+c.duration*60/c.bpm+.12&&['tracking','coast'].includes(r.status))).toEqual([]);
 expect(rows.some(r=>r.anchorQuarter===c.duration&&r.status==='tracking')).toBe(true);
});
