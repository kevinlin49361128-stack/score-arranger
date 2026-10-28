import {describe,it,expect} from "vitest";
import {readComparisonSelection,reconcileComparisonSelection,writeComparisonSelection} from "./comparisonSelection";
describe("comparison selection persistence",()=>{
 it("round trips two saved measurements and before/after mode without audio",()=>{
  const data=new Map<string,string>();const storage={getItem:(k:string)=>data.get(k)??null,setItem:(k:string,v:string)=>{data.set(k,v);}};
  const value={a:"existing-a",b:"existing-b",mode:"change" as const};expect(writeComparisonSelection(storage,value)).toBe(true);
  expect(reconcileComparisonSelection(readComparisonSelection(storage),["existing-a","existing-b","third"])).toEqual(value);
 });
 it("keeps valid side when other side was removed or a transient reference",()=>expect(reconcileComparisonSelection({a:"saved",b:"reference",mode:"strings"},["saved"])).toEqual({a:"saved",b:"",mode:"strings"}));
 it("accepts empty selection and rejects malformed types and modes",()=>{
  expect(readComparisonSelection({getItem:()=>'{"a":42,"b":null,"mode":"bad"}'})).toEqual({a:"",b:"",mode:"strings"});
  expect(readComparisonSelection({getItem:()=>"not json"})).toEqual({a:"",b:"",mode:"strings"});
 });
 it("handles denied storage without losing in-memory measurements",()=>{
  expect(readComparisonSelection({getItem:()=>{throw Error("denied");}}).a).toBe("");
  expect(writeComparisonSelection({setItem:()=>{throw Error("quota");}},{a:"a",b:"b",mode:"strings"})).toBe(false);
 });
});
