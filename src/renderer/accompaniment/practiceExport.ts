import { Midi } from "@tonejs/midi";
import { PresetClock, type PracticeSettings, validatePractice } from "./practice";
import type { CompiledAccompaniment } from "./score";

/** Render an explicit single traversal excerpt. Original notation remains untouched. */
export function practiceMidi(score:CompiledAccompaniment,start:number,settings:PracticeSettings,bpm:number,role:"solo"|"accompaniment"|"both"):Uint8Array {
  validatePractice(settings,start,score.duration);
  const clock=new PresetClock(score.duration,bpm,settings.tempo),midi=new Midi();
  midi.header.setTempo(120); // Seconds below are encoded into MIDI's fixed timing basis.
  for(const side of role==='both'?['solo','accompaniment'] as const:[role]){
    const track=midi.addTrack();track.name=side==='solo'?'主奏':'伴奏';track.instrument.number=side==='solo'?40:41;
    for(const n of score[side]){
      const on=Math.max(start,n.quarter),off=Math.min(settings.end,n.quarter+n.duration);
      if(off<=on)continue;
      const time=clock.at(on)-clock.at(start),duration=clock.at(off,false)-clock.at(on);
      if(duration<=0)continue;
      for(const pitch of n.pitches)track.addNote({midi:pitch,time,duration,velocity:n.velocity/127});
    }
  }
  return midi.toArray();
}
