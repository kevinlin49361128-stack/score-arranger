import { describe,it,expect } from "vitest";
import { rehearsalPosition } from "./rehearsalPosition";
describe("rehearsal score position",()=>{
 const visits=[0,1,0,2].map((sourceIndex,occurrence)=>({sourceIndex,occurrence,label:String(sourceIndex+1),quarter:occurrence*4,duration:4}));
 it("maps repeat and alternate ending visits to XML indexes",()=>{expect([0,4,8,12].map(q=>rehearsalPosition(visits,q)?.sourceIndex)).toEqual([0,1,0,2]);});
 it("preserves occurrence at repeat entry and allows manual backward seek",()=>{expect(rehearsalPosition(visits,9)?.occurrence).toBe(2);expect(rehearsalPosition(visits,2)?.occurrence).toBe(0);});
 it("keeps final measure only on completion, never on unknown position",()=>{expect(rehearsalPosition(visits,16,true)?.sourceIndex).toBe(2);expect(rehearsalPosition(visits,4,true)?.sourceIndex).toBe(0);expect(rehearsalPosition(visits,16)).toBeUndefined();expect(rehearsalPosition(visits,NaN,true)).toBeUndefined();expect(rehearsalPosition(visits,-1,true)).toBeUndefined();});
});
