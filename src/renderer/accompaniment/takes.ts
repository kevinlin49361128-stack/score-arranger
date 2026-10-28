export interface RehearsalTake {
  id: string; createdAt: string; title: string; startQuarter: number; endQuarter: number;
  startTime: number; settings?: string; scoreXML: string; microphone: Blob; accompaniment: Blob; note: string;
}
export class SplitRecorder {
  private recorders: MediaRecorder[] = [];
  private promises: Promise<Blob>[] = [];
  private stopped: Promise<[Blob, Blob]> | null = null;
  constructor(microphone: MediaStream, accompaniment: MediaStream) {
    try {
      for (const stream of [microphone, accompaniment]) {
        const recorder = new MediaRecorder(stream);
        const chunks: Blob[] = [];
        this.promises.push(new Promise<Blob>((resolve,reject)=>{
          recorder.ondataavailable=e=>{if(e.data.size)chunks.push(e.data);};
          recorder.onerror=()=>reject(Error("排練錄音失敗；請重試。"));
          recorder.onstop=()=>resolve(new Blob(chunks,{type:recorder.mimeType}));
        }));
        this.recorders.push(recorder);
      }
      for(const recorder of this.recorders) recorder.start(1000);
      // Prevent an async encoder failure becoming an unhandled rejection before stop.
      for(const promise of this.promises) void promise.catch(()=>{});
    } catch(e) { for(const r of this.recorders) if(r.state!=="inactive")r.stop(); throw e; }
  }
  stop():Promise<[Blob,Blob]> {
    if(!this.stopped){
      for(const r of this.recorders) if(r.state!=="inactive")r.stop();
      this.stopped=Promise.all(this.promises) as Promise<[Blob,Blob]>;
    }
    return this.stopped;
  }
}
export async function takeStore(action:"list"|"save", take?:RehearsalTake):Promise<RehearsalTake[]> {
  const db=await new Promise<IDBDatabase>((resolve,reject)=>{
    const r=indexedDB.open("score-arranger-rehearsal-takes-v1",1);
    r.onupgradeneeded=()=>r.result.createObjectStore("takes",{keyPath:"id"});
    r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);
  });
  try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction("takes",action==="save"?"readwrite":"readonly"),store=tx.objectStore("takes");
    if(action==="save") { if(!take) {reject(Error("缺少錄音"));return;} store.put(take); }
    const request=store.getAll();
    tx.oncomplete=()=>resolve((request.result as RehearsalTake[]).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)));
    tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });}finally{db.close();}
}
