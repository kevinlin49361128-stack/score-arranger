import { PitchDetector } from "pitchy";
import type { AudioFrame } from "./audio";
import type { CompiledAccompaniment } from "./score";

/** Deliberately narrow: a new monophonic attack at the selected start, no pickup guessing. */
export function soundStartTarget(score: CompiledAccompaniment | null, start: number, bpm: number): { pitch?: number; reason: string } {
  if (!score) return { reason: "請先選擇樂譜與聲部。" };
  const notes = score.solo.filter(n => n.pitches.length && n.quarter <= start + 1e-8 && n.quarter + n.duration > start + 1e-8);
  if (notes.length !== 1 || notes[0].pitches.length !== 1) return { reason: "此起點是休止或多音；請改選單音起點，或使用手動／預備拍開始。" };
  const note = notes[0];
  if (Math.abs(note.quarter-start)>1e-8) return { reason: "請選擇主奏音符的起音位置，不能從長音中途感應。" };
  if (note.duration * 60 / bpm < .5) return { reason: "起點音太短；請選至少半秒的單音，或手動開始。" };
  return { pitch: note.pitches[0], reason: "" };
}
export type StartEvidence = { onsetTime: number; confirmedTime: number };
export type StartStatus = "quiet" | "ready" | "matching" | "triggered";

/** Causal PCM gate. Silence must precede the attack; wrong/noisy attacks consume that silence. */
export class SoundStartGate {
  status: StartStatus = "quiet";
  private quietSince: number | null = null;
  private onsetTime: number | null = null;
  private matchingSince: number | null = null;
  private lastTime = -Infinity;
  private lastSequence: number | null = null;
  private detector: ReturnType<typeof PitchDetector.forFloat32Array> | null = null;
  private size = 0;
  constructor(readonly pitch: number, readonly tuningHz: number) {
    if (!Number.isFinite(pitch) || pitch<36 || pitch>100 || ![415,440,442].includes(tuningHz)) throw Error("起奏音高或標準音不支援。");
  }
  feed(frame: AudioFrame): StartEvidence | null {
    if (this.status === "triggered") return null;
    if (frame.discontinuity || !Number.isFinite(frame.availableTime) || frame.availableTime <= this.lastTime ||
      (this.lastSequence !== null && frame.sequence !== this.lastSequence+1) ||
      !Number.isFinite(frame.sampleRate) || frame.sampleRate < 8000 || frame.samples.length<512 ||
      !Number.isFinite(frame.rms) || frame.samples.some(v=>!Number.isFinite(v))) throw Error("收音有缺段或無效資料，請取消後重試。");
    this.lastTime=frame.availableTime; this.lastSequence=frame.sequence;
    if (frame.rms < .003) {
      this.onsetTime=null; this.matchingSince=null;
      this.quietSince ??= frame.availableTime;
      this.status=frame.availableTime-this.quietSince>=.2 ? "ready" : "quiet";
      return null;
    }
    if (this.status === "quiet") { this.quietSince=null; return null; }
    if (this.status === "ready") {
      // Timestamp the first above-threshold sample, not the window centre. This is
      // an acoustic estimate (background noise/bow attack can still bias it).
      const attack=frame.samples.findIndex(v=>Math.abs(v)>=.003);
      this.onsetTime=(frame.firstSample+Math.max(0,attack))/frame.sampleRate;
      this.status="matching";
    }
    if (this.size!==frame.samples.length) { this.size=frame.samples.length; this.detector=PitchDetector.forFloat32Array(this.size); }
    const [frequency,clarity]=this.detector!.findPitch(frame.samples,frame.sampleRate);
    const cents=1200*Math.log2(frequency/(this.tuningHz*2**((this.pitch-69)/12)));
    if (clarity<.95 || !Number.isFinite(cents) || Math.abs(cents)>35) {
      this.matchingSince=null;
      // The first causal window still contains pre-attack silence. Allow it to fill,
      // but consume the armed silence if the attack stays wrong/noisy for 80 ms.
      if(frame.availableTime-this.onsetTime!>.08){this.status="quiet";this.quietSince=null;this.onsetTime=null;}
      return null;
    }
    this.matchingSince ??= frame.availableTime;
    if (frame.availableTime-this.matchingSince < .1) return null;
    this.status="triggered";
    return {onsetTime:this.onsetTime!,confirmedTime:frame.availableTime};
  }
}

export interface StartCapture {
  readonly now: number;
  startMic(feed: (frame: AudioFrame)=>void): Promise<void>;
  stopInput(): void;
}
/** Abort also invalidates a pending permission request via Audio's existing input generation. */
export async function waitForSoundStart(audio: StartCapture, gate: SoundStartGate, signal: AbortSignal,
  onStatus: (status: StartStatus)=>void): Promise<StartEvidence> {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let abort: (()=>void) | undefined;
  try {
    return await new Promise<StartEvidence>((resolve,reject)=>{
      let done=false;
      const finish=(error: Error | null, value?: StartEvidence)=>{
        if(done)return; done=true;
        if(error)reject(error); else resolve(value!);
      };
      abort=()=>finish(Error("已取消起奏待命。"));
      signal.addEventListener("abort",abort,{once:true});
      if(signal.aborted){abort();return;}
      timeout=setTimeout(()=>finish(Error("待命已逾 30 秒，收音已關閉；請重新待命。")),30000);
      void audio.startMic(frame=>{
        if(done || signal.aborted)return;
        try {
          if(audio.now-frame.availableTime>.15)throw Error("收音延遲過大，請重新待命。");
          const found=gate.feed(frame); onStatus(gate.status);
          if(found)finish(null,found);
        } catch(e) { finish(e instanceof Error?e:Error(String(e))); }
      }).catch(e=>finish(e instanceof Error?e:Error(String(e))));
    });
  } finally {
    if(timeout)clearTimeout(timeout);
    if(abort)signal.removeEventListener("abort",abort);
    audio.stopInput();
  }
}

/** Preserve the estimated attack's clock; join the remaining score, never replay the elapsed prefix. */
export function soundStartJoin(start: number, onsetTime: number, now: number, bpm: number, end: number) {
  const startTime=now+.12, startQuarter=start+(startTime-onsetTime)*bpm/60;
  if(![start,onsetTime,now,bpm,end].every(Number.isFinite)||onsetTime>now||now-onsetTime>.5||startQuarter>=end)
    throw Error("起奏確認太晚或已超出段落；請選較長的起點音再試。");
  return {startTime,startQuarter};
}
