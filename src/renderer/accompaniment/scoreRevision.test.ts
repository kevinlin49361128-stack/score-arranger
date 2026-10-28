import { DOMParser as XmlParser, XMLSerializer } from '@xmldom/xmldom';
import { beforeAll, afterAll, vi, expect, it } from 'vitest';
import { Midi } from '@tonejs/midi';
import { practiceMidi } from './practiceExport';
import { DEFAULT_PRACTICE } from './practice';
import { DEMO_MUSIC_XML } from './demo';
import { compileAccompaniment } from './score';
import { originalMeasureIndex, setNoteTechnique, swapNotePart, unfoldManualRoute } from './scoreRevision';
beforeAll(()=>{vi.stubGlobal('DOMParser',XmlParser);vi.stubGlobal('XMLSerializer',XMLSerializer);});
afterAll(()=>vi.unstubAllGlobals());
const compile=(xml:string)=>compileAccompaniment(xml,'Violin','Viola');
it('sets, replaces and removes exact-note technical notation without changing sound',()=>{
 const original=compile(DEMO_MUSIC_XML);
 const edited=setNoteTechnique(DEMO_MUSIC_XML,'Violin',1,'3','down-bow');
 expect(edited).toContain('<fingering>3</fingering>');expect(edited).toContain('<down-bow');
 expect(compile(edited).solo).toEqual(original.solo);
 const next=setNoteTechnique(edited,'Violin',1,'2','up-bow');expect(next).not.toContain('down-bow');expect(next).not.toContain('<fingering>3');
 const cleared=setNoteTechnique(next,'Violin',1,'','');expect(cleared).not.toContain('fingering');expect(cleared).not.toContain('up-bow');
 expect(DEMO_MUSIC_XML).not.toContain('fingering');
});
it('swaps equal-onset equal-duration parts without changing timeline',()=>{
 const before=compile(DEMO_MUSIC_XML),after=compile(swapNotePart(DEMO_MUSIC_XML,'Violin',0,'Viola'));
 expect(after.solo[0].pitches).toEqual(before.accompaniment[0].pitches);
 expect(after.accompaniment[0].pitches).toEqual(before.solo[0].pitches);
 expect(after.solo.slice(1)).toEqual(before.solo.slice(1));expect(after.duration).toBe(before.duration);
});
it('rejects unequal duration, same part, invalid technical values and connected notes',()=>{
 expect(()=>swapNotePart(DEMO_MUSIC_XML,'Violin',4,'Viola')).toThrow('同時值');
 expect(()=>swapNotePart(DEMO_MUSIC_XML,'Violin',0,'Violin')).toThrow('不同');
 expect(()=>setNoteTechnique(DEMO_MUSIC_XML,'Violin',0,'5','')).toThrow();
 expect(()=>swapNotePart(DEMO_MUSIC_XML.replace('<note id="v1">','<note id="v1"><tie type="start"/>'),'Violin',0,'Viola')).toThrow('連線');
});
it('unfolds an explicitly authored D.C./Coda route and preserves source mapping',()=>{
 const marked=DEMO_MUSIC_XML.replace('<note id="v1">','<direction><direction-type><words>D.C. al Fine</words></direction-type><sound dacapo="yes"/></direction><note id="v1">');
 expect(()=>compile(marked)).toThrow();
 const unfolded=unfoldManualRoute(marked,'1,2,1,4');const result=compile(unfolded),original=compile(DEMO_MUSIC_XML);
 expect(result.duration).toBe(16);expect(result.solo.filter(n=>n.quarter===8)[0].pitches).toEqual(original.solo[0].pitches);
 expect(originalMeasureIndex(unfolded,2)).toBe(0);expect(originalMeasureIndex(unfolded,3)).toBe(3);
 expect(unfolded).not.toContain('dacapo=');expect(unfolded).not.toContain('D.C.');expect(unfolded).toContain('v1__visit3');
});
it('retains inherited attributes when starting at a later measure and rejects invalid routes',()=>{
 expect(compile(unfoldManualRoute(DEMO_MUSIC_XML,'3,4')).duration).toBe(8);
 for(const route of ['','0','5','1,no','1,2.5'])expect(()=>unfoldManualRoute(DEMO_MUSIC_XML,route)).toThrow();
});
it('restores inherited dynamics rather than carrying the last visited section into a jump',()=>{
 const xml=DEMO_MUSIC_XML.replace('<note id="v5">','<direction><direction-type><dynamics><ff/></dynamics></direction-type></direction><note id="v5">');
 const original=compile(xml),expanded=compile(unfoldManualRoute(xml,'2,1,3'));
 expect(expanded.solo.find(n=>n.quarter===4)?.velocity).toBe(original.solo[0].velocity);
 expect(expanded.solo.find(n=>n.quarter===8)?.velocity).toBe(original.solo.find(n=>n.quarter===8)?.velocity);
});

it('explicit repeated traversal survives final MIDI with exact ordered pitch/onset/duration',()=>{
 const compiled=compile(unfoldManualRoute(DEMO_MUSIC_XML,'1,2,1,2,3,4'));
 const midi=new Midi(practiceMidi(compiled,0,{...DEFAULT_PRACTICE,end:compiled.duration},120,'both'));
 for(const [i,side] of (['solo','accompaniment'] as const).entries()){
  const expected=compiled[side].filter(n=>n.pitches.length);expect(midi.tracks[i].notes).toHaveLength(expected.length);
  midi.tracks[i].notes.forEach((n,j)=>{expect(n.midi).toBe(expected[j].pitches[0]);expect(n.time).toBeCloseTo(expected[j].quarter*.5,5);expect(n.duration).toBeCloseTo(expected[j].duration*.5,5);});
 }
});
it('technical edits keep unrelated slurs and ties',()=>{
 const xml=DEMO_MUSIC_XML.replace('<note id="v1">','<note id="v1"><tie type="start"/>').replace('</note>','<notations><tied type="start"/><slur type="start" number="1"/></notations></note>');
 const revised=setNoteTechnique(xml,'Violin',0,'2','up-bow');expect(revised).toContain('<slur');expect(revised).toContain('<tied');expect(revised).toContain('<tie ');
});
