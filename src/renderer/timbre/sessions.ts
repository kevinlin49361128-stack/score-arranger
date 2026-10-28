import type { Measurement } from './storage';
export const strings = ['E','A','D','G'] as const;
export type ViolinString = typeof strings[number];
export interface TestSession { id:string; created:string; label:string; takes:Partial<Record<ViolinString,string>> }
export const sessionKey='score-arranger.timbre.sessions.v1';
export function readSessions(storage:Pick<Storage,'getItem'>):TestSession[] {
 const raw=storage.getItem(sessionKey); if(!raw)return [];
 const rows:unknown=JSON.parse(raw);
 if(!Array.isArray(rows)||rows.some(r=>!r||typeof r.id!=='string'||typeof r.label!=='string'||typeof r.created!=='string'||!r.takes||typeof r.takes!=='object'||Array.isArray(r.takes)||strings.some(s=>r.takes[s]!==undefined&&typeof r.takes[s]!=='string')))throw Error('測試紀錄格式無效；原資料保留，請勿覆寫');
 if(new Set(rows.map(r=>r.id)).size!==rows.length)throw Error('測試 ID 重複；原資料保留');
 return rows;
}
export function saveSession(storage:Pick<Storage,'getItem'|'setItem'>,session:TestSession) {
 if(!session.id||!session.created||!session.takes||!strings.some(s=>session.takes[s]))throw Error('請至少選擇一弦採樣再保存');
 const rows=readSessions(storage);
 const existing=rows.find(r=>r.id===session.id);
 if(existing){
  // A committed write whose UI readback failed may safely be acknowledged again.
  // The same ID with changed content is still an overwrite and must be refused.
  if(existing.created===session.created&&existing.label===session.label&&strings.every(s=>existing.takes[s]===session.takes[s]))return;
  throw Error('請另存新版本，不能覆寫原測試');
 }
 storage.setItem(sessionKey,JSON.stringify([...rows,session]));
}
export function sessionRows(session:TestSession|undefined,records:Measurement[]) {
 return strings.map(s=>{const matches=records.filter(r=>r.id===session?.takes[s]);return matches.length===1&&matches[0].string===s?matches[0]:undefined;});
}
export function complete(session:TestSession|undefined,records:Measurement[]):boolean {return sessionRows(session,records).every(Boolean);}
export function pairSessions(a:TestSession|undefined,b:TestSession|undefined,records:Measurement[]) {
 const ar=sessionRows(a,records),br=sessionRows(b,records);
 return strings.map((string,i)=>({string,a:ar[i],b:br[i],compatible:!!ar[i]&&!!br[i]&&ar[i]!.id!==br[i]!.id&&ar[i]!.pitch===br[i]!.pitch&&(ar[i]!.tuningHz??440)===(br[i]!.tuningHz??440)}));
}

/** A session may be complete yet unsuitable for a four-string balance summary. */
export function sessionConditionIssues(session:TestSession|undefined,records:Measurement[]):string[] {
 const rows=sessionRows(session,records).filter((r):r is Measurement=>!!r);
 if(!rows.length)return [];
 const fields=['instrument','bow','microphone','distance','gain','room'] as const;
 const issues:string[]=[];
 if(new Set(rows.map(r=>r.tuningHz??440)).size>1)issues.push('同次測試混用了不同 A4，不能作整體平衡比較');
 if(rows.some(r=>!Number.isFinite(r.metrics?.rmsDbfs)))issues.push('含靜音或無有效電平，無法計算完整平衡');
 if(fields.some(k=>rows.some(r=>!r.profile?.[k]?.trim())))issues.push('錄音條件有未知值，尚不能確認整次測試條件一致');
 if(fields.some(k=>new Set(rows.map(r=>r.profile?.[k])).size>1)||new Set(rows.map(r=>r.dynamic)).size>1||new Set(rows.map(r=>r.technique)).size>1)issues.push('同次測試的裝置、位置或演奏條件不同，不能作整體平衡比較');
 return issues;
}

/** Single source of truth for the UI's full-session summary gate. */
export function comparisonIssues(a:TestSession|undefined,b:TestSession|undefined,records:Measurement[]):string[] {
 const issues=[...sessionConditionIssues(a,records),...sessionConditionIssues(b,records)];
 if(!complete(a,records)||!complete(b,records))issues.push('缺少四弦來源，不能提供完整比較');
 if(a&&b&&a.id===b.id)issues.push('請選擇兩次不同測試');
 for(const pair of pairSessions(a,b,records)) {
  const {a:left,b:right,string}=pair;
  if(!left||!right)continue;
  if(left.id===right.id)issues.push(`${string} 弦沿用同一採樣，不是兩次錄製`);
  if(!pair.compatible&&left.id!==right.id)issues.push(`${string} 弦音高或 A4 不同`);
  if(['instrument','bow','microphone','distance','gain','room'].some(k=>left.profile?.[k as keyof Measurement['profile']]!==right.profile?.[k as keyof Measurement['profile']])||left.dynamic!==right.dynamic||left.technique!==right.technique||left.notes!==right.notes)issues.push(`${string} 弦兩次錄音或演奏條件不同，不能作完整平衡結論`);
 }
 return [...new Set(issues)];
}
