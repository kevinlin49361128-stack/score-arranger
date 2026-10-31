import { getPlaybackPrefs } from "/src/renderer/stores/playbackPrefsStore";
import { safeTuning } from "/src/renderer/utils/tuning";
import type { AudioFrame } from "/src/renderer/accompaniment/audio";
import type { FollowState } from "/src/renderer/accompaniment/follower";
import type { AccompanimentNote } from "/src/renderer/accompaniment/score";
// Same radix-2 transform as timbre analysis; isolated experimental implementation.
function powers(samples: Float32Array): Float64Array {
	const n = samples.length,
		real = Float64Array.from(
			samples,
			(v, i) => v * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1))),
		),
		imag = new Float64Array(n);
	for (let i = 1, j = 0; i < n; i++) {
		let bit = n >> 1;
		for (; j & bit; bit >>= 1) j ^= bit;
		j ^= bit;
		if (i < j) [real[i], real[j]] = [real[j], real[i]];
	}
	for (let size = 2; size <= n; size *= 2)
		for (let base = 0; base < n; base += size)
			for (let j = 0; j < size / 2; j++) {
				const angle = (-2 * Math.PI * j) / size,
					a = base + j,
					b = a + size / 2;
				const re = real[b] * Math.cos(angle) - imag[b] * Math.sin(angle),
					im = real[b] * Math.sin(angle) + imag[b] * Math.cos(angle);
				real[b] = real[a] - re;
				imag[b] = imag[a] - im;
				real[a] += re;
				imag[a] += im;
			}
	return Float64Array.from(
		real.slice(0, n / 2 + 1),
		(v, i) => (v * v + imag[i] * imag[i]) / (n * n),
	);
}
export function sequenceEvidence(samples:Float32Array, a4 = 440):{evidence:number[];rms:number;shortRms:number} {
 if(samples.length!==4096||samples.some(x=>!Number.isFinite(x)))throw Error("驗證音訊需要4096個有效取樣");
 const mean=samples.reduce((a,b)=>a+b,0)/4096;
 const spectrum=Array.from(powers(samples.map(x=>x-mean)),x=>Math.sqrt(x)*4096);
 const power=spectrum.slice(4,680).map(x=>x*x+1e-12);
 const flatness=Math.exp(power.reduce((a,b)=>a+Math.log(b),0)/power.length)/(power.reduce((a,b)=>a+b,0)/power.length);
 const rms=Math.sqrt(samples.reduce((a,b)=>a+b*b,0)/4096),shortRms=Math.sqrt(samples.slice(-480).reduce((a,b)=>a+b*b,0)/480);
 if(flatness>.20)return {evidence:Array(49).fill(0),rms:0,shortRms};
 const reflect=(i:number)=>i<0?-i-1:i>=spectrum.length?2*spectrum.length-i-1:i;
 const whitened=spectrum.map((x,i)=>{const local=Array.from({length:31},(_,j)=>spectrum[reflect(i+j-15)]).sort((a,b)=>a-b);return Math.log1p(x/(local[15]+.02));});
 const peaks=whitened.map((x,i)=>Math.max(x,whitened[reflect(i-1)],whitened[reflect(i+1)]));
 const scores=Array.from({length:49},(_,i)=>{let sum=0;for(let h=1;h<=8;h++)sum+=peaks[Math.min(2048,Math.round(safeTuning(a4)*2**((i+48-69)/12)*h*4096/48000))]/Math.sqrt(h);return sum;});
 const max=Math.max(...scores);return {evidence:scores.map(x=>Math.exp((x-max)*.7)),rms,shortRms};
}
interface Hypothesis {index:number;entered:number;cost:number;tempo:number}
/** File-only experiment. No device access, synthesis or persistent storage. */
export class SequenceShadowFollower {
 private beam:Hypothesis[];
 private cursor=-1;private pending=-1;private confirmations=0;private lastTime:number;
 private lastAvailable=-Infinity;private lastSequence=-1;private lastFirst=-1;
 private envelope:number[]=[];private lastOnset=-Infinity;private silentSince:number|null=null;private ambiguitySince:number|null=null;
 private current:FollowState;private terminal=false;
 /** `onset` is a legacy alias for a beam-entry timestamp, NOT an acoustic attack.
  * Availability remains causal window-end time; never subtract a fitted latency. */
 readonly events:Array<{index:number;available:number;onset:number;hypothesisEnteredAt:number;confirmedAt:number;referenceQuarter:number;phaseReferenceAt:number;acousticOnset:null}>=[];
 private notes:AccompanimentNote[];
 private authorized:Hypothesis|null=null;
 /** Diagnostic proposals do not by themselves authorize a new accompaniment event. */
 readonly proposals:Array<{index:number;available:number;decision:"defer"|"rollback"|"authorize"}>=[];
 private deferred=-1;
 private phaseProposal:{index:number;entered:number;expectedAt:number}|null=null;
 constructor(notes:AccompanimentNote[],bpm:number,start:number,private startTime:number, private readonly tuningHz = getPlaybackPrefs().tuningHz){
  this.notes=notes.filter(n=>n.quarter+n.duration>start);
  if(!this.notes.length||this.notes.some(n=>n.pitches.length!==1||n.pitches[0]<48||n.pitches[0]>96||n.fermata)||this.notes[0].quarter!==start)throw Error("多候選驗證僅支援C3–C7單音、無休止或延長記號，請從音符起點開始");
  this.beam=[{index:0,entered:startTime,cost:0,tempo:60/bpm}];this.lastTime=startTime;
  this.current={status:"countin",quarter:start,bpm,confidence:0,reason:"shadow_countin",anchorQuarter:start,anchorTime:startTime};
 }
 update(frame:AudioFrame):FollowState {
  if(this.terminal)return this.current;
  if(frame.sampleRate!==48000||frame.samples.length!==4096||!Number.isFinite(frame.availableTime)||Math.abs(frame.availableTime-(this.startTime+(frame.firstSample+4096)/48000))>1e-7||frame.sequence!==this.lastSequence+1||frame.firstSample<=this.lastFirst||frame.discontinuity)return this.hold("shadow_invalid_frame");
  this.lastSequence=frame.sequence;this.lastFirst=frame.firstSample;this.lastAvailable=frame.availableTime;
  const t=frame.availableTime,dt=t-this.lastTime;this.lastTime=t;
  const {evidence,rms,shortRms}=sequenceEvidence(frame.samples, this.tuningHz);
  const onset=this.envelope.length>=4&&shortRms>Math.max(.005,Math.min(...this.envelope.slice(-4))*1.8)&&t-this.lastOnset>.12;
  if(onset)this.lastOnset=t;this.envelope.push(shortRms);if(this.envelope.length>4)this.envelope.shift();
  const supported=Math.max(0,...this.beam.flatMap(h=>this.notes.slice(h.index,h.index+3).map(n=>evidence[n.pitches[0]-48])));
  if(rms<.003||supported<.10){this.ambiguitySince=null;for(const h of this.beam)h.entered+=dt;this.silentSince??=t;this.current={...this.current,status:"recovering",confidence:0,reason:"shadow_wait_evidence"};return this.current;}
  this.silentSince=null;
  const candidates=new Map<number,Hypothesis>();
  for(const h of this.beam)for(const jump of [0,1,2]){
   const index=h.index+jump;if(index>=this.notes.length)continue;const elapsed=t-h.entered;if(jump&&elapsed<.10)continue;
   let cost=h.cost-Math.log(Math.max(.015,evidence[this.notes[index].pitches[0]-48])),tempo=h.tempo,entered=h.entered;
   if(jump){const expected=this.notes.slice(h.index,index).reduce((s,n)=>s+n.duration,0)*tempo;cost+=2+(jump===2?1.3:0)+Math.min(4,Math.abs(Math.log(Math.max(.08,elapsed)/Math.max(.08,expected))));
    if(jump===1&&this.notes[index].pitches[0]===this.notes[h.index].pitches[0]){if(t-this.lastOnset>.10)continue;cost-=4;}
    entered=t;if(jump===1)tempo=.8*tempo+.2*Math.min(1.5,Math.max(.20,elapsed/this.notes[h.index].duration));}
   if(!candidates.has(index)||cost<candidates.get(index)!.cost)candidates.set(index,{index,cost,tempo,entered});
  }
  this.beam=[...candidates.values()].sort((a,b)=>a.cost-b.cost).slice(0,12);const floor=this.beam[0].cost;for(const h of this.beam)h.cost-=floor;
  const best=this.beam[0],confidence=1-Math.exp(-(this.beam[1]?.cost??10));
  if(best.index===this.pending)this.confirmations++;else{this.pending=best.index;this.confirmations=1;}
  // Isolated candidate: retain the authorized phase and an early sequence
  // hypothesis. Future distinct score progression can corroborate a phase shift;
  // return to the prior pitch rejects it. This is NOT a historical tempo median.
  if(this.authorized && best.index>this.cursor){
   const prior=this.notes[this.cursor];
   const priorPhase=this.cursor===0?this.authorized.entered:this.authorized.entered-2048/48000;
   const expectedAt=priorPhase+(this.notes[best.index].quarter-prior.quarter)*this.authorized.tempo;
   if(!this.phaseProposal && best.entered-2048/48000<expectedAt-.04){
    this.phaseProposal={index:best.index,entered:best.entered,expectedAt};
   }
   if(this.phaseProposal){
    const proposal=this.phaseProposal, priorSupport=evidence[prior.pitches[0]-48];
    const proposalSupport=evidence[this.notes[proposal.index].pitches[0]-48];
    if(priorSupport>.6 && priorSupport>proposalSupport*2){
     this.beam=[{...this.authorized,cost:0}];this.pending=this.cursor;this.confirmations=3;
     this.phaseProposal=null;this.deferred=-1;
     this.current={...this.current,status:"tracking",quarter:prior.quarter+Math.min(prior.duration,Math.max(0,t-priorPhase)/this.authorized.tempo),bpm:60/this.authorized.tempo,anchorQuarter:prior.quarter,anchorTime:priorPhase,reason:"phase_hypothesis_rejected",confidence:priorSupport};
     return this.current;
    }
    const corroborated=best.index>proposal.index && this.notes[best.index].pitches[0]!==this.notes[proposal.index].pitches[0] && this.confirmations>=3 && confidence>=.75;
    if(t<proposal.expectedAt && !corroborated){
     this.current={...this.current,status:"coast",quarter:prior.quarter+Math.min(prior.duration,Math.max(0,t-priorPhase)/this.authorized.tempo),bpm:60/this.authorized.tempo,anchorQuarter:prior.quarter,anchorTime:priorPhase,reason:"phase_hypotheses_pending",confidence};
     return this.current;
    }
    this.phaseProposal=null;
   }
  }
  // Keep the existing 80/20 tempo estimate. A very early score transition may
  // be a wrong/ornamental note, not a new tempo: retain the last authorized
  // anchor until it has persistent acoustic support. The beam may speculate.
  if(this.authorized && best.index>this.cursor){
   const prior=this.notes[this.cursor],phase=best.entered-2048/48000;
   const priorPhase=this.cursor===0?this.authorized.entered:this.authorized.entered-2048/48000;
   const expected=(this.notes[best.index].quarter-prior.quarter)*this.authorized.tempo;
   const early=phase-priorPhase < expected*.65;
   if(early || this.deferred===best.index){
    if(this.deferred!==best.index){this.deferred=best.index;this.proposals.push({index:best.index,available:t,decision:"defer"});}
    const priorSupport=evidence[prior.pitches[0]-48],nextSupport=evidence[this.notes[best.index].pitches[0]-48];
    if(priorSupport>.6 && priorSupport>nextSupport*2){
     this.proposals.push({index:best.index,available:t,decision:"rollback"});
     this.beam=[{...this.authorized,cost:0}];this.pending=this.cursor;this.confirmations=3;this.deferred=-1;
     this.current={...this.current,status:"tracking",quarter:prior.quarter+Math.min(prior.duration,Math.max(0,t-priorPhase)/this.authorized.tempo),bpm:60/this.authorized.tempo,anchorQuarter:prior.quarter,anchorTime:priorPhase,reason:"shadow_proposal_rejected",confidence:priorSupport};
     return this.current;
    }
    if(t-best.entered<.22 || nextSupport<.6){
     this.current={...this.current,status:"coast",quarter:prior.quarter+Math.min(prior.duration,Math.max(0,t-priorPhase)/this.authorized.tempo),bpm:60/this.authorized.tempo,anchorQuarter:prior.quarter,anchorTime:priorPhase,reason:"shadow_early_proposal",confidence};
     return this.current;
    }
   }
  }
  if(this.confirmations>=3&&confidence>=.75&&best.index>this.cursor){this.authorized={...best};this.deferred=-1;this.proposals.push({index:best.index,available:t,decision:"authorize"});this.cursor=best.index;this.events.push({index:best.index,available:t,onset:best.entered,hypothesisEnteredAt:best.entered,confirmedAt:t,referenceQuarter:this.notes[best.index].quarter,phaseReferenceAt:best.index===0?best.entered:best.entered-2048/48000,acousticOnset:null});}
  const note=this.notes[best.index];
  // A bounded, expected next-note hypothesis is a handoff, not loss of input.
  // Keep the last supported timing anchor until confirmation; do not cut active voices.
  const ambiguous=this.confirmations<3||confidence<.75;
  if(ambiguous && best.index>=this.cursor && best.index<=this.cursor+1) {
   this.ambiguitySince??=t;
   if(t-this.ambiguitySince<=.12){
    this.current={...this.current,status:"coast",quarter:Math.max(this.current.quarter,this.current.anchorQuarter+(t-this.current.anchorTime)*this.current.bpm/60),reason:"shadow_normal_handoff",confidence};
    return this.current;
   }
  }else this.ambiguitySince=null;
  // Spectral evidence describes the Hann window centre, while `entered` and
  // confirmation retain causal availability timestamps. This is a DSP clock
  // reference, NOT a fitted acoustic/bow-onset estimate. The initial anchor is
  // explicitly supplied and must not be shifted.
  const phaseAnchor=best.index===0?best.entered:best.entered-2048/48000;
  this.current={status:this.confirmations>=3&&confidence>=.75?"tracking":"recovering",quarter:note.quarter+Math.min(note.duration,Math.max(0,t-phaseAnchor)/best.tempo),bpm:60/best.tempo,confidence,reason:"shadow_sequence",anchorQuarter:note.quarter,anchorTime:phaseAnchor};
  if(this.cursor===this.notes.length-1&&t-best.entered>=note.duration*best.tempo){this.current.status="ended";this.current.reason="shadow_reference_end";this.terminal=true;}
  return this.current;
 }
 confirmedWindow():{start:number;end:number}|null {
  const note=this.notes[this.cursor];
  return this.current.status==="tracking"&&note&&this.current.anchorQuarter===note.quarter
   ?{start:note.quarter,end:note.quarter+note.duration}:null;
 }
 private hold(reason:string):FollowState {this.terminal=true;this.current={...this.current,status:"hold",confidence:0,reason};return this.current;}
 tick(now:number):FollowState {
  if(this.terminal||now<this.startTime)return this.current;
  if(now-Math.max(this.startTime,this.lastAvailable)>.15)return this.hold("shadow_capture_timeout");
  if(this.silentSince!==null&&now-this.silentSince>8)return this.hold("shadow_manual_restart");
  if(this.current.status==="tracking"||this.current.status==="coast") {
   // The pending beam may already point to a different (even final) note.
   // Expire the confirmed timing anchor, never borrow a candidate's duration
   // or its final-note exemption before that candidate has been authorized.
   const note=this.notes[this.cursor];
   if(note && note.quarter===this.current.anchorQuarter && this.cursor<this.notes.length-1 && now>=this.current.anchorTime+note.duration*60/this.current.bpm) {
    const expired=now>=this.current.anchorTime+note.duration*60/this.current.bpm+.12;
    this.current={...this.current,status:expired?"recovering":"coast",reason:"shadow_next_attack_pending",confidence:expired?0:this.current.confidence};
   }
  }
  return this.current;
 }
}
