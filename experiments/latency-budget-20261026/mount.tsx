import {createRoot} from 'react-dom/client';
import {SequenceShadowPanel} from '../../src/renderer/accompaniment/SequenceShadowPanel';
import {SequenceShadowPanel as Baseline} from './BaselinePanel';
import {compileAccompaniment,listScoreParts} from '../../src/renderer/accompaniment/score';
import {DEMO_MUSIC_XML} from '../../src/renderer/accompaniment/demo';
export function mount(baseline:boolean){const parts=listScoreParts(DEMO_MUSIC_XML),score=compileAccompaniment(DEMO_MUSIC_XML,parts[0].id,parts[1].id);const div=document.createElement('div');document.body.appendChild(div);const Component=baseline?Baseline:SequenceShadowPanel;createRoot(div).render(<Component score={score} bpm={score.bpm} disabled={false}/>);}
import {SequenceShadowFollower} from '../../src/renderer/accompaniment/sequenceShadow';
export function installDelay(delays:Record<number,number>){
 const injected:Array<{frame:number;delay:number}>=[];let frames=0;const original=SequenceShadowFollower.prototype.update;
 SequenceShadowFollower.prototype.update=function(f){const result=original.call(this,f),delay=delays[++frames];if(delay){const start=performance.now();while(performance.now()-start<delay){}injected.push({frame:frames,delay});}return result;};return injected;
}
