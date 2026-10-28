import { expect, it } from 'vitest';
import { checkedHistory, type Measurement } from './storage';
const legacy: Measurement = {id:'legacy',created:'2020-01-01',string:'E',pitch:'E5',dynamic:'mf',technique:'long',notes:'',filename:'same.wav',original:new Blob(['original']),profile:{instrument:'v',strings:'s',changed:'',bow:'',microphone:'',distance:'',gain:'',room:''},metrics:{rms:0,rmsDbfs:null,peak:0,peakDbfs:null,centroidHz:0,spectrum:[],harmonics:[],warnings:[],start:0,end:1}};
it('accepts legacy snapshots without tuning or session fields and does not migrate originals',()=>{
 const rows=[{...legacy,id:'later',created:'2021-01-01'},legacy];const result=checkedHistory(rows);
 expect(result.map(r=>r.id)).toEqual(['legacy','later']);expect(rows[0].id).toBe('later');expect(result[0]).toBe(legacy);expect(result[0].tuningHz).toBeUndefined();expect(result[0].sessionLabel).toBeUndefined();
});
it.each([null,{}, {...legacy,profile:undefined},{...legacy,created:undefined},{...legacy,metrics:{...legacy.metrics,centroidHz:NaN}},{...legacy,metrics:{...legacy.metrics,spectrum:[null]}},{...legacy,original:undefined}])('rejects corrupt row before sort or render without deleting good data',bad=>{
 const rows=[legacy,bad];expect(()=>checkedHistory(rows)).toThrow('原始資料仍保留');expect(rows).toHaveLength(2);expect(rows[0]).toBe(legacy);
});
it('same filename does not collapse different recordings',()=>{
 expect(checkedHistory([legacy,{...legacy,id:'second',original:new Blob(['different'])}])).toHaveLength(2);
});
