import { PresetClock, type TempoPoint } from "./practice";
import { AdaptiveFollower, type FollowState } from "./follower";
import type { AudioFrame } from "./audio";
import type { CompiledAccompaniment } from "./score";

export interface SessionAudio {
  readonly now: number;
  schedule(id: string, pitches: number[], on: number, off: number, velocity: number, sustainVelocity?: number): void;
  cancel(id: string): void;
  cancelAll(): void;
  renewLease?(deadline: number): void;
}
export interface FollowDriver {
 update(frame: AudioFrame): FollowState;
 tick(now: number): FollowState;
 /** A causally confirmed score interval; no permission for future solo notes. */
 confirmedWindow?(): {start:number;end:number}|null;
}
export interface SessionOptions {
  /** Only the silent file-validation panel supplies this isolated driver. */
  shadowFollowerFactory?: () => FollowDriver;
  /** Experimental driver only: new attacks require a confirmed solo interval. */
  evidenceGatedStarts?: boolean;
  /** Experimental path only: join an unstarted event after recovery; never reattack a started occurrence. */
  reattackOnRecovery?: boolean;
  score: CompiledAccompaniment;
  bpm: number;
  startQuarter: number;
  startTime: number;
  adaptive: boolean;
  silentRecovery?: boolean;
  stereoEvidence?: boolean;
  countInBeats?: number;
  endQuarter?: number;
  tempo?: TempoPoint[];
  timedFermatas?: boolean;
  soloLevel?: number;
  accompanimentLevel?: number;
}
export interface SessionSnapshot extends FollowState {
  scheduled: number;
  played: number;
  late: number;
  frames: number;
}
interface Scheduled { on: number; off: number; started: boolean }
let nextEpoch = 0;

/** Every instance owns one transport epoch. No global Tone transport or history. */
export class AccompanimentSession {
  private readonly clock: PresetClock;
  private readonly end: number;
  private readonly epoch = ++nextEpoch;
  private readonly follower: FollowDriver | null;
  private readonly scheduled = new Map<string, Scheduled>();
  private readonly played = new Set<string>();
  private terminal = false;
  private recovering = false;
  private readonly reattacks = new Set<string>();
  private readonly omitted = new Set<string>();
  private readonly clicks = new Set<number>();
  private late = 0;
  private frames = 0;
  private lastTick = -Infinity;
  private current: FollowState;
  readonly trace: Array<{ time: number; state: FollowState }> = [];

  constructor(private audio: SessionAudio, readonly options: SessionOptions) {
    const { score, bpm, startQuarter, startTime, adaptive } = options;
    if (!Number.isFinite(bpm) || bpm < 30 || bpm > 240 ||
        !Number.isFinite(startTime) || startTime < audio.now + 0.1 ||
        !Number.isFinite(startQuarter) || startQuarter < 0 || startQuarter >= score.duration)
      throw Error("速度或開始位置無效；請選擇譜內位置，並保留預備時間。");
    this.end = options.endQuarter ?? score.duration;
    if (!Number.isFinite(this.end) || this.end <= startQuarter || this.end > score.duration ||
        [options.soloLevel ?? 0, options.accompanimentLevel ?? 1].some(v => !Number.isFinite(v) || v < 0 || v > 1) ||
        (adaptive && options.tempo?.length)) throw Error("排練範圍或音量無效；跟奏模式不能使用預設速度圖。");
    if(!Number.isInteger(options.countInBeats??0)||(options.countInBeats??0)<0||(options.countInBeats??0)>8)throw Error("預備拍必須為0–8的整數。");
    this.clock = new PresetClock(score.duration, bpm, options.tempo);
    this.current = { status: "countin", quarter: startQuarter, bpm,
      confidence: 0, reason: "countin", anchorQuarter: startQuarter, anchorTime: startTime };
    this.follower = options.shadowFollowerFactory ? options.shadowFollowerFactory() : adaptive ? new AdaptiveFollower(score.solo, bpm, startQuarter, startTime, {silentRecovery:options.silentRecovery,stereoEvidence:options.stereoEvidence}) : null;
    if(options.evidenceGatedStarts&&!this.follower?.confirmedWindow)throw Error("此跟奏器不提供已確認音符區間");
  }

  get snapshot(): SessionSnapshot {
    return { ...this.current, scheduled: this.scheduled.size, played: this.played.size,
      late: this.late, frames: this.frames };
  }

  feed(frame: AudioFrame): void {
    if (this.terminal || !this.follower) return;
    if (this.audio.now - frame.availableTime > 0.15) { this.stop("capture_late"); return; }
    this.frames++;
    this.current = this.follower.update(frame);
    this.tick();
  }

  tick(): SessionSnapshot {
    if (this.terminal) return this.snapshot;
    const now = this.audio.now;
    if (!Number.isFinite(now) || now < this.lastTick) { this.stop("clock_invalid"); return this.snapshot; }
    if (now - this.lastTick > 0.2 && this.lastTick > this.options.startTime) {
      this.stop("scheduler_gap"); return this.snapshot;
    }
    // Capture committed starts BEFORE recovery clears scheduled entries. Audio time,
    // not a later renderer tick, decides whether an occurrence has already sounded.
    for (const [id, entry] of this.scheduled) {
      if (entry.on <= now && !entry.started) { entry.started = true; this.played.add(id); }
    }
    this.lastTick = now;
    try { this.audio.renewLease?.(now + 0.2); }
    catch { this.stop("scheduler_gap"); return this.snapshot; }
    for(let beat=0;beat<(this.options.countInBeats??0);beat++){
      if(this.clicks.has(beat))continue;
      const on=this.options.startTime-((this.options.countInBeats??0)-beat)*60/this.options.bpm;
      if(on>now+.14)continue;
      this.clicks.add(beat);
      if(on>=now+.008)try{this.audio.schedule(`countin:${this.epoch}:${beat}`,[beat===0?88:81],on,on+.04,45);}catch{this.stop("audio_schedule_failed");return this.snapshot;}
    }
    if (this.follower) this.current = this.follower.tick(now);
    else this.current = { ...this.current, status: now < this.options.startTime ? "countin" : "tracking",
      confidence: 1, reason: "fixed_tempo", quarter: Math.min(this.options.score.duration,
        this.clock.quarter(this.clock.at(this.options.startQuarter) + Math.max(0, now - this.options.startTime))),
      bpm: this.clock.bpmAt(this.current.quarter) };
    if (this.current.status === "recovering") {
      if(!this.recovering){this.audio.cancelAll();this.scheduled.clear();this.recovering=true;}
      const last=this.trace.at(-1);if(!last||now-last.time>=.1)this.trace.push({time:now,state:{...this.current}});
      return this.snapshot;
    }
    // A coast after lost evidence is not permission to restart cancelled voices.
    if(this.recovering && this.current.status === "coast") return this.snapshot;
    if(this.recovering && this.current.status === "tracking") {
      const projected=this.current.quarter + .04*this.current.bpm/60;
      const confirmedRecovery=this.options.evidenceGatedStarts?this.follower?.confirmedWindow?.():null;
      // An extrapolated old anchor can cross the next onset during articulation.
      // Do not permanently omit an event the evidence-gated follower has not
      // reached yet. Its later confirmation must still be allowed to schedule it.
      for(const note of this.options.score.accompaniment)if(note.quarter<projected &&
        (!this.options.evidenceGatedStarts || (confirmedRecovery && note.quarter<confirmedRecovery.end))){
        if(this.options.reattackOnRecovery && !this.played.has(note.id) && note.quarter<=this.current.quarter && note.quarter+note.duration>projected){
          this.omitted.delete(note.id);this.reattacks.add(note.id);
        }else this.omitted.add(note.id);
      }
      this.recovering=false;
    }
    if (this.current.status === "hold") { this.stop(this.current.reason); return this.snapshot; }
    const fermata = this.options.timedFermatas && this.options.tempo?.length && !this.follower ? Infinity : [...this.options.score.solo, ...this.options.score.accompaniment]
      .filter(note => note.fermata && note.quarter + note.duration > this.options.startQuarter + 1e-8)
      .reduce((end, note) => Math.min(end, note.quarter + note.duration), Infinity);
    if (this.current.quarter >= fermata - 1e-8) {
      this.stop("fermata_manual_restart"); return this.snapshot;
    }
    if (this.current.status === "ended" || this.current.quarter >= this.end - 1e-8) {
      this.current = {...this.current, quarter:this.end};
      this.stop("complete", true); return this.snapshot;
    }
    for (const [id, entry] of this.scheduled) {
      if (entry.on <= now && !entry.started) { entry.started = true; this.played.add(id); }
    }
    const secondsPerQuarter = 60 / this.current.bpm;
    const onTime = (quarter: number, afterPause = true) => this.follower
      ? this.current.anchorTime + (quarter - this.current.anchorQuarter) * secondsPerQuarter
      : this.options.startTime + this.clock.at(quarter, afterPause) - this.clock.at(this.options.startQuarter);
    // A start within the 40 ms commit fence is immutable. Future starts are revocable.
    const voices = [
      ...this.options.score.accompaniment.map(note => ({ ...note, velocity: note.velocity * (this.options.accompanimentLevel ?? 1), sustainVelocity: note.sustainVelocity === undefined ? undefined : note.sustainVelocity * (this.options.accompanimentLevel ?? 1) })),
      ...(this.options.soloLevel ? this.options.score.solo.map(note => ({ ...note, id: `solo:${note.id}`, velocity: note.velocity * (this.options.soloLevel ?? 0), sustainVelocity: note.sustainVelocity === undefined ? undefined : note.sustainVelocity * (this.options.soloLevel ?? 0) })) : []),
    ];
    const confirmed=this.options.evidenceGatedStarts?this.follower?.confirmedWindow?.():null;
    for (const note of voices) {
      if (note.velocity === 0 || note.quarter >= this.end || !note.pitches.length || note.quarter + note.duration <= this.options.startQuarter + 1e-8 || this.played.has(note.id) || this.omitted.has(note.id)) continue;
      if (note.quarter >= fermata - 1e-8) continue;
      const id = `${this.epoch}:${note.id}`;
      const previous = this.scheduled.get(note.id);
      let on = Math.max(onTime(Math.max(note.quarter, this.options.startQuarter)),this.reattacks.has(note.id)?now+.012:-Infinity),
        off = onTime(Math.min(this.end, fermata, note.quarter + note.duration), false);
      if(this.options.evidenceGatedStarts){
        const permitted=this.current.status==="tracking"&&confirmed&&note.quarter>=confirmed.start&&note.quarter<confirmed.end;
        if(!permitted){
          // Unstarted predictions can be withdrawn; already-started identity stays immutable.
          if(previous&&!previous.started){this.audio.cancel(id);this.scheduled.delete(note.id);}
          continue;
        }
        if(on<now+.008){
          // Confirmation can arrive after the hypothetical onset. Join only the remaining
          // supported event, never an expired/skipped event, and never a second attack.
          if(off<=now+.032){this.omitted.add(note.id);continue;}
          on=now+.012;
        }
      }
      if (previous && (previous.started || previous.on <= now + 0.04)) continue;
      if (previous && (Math.abs(previous.on - on) > 0.006 || Math.abs(previous.off - off) > 0.006 || on > now + 0.14)) {
        this.audio.cancel(id); this.scheduled.delete(note.id);
      }
      if (on > now + 0.14 || this.scheduled.has(note.id)) continue;
      if (on < now + 0.008) {
        this.late++; this.stop("missed_attack"); return this.snapshot;
      }
      try {
        const trimmed = note.quarter < this.options.startQuarter - 1e-8;
        this.audio.schedule(id, note.pitches, on, off, trimmed ? (note.sustainVelocity ?? note.velocity) : note.velocity, trimmed ? undefined : note.sustainVelocity);
        this.reattacks.delete(note.id);
        this.scheduled.set(note.id, { on, off, started: false });
      } catch {
        this.stop("audio_schedule_failed"); return this.snapshot;
      }
    }
    const last = this.trace.at(-1);
    if (!last || now - last.time >= 0.1 || last.state.status !== this.current.status) {
      if (this.trace.length < 18000) this.trace.push({ time: now, state: { ...this.current } });
    }
    return this.snapshot;
  }

  stop(reason = "stopped", ended = false): SessionSnapshot {
    if (!this.terminal) {
      this.terminal = true;
      this.audio.cancelAll();
      this.current = { ...this.current, status: ended ? "ended" : "hold", reason };
      this.trace.push({ time: this.audio.now, state: { ...this.current } });
    }
    return this.snapshot;
  }
}
