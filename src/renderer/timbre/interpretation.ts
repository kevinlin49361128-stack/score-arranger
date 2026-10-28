import { pitchHz, summary } from "./analysis";
import { groupKey, warnings, type ComparisonMode } from "./comparison";
import type { Measurement } from "./storage";
export interface ToneFeatures { centroid: number; low: number; high: number; concentration: number; }
export function features(row: Measurement): ToneFeatures | null {
 const m = row.metrics, h = m.harmonics;
 if (m.rms < .0001 || !Number.isFinite(m.rms) || !Number.isFinite(m.centroidHz) || m.centroidHz <= 0 || h.length !== 12 || h.some(v => !Number.isFinite(v) || v < 0 || v > 1) || Math.abs(h.reduce((a,b)=>a+b,0) - 1) > .01 || m.warnings.some(w=>/削波|電平不穩定|靜音/.test(w))) return null;
 const low = h.slice(0,3).reduce((a,b)=>a+b,0)*100;
 return {centroid:m.centroidHz,low,high:100-low,concentration:[...h].sort((a,b)=>b-a).slice(0,3).reduce((a,b)=>a+b,0)*100};
}
export function interpret(a: Measurement | undefined, b: Measurement | undefined, records: Measurement[], mode: ComparisonMode) {
 const result = {version:1, labels:[] as string[], caveats:[] as string[], evidence:null as null | {a:ToneFeatures;b:ToneFeatures;countA:number;countB:number;centroidDelta:number;lowDelta:number;levelDelta:number|null;concentrationDelta:number; groupIdsA:string[]; groupIdsB:string[]; ranges:{centroidA:ReturnType<typeof summary>;centroidB:ReturnType<typeof summary>;lowA:ReturnType<typeof summary>;lowB:ReturnType<typeof summary>;levelA:ReturnType<typeof summary>;levelB:ReturnType<typeof summary>}}, ids:[a?.id,b?.id]};
 if(!a || !b){result.labels.push("選擇 A、B 兩次測量後，顯示有依據的比較解讀。");return result;}
 const fa=features(a),fb=features(b);
 result.caveats.push(...warnings(a,b,mode));
 if([a,b].some(r=>!r.profile.instrument.trim()||!r.dynamic.trim()||!r.technique.trim()||!r.notes.trim()))result.caveats.push("琴、力度、奏法或演奏者／條件備註未填齊，僅呈現數值。");
 if(a.reference || b.reference)result.caveats.push("外部參考的琴、演奏者、房間與錄音鏈不同，只比較錄音特徵；不作琴的品質或琴弦優劣結論。");
 if(!fa || !fb){result.labels.push("存在靜音、削波、電平不穩或無效分析，暫不解讀音色；請先核對錄音。");return result;}
 let samePitch=false;try{samePitch=Math.abs(pitchHz(a.pitch,a.tuningHz ?? 440)-pitchHz(b.pitch,b.tuningHz ?? 440))<.01;}catch{/* Unknown labels are not comparable. */}
 if(!samePitch){result.labels.push("音高不同，暫不判斷較暖／較亮或較集中；請用 A、E 弦相同 F♯5／G5 補測。");return result;}
 if(a.id===b.id){result.labels.push("這是同一筆錄音，沒有獨立比較。");return result;}
 const rows=(r:Measurement)=>r.reference?[r]:records.filter(x=>!x.reference && groupKey(x)===groupKey(r));
 const ra=rows(a).filter(r=>features(r)),rb=rows(b).filter(r=>features(r));
 if(!ra.length)ra.push(a);if(!rb.length)rb.push(b);
 const stat=(rows:Measurement[],key:keyof ToneFeatures)=>summary(rows.map(r=>features(r)![key]));
 const ca=stat(ra,"centroid"),cb=stat(rb,"centroid"),la=stat(ra,"low"),lb=stat(rb,"low"),pa=stat(ra,"concentration"),pb=stat(rb,"concentration");
 const levelA=summary(ra.map(r=>r.metrics.rmsDbfs ?? -Infinity)),levelB=summary(rb.map(r=>r.metrics.rmsDbfs ?? -Infinity));
 const delta=levelB.median-levelA.median;
 result.evidence={groupIdsA:ra.map(r=>r.id),groupIdsB:rb.map(r=>r.id),ranges:{centroidA:ca,centroidB:cb,lowA:la,lowB:lb,levelA,levelB},a:fa,b:fb,countA:ra.length,countB:rb.length,centroidDelta:cb.median-ca.median,lowDelta:lb.median-la.median,concentrationDelta:pb.median-pa.median,levelDelta:Number.isFinite(delta)?delta:null};
 result.labels.push(`B 相對 A：錄音 RMS ${delta>=0?"+":""}${delta.toFixed(1)} dB；頻譜重心差 ${(cb.median-ca.median).toFixed(0)} Hz；低次泛音占比差 ${(lb.median-la.median).toFixed(1)} 個百分點。`);
 const repeated=ra.length>=3 && rb.length>=3 && groupKey(a)!==groupKey(b) && !result.caveats.length;
 const distinguish=(a:{median:number;min:number;max:number},b:{median:number;min:number;max:number},floor:number)=>Math.abs(b.median-a.median)>Math.max(a.max-a.min,b.max-b.min,floor);
 if(repeated){
  if(distinguish(ca,cb,ca.median*.05)&&distinguish(la,lb,5)){
   if(cb.median<ca.median && lb.median>la.median)result.labels.push("B 呈現偏暖的候選趨勢：頻譜重心較低、低次泛音占比較高。請用 RMS 匹配試聽確認；不是已驗證的暖度評分。");
   else if(cb.median>ca.median && lb.median<la.median)result.labels.push("B 呈現較明亮的候選趨勢：頻譜重心較高、高次泛音占比較高。明亮不等於刺耳，請匹配音量試聽。");
   else result.labels.push("頻譜指標方向不一致，暫不標示偏暖或較亮。");
  }else result.labels.push("暖／亮相關差異未同時超過重測波動與提示門檻，暫不下聽感結論。");
  if(distinguish(pa,pb,5))result.labels.push(`B 的前三個最強泛音能量${pb.median>pa.median?"較集中":"較分散"}；這僅描述前 12 泛音內的分布，不等同投射力、穿透力或品質。`);
  if(distinguish(levelA,levelB,1))result.labels.push(`B 錄音電平持續${delta>0?"較高":"較低"}，差異超過本組重測範圍；仍可能來自運弓、位置或錄音鏈。`);
 }else result.labels.push("目前僅為數值觀察：兩組各需至少三次有效重測、條件填齊且一致，才提供聽感趨勢。每次仍只需約一秒。");
 if([a,b].some(r=>r.metrics.end-r.metrics.start<1))result.caveats.push("短於一秒的分析窗，頻譜估計可能較不穩；以多次短錄音核對。");
 result.caveats.push("5% 重心、5 個百分點泛音及 1 dB 為保守工程提示門檻，並非校準的感知閾值或統計顯著性。");
 return result;
}
export function balance(records:Measurement[],anchor?:Measurement){
 if(!anchor || anchor.reference)return [];
 const key=(r:Measurement)=>JSON.stringify([r.sessionLabel||r.created.slice(0,10),r.stage??"baseline",r.profile.instrument,r.profile.strings,r.profile.changed,r.profile.bow,r.profile.microphone,r.profile.distance,r.profile.gain,r.profile.room,r.dynamic,r.technique,r.notes]);
 const groups=new Map<string,Measurement[]>();
 for(const row of records)if(!row.reference && key(row)===key(anchor) && features(row) && Number.isFinite(row.metrics.rmsDbfs)){
  const id=`${row.string} · ${row.pitch}`;groups.set(id,[...(groups.get(id)??[]),row]);
 }
 return [...groups].map(([label,rows])=>({label,string:rows[0].string,count:rows.length,...summary(rows.map(r=>r.metrics.rmsDbfs!))}));
}
