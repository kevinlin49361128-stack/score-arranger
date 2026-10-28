import { describe, expect, it } from 'vitest';
import { PauseRecovery } from './pauseRecovery';
import type { AccompanimentNote } from './score';
const notes=(pitches:number[]):AccompanimentNote[]=>pitches.map((pitch,i)=>({id:String(i),sourceId:String(i),occurrence:0,measure:'1',quarter:i,duration:1,pitches:[pitch],velocity:80}));
function run(recovery:PauseRecovery,pitch:number,time:number,clarity=1){recovery.update(pitch,clarity,.1,time);recovery.update(pitch,clarity,.1,time+.02);return recovery.update(pitch,clarity,.1,time+.04);}
describe('bounded silent pause reentry',()=>{
 it('requires two sustained distinct pitches with a plausible interval',()=>{const r=new PauseRecovery(notes([60,62,64]),0,2,0,1);expect(run(r,60,1)).toBeNull();expect(run(r,62,1.5)?.index).toBe(1);});
 it('rejects ambiguous repeated patterns',()=>{const r=new PauseRecovery(notes([60,62,60,62,64]),0,2,0,1);run(r,60,1);expect(run(r,62,1.5)).toBeNull();});
 it('does not search outside the local bound',()=>{const r=new PauseRecovery(notes([70,71,72,73,74,60,62]),0,2,0,1);run(r,60,1);expect(run(r,62,1.5)).toBeNull();});
 it('rejects low confidence and octave substitutions',()=>{for(const pitch of [60,48]){const r=new PauseRecovery(notes([60,62]),0,2,0,1);run(r,pitch,1,pitch===60?.5:1);expect(run(r,62,1.5)).toBeNull();}});
 it('discards evidence across silence',()=>{const r=new PauseRecovery(notes([60,62]),0,2,0,1);run(r,60,1);r.update(null,0,0,1.3);expect(run(r,62,1.5)).toBeNull();});
 it('rejects implausible tempo and fermata',()=>{const score=notes([60,62]);score[0].fermata=true;const r=new PauseRecovery(score,0,2,0,1);run(r,60,1);expect(run(r,62,1.5)).toBeNull();const s=new PauseRecovery(notes([60,62]),0,2,0,1);run(s,60,1);expect(run(s,62,1.1)).toBeNull();});
});
