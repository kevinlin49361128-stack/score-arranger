import {expect,it,vi} from 'vitest';
import {createBatchSaver} from './saveBatch';
import {readSessions} from './sessions';
import type {Measurement} from './storage';
it('shares rapid repeated saves and recovers after persisted data but failed history reload',async()=>{
 const map=new Map<string,string>(),db=new Map<string,Measurement>();
 const storage={getItem:(k:string)=>map.get(k)??null,setItem:(k:string,v:string)=>{map.set(k,v);}};
 let release!:()=>void,fail=true;
 const gate=new Promise<void>(r=>{release=r;});
 const repository=vi.fn(async(action:'list'|'putMany',rows?:Measurement[])=>{
  if(action==='putMany'){await gate;for(const r of rows!)db.set(r.id,r);}
  if(action==='list'&&fail){fail=false;throw Error('reload failed');}
  return [...db.values()];
 });
 const save=createBatchSaver(repository,storage),draft=[{id:'e',string:'E',created:'now'}] as Measurement[];
 const first=save(draft),second=save(draft);expect(first).toBe(second);
 const rejection=expect(first).rejects.toThrow('reload failed');release();await rejection;
 expect(db.size).toBe(1);expect(readSessions(storage)).toHaveLength(1);
 expect(await save(draft)).toHaveLength(1);expect(db.size).toBe(1);expect(readSessions(storage)).toHaveLength(1);
});
it('retries metadata quota failure without replacing original recordings',async()=>{
 const db=new Map<string,Measurement>(),data=new Map<string,string>();let fail=true;
 const store={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{if(fail)throw Error('quota');data.set(k,v);}};
 const save=createBatchSaver(async(action,rows)=>{if(action==='putMany')for(const r of rows!)db.set(r.id,r);return [...db.values()];},store);
 const draft=[{id:'a',string:'A',created:'now',original:new Blob(['original'])}] as Measurement[];
 await expect(save(draft)).rejects.toThrow('quota');expect(db.get('a')?.original).toBe(draft[0].original);
 fail=false;await save(draft);expect(readSessions(store)).toHaveLength(1);expect(db.size).toBe(1);
});
