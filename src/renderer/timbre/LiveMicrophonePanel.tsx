import { usePlaybackPrefs } from "../stores/playbackPrefsStore";
import { useState } from "react";
import { tuning } from "./tuner";
import { pitchHz } from "./analysis";
import { midiToName } from "../utils/pitchMonitor";
import type { TimbreLiveSample, TimbreMicrophoneState } from "./liveMicrophone";

interface Props {
	state: TimbreMicrophoneState;
	sample: TimbreLiveSample | null;
	message: string;
	targetPitch: string;
	busy: boolean;
	manualLocked?: boolean;
	captureOpen: boolean;
	onEnable: () => void;
	onDisable: () => void;
	onRecord: () => void;
	onStopRecord: () => void;
	onOpenCapture: () => void;
}
const processing = (value: boolean | undefined) => value === undefined ? "裝置未回報" : value ? "開啟" : "關閉";
const level = (value: number | null | undefined, live: boolean) => live ? value == null ? "−∞ dBFS" : `${value.toFixed(1)} dBFS` : "—";

export function LiveMicrophonePanel({ state, sample, message, targetPitch, busy, manualLocked = false, captureOpen, onEnable, onDisable, onRecord, onStopRecord, onOpenCapture }: Props) {
	const { tuningHz } = usePlaybackPrefs();
	const live = state.status === "live";
	const [tunerTarget, setTunerTarget] = useState("auto");
	const tuner = tuning(sample, live, tunerTarget === "marked" ? targetPitch : tunerTarget, tuningHz);
	let target: number | null = null;
	try { target = pitchHz(targetPitch, tuningHz); } catch { /* Labels remain manual; invalid input is not guessed. */ }
	const deviation = sample?.hz && target ? 1200 * Math.log2(sample.hz / target) : null;
	const status = state.status === "requesting" ? "等待麥克風授權" : state.recording ? "錄音中" : live ? "麥克風已開啟 · 即時監看" : "麥克風已關閉";
	const quality = !live ? "按啟用後才開始收音" : !sample ? "等待收音資料…" : sample.clipped ? "接近數位削波，請降低輸入增益或拉遠距離" : sample.silent ? "目前接近靜音，請拉穩定長音" : sample.hz === null ? "尚無清楚的單一音高；請拉單音長弓" : "已收到清楚音高；弦別仍由你標記";
	return <section className={`tone-live ${live ? "is-live" : ""} ${state.recording ? "is-recording" : ""}`} aria-label="麥克風即時監看">
		<div className="tone-live-heading"><div><h2>麥克風即時監看</h2><p aria-label="收音狀態" role="status"><span className="tone-live-dot" />{status}</p>{state.recording && <span role="timer" aria-label="錄音秒數">{(sample?.recordingSeconds ?? 0).toFixed(1)} 秒</span>}</div>
			<div className="tone-live-actions">
				{state.status === "off" ? <button className="tone-primary" disabled={busy} onClick={onEnable}>啟用麥克風</button> : <button onClick={onDisable}>{state.status === "requesting" ? "取消啟用麥克風" : state.recording ? "取消錄音並關閉麥克風" : "關閉麥克風"}</button>}
				{captureOpen ? <><button disabled={!live || state.recording || busy} onClick={onRecord}>開始逐弦錄音</button><button disabled={!state.recording || manualLocked} onClick={onStopRecord}>停止錄音並載入</button></> : <button disabled={busy} onClick={onOpenCapture}>錄製逐弦測量</button>}
			</div>
		</div>
		<section className={`tone-tuner ${tuner.direction}`} aria-label="小提琴調音器">
            <label>調音目標 <select aria-label="調音目標" value={tunerTarget} onChange={event => setTunerTarget(event.target.value)}><option value="auto">自動辨識四條空弦</option>{["G3", "D4", "A4", "E5"].map(note => <option key={note} value={note}>{note}</option>)}<option value="marked">使用測量標記 {targetPitch}</option></select></label>
            <div className="tone-tuner-reading"><strong>{tuner.pitch}</strong><output aria-label="調音方向" aria-live="off">{tuner.message}</output><output aria-label="調音偏差" aria-live="off">{tuner.cents === null ? "—" : `${tuner.cents >= 0 ? "+" : ""}${tuner.cents.toFixed(0)} cents`}</output></div>
            <div className="tone-tuner-scale" aria-hidden="true"><span>偏低</span><span>準音</span><span>偏高</span></div>
            {tuner.cents !== null && <meter aria-label="調音音高差" min={-50} max={50} low={-5} high={5} optimum={0} value={Math.max(-50, Math.min(50, tuner.cents))} />}
            <p className="tone-caption">A4 = {tuningHz} Hz · ±5 cents 顯示對準；方向指音高升降，不是旋鈕轉向。自動模式請拉空弦。</p>
        </section>
		<div className="tone-live-metrics">
			<div className="tone-live-pitch"><span>即時音高</span><output className="tone-live-value" aria-label="即時音高" aria-live="off">{sample?.midi != null && live ? midiToName(sample.midi) : "—"}</output><output aria-label="即時基頻" aria-live="off">{live && sample?.hz ? `${sample.hz.toFixed(1)} Hz` : "等待穩定單音"}</output></div>
			<div><span>相對標記 {targetPitch || "未填音高"}</span><output className="tone-live-value" aria-label="相對標記音高差" aria-live="off">{live && deviation !== null ? `${deviation >= 0 ? "+" : ""}${deviation.toFixed(0)} cents` : "—"}</output><span>A4 = {tuningHz} Hz；不是琴的品質評分</span></div>
			<div><span>即時 RMS</span><output className="tone-live-value" aria-label="即時 RMS" aria-live="off">{level(sample?.rmsDbfs, live && !!sample)}</output><meter aria-label="麥克風輸入電平" min={-80} max={0} value={Math.max(-80, Math.min(0, sample?.rmsDbfs ?? -80))} /></div>
			<div><span>即時峰值</span><output className="tone-live-value" aria-label="即時峰值" aria-live="off">{level(sample?.peakDbfs, live && !!sample)}</output><span>相對 dBFS，未校準為 dB SPL</span></div>
		</div>
		<p className={sample?.clipped && live ? "tone-warnings" : "tone-muted"} role="status" aria-label="收音品質提示">{quality}</p>
		<p className="tone-caption">即時監看不保存錄音、不回放麥克風聲音。錄製長音後可選穩定區段，分析頻譜與泛音；只有按保存按鈕才寫入測量紀錄。離開或隱藏視窗會關閉收音。</p>
		{state.capture && live && <details className="tone-live-device"><summary>輸入裝置：{state.capture.deviceLabel || "系統預設麥克風"} · {state.capture.sampleRate} Hz</summary><p>裝置回報：自動增益 {processing(state.capture.autoGainControl)}、降噪 {processing(state.capture.noiseSuppression)}、回音消除 {processing(state.capture.echoCancellation)}。已請求關閉這些處理；實際行為以裝置回報為準。</p></details>}
		{message && <p className="tone-live-message" role="status">{message}</p>}
	</section>;
}
