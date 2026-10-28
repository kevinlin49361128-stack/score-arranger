import { it, expect } from "vitest";
import { Midi } from "@tonejs/midi";
import { practiceMidi } from "./practiceExport";
import { DEFAULT_PRACTICE } from "./practice";
import type { CompiledAccompaniment } from "./score";
it('exports selected roles and clips a sustain at both excerpt boundaries without changing source',()=>{
 const n={id:'n',sourceId:'n',occurrence:0,measure:'1',quarter:0,duration:8,pitches:[69],velocity:80};
 const score:CompiledAccompaniment={title:'test',bpm:120,duration:8,solo:[n],accompaniment:[{...n,id:'a',pitches:[60]}],parts:[],warnings:[]};
 const before=JSON.stringify(score),bytes=practiceMidi(score,2,{...DEFAULT_PRACTICE,end:6},120,'both'),m=new Midi(bytes);
 expect(m.tracks).toHaveLength(2);expect(m.tracks[0].notes[0].midi).toBe(69);
 expect(m.tracks[0].notes[0].time).toBe(0);expect(m.tracks[0].notes[0].duration).toBeCloseTo(2);
 expect(m.tracks[1].notes[0].midi).toBe(60);expect(JSON.stringify(score)).toBe(before);
});
