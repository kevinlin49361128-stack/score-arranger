import {readSessions,saveSession,strings} from './sessions';
import type {Measurement} from './storage';
/** One in-flight transaction per workspace. Retry uses stable measurement/session IDs. */
export function createBatchSaver(repository:(action:'list'|'putMany',rows?:Measurement[])=>Promise<Measurement[]>,storage:Pick<Storage,'getItem'|'setItem'>) {
 let pending:Promise<Measurement[]>|null=null;
 return (drafts:Measurement[]):Promise<Measurement[]>=>{
  if(pending)return pending;
  if(!drafts.length)return Promise.reject(Error('沒有可保存的採樣'));
  pending=(async()=>{
   await repository('putMany',drafts);
   const id=`batch-${drafts[0].id}`;
   if(!readSessions(storage).some(s=>s.id===id))saveSession(storage,{id,created:drafts[0].created,label:drafts[0].sessionLabel||'四弦測試',takes:Object.fromEntries(strings.map(s=>[s,drafts.find(r=>r.string===s)?.id]))});
   return await repository('list');
  })().finally(()=>{pending=null;});
  return pending;
 };
}
