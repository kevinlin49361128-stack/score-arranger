import { frequencyMidi, midiHz } from "../utils/tuning";
import { getPlaybackPrefs } from "../stores/playbackPrefsStore";
import type { TimbreLiveSample } from "./liveMicrophone";

export type HandsFreePhase = "idle" | "arming" | "countdown" | "waiting" | "recording" | "processing" | "ready" | "timeout" | "cancelled" | "error";
export interface HandsFreeView { phase: HandsFreePhase; message: string; progress: number; seconds: number; attempts: number }
export interface HandsFreeStep { view: HandsFreeView; action?: "start" | "discard" | "finish" | "timeout" }
export const handsFreeIdle: HandsFreeView = { phase: "idle", message: "先填弦別與音高，按一次開始後即可拿好琴。", progress: 0, seconds: 5, attempts: 0 };
export const openStringPlan = [
	{ string: "G", pitch: "G3" }, { string: "D", pitch: "D4" },
	{ string: "A", pitch: "A4" }, { string: "E", pitch: "E5" },
] as const;

/** Causal gate: uses only current/past frames. No microphone or persistence side effects. */
export class HandsFreeGate {
	private view: HandsFreeView = { ...handsFreeIdle, phase: "countdown", message: "準備拿好琴，倒數結束後拉穩定長音" };
	private stable: { time: number; cents: number; level: number }[] = [];
	private lastTime: number | null = null;
	private startedRecording = 0;
	constructor(private readonly targetHz: number, private readonly began: number, private readonly preparation = 5) {
		if (!Number.isFinite(targetHz) || targetHz < 50 || targetHz > 3000 || !Number.isFinite(began)) throw Error("請填入 50–3000 Hz 範圍的有效測試音高");
		if (!Number.isFinite(preparation) || preparation < 0 || preparation > 30) throw Error("準備時間無效");
		this.view.seconds = preparation;
	}
	step(now: number, sample?: TimbreLiveSample): HandsFreeStep {
		if (["processing", "timeout"].includes(this.view.phase)) return { view: this.view };
		const elapsed = (now - this.began) / 1000;
		if (elapsed >= this.preparation + 60) {
			this.view = { ...this.view, phase: "timeout", progress: 0, seconds: 0, message: "等待逾時，已關閉收音。請檢查音高／增益，再開始一次。" };
			return { view: this.view, action: "timeout" };
		}
		if (elapsed < this.preparation) {
			this.view = { ...this.view, seconds: Math.ceil(this.preparation - elapsed) };
			return { view: this.view };
		}
		if (this.view.phase === "countdown") this.view = { ...this.view, phase: "waiting", seconds: 60, message: "請拉約一秒單音；辨識到指定音高就開始錄製" };
		this.view = { ...this.view, seconds: Math.max(0, Math.ceil(this.preparation + 60 - elapsed)) };
		if (!sample) return { view: this.view };
		const cents = sample.hz && sample.hz > 0 ? 1200 * Math.log2(sample.hz / this.targetHz) : NaN;
		const gap = this.lastTime === null ? 0 : sample.time - this.lastTime;
		this.lastTime = sample.time;
		let reason = "";
		if (!Number.isFinite(sample.time) || gap < 0 || gap > 0.25) reason = "收音不連續，重新等待穩定長音";
		else if (sample.clipped || !Number.isFinite(sample.peak) || sample.peak >= 0.98) reason = "輸入接近削波，請降低增益或拉遠距離";
		else if (sample.silent || sample.rmsDbfs === null || !Number.isFinite(sample.rmsDbfs) || sample.rmsDbfs < -50) reason = "等待清楚長音；目前太小聲或已停弓";
		else if (!Number.isFinite(cents) || !Number.isFinite(sample.clarity) || sample.clarity < 0.9) reason = "音高不清楚，請拉單音長弓";
		else if (Math.abs(cents) > 65) reason = "與指定音高不符，請核對按音及八度";
		if (!reason && gap === 0 && this.stable.length) return { view: this.view }; // Duplicate frame is not progress.
		if (!reason) {
			this.stable.push({ time: sample.time, cents, level: sample.rmsDbfs! });
			this.stable = this.stable.filter(frame => sample.time - frame.time <= 1.05);
			const pitches = this.stable.map(frame => frame.cents), levels = this.stable.map(frame => frame.level);
			if (Math.max(...pitches) - Math.min(...pitches) > 75) reason = "音高仍在變動，重新等待穩定長音";
			else if (Math.max(...levels) - Math.min(...levels) > 6) reason = "音量起伏較大，請維持長弓";
		}
		if (reason) {
			const wasRecording = this.view.phase === "recording";
			this.stable = [];
			this.view = { ...this.view, phase: "waiting", progress: 0, message: `${reason}${wasRecording ? "；本段已捨棄，會自動重試" : ""}` };
			return { view: this.view, action: wasRecording ? "discard" : undefined };
		}
		if (this.view.phase === "recording") {
			const duration = sample.time - this.startedRecording;
			this.view = { ...this.view, progress: Math.min(1, duration / 1), message: "正在錄製一秒，繼續拉音，不必按停止" };
			if (duration >= 1) {
				this.view = { ...this.view, phase: "processing", message: "已錄到長音，可以停弓；正在確認可用區段" };
				return { view: this.view, action: "finish" };
			}
		} else {
			// Begin on the first valid pitched frame; the recorded second itself is the stability check.
			this.startedRecording = sample.time;
			this.view = { ...this.view, phase: "recording", progress: 0, attempts: this.view.attempts + 1, message: "正在錄製一秒，繼續拉音，不必按停止" };
			return { view: this.view, action: "start" };
		}
		return { view: this.view };
	}
}

/** Open strings only: pitch labels are inferred under the user's open-string instruction. */
export class OpenStringsGate {
 private readonly tuningHz = getPlaybackPrefs().tuningHz;
	private gate: HandsFreeGate | null = null;
	currentItem: (typeof openStringPlan)[number] | null = null;
	private terminal: HandsFreeStep | null = null;
	constructor(private readonly began: number, private readonly preparation = 5, private readonly completed: readonly string[] = []) {}
	step(now: number, sample?: TimbreLiveSample): HandsFreeStep {
		if (this.terminal) return { view: this.terminal.view };
		const elapsed = (now - this.began) / 1000;
		const remaining = openStringPlan.filter(item => !this.completed.includes(item.string));
		const waiting = { ...handsFreeIdle, phase: "waiting" as const, seconds: Math.max(0, Math.ceil(this.preparation + 60 - elapsed)), message: `任意拉一條未完成的空弦：約一秒即可。尚缺 ${remaining.map(item => item.string).join("、")} 弦` };
		if (elapsed >= this.preparation + 60) {
			this.terminal = { view: { ...waiting, phase: "timeout", message: "等待逾時，已關閉收音；已完成片段可先保存。" }, action: "timeout" };
			return this.terminal;
		}
		if (elapsed < this.preparation) return { view: { ...waiting, phase: "countdown", seconds: Math.ceil(this.preparation - elapsed), message: "拿好琴，倒數後任意拉一條空弦" } };
		if (!this.gate && sample && Number.isFinite(sample.hz) && sample.hz! > 0 && sample.clarity >= .9 && !sample.silent && !sample.clipped && sample.peak < .98 && sample.rmsDbfs !== null && sample.rmsDbfs >= -50) {
			const midi = frequencyMidi(sample.hz!, this.tuningHz);
			const index = [55, 62, 69, 76].findIndex(note => Math.abs(midi - note) <= .65);
			const item = openStringPlan[index];
			if (item && this.completed.includes(item.string)) return { view: { ...waiting, message: `${item.string} 弦已完成，請換其他空弦。尚缺 ${remaining.map(next => next.string).join("、")} 弦` } };
			if (item) {
				this.currentItem = item;
				this.gate = new HandsFreeGate(midiHz([55, 62, 69, 76][index], this.tuningHz), now, 0);
			}
		}
		if (!this.gate) return { view: waiting };
		const result = this.gate.step(now, sample);
		if (result.view.phase === "waiting") { this.gate = null; this.currentItem = null; }
		if (result.action === "finish") this.terminal = result;
		return result;
	}
}
