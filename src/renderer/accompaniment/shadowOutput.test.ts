import {it,expect} from 'vitest';
import {ShadowOutput} from './shadowOutput';
it('retains committed portions, cancels future starts and isolates a new epoch',()=>{
 let now=0;const ledger=new ShadowOutput(()=>now);ledger.schedule('a',[69],.2,1,80);ledger.schedule('b',[71],2,3,80);now=.5;ledger.cancelAll();expect(ledger.activeCount).toBe(0);expect(ledger.voices.map(v=>v.cancelledAt)).toEqual([.5,.5]);
 ledger.schedule('a',[72],.7,1,80);expect(ledger.voices).toHaveLength(3);expect(ledger.voices[0].cancelledAt).toBe(.5);expect(ledger.voices[2].cancelledAt).toBeUndefined();
});
it('rejects invalid note events and accidental duplicate scheduling',()=>{const ledger=new ShadowOutput(()=>0);expect(()=>ledger.schedule('a',[NaN],0,1,80)).toThrow();ledger.schedule('a',[69],0,1,80);expect(()=>ledger.schedule('a',[69],0,1,80)).toThrow();expect(()=>ledger.schedule('x',[69],1,0,80)).toThrow();});
