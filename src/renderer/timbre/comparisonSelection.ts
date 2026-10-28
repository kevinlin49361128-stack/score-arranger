import type { ComparisonMode } from "./comparison";
export interface ComparisonSelection { a: string; b: string; mode: ComparisonMode }
const KEY="score-arranger.timbre.comparison.v1";
const empty=():ComparisonSelection=>({a:"",b:"",mode:"strings"});
export function readComparisonSelection(storage: Pick<Storage,"getItem">):ComparisonSelection {
 try {
  const value=JSON.parse(storage.getItem(KEY)||"null");
  if(!value||typeof value!=="object")return empty();
  return {a:typeof value.a==="string"?value.a:"",b:typeof value.b==="string"?value.b:"",mode:value.mode==="change"?"change":"strings"};
 } catch{return empty();}
}
/** Only persisted measurements are restorable; reference samples are session-local. */
export function reconcileComparisonSelection(value:ComparisonSelection,ids:Iterable<string>):ComparisonSelection {
 const valid=new Set(ids);return {...value,a:valid.has(value.a)?value.a:"",b:valid.has(value.b)?value.b:""};
}
export function writeComparisonSelection(storage:Pick<Storage,"setItem">,value:ComparisonSelection):boolean {
 try{storage.setItem(KEY,JSON.stringify(value));return true;}catch{return false;}
}
