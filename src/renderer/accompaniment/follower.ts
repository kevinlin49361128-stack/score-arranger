import { getPlaybackPrefs } from "../stores/playbackPrefsStore";
import { safeTuning } from "../utils/tuning";
import { channelPitch, selectStereoPitch } from "./stereoPitch";
import { PauseRecovery } from "./pauseRecovery";
import { PitchDetector } from "pitchy";
import type { AudioFrame } from "./audio";
import type { AccompanimentNote } from "./score";

export interface FollowState {
	status: "countin" | "tracking" | "coast" | "recovering" | "hold" | "ended";
	quarter: number;
	bpm: number;
	confidence: number;
	reason: string;
	anchorQuarter: number;
	anchorTime: number;
}

/** These are conservative engineering limits, not calibrated probabilities. */
export const FOLLOW_LIMITS = Object.freeze({
	clarity: 0.85,
	silenceRms: 0.003,
	pitchTolerance: 0.6,
	coastSeconds: 0.45,
	captureCoastSeconds: 0.12,
	captureHoldSeconds: 0.3,
	confirmationSeconds: 0.01,
	confirmationWindow: 0.14,
	maxPhaseCorrection: 0.65,
});

interface PendingAttack {
	index: number;
	firstTime: number;
	lastTime: number;
	frames: number;
}

interface RecoveryCandidate {
	first: PendingAttack;
	firstConfirmed: boolean;
	second: PendingAttack | null;
}

/**
 * Causal, explicitly started single-part follower. Never searches the whole score,
 * never equates octaves, and permits one missed note only after two later pitches
 * independently support a bounded recovery. It follows one pitch
 * of a notated chord; that is partial evidence, not polyphonic recognition.
 *
 * All times are seconds in the same AudioContext domain. Position is interpolated
 * between supported attacks; tempo comes only from confirmed attack intervals.
 * A sustained pitch/rest refreshes evidence but does not supply a new tempo anchor.
 * Hold is terminal: create a new instance after the user confirms a new start.
 */
export class AdaptiveFollower {
 private readonly tuningHz = getPlaybackPrefs().tuningHz;
	private readonly notes: AccompanimentNote[];
	private readonly initialQps: number;
	private readonly endQuarter: number;
	private readonly firstIndex: number;
	private cursor: number;
	private acquired = false;
	private lastFrameTime = -Infinity;
	private lastObservedTime = -Infinity;
	private lastGoodTime: number;
	private lastNow: number;
	private lastSequence: number | null = null;
	private lastFirstSample: number | null = null;
	private lastCenterTime: number | null = null;
	private sampleRate: number | null = null;
	private detector: PitchDetector<Float32Array<ArrayBuffer>> | null = null;
	private detectorSize = 0;
	private spectralAssisted = false;
	private pending: PendingAttack | null = null;
	private recovery: RecoveryCandidate | null = null;
  private pauseRecovery: PauseRecovery | null = null;
	private recoverAfterIndex = 0;
	private lastAttack: { quarter: number; time: number } | null = null;
	private attackHistory: { quarter: number; time: number }[] = [];
	private anchorQuarter: number;
	private anchorTime: number;
	private qps: number;
	private confidence = 0;
	private status: FollowState["status"] = "countin";
	private reason = "countin";
	private heldQuarter = 0;

	constructor(
		notes: AccompanimentNote[],
		bpm: number,
		private readonly startQuarter: number,
		private readonly startAudioTime: number,
    private readonly options: { silentRecovery?: boolean; stereoEvidence?: boolean } = {},
	) {
		if (
			!notes.length || !Number.isFinite(bpm) || bpm < 20 || bpm > 300 ||
			!Number.isFinite(startQuarter) || !Number.isFinite(startAudioTime)
		) throw Error("無效的跟譜起點或速度");
		const ids = new Set<string>();
		let previousEnd = -Infinity;
		for (const note of notes) {
			if (
				!note.id || ids.has(note.id) || !Number.isFinite(note.quarter) ||
				!Number.isFinite(note.duration) || note.duration <= 0 ||
				note.quarter < previousEnd - 1e-7 || !Array.isArray(note.pitches) ||
				note.pitches.some((pitch) => !Number.isInteger(pitch) || pitch < 0 || pitch > 127)
			) throw Error("跟譜聲部須為按時間排序且不重疊的音符或休止");
			ids.add(note.id);
			previousEnd = note.quarter + note.duration;
		}
		this.notes = notes.map((note) => ({ ...note, pitches: [...note.pitches] }));
		this.endQuarter = previousEnd;
		if (startQuarter < notes[0].quarter || startQuarter >= this.endQuarter)
			throw Error("跟譜起點不在所選聲部範圍內");
		this.firstIndex = notes.findIndex((note) => note.quarter + note.duration > startQuarter);
		this.cursor = this.firstIndex;
		this.initialQps = bpm / 60;
		this.qps = this.initialQps;
		this.anchorQuarter = startQuarter;
		this.anchorTime = startAudioTime;
		this.lastGoodTime = startAudioTime;
		this.lastNow = -Infinity;
	}

	private projected(time: number): number {
		return Math.max(this.startQuarter, Math.min(this.endQuarter,
			this.anchorQuarter + Math.max(0, time - this.anchorTime) * this.qps));
	}

	private snapshot(now: number): FollowState {
		return {
			status: this.status,
			quarter: this.pauseRecovery ? this.pauseRecovery.quarter : this.status === "hold" ? this.heldQuarter : this.projected(now),
			bpm: this.qps * 60,
			confidence: this.confidence,
			reason: this.reason,
			anchorQuarter: this.anchorQuarter,
			anchorTime: this.anchorTime,
		};
	}

	private hold(reason: string, now: number): FollowState {
		if (this.status !== "hold") this.heldQuarter = this.pauseRecovery?.quarter ?? this.projected(now);
		this.status = "hold";
		this.reason = reason;
		this.confidence = 0;
		this.pending = null;
		this.recovery = null;
    this.pauseRecovery = null;
		return this.snapshot(now);
	}

	/** Call independently of audio arrival, so a dead input cannot keep playing. */
	tick(now: number): FollowState {
		if (!Number.isFinite(now)) return this.hold("invalid_audio_clock", this.lastNow);
		if (now < this.lastNow) return this.snapshot(this.lastNow);
		this.lastNow = now;
		if (this.status === "hold" || this.status === "ended") return this.snapshot(now);
		if (now < this.startAudioTime) return this.snapshot(now);
		const captureAge = now - Math.max(this.lastFrameTime, this.startAudioTime);
		if (captureAge > FOLLOW_LIMITS.captureHoldSeconds)
			return this.hold("capture_timeout", now);
		if (this.options.silentRecovery && this.recovery?.firstConfirmed) {
      const first=this.notes[this.recovery.first.index], second=this.notes[this.recovery.first.index+1];
      const budget=Math.min(1.5,Math.max(FOLLOW_LIMITS.coastSeconds,(second.quarter+second.duration-first.quarter)/this.qps+.2));
      if(now-this.recovery.first.firstTime>budget)return this.hold("silent_recovery_expired",now);
      this.status="recovering";this.reason="silent_recovery_pending";this.confidence=.2;
      return this.snapshot(now);
    }
    if(this.pauseRecovery){
      if(now-this.pauseRecovery.since>8)return this.hold("pause_reentry_expired",now);
      this.status="recovering";this.reason="pause_reentry_waiting";this.confidence=0;
      return this.snapshot(now);
    }
    if (now - this.lastGoodTime > FOLLOW_LIMITS.coastSeconds){
      if(this.options.silentRecovery && this.acquired && !this.notes[this.cursor].fermata){
        this.pauseRecovery=new PauseRecovery(this.notes,this.cursor,this.initialQps,now,this.projected(now));
        this.status="recovering";this.reason="pause_reentry_waiting";this.confidence=0;
        return this.snapshot(now);
      }
      return this.hold(this.acquired ? "pitch_evidence_expired" : "start_not_confirmed", now);
    }
		const current = this.notes[this.cursor];
		if (current.fermata && this.projected(now) >= current.quarter + current.duration)
			return this.hold("fermata_manual_restart", now);
		if (this.acquired && this.cursor === this.notes.length - 1 && this.projected(now) >= this.endQuarter) {
			this.status = "ended";
			this.reason = "score_ended";
			return this.snapshot(now);
		}
		if (captureAge > FOLLOW_LIMITS.captureCoastSeconds || !this.acquired) {
			this.status = "coast";
			this.reason = captureAge > FOLLOW_LIMITS.captureCoastSeconds ? "capture_delayed" : "awaiting_start_evidence";
			this.confidence = Math.min(this.confidence, 0.35);
		}
		return this.snapshot(now);
	}

	update(frame: AudioFrame): FollowState {
		if (this.status === "hold" || this.status === "ended") return this.snapshot(this.lastNow);
		if (frame.discontinuity === true) return this.hold("audio_sequence_gap", this.lastNow);
		const { samples, sampleRate, firstSample, sequence, centerTime, availableTime } = frame;
		if (
			!(samples instanceof Float32Array) || samples.length < 256 || samples.length > 16384 ||
			!Number.isFinite(sampleRate) || sampleRate < 8000 || sampleRate > 192000 ||
			!Number.isSafeInteger(sequence) || sequence < 0 ||
			!Number.isSafeInteger(firstSample) || firstSample < 0 ||
			!Number.isFinite(centerTime) || !Number.isFinite(availableTime) || centerTime > availableTime ||
			availableTime - centerTime > samples.length / sampleRate + 0.01 ||
			samples.some((value) => !Number.isFinite(value))
		) return this.hold("invalid_audio_frame", this.lastNow);
		if (this.lastSequence !== null && sequence !== this.lastSequence + 1)
			return this.hold("audio_sequence_gap", Math.max(this.lastNow, availableTime));
		if (this.sampleRate !== null && this.sampleRate !== sampleRate)
			return this.hold("audio_clock_changed", Math.max(this.lastNow, availableTime));
		if (this.lastFirstSample !== null && this.lastCenterTime !== null && (
			firstSample <= this.lastFirstSample ||
			Math.abs((firstSample - this.lastFirstSample) / sampleRate - (centerTime - this.lastCenterTime)) > 2 / sampleRate + 1e-6
		)) return this.hold("audio_sample_clock_discontinuity", Math.max(this.lastNow, availableTime));
		this.lastSequence = sequence;
		this.lastFirstSample = firstSample;
		this.lastCenterTime = centerTime;
		this.sampleRate = sampleRate;
		this.tick(Math.max(this.lastNow, availableTime));
		if ((this.status as FollowState["status"]) === "hold") return this.snapshot(this.lastNow);
		if (this.lastNow - availableTime > FOLLOW_LIMITS.captureCoastSeconds)
			return this.hold("stale_audio_frame", this.lastNow);
		this.lastFrameTime = availableTime;
		if (!this.detector || this.detectorSize !== samples.length) {
			this.detector = PitchDetector.forFloat32Array(samples.length);
			this.detectorSize = samples.length;
		}
		let [frequency, clarity] = this.detector.findPitch(new Float32Array(samples), sampleRate);
    let evidenceSamples=samples;
    if(this.options.stereoEvidence && frame.secondarySamples){
      if(frame.secondarySamples.length!==samples.length)return this.hold("invalid_audio_frame",this.lastNow);
      const selected=selectStereoPitch([channelPitch(samples,sampleRate,0,this.detector),channelPitch(frame.secondarySamples,sampleRate,1,this.detector)]);
      frequency=selected?.frequency??0;clarity=selected?.clarity??0;
      if(selected?.channel===1)evidenceSamples=frame.secondarySamples;
    }
		let power = 0;
		for (const sample of evidenceSamples) power += sample * sample;
		const rms = Math.sqrt(power / samples.length);
		let midi = frequency >= 30 && frequency <= 5000 && rms >= 0.0005
			? 69 + 12 * Math.log2(frequency / this.tuningHz) : null;
		this.spectralAssisted = false;
		if (midi !== null && clarity >= FOLLOW_LIMITS.clarity && rms >= FOLLOW_LIMITS.silenceRms) {
			const expected = [this.notes[this.cursor], this.notes[this.cursor + 1]]
				.filter((note) => note && (note === this.notes[this.cursor] || Math.abs(note.quarter - this.projected(centerTime)) <= FOLLOW_LIMITS.maxPhaseCorrection))
				.flatMap((note) => note.pitches);
			if (!expected.some((pitch) => Math.abs(pitch - (midi as number)) <= FOLLOW_LIMITS.pitchTolerance)) {
				const supported = resolveSupportedPitch(evidenceSamples, sampleRate, midi, expected, this.tuningHz);
				if (supported !== null) {
					midi = supported;
					this.spectralAssisted = true;
				}
			}
		}
		const result = this.observePitch(midi, clarity, centerTime, frame.onset, rms);
		if (this.spectralAssisted && result.status === "tracking") {
			this.confidence = Math.min(this.confidence, 0.7);
			this.reason = "spectral_pitch_support";
			return this.snapshot(this.lastNow);
		}
		return result;
	}

	/** Diagnostic entry for known-timestamp pitch tests; no future samples consulted. */
	observePitch(midi: number | null, clarity: number, time: number, onset: boolean, rms: number): FollowState {
		if (this.status === "hold" || this.status === "ended") return this.snapshot(this.lastNow);
		if (!Number.isFinite(time) || !Number.isFinite(clarity) || !Number.isFinite(rms) || rms < 0 ||
			(midi !== null && !Number.isFinite(midi))) return this.hold("invalid_pitch_observation", this.lastNow);
		if (time <= this.lastObservedTime) return this.snapshot(this.lastNow);
		this.lastObservedTime = time;
		// The direct diagnostic path's capture time equals its observation time.
		if (this.lastSequence === null) this.lastFrameTime = time;
		this.tick(Math.max(this.lastNow, time));
		if ((this.status as FollowState["status"]) === "hold" || time < this.startAudioTime)
			return this.snapshot(this.lastNow);
    if(this.pauseRecovery){
      const reentry=this.pauseRecovery.update(midi,clarity,rms,time);
      if(this.pauseRecovery.rejected)return this.hold("pause_reentry_conflict",this.lastNow);
      if(reentry){
        this.cursor=reentry.index;this.anchorQuarter=reentry.quarter;this.anchorTime=reentry.time;this.qps=reentry.qps;
        this.attackHistory=[{quarter:reentry.previousQuarter,time:reentry.previousTime},{quarter:reentry.quarter,time:reentry.time}];
        this.lastAttack=this.attackHistory[1];this.pending=null;this.recovery=null;this.pauseRecovery=null;
        this.recoverAfterIndex=this.cursor+3;
        this.good("confirmed_pause_reentry",time,.7);
      }
      return this.snapshot(this.lastNow);
    }
		const predicted = this.projected(time);
		let current = this.notes[this.cursor];
		const valid = midi !== null && clarity >= FOLLOW_LIMITS.clarity && rms >= 0.0005;
		const matches = (note: AccompanimentNote) => valid && note.pitches.some((pitch) => Math.abs(pitch - (midi as number)) <= FOLLOW_LIMITS.pitchTolerance);
		const silent = rms < FOLLOW_LIMITS.silenceRms && !valid;

		// Silence can enter the next notated rest, never skip a sounding event.
		const next = this.notes[this.cursor + 1];
		if (this.acquired && next && !next.pitches.length && silent && predicted >= next.quarter - 0.06) {
			if (current.fermata) return this.hold("fermata_manual_restart", this.lastNow);
			this.cursor++;
			current = next;
			this.pending = null;
		}
		if (!current.pitches.length && silent && predicted <= current.quarter + current.duration + 0.12) {
			this.acquired = true;
			this.good("notated_rest", time, 0.75);
			return this.snapshot(this.lastNow);
		}
		let candidate = -1;
		if (!this.acquired && matches(current)) candidate = this.cursor;
		else {
			const following = this.notes[this.cursor + 1];
			if (following && matches(following)) {
				const samePitch = matches(current);
				const hasAttack = onset || this.pending?.index === this.cursor + 1;
				if ((!samePitch || hasAttack) && Math.abs(following.quarter - predicted) <= FOLLOW_LIMITS.maxPhaseCorrection)
					candidate = this.cursor + 1;
			}
		}
		if (candidate >= 0) {
			this.recovery = null;
			if (!this.pending || this.pending.index !== candidate || time - this.pending.lastTime > FOLLOW_LIMITS.confirmationWindow) {
				this.pending = { index: candidate, firstTime: time, lastTime: time, frames: 1 };
			} else {
				this.pending.lastTime = time;
				this.pending.frames++;
			}
			if (this.pending.frames >= (this.spectralAssisted ? 3 : 2) && time - this.pending.firstTime >= FOLLOW_LIMITS.confirmationSeconds) {
				this.confirm(candidate, this.pending.firstTime, time);
				return this.snapshot(this.lastNow);
			}
		} else {
			this.pending = null;
			if (this.trySingleNoteRecovery(midi, valid, time, predicted)) return this.tick(this.lastNow);
		}

		if (this.acquired && matches(current) && predicted <= current.quarter + current.duration + 0.12) {
			this.good(current.pitches.length > 1 ? "partial_chord_evidence" : "sustained_pitch", time,
				current.pitches.length > 1 ? 0.65 : 0.9);
		} else {
			this.status = "coast";
			this.confidence = 0.25;
			this.reason = valid ? "unexpected_pitch" : "uncertain_pitch";
		}
		return this.tick(this.lastNow);
	}

	/**
	 * One missed sounding event may be recovered only after two DISTINCT later
	 * pitches have each received consecutive evidence. Pending evidence neither
	 * changes the phase nor extends the original coast deadline. No rest, chord,
	 * fermata, or ambiguous repeated pitch is skipped. Three ordinary confirmations
	 * are required after a recovery before another recovery can be attempted.
	 */
	private trySingleNoteRecovery(midi: number | null, valid: boolean, time: number, predicted: number): boolean {
		const current = this.notes[this.cursor], missed = this.notes[this.cursor + 1],
			first = this.notes[this.cursor + 2], second = this.notes[this.cursor + 3];
		if (!this.acquired || this.cursor < this.recoverAfterIndex ||
			![current, missed, first, second].every((note) => note && note.pitches.length === 1 && !note.fermata) ||
			new Set([current.pitches[0], missed.pitches[0], first.pitches[0], second.pitches[0]]).size !== 4) {
			this.recovery = null;
			return false;
		}
		const matches = (note: AccompanimentNote) => valid && midi !== null && Math.abs(note.pitches[0] - midi) <= FOLLOW_LIMITS.pitchTolerance;
		const near = (note: AccompanimentNote) => Math.abs(note.quarter - predicted) <= FOLLOW_LIMITS.maxPhaseCorrection;
		if (matches(first) && near(first)) {
			if (!this.recovery || time - this.recovery.first.lastTime > FOLLOW_LIMITS.confirmationWindow) {
				this.recovery = { first: { index: this.cursor + 2, firstTime: time, lastTime: time, frames: 1 }, firstConfirmed: false, second: null };
			} else {
				this.recovery.first.lastTime = time;
				this.recovery.first.frames++;
				this.recovery.firstConfirmed = this.recovery.first.frames >= 2 && time - this.recovery.first.firstTime >= FOLLOW_LIMITS.confirmationSeconds;
				this.recovery.second = null;
			}
		} else if (this.recovery?.firstConfirmed && matches(second) && near(second)) {
			const candidate = this.recovery;
			if (!candidate.second || time - candidate.second.lastTime > FOLLOW_LIMITS.confirmationWindow) {
				candidate.second = { index: this.cursor + 3, firstTime: time, lastTime: time, frames: 1 };
			} else {
				candidate.second.lastTime = time;
				candidate.second.frames++;
			}
			const elapsed = candidate.second.firstTime - candidate.first.firstTime;
			const slope = (second.quarter - first.quarter) / elapsed;
			if (elapsed < 0.06 || slope < this.initialQps * 0.5 || slope > this.initialQps * 2 || slope < this.qps * 0.5 || slope > this.qps * 2) {
				this.recovery = null;
				return false;
			}
			if (candidate.second.frames >= 2 && time - candidate.second.firstTime >= FOLLOW_LIMITS.confirmationSeconds) {
				this.confirm(this.cursor + 3, candidate.second.firstTime, time);
				if (this.status === "tracking") {
					this.reason = "confirmed_single_note_recovery";
					this.confidence = Math.min(this.confidence, 0.7);
					this.recoverAfterIndex = this.cursor + 3;
				}
				this.recovery = null;
				return true;
			}
		} else if (this.options.silentRecovery && this.recovery?.firstConfirmed &&
      (!valid || (midi!==null && Math.abs(midi-(first.pitches[0]-12))<=FOLLOW_LIMITS.pitchTolerance))) {
      // Octave-ambiguous or absent evidence does not count as a match. Stay muted
      // until a DISTINCT following pitch confirms the route within tick's bound.
      this.recovery.second=null;
    } else if (!valid && this.recovery?.firstConfirmed && time - this.recovery.first.lastTime <= FOLLOW_LIMITS.confirmationWindow) {
			// A short bow-change gap is permitted; it does not count as support.
			this.recovery.second = null;
		} else {
			this.recovery = null;
			return false;
		}
		this.status = this.options.silentRecovery && this.recovery?.firstConfirmed ? "recovering" : "coast";
		this.reason = this.status === "recovering" ? "silent_recovery_pending" : "single_note_recovery_pending";
		this.confidence = 0.2;
		return true;
	}

	private good(reason: string, time: number, confidence: number): void {
		this.lastGoodTime = time;
		this.status = "tracking";
		this.reason = reason;
		this.confidence = confidence;
	}

	private confirm(index: number, onsetTime: number, now: number): void {
		const note = this.notes[index];
		const firstAcquisition = !this.acquired && index === this.firstIndex;
		if (this.acquired && this.notes[this.cursor].fermata) {
			this.hold("fermata_manual_restart", this.lastNow);
			return;
		}
		const startInsideSustain = !this.acquired && index === this.firstIndex && this.startQuarter > note.quarter + 1e-7;
		const quarter = startInsideSustain ? this.startQuarter : note.quarter;
		if (!startInsideSustain && Math.abs(quarter - this.projected(onsetTime)) > FOLLOW_LIMITS.maxPhaseCorrection) {
			this.hold("attack_outside_prediction_window", this.lastNow);
			return;
		}
		if (this.lastAttack) {
			const deltaQuarter = quarter - this.lastAttack.quarter;
			const deltaTime = onsetTime - this.lastAttack.time;
			// Pitch recognition can arrive late for one attack. Its very short next
			// IOI is not evidence that the performer suddenly doubled their tempo.
			// Use several independently confirmed anchor intervals, preserving the
			// same bounds. If no bounded interval supports it, still fail closed.
			const slopes = this.attackHistory.map((anchor) => ({
				quarter: quarter - anchor.quarter, time: onsetTime - anchor.time,
			})).filter((delta) => delta.quarter > 0 && delta.time >= 0.06)
				.map((delta) => delta.quarter / delta.time)
				.filter((measured) => measured >= this.initialQps * 0.5 && measured <= this.initialQps * 2 && measured >= this.qps * 0.5 && measured <= this.qps * 2)
				.sort((a, b) => a - b);
			if (deltaQuarter <= 0 || deltaTime < 0.06 || !slopes.length) {
				this.hold("implausible_attack_tempo", this.lastNow);
				return;
			}
			const median = (slopes[Math.floor((slopes.length - 1) / 2)] + slopes[Math.floor(slopes.length / 2)]) / 2;
			this.qps += Math.max(-this.qps * 0.15, Math.min(this.qps * 0.15, (median - this.qps) * 0.6));
		}
		if (firstAcquisition) {
			// The performer explicitly accepted this count-in. Detecting its first
			// pitch later must not retroactively move the already scheduled q0.
			this.lastAttack = { quarter: this.startQuarter, time: this.startAudioTime };
			this.attackHistory = [this.lastAttack];
		} else if (!startInsideSustain) {
			this.anchorQuarter = quarter;
			this.anchorTime = onsetTime;
			this.lastAttack = { quarter, time: onsetTime };
			this.attackHistory = [...this.attackHistory, this.lastAttack].slice(-5);
		}
		this.cursor = index;
		this.acquired = true;
		this.pending = null;
		this.good(note.pitches.length > 1 ? "partial_chord_evidence" : "confirmed_attack", now,
			note.pitches.length > 1 ? 0.65 : 0.95);
	}
}

/**
 * Evidence for a periodicity detector's integer-period error, not octave folding.
 * Only a known current/next pitch may be considered. Its actual fundamental band
 * must dominate EVERY lower candidate fundamental by >8x in power, and account
 * for appreciable signal energy. A real lower note with a strong fundamental is
 * rejected. Missing-fundamental signals remain acoustically ambiguous: callers
 * retain a reduced confidence and require extra consecutive evidence.
 */
export function resolveSupportedPitch(
	samples: Float32Array,
	sampleRate: number,
	detectedMidi: number,
	expectedPitches: readonly number[],
 a4 = 440,
): number | null {
	const frequency = safeTuning(a4) * 2 ** ((detectedMidi - 69) / 12);
	let power = 0;
	for (const sample of samples) power += sample * sample;
	power /= samples.length;
	if (power < FOLLOW_LIMITS.silenceRms ** 2) return null;
	const candidates = [...new Set(expectedPitches)].filter((pitch) => {
		const expectedFrequency = safeTuning(a4) * 2 ** ((pitch - 69) / 12);
		const ratio = expectedFrequency / frequency;
		const periods = [2, 3, 4, 5, 6, 7, 8];
		if (!periods.some((multiple) => Math.abs(12 * Math.log2(ratio / multiple)) < 0.4)) return false;
		const fundamental = bandPower(samples, sampleRate, expectedFrequency);
		if (fundamental < power * 0.2) return false;
		// A strong nearby semitone is contradictory evidence, even when the score
		// would prefer this pitch. Do not turn a wrong note into a match.
		for (const semitone of [-1, 1])
			if (bandPower(samples, sampleRate, expectedFrequency * 2 ** (semitone / 12), false) * 1.5 >= fundamental) return false;
		for (const divisor of periods)
			if (bandPower(samples, sampleRate, expectedFrequency / divisor) * 8 >= fundamental) return false;
		if (bandPower(samples, sampleRate, frequency) * 8 >= fundamental) return false;
		return true;
	});
	return candidates.length === 1 ? candidates[0] : null;
}

function bandPower(samples: Float32Array, sampleRate: number, frequency: number, tuningTolerance = true): number {
	let maximum = 0;
	// Half-bin offsets tolerate tuning/vibrato without equating pitch classes.
	// Neighbouring semitones are point comparisons: giving BOTH bands a half-bin
	// tolerance makes them overlap below ~400 Hz in a 2048/48k frame.
	for (const offset of tuningTolerance ? [-0.5, 0, 0.5] : [0]) {
		const angular = 2 * Math.PI * (frequency + offset * sampleRate / samples.length) / sampleRate;
		let real = 0, imaginary = 0, weightSum = 0;
		for (let index = 0; index < samples.length; index++) {
			const weight = 0.5 - 0.5 * Math.cos(2 * Math.PI * index / (samples.length - 1));
			real += samples[index] * weight * Math.cos(angular * index);
			imaginary += samples[index] * weight * Math.sin(angular * index);
			weightSum += weight;
		}
		maximum = Math.max(maximum, 4 * (real ** 2 + imaginary ** 2) / weightSum ** 2);
	}
	return maximum;
}
