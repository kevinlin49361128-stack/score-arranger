import { expect, it } from "vitest";
import { analyze } from "./analysis";
import { features, interpret, balance } from "./interpretation";
import type { Measurement } from "./storage";
function take(id:string,bright=false,amplitude=.2):Measurement {
 const rate=16000,samples=Float32Array.from({length:rate},(_,i)=>amplitude*(Math.sin(2*Math.PI*440*i/rate)+(bright?.7:.1)*Math.sin(2*Math.PI*2200*i/rate)));
 return {id,created:"2026-10-23T00:00:00Z",sessionLabel:"test",profile:{instrument:"琴",strings:"弦",changed:"",bow:"弓",microphone:"mic",distance:"1m",gain:"固定",room:"room"},string:bright?"E":"A",pitch:"A4",dynamic:"mf",technique:"長弓",notes:"同一演奏者",filename:"synth.wav",original:new Blob(),metrics:analyze(samples,rate,0,1,440)};
}
it("同音高重測才產生亮度趨勢，振幅本身不造成音色變化",()=>{
 const rows=[0,1,2].flatMap(i=>[take(`a${i}`),take(`b${i}`,true)]);
 expect(interpret(rows[0],rows[1],rows,"strings").labels.join()).toContain("較明亮的候選趨勢");
 expect(interpret(rows[1],rows[0],rows,"strings").labels.join()).toContain("偏暖的候選趨勢");
 const quiet=take('q',false,.1),loud=take('l',false,.2);loud.string="E";
 const report=interpret(quiet,loud,[quiet,loud],"strings");
 expect(report.evidence!.levelDelta).toBeCloseTo(6.0206,3);expect(report.evidence!.centroidDelta).toBeCloseTo(0,4);expect(report.labels.join()).not.toContain("候選趨勢");
});
it("不同音高、同筆、缺條件、外部參考、無效品質不做暖亮結論",()=>{
 const a=take('a'),b=take('b',true),rows=[a,b];
 expect(interpret(a,{...b,pitch:"E5"},rows,"strings").evidence).toBeNull();
 expect(interpret(a,a,rows,"strings").evidence).toBeNull();
 for(const changed of [{...b,profile:{...b.profile,microphone:""}},{...b,reference:{kind:"sample" as const,source:"test",license:"CC0",attribution:"test"}}]) {
  expect(interpret(a,changed,[a,a,a,changed,changed,changed],"strings").labels.join()).not.toContain("候選趨勢");
 }
 expect(features({...a,metrics:{...a.metrics,warnings:["原始錄音接近或已削波"]}})).toBeNull();
 expect(features({...a,metrics:{...a.metrics,rms:0}})).toBeNull();
 expect(features({...a,metrics:{...a.metrics,harmonics:[NaN]}})).toBeNull();
});
it("重測波動大時不宣稱穩定暖亮趨勢，同一群組不能充當兩獨立組",()=>{
 const a=take('a'),b=take('b',true),c=take('c',true);c.metrics={...a.metrics};
 const rows=[a,{...a,id:'a2'},{...a,id:'a3'},b,{...b,id:'b2'},c];
 expect(interpret(a,b,rows,"strings").labels.join()).not.toContain("較明亮的候選趨勢");
 expect(interpret(a,{...a,id:'a2'},rows,"strings").labels.join()).not.toContain("候選趨勢");
});
it("換弦模式必須明確前後；同批概覽不混不同設備與參考",()=>{
 const a=take('a'),b=take('b',true);b.string=a.string;
 const rows=[a,{...a,id:'a2'},{...a,id:'a3'},b,{...b,id:'b2'},{...b,id:'b3'}];
 expect(interpret(a,b,rows,"change").labels.join()).not.toContain("候選趨勢");
 const before=rows.slice(0,3).map(r=>({...r,stage:"before" as const})),after=rows.slice(3).map(r=>({...r,stage:"after" as const}));
 expect(interpret(before[0],after[0],[...before,...after],"change").labels.join()).toContain("較明亮的候選趨勢");
 const other={...b,id:'other',profile:{...b.profile,microphone:'other'}};
 expect(balance([a,b,other],a)[0].count).toBe(2);
 expect(balance([{...a,reference:{kind:"sample",source:"x",license:"x",attribution:"x"}}],a)).toEqual([]);
});
