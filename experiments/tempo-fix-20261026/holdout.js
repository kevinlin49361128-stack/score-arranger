export {generate,run} from './runner.js';
let seed=1397;const values=Array.from({length:64},()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return 120*(.7+.6*seed/4294967296);});
export const specs=[
 {id:'held_continuous18',bpm:Array(64).fill(120),continuous:{amplitude:.18,period:6}},
 {id:'held_seed1397',bpm:values},
 {id:'held_step',bpm:Array.from({length:64},(_,i)=>[120,156,96,132][i/16|0])}
];
