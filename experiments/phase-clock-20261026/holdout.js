export {generate,run} from './runner.js';
let seed=27183;const bpm=Array.from({length:64},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return 120*(.76+.48*seed/4294967296);});
export const specs=[
 {id:'new_continuous14',bpm:Array(64).fill(120),continuous:{amplitude:.14,period:5}},
 {id:'new_seed27183',bpm},
 {id:'new_step',bpm:Array.from({length:64},(_,i)=>[120,144,90,126][i/16|0])}
];
