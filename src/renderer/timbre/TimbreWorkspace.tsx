import { readSessions } from "./sessions";
import { createMeasurementIdentity } from "./measurementIdentity";
import { createBatchSaver } from "./saveBatch";
import { SessionComparison } from "./SessionComparison";
import { readComparisonSelection, reconcileComparisonSelection, writeComparisonSelection } from "./comparisonSelection";
import { getPlaybackPrefs, usePlaybackPrefs } from "../stores/playbackPrefsStore";
import { useTuningGuard } from "../stores/tuningGuard";
import { TuningControl } from "../components/TuningControl";
import { ReferenceLibrary } from "./ReferenceLibrary";
import { InterpretationPanel } from "./InterpretationPanel";
import { analyzeBackground, suggestBackground } from "./backgroundAnalysis";
import { useEffect, useRef, useState } from "react";
import { matchGain, pitchHz } from "./analysis";
import { history, type Measurement, type Profile } from "./storage";
import "./timbre.css";
import { Spectrum, Harmonics, Ranges } from "./Charts";
import { TimbreMicrophone, type TimbreMicrophoneState, type TimbreLiveSample, type TimbreCaptureInfo, type TimbreRecording } from "./liveMicrophone";
import { LiveMicrophonePanel } from "./LiveMicrophonePanel";
import { HandsFreeGate, OpenStringsGate, handsFreeIdle, openStringPlan, type HandsFreeView } from "./handsFree";
import {
	formatLevel,
	groupKey,
	groupTitle,
	repeatGroups,
	stageLabels,
	warnings,
	type ComparisonMode,
} from "./comparison";
interface AutoCaptureRun {
	gate: HandsFreeGate | OpenStringsGate | null;
	target: number;
	timer: ReturnType<typeof setInterval> | null;
	finishing: boolean;
	plan: { string: string; pitch: string }[];
	index: number;
	drafts: Measurement[];
	settings: Pick<Measurement, "tuningHz" | "profile" | "sessionLabel" | "stage" | "dynamic" | "technique" | "notes">;
}
const defaults: Profile = {
	instrument: "Plaman Edrev 2017",
	strings: "Pirastro 原版綠 Evah（全套）",
	changed: "",
	bow: "",
	microphone: "",
	distance: "",
	gain: "",
	room: "",
};
const labels: Record<keyof Profile, string> = {
	instrument: "琴／設定檔名稱",
	strings: "琴弦配置（可逐弦填寫）",
	changed: "換弦日期",
	bow: "弓",
	microphone: "麥克風／設備",
	distance: "距離與角度",
	gain: "錄音增益",
	room: "房間",
};
function download(blob: Blob, filename: string) {
	const url = URL.createObjectURL(blob);
	const a = document.createElement("a");
	a.href = url;
	a.download = filename;
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function TimbreWorkspace({
	repository = history,
	onReturnToScore,
	embedded = false,
	active = true,
}: {
	repository?: typeof history;
	onReturnToScore?: () => void;
	embedded?: boolean;
	active?: boolean;
} = {}) {
	const [savedComparison] = useState(() => readComparisonSelection(localStorage));
	const measurementIdentity = useRef(createMeasurementIdentity());
	const [historyLoaded,setHistoryLoaded] = useState(false);
 const [historyError,setHistoryError] = useState("");
	const [references, setReferences] = useState<Measurement[]>([]);
	const [open, setOpen] = useState(false),
		[profile, setProfile] = useState<Profile>(defaults);
	const [string, setString] = useState("E"),
		[pitch, setPitch] = useState("F#5"),
		[dynamic, setDynamic] = useState("mf"),
		[technique, setTechnique] = useState("穩定長弓"),
		[notes, setNotes] = useState("");
	const [file, setFile] = useState<{
		tuningHz: number;
		blob: Blob;
		name: string;
		samples: Float32Array;
		rate: number;
		capture?: TimbreCaptureInfo;
	} | null>(null);
	const [start, setStart] = useState(0),
		[end, setEnd] = useState(0),
		[records, setRecords] = useState<Measurement[]>([]);
	const [a, setA] = useState(savedComparison.a),
		[b, setB] = useState(savedComparison.b),
		[message, setMessage] = useState(""),
		[busy, setBusy] = useState(false);
	const [micState, setMicState] = useState<TimbreMicrophoneState>({ status: "off", recording: false });
	const [liveSample, setLiveSample] = useState<TimbreLiveSample | null>(null), [micMessage, setMicMessage] = useState("");
	const { tuningHz } = usePlaybackPrefs();
	useTuningGuard(() => micState.status !== "off" || busy || !!autoRun.current || !!playing);
	const recording = micState.recording;
	const [handsFree, setHandsFree] = useState<HandsFreeView>(handsFreeIdle);
	const autoRun = useRef<AutoCaptureRun | null>(null);
	const [batchDrafts, setBatchDrafts] = useState<Measurement[]>([]), [batchMode, setBatchMode] = useState(false);
	const [batchSaved, setBatchSaved] = useState(false);
 const batchSaver=useRef<ReturnType<typeof createBatchSaver>|null>(null);
 if(!batchSaver.current)batchSaver.current=createBatchSaver(repository,localStorage);
	const autoActive = ["arming", "countdown", "waiting", "recording", "processing"].includes(handsFree.phase);
	const [mode, setMode] = useState<ComparisonMode>("strings");
	const [sessionLabel, setSessionLabel] = useState("");
	const [stage, setStage] =
		useState<NonNullable<Measurement["stage"]>>("baseline");
	const [captureOpen, setCaptureOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [matched, setMatched] = useState(false);
	const [playing, setPlaying] = useState("");
	const workspaceRef = useRef<HTMLElement>(null),
		playbackSerial = useRef(0);
	const microphone = useRef<TimbreMicrophone | null>(null),
		player = useRef<AudioContext | null>(null),
		decoder = useRef<AudioContext | null>(null),
		mounted = useRef(true);
	const loadGeneration = useRef(0), visible = useRef(false);
	visible.current = open && (!embedded || active);
	const analysisTask = useRef<AbortController | null>(null);
	function cancelAnalysis() {
		if (!analysisTask.current) return;
		analysisTask.current?.abort();
		analysisTask.current = null;
		setBusy(false);
	}
	useEffect(() => {
		mounted.current = true;
		repository("list")
			.then(rows => {
				if(!mounted.current)return;
				setRecords(rows);
				setA(previous => rows.some(row=>row.id===previous)?previous:"");
				setB(previous => rows.some(row=>row.id===previous)?previous:"");
				setHistoryLoaded(true);
                setHistoryError("");
			})
			.catch((e) => { if(mounted.current){setHistoryError(`無法讀取歷史：${String(e)}`);setMessage(`無法讀取歷史：${String(e)}`);} });
		return () => {
			mounted.current = false;
			if (autoRun.current?.timer) clearInterval(autoRun.current.timer);
			autoRun.current = null;
			analysisTask.current?.abort();
			loadGeneration.current++;
			void microphone.current?.dispose();
			microphone.current = null;
			if (decoder.current && decoder.current.state !== "closed") void decoder.current.close();
			player.current &&
				player.current.state !== "closed" &&
				void player.current.close();
		};
	}, [repository]);
	useEffect(()=>{
		if(!historyLoaded)return;
		const selection=reconcileComparisonSelection({a,b,mode},records.map(row=>row.id));
		if(!writeComparisonSelection(localStorage,selection))setMessage("比較選擇無法保存；測量紀錄不受影響，重開後請重新選擇 A/B。");
	},[historyLoaded,a,b,mode,records]);
	async function load(blob: Blob, name: string, capture?: TimbreCaptureInfo, autoTarget?: number) {
		const token = ++loadGeneration.current;
		if (autoTarget === undefined) setHandsFree(handsFreeIdle);
		setBusy(true);
		const context = new AudioContext();
		if (decoder.current && decoder.current.state !== "closed") void decoder.current.close();
		decoder.current = context;
		try {
			if (!blob.size || blob.size > 100 * 1024 * 1024)
				throw new Error("請選擇非空且小於 100 MB 的音訊");
			const buffer = await context.decodeAudioData(await blob.arrayBuffer());
			if (buffer.duration < 0.1 || buffer.duration > 180)
				throw new Error("請匯入 0.1 至 180 秒的逐弦長音");
			if (!mounted.current || !visible.current || token !== loadGeneration.current) return;
			let suggestion: { start: number; end: number } | undefined;
			if (autoTarget !== undefined) {
				const task = new AbortController();
				analysisTask.current = task;
				try {
					const result = await suggestBackground(buffer.getChannelData(0), buffer.sampleRate, task.signal, 0.8);
					if (Math.abs(1200 * Math.log2(result.hz / autoTarget)) > 65) throw Error("錄音後複核的音高與標記不符，請重試");
					suggestion = result;
				} finally { if (analysisTask.current === task) analysisTask.current = null; }
				if (!mounted.current || !visible.current || token !== loadGeneration.current) return;
				setHandsFree(previous => ({ ...previous, phase: "ready", progress: 1, message: "完成，可以放下琴。麥克風已關閉；已選穩定區段，請確認後保存。" }));
			}
			setBatchMode(false);
			setFile({
                tuningHz: capture?.tuningHz ?? getPlaybackPrefs().tuningHz,
				blob,
				name,
				samples: buffer.getChannelData(0).slice(),
				rate: buffer.sampleRate,
				capture,
			});
			if (capture?.deviceLabel) setProfile(previous => ({ ...previous, microphone: previous.microphone || capture.deviceLabel }));
			setStart(suggestion?.start ?? (buffer.duration > 2 ? 0.5 : 0));
			setEnd(suggestion?.end ?? (buffer.duration > 2 ? buffer.duration - 0.5 : buffer.duration));
			setMessage(
				`已載入 ${buffer.duration.toFixed(2)} 秒；分析第一聲道，請確認穩定區段。原始檔保留所有聲道。`,
			);
		} catch (e) {
			if (mounted.current && token === loadGeneration.current) {
				setMessage(`匯入失敗：${String(e)}。${file ? `目前仍保留「${file.name}」；保存將使用此舊檔，請確認或重新選檔。` : "尚未載入錄音，請重新選檔。"}`);
				if (autoTarget !== undefined) setHandsFree(previous => ({ ...previous, phase: "error", message: `自動錄製未通過區段複核：${String(e)}。原有檔案未變更，請重新開始。` }));
			}
		} finally {
			if (context.state !== "closed") await context.close();
			if (decoder.current === context) decoder.current = null;
			if (mounted.current && token === loadGeneration.current) setBusy(false);
		}
	}
	async function enableMicrophone() {
		if (busy || !visible.current) return;
		stopPlayback();
		window.dispatchEvent(new CustomEvent("sa:stop-score-playback"));
		setMicMessage("");
		if (!microphone.current) microphone.current = new TimbreMicrophone({
			onState: state => { if (mounted.current) {
				setMicState(state);
				if (state.status === "off") { setLiveSample(null); if (autoRun.current) endAuto("error", "收音已中斷，請檢查裝置後重新開始。"); }
			} },
			onSample: sample => { if (mounted.current && visible.current) { setLiveSample(sample); advanceAuto(sample); } },
			onRecording: take => { if (mounted.current && visible.current) {
				const run = autoRun.current;
				if (run?.finishing && run.plan.length > 1) {
					void acceptBatchRecording(take, run);
				} else if (run?.finishing) {
					if (run.timer) clearInterval(run.timer);
					autoRun.current = null;
					void microphone.current?.disable();
					setMicMessage("免手錄音完成，已關閉麥克風。");
					void load(take.blob, take.name, take.capture, run.target);
				} else {
					setMicMessage("錄音已停止；麥克風仍開啟，可繼續監看或關閉。");
					void load(take.blob, take.name, take.capture);
				}
			} },
			onError: error => { if (mounted.current && visible.current) {
				setMicMessage(error.message);
				if (autoRun.current) { endAuto("error", error.message); void microphone.current?.disable(); }
			} },
		});
		try {
			await microphone.current.enable();
		} catch (e) { if (mounted.current && visible.current && !(e instanceof Error && e.name === "AbortError")) setMicMessage(e instanceof Error ? e.message : String(e)); }
	}
	function disableMicrophone() {
		if (autoRun.current || handsFree.phase === "processing") { stopCapture(); return; }
		void microphone.current?.disable();
		setMicMessage(recording ? "已取消這段錄音並關閉麥克風；既有檔案與歷史未變更。" : "麥克風已關閉。");
	}
	function endAuto(phase: HandsFreeView["phase"], message: string) {
		if (autoRun.current?.timer) clearInterval(autoRun.current.timer);
		autoRun.current = null;
		if (mounted.current) setHandsFree(previous => ({ ...previous, phase, message, progress: 0 }));
	}
	function advanceAuto(sample?: TimbreLiveSample) {
		const run = autoRun.current;
		if (!run?.gate || run.finishing) return;
		const step = run.gate.step(performance.now(), sample);
		setHandsFree(step.view);
		if (run.gate instanceof OpenStringsGate && run.gate.currentItem) {
			const item = run.gate.currentItem;
			run.plan[run.index] = { ...item };
			run.target = pitchHz(item.pitch, run.settings.tuningHz);
			setString(item.string); setPitch(item.pitch);
		}
		try {
			if (step.action === "start") microphone.current?.startRecording();
			if (step.action === "discard") microphone.current?.discardRecording();
			if (step.action === "finish") { run.finishing = true; void microphone.current?.stopRecording(); }
			if (step.action === "timeout") { endAuto("timeout", step.view.message); void microphone.current?.disable(); }
		} catch (error) {
			endAuto("error", `無法自動錄製：${String(error)}`);
			void microphone.current?.disable();
		}
	}
	async function acceptBatchRecording(take: TimbreRecording, run: AutoCaptureRun) {
		const task = new AbortController();
		analysisTask.current = task;
		const context = new AudioContext();
		decoder.current = context;
		try {
			const buffer = await context.decodeAudioData(await take.blob.arrayBuffer());
			const samples = buffer.getChannelData(0).slice();
			const segment = await suggestBackground(samples, buffer.sampleRate, task.signal, 0.8);
			if (Math.abs(1200 * Math.log2(segment.hz / run.target)) > 65) throw Error("錄音後複核音高不符");
			const metrics = await analyzeBackground(samples, buffer.sampleRate, segment.start, segment.end, run.target, task.signal);
			if (autoRun.current !== run || task.signal.aborted || !visible.current || !mounted.current) return;
			const item = run.plan[run.index];
			const measurement: Measurement = {
                tuningHz: run.settings.tuningHz,
				...run.settings, profile: { ...run.settings.profile, microphone: run.settings.profile.microphone || take.capture.deviceLabel },
				id: crypto.randomUUID(), created: new Date().toISOString(), ...item,
				filename: take.name, original: take.blob, capture: take.capture, metrics,
			};
			run.drafts.push(measurement);
			setBatchDrafts([...run.drafts]);
			run.index++;
			if (run.index === run.plan.length) {
				if (run.timer) clearInterval(run.timer);
				autoRun.current = null;
				void microphone.current?.disable();
				setMicMessage("四條弦已錄完，麥克風已關閉。");
				setHandsFree(previous => ({ ...previous, phase: "ready", progress: 1, message: "四條弦完成，可以放下琴；確認下方四份結果後一次保存。" }));
			} else {
				run.gate = new OpenStringsGate(performance.now(), 0, run.drafts.map(draft => draft.string));
				run.finishing = false;
				advanceAuto();
			}
		} catch (error) {
			if (autoRun.current === run && !task.signal.aborted) {
				endAuto("error", `本弦未通過複核：${String(error)}。已完成片段保留在本次視窗，可先保存。`);
				void microphone.current?.disable();
			}
		} finally {
			if (analysisTask.current === task) analysisTask.current = null;
			if (decoder.current === context) decoder.current = null;
			if (context.state !== "closed") await context.close();
		}
	}
	async function saveBatch() {
		if (busy || autoRun.current || !batchDrafts.length || batchSaved) return;
		setBusy(true);
		try {
            const rows=await batchSaver.current!(batchDrafts);
            setRecords(rows);
            setBatchSaved(true);
			// Four strings are one session, never an automatic cross-string A/B.
            setMode("strings");
			setMessage(`已一次保存 ${batchDrafts.length} 條弦的測量與原始錄音`);
		} catch (error) { setMessage(`保存失敗，可重試：${String(error)}`); }
		finally { if (mounted.current) setBusy(false); }
	}
	async function startHandsFree(batch = false) {
		if (busy || recording || autoRun.current) return;
		let target: number;
		try { target = pitchHz(batch ? openStringPlan[0].pitch : pitch, tuningHz); new HandsFreeGate(target, 0); }
		catch (error) { setHandsFree({ ...handsFreeIdle, phase: "error", message: String(error) }); return; }
		const run: AutoCaptureRun = {
			gate: null, target, timer: null, finishing: false,
			plan: batch ? openStringPlan.map(item => ({ ...item })) : [{ string, pitch }], index: 0, drafts: [],
			settings: { tuningHz: getPlaybackPrefs().tuningHz, profile: { ...profile }, sessionLabel: sessionLabel || (batch ? `四弦巡測 ${new Date().toLocaleString("zh-TW")}` : ""), stage, dynamic, technique, notes },
		};
		setBatchMode(batch); setBatchDrafts([]); setBatchSaved(false); setMessage("");
		if (batch) { setString(run.plan[0].string); setPitch(run.plan[0].pitch); }
		autoRun.current = run;
		setHandsFree({ ...handsFreeIdle, phase: "arming", message: "正在啟用麥克風；授權完成後才開始倒數" });
		await enableMicrophone();
		if (autoRun.current !== run || !visible.current || microphone.current?.state.status !== "live") return;
		run.gate = batch ? new OpenStringsGate(performance.now()) : new HandsFreeGate(target, performance.now());
		advanceAuto();
		run.timer = setInterval(() => advanceAuto(), 100);
	}
	function record() {
		if (busy || recording || micState.status !== "live") return;
		stopPlayback();
		try {
			microphone.current?.startRecording();
			setMicMessage("錄音中；請拉穩定長音，完成後按停止錄音。最長 180 秒。");
		} catch (e) { setMicMessage(e instanceof Error ? e.message : String(e)); }
	}
	async function stopRecording() {
		try { await microphone.current?.stopRecording(); }
		catch (e) { if (mounted.current) setMicMessage(e instanceof Error ? e.message : String(e)); }
	}
	async function suggest() {
		if (!file || busy || recording) return;
		setBusy(true);
		const task = new AbortController();
		analysisTask.current = task;
		try {
			const result = await suggestBackground(
				file.samples,
				file.rate,
				task.signal,
			);
			if (!mounted.current || task.signal.aborted) return;
			setStart(result.start);
			setEnd(result.end);
			const cents = result.hz
				? 1200 * Math.log2(result.hz / pitchHz(pitch, file?.tuningHz ?? tuningHz))
				: null;
			setMessage(
				`已選取建議的一秒穩定區段，請試聽並確認。估計基頻 ${result.hz.toFixed(1)} Hz；有效音高覆蓋 ${(result.coverage * 100).toFixed(0)}%，音高寬度 ${result.spreadCents.toFixed(0)} cents（非音準評分）。${cents !== null && Math.abs(cents) > 80 ? "與標記音高有明顯差異，請核對八度、按音與泛音；不自動改標記。" : ""}`,
			);
		} catch (error) {
			if (!task.signal.aborted && mounted.current) setMessage(String(error));
		} finally {
			if (analysisTask.current === task) {
				analysisTask.current = null;
				setBusy(false);
			}
		}
	}

	async function save() {
		if (!file || busy || recording) return;
		setBusy(true);
		const task = new AbortController();
		analysisTask.current = task;
		let committing = false;
		try {
			const measurement: Measurement = {
                tuningHz: file.tuningHz,
				...measurementIdentity.current(file, JSON.stringify({profile,sessionLabel,stage,string,pitch,dynamic,technique,notes,start,end,tuningHz:file.tuningHz})),
				profile: { ...profile },
				sessionLabel,
				stage,
				string,
				pitch,
				dynamic,
				technique,
				notes,
				filename: file.name,
				original: file.blob,
				capture: file.capture,
				metrics: await analyzeBackground(
					file.samples,
					file.rate,
					start,
					end,
					pitchHz(pitch, file?.tuningHz ?? tuningHz),
					task.signal,
				),
			};
			if (task.signal.aborted || !mounted.current) return;
			// Once the local transaction begins, cancellation is no longer offered.
			committing = true;
			analysisTask.current = null;
			setMessage("分析完成，正在保存於本機");
			await repository("put", measurement);
			setRecords(await repository("list"));
			if (!a) setA(measurement.id);
			else setB(measurement.id);
			setMessage("測量與未正規化原始檔已儲存於本機");
		} catch (e) {
			if (!task.signal.aborted && mounted.current)
				setMessage(`儲存失敗：${String(e)}`);
		} finally {
			if (analysisTask.current === task || committing) {
				analysisTask.current = null;
				setBusy(false);
			}
		}
	}
	const availableRecords = [...records, ...references];
	const selected = [
		availableRecords.find((r) => r.id === a),
		availableRecords.find((r) => r.id === b),
	].filter((r): r is Measurement => !!r);
	async function play(record: Measurement, matched: boolean) {
		const token = ++playbackSerial.current;
		try {
			if (player.current && player.current.state !== "closed")
				await player.current.close();
			if (token !== playbackSerial.current) return;
			const context = new AudioContext();
			setPlaying(record.id);
			player.current = context;
			await context.resume();
			const buffer = await context.decodeAudioData(
				await record.original.arrayBuffer(),
			);
			if (
				player.current !== context ||
				context.state === "closed" ||
				token !== playbackSerial.current
			)
				return;
			const source = context.createBufferSource(),
				gain = context.createGain();
			source.buffer = buffer;
			const target = Math.min(...selected.map((r) => r.metrics.rms));
			// Attenuation only, shared reference; preserve originals and avoid introducing clipping.
			gain.gain.value = matched
				? matchGain(target, record.metrics.rms, record.metrics.peak)
				: 1;
			source.connect(gain).connect(context.destination);
			source.start(
				0,
				record.metrics.start,
				record.metrics.end - record.metrics.start,
			);
			source.onended = () => {
				if (player.current === context) setPlaying("");
				if (context.state !== "closed") void context.close();
			};
		} catch (e) {
			setPlaying("");
			setMessage(`試聽失敗：${String(e)}`);
		}
	}
	const slots = [
		availableRecords.find((r) => r.id === a),
		availableRecords.find((r) => r.id === b),
	];
	const groups = repeatGroups(records);
	const selectedGroups = slots.map((r) =>
		r ? (groups.get(groupKey(r)) ?? [r]) : [],
	);
	const conditionWarnings =
		slots[0] && slots[1] ? warnings(slots[0], slots[1], mode) : [];
	const matchingAvailable =
		slots.every((r) => r && r.metrics.rms >= 0.0001) && a !== b;
	const visibleGroups = Array.from(groups.entries())
		.reverse()
		.filter(([, rows]) =>
			`${groupTitle(rows[0])} ${rows[0].profile.strings}`
				.toLowerCase()
				.includes(query.toLowerCase()),
		);
	function stopPlayback() {
		playbackSerial.current++;
		if (player.current && player.current.state !== "closed")
			void player.current.close();
		setPlaying("");
	}
	function stopCapture() {
		if (autoRun.current) endAuto("cancelled", "已取消免手測量並關閉收音；原有檔案與歷史保留。");
		else setHandsFree(previous => previous.phase === "processing" ? { ...previous, phase: "cancelled", message: "已取消區段複核；原有檔案與歷史保留。" } : previous);
		loadGeneration.current++;
		cancelAnalysis();
		if (decoder.current && decoder.current.state !== "closed") void decoder.current.close();
		decoder.current = null;
		if (microphone.current?.state.status !== "off" && microphone.current) setMicMessage("麥克風已關閉；未完成的錄音已取消。");
		void microphone.current?.disable();
		setBusy(false);
	}
	function closeCapture() {
		stopCapture();
		setCaptureOpen(false);
	}
	function close() {
		stopCapture();
		stopPlayback();
		setOpen(false);
		if (embedded) onReturnToScore?.();
	}
	useEffect(() => {
		if (!embedded) return;
		setOpen(active);
		if (!active) {
			stopCapture();
			stopPlayback();
		}
	}, [embedded, active]);
	useEffect(() => {
		const hide = () => { if (document.hidden) { stopCapture(); stopPlayback(); } };
		const leave = () => { stopCapture(); stopPlayback(); };
		document.addEventListener("visibilitychange", hide);
		window.addEventListener("pagehide", leave);
		return () => { document.removeEventListener("visibilitychange", hide); window.removeEventListener("pagehide", leave); };
	}, []);

	useEffect(() => {
		if (!embedded || !active) return;
		const start = () => setCaptureOpen(true);
		window.addEventListener("sa:timbre-new-measurement", start);
		return () => window.removeEventListener("sa:timbre-new-measurement", start);
	}, [embedded, active]);

	function sourceSelect(index: number, value: string) {
		stopPlayback();
		(index ? setB : setA)(value);
	}
	function setComparisonMode(value: ComparisonMode) {
		stopPlayback();
		if(value === "change") { if(references.some(r=>r.id===a))setA(""); if(references.some(r=>r.id===b))setB(""); }
		setMode(value);
	}
	useEffect(() => {
		if (!open || (embedded && !captureOpen)) return;
		const previous = document.activeElement as HTMLElement | null;
		const target = captureOpen
			? workspaceRef.current?.querySelector<HTMLElement>(".tone-capture")
			: workspaceRef.current;
		const controls = () =>
			Array.from(
				target?.querySelectorAll<HTMLElement>(
					'button:not(:disabled),input:not(:disabled),select:not(:disabled),summary,[tabindex="0"]',
				) ?? [],
			).filter((el) => el.offsetParent !== null);
		controls()[0]?.focus();
		const keydown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				stopCapture();
				stopPlayback();
				if (captureOpen) setCaptureOpen(false);
				else close();
			}
			if (event.key !== "Tab") return;
			const elements = controls(),
				first = elements[0],
				last = elements.at(-1);
			if (
				event.shiftKey &&
				(document.activeElement === first ||
					!target?.contains(document.activeElement))
			) {
				event.preventDefault();
				last?.focus();
			} else if (
				!event.shiftKey &&
				(document.activeElement === last ||
					!target?.contains(document.activeElement))
			) {
				event.preventDefault();
				first?.focus();
			}
		};
		document.addEventListener("keydown", keydown);
		return () => {
			document.removeEventListener("keydown", keydown);
			previous?.focus();
		};
	}, [open, captureOpen, embedded]);
	const exportData = () =>
		download(
			new Blob(
				[
					JSON.stringify(
						{
							schemaVersion: 2,
                            sessions: readSessions(localStorage),
							measurements: records.map(({ original: _original, ...r }) => r),
						},
						null,
						2,
					),
				],
				{ type: "application/json" },
			),
			"timbre-measurements.json",
		);
	const livePanel = (inCapture: boolean) => <><TuningControl/>{file&&<p>本次已載入錄音的分析基準：A4 = {file.tuningHz} Hz；更換基準請重新匯入錄音。</p>}<LiveMicrophonePanel
		state={micState} sample={liveSample} message={micMessage} targetPitch={pitch}
		busy={busy || autoActive} captureOpen={inCapture} manualLocked={autoActive}
		onEnable={() => void enableMicrophone()} onDisable={disableMicrophone}
		onRecord={record} onStopRecord={() => void stopRecording()}
		onOpenCapture={() => setCaptureOpen(true)}
	/></>;
	return (
		<>
			<button
				hidden={embedded}
				className="timbre-launch"
				onClick={() => (open ? close() : setOpen(true))}
				aria-expanded={open}
			>
				小提琴逐弦音色分析{open ? "：關閉面板" : ""}
			</button>
			{open && (
				<section
					ref={workspaceRef}
					role="dialog"
					aria-modal={!embedded}
					tabIndex={-1}
					className={`timbre tone-workspace ${embedded ? "tone-embedded" : ""}`}
					aria-label="小提琴逐弦音色分析"
				>
					<header className="tone-header">
						<span className="tone-brand">Score Arranger</span>
						<span className="tone-active">音色分析</span>
						<span className="tone-header-spacer" />
						<button
							className="tone-primary"
							onClick={() => setCaptureOpen(true)}
						>
							新增一次測量
						</button>
						<button onClick={close}>
							返回樂譜工作區
						</button>
					</header>
					<div className="tone-layout">
						<aside className="tone-sidebar" aria-label="測量紀錄">
							<div className="tone-sidebar-heading">
								<h2>測量紀錄</h2>
								<span>{historyError ? "讀取失敗" : `${records.length} 次`}</span>
							</div>
							<label className="tone-search">
								搜尋紀錄
								<input
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									placeholder="日期、弦別、琴弦配置…"
								/>
							</label>
							{historyError && <p role="alert">{historyError}</p>}
                            {!historyError && !records.length && (
								<div className="tone-empty-side">
									還沒有測量紀錄。<p>先匯入一段長音，或主動開始逐弦錄音。</p>
								</div>
							)}
							{visibleGroups.map(([key, rows]) => (
								<div className="tone-session" key={key}>
									<div className="tone-session-heading">
										<span>{stageLabels[rows[0].stage ?? "baseline"]}</span>
										<small>{rows.length} 次重測</small>
									</div>
									<h3>
										單筆採樣／未自動歸組 · {rows[0].sessionLabel || rows[0].created.slice(0, 10)}
									</h3>
									<p>{rows[0].profile.strings}</p>
									{rows
										.slice()
										.reverse()
										.map((r) => (
											<div
												className={`tone-take ${a === r.id ? "is-a" : ""} ${b === r.id ? "is-b" : ""}`}
												key={r.id}
											>
												<div>
													<strong>
														{r.string}弦 {r.pitch} · {r.dynamic} · A4 {r.tuningHz ?? 440} Hz
													</strong>
													<small>
														{new Date(r.created).toLocaleString("zh-TW")} ·{" "}
														{r.technique}
													</small>
												</div>
												<div className="tone-take-actions">
													<button
														aria-label={`設為 A：${r.id}`}
														aria-pressed={a === r.id}
														onClick={() => sourceSelect(0, r.id)}
													>
														A
													</button>
													<button
														aria-label={`設為 B：${r.id}`}
														aria-pressed={b === r.id}
														onClick={() => sourceSelect(1, r.id)}
													>
														B
													</button>
												</div>
											</div>
										))}
								</div>
							))}
							<button
								className="tone-export"
								disabled={!records.length}
								onClick={exportData}
							>
								匯出全部測量 JSON
							</button>
						</aside>
						<main className="tone-main">
							<div className="tone-title-row">
								<div>
									<p className="tone-eyebrow">
										{slots[0]?.profile.instrument || profile.instrument}
									</p>
									<h1>
										{mode === "change" ? "換弦前後比較" : "不同弦・同音高比較"}
									</h1>
								</div>
								<fieldset className="tone-segment" aria-label="比較模式">
									<button
										aria-pressed={mode === "strings"}
										onClick={() => setComparisonMode("strings")}
									>
										不同弦・同音高
									</button>
									<button
										aria-controls="four-string-sessions"
										onClick={() => { stopPlayback(); setMode("strings"); const section=document.getElementById("four-string-sessions"); section?.scrollIntoView({block:"start"}); section?.focus({preventScroll:true}); }}
									>
										前往兩次四弦測試
									</button>
								</fieldset>
							</div>
							<p className="tone-muted">
								琴＋演奏者＋房間＋錄音鏈。同音高、同條件比較，讓數據為聽感提供參考。
							</p>
							<div id="four-string-sessions" tabIndex={-1}><SessionComparison records={records} onPair={(first,second)=>{stopPlayback();setMode("strings");setA(first);setB(second);requestAnimationFrame(()=>{const target=document.getElementById("single-pair-sources");target?.scrollIntoView({block:"start"});target?.focus({preventScroll:true});});}}/></div>
{!captureOpen && livePanel(false)}
                            {!captureOpen && <ReferenceLibrary disabled={busy || recording || autoActive || micState.status !== "off"} onAdd={row=>{stopPlayback();setReferences(previous=>[...previous.filter(r=>r.id!==row.id),row]);setMode("strings");setB(row.id);}}/>}
							<div id="single-pair-sources" className="tone-source-row" tabIndex={-1}>
								{[0, 1].map((i) => (
									<label
										className={`tone-source source-${i ? "b" : "a"}`}
										key={i}
									>
										<span className="tone-source-badge">{i ? "B" : "A"}</span>
										<span className="tone-source-control">
											<strong>
												{mode === "change"
													? i
														? "換弦後"
														: "換弦前"
													: "比較來源"}
											</strong>
											<select
												aria-label={`比較 ${i ? "B" : "A"}`}
												value={
													mode === "change"
														? slots[i]
															? groupKey(slots[i]!)
															: ""
														: i
															? b
															: a
												}
												onChange={(e) =>
													sourceSelect(
														i,
														mode === "change"
															? (groups.get(e.target.value)?.at(-1)?.id ?? "")
															: e.target.value,
													)
												}
											>
												<option value="">
													選擇測量{mode === "change" ? "群組" : ""}
												</option>
												{mode === "change"
													? Array.from(groups.entries()).map(([key, rows]) => (
															<option key={key} value={key}>
																{groupTitle(rows[0])}（{rows.length}次）
															</option>
														))
													: availableRecords.map((r) => (
															<option key={r.id} value={r.id}>
																{groupTitle(r)} ·{" "}
																{new Date(r.created).toLocaleTimeString(
																	"zh-TW",
																)}
															</option>
														))}
											</select>
											{slots[i] && (
												<small>
													試聽第{" "}
													{selectedGroups[i].findIndex(
														(r) => r.id === slots[i]?.id,
													) + 1}{" "}
													次／共 {selectedGroups[i].length} 次 ·{" "}
													{slots[i]!.profile.strings}
												</small>
											)}
										</span>
									</label>
								))}
							</div>
							{slots.every(Boolean) && !conditionWarnings.length && (
								<p className="tone-check">
									同音高比較；錄音與演奏條件標記一致。
								</p>
							)}
							{conditionWarnings.length > 0 && (
								<div className="tone-warnings" role="status">
									{conditionWarnings.map((w) => (
										<p key={w}>{w}</p>
									))}
								</div>
							)}
							<InterpretationPanel a={slots[0]} b={slots[1]} records={records} mode={mode}/><details className="tone-conditions">
								<summary>
									錄音條件與測量明細{" "}
									{slots.some(Boolean) ? "（展開核對）" : "／量測方法"}
								</summary>
								<div className="tone-condition-grid">
									{slots.map(
										(r, i) =>
											r && (
												<div key={i}>
													<h3>
														{i ? "B" : "A"} · {groupTitle(r)}
													</h3>
													<dl>
														{(Object.keys(labels) as (keyof Profile)[]).map(
															(key) => (
																<div key={key}>
																	<dt>{labels[key]}</dt>
																	<dd>{r.profile[key] || "未填寫"}</dd>
																</div>
															),
														)}
													</dl>
													<p>{r.notes || "未填其他條件"}</p>
													<p>
														{r.metrics.start.toFixed(2)}–
														{r.metrics.end.toFixed(2)} 秒 ·{" "}
														{r.metrics.warnings.join("；") ||
															"未觸發品質提示，仍須人工確認"}
													</p>
													<button
														onClick={() => {
															setProfile({ ...r.profile });
															setSessionLabel(r.sessionLabel ?? "");
															setStage(r.stage ?? "baseline");
															setCaptureOpen(true);
														}}
													>
														載入設定檔
													</button>
													<button
														onClick={() => download(r.original, r.filename)}
													>
														另存原始音訊
													</button>
												</div>
											),
									)}
								</div>
								<p>
									建議 A／E 弦同音高
									F#5、G5，各條件重測三次。運弓、接觸點與按弦位置仍是變因。分析第一聲道，弦別由你標記。頻譜圖各自峰值歸零，並不代表錄音電平相同。
								</p>
							</details>
							<section className="tone-spectrum">
								<div className="tone-chart-heading">
									<h2>
										頻譜比較 <small>各自峰值歸零</small>
									</h2>
									<div className="tone-legend">
										<span className="source-a">
											A ━{" "}
											{slots[0]
												? `${slots[0].string}弦 ${slots[0].pitch}`
												: "未選擇"}
										</span>
										<span className="source-b">
											B ┄{" "}
											{slots[1]
												? `${slots[1].string}弦 ${slots[1].pitch}`
												: "未選擇"}
										</span>
									</div>
								</div>
								<Spectrum records={slots} />
							</section>
							<div className="tone-analysis-row">
								<section>
									<h2>
										泛音功率分布 <small>前 12 泛音總功率占比</small>
									</h2>
									<Harmonics records={slots} />
									<p className="tone-caption">
										有泛音能量時，12 頻帶占比合計 100%；靜音為 0%。
									</p>
								</section>
								<section>
									<h2>
										{mode === "change" ? "換弦前後重測" : "同條件重測"}{" "}
										<small>中位數與範圍</small>
									</h2>
									<Ranges groups={selectedGroups} />
								</section>
							</div>
							<details className="tone-numeric">
								<summary>查看數值表（dBFS、Hz 與泛音占比）</summary>
								<div className="tone-table-wrap">
									<table>
										<thead>
											<tr>
												<th>指標</th>
												<th>A</th>
												<th>B</th>
											</tr>
										</thead>
										<tbody>
											{(["rmsDbfs", "peakDbfs", "centroidHz"] as const).map(
												(metric, i) => (
													<tr key={metric}>
														<th>
															{
																[
																	"RMS（dBFS）",
																	"取樣峰值（dBFS）",
																	"重心（Hz）",
																][i]
															}
														</th>
														{slots.map((r, j) => (
															<td key={j}>
																{r ? formatLevel(r.metrics[metric]) : "未選擇"}
															</td>
														))}
													</tr>
												),
											)}
											{Array.from({ length: 12 }, (_, i) => (
												<tr key={i}>
													<th>泛音 {i + 1}（%）</th>
													{slots.map((r, j) => (
														<td key={j}>
															{r
																? (r.metrics.harmonics[i] * 100).toFixed(2)
																: "未選擇"}
														</td>
													))}
												</tr>
											))}
										</tbody>
									</table>
								</div>
							</details>
							<p role="status" className="tone-status">
								{message}
							</p>
						</main>
					</div>
					<footer className="tone-transport">
						<div className="tone-listen">
							<strong>單筆 A/B 試聽（非整組四弦）</strong>
							{slots.map((r, i) => (
								<button
									key={i}
									className={`tone-play source-${i ? "b" : "a"}`}
									disabled={!r || micState.status !== "off" || (matched && !matchingAvailable)}
									aria-pressed={!!r && playing === r.id}
									onClick={() => r && void play(r, matched)}
								>
									{i ? "B" : "A"} ·{" "}
									{playing && playing === r?.id ? "播放中" : "試聽"}
									{r ? ` ${r.string}弦 ${r.pitch}` : ""}
								</button>
							))}
						</div>
						<fieldset className="tone-segment" aria-label="播放模式">
							<button
								aria-pressed={!matched}
								onClick={() => {
									stopPlayback();
									setMatched(false);
								}}
							>
								原音量
							</button>
							<button
								aria-pressed={matched}
								disabled={!matchingAvailable}
								onClick={() => {
									stopPlayback();
									setMatched(true);
								}}
							>
								RMS 匹配試聽
							</button>
						</fieldset>
						<button onClick={stopPlayback}>停止試聽</button>
						<p>RMS 匹配非完整感知等響度 · 相對 dBFS，非 dB SPL · 原始檔保留</p>
					</footer>
					{captureOpen && (
						<div className="tone-capture-backdrop">
							<section
								className="tone-capture"
								role="dialog"
								aria-modal="true"
								aria-labelledby="tone-capture-title"
							>
								<header>
									<div>
										<p className="tone-eyebrow">琴與錄音設定快照</p>
										<h2 id="tone-capture-title">新增一次測量</h2>
									</div>
									<button
										onClick={closeCapture}
									>
										返回比較
									</button>
								</header>
								<div className="tone-capture-body">
									<section className={`tone-handsfree phase-${handsFree.phase}`} aria-label="免手操作測量">
										<h2>{batchMode ? `四弦自動辨識 · 已完成 ${batchDrafts.length}/4${handsFree.phase === "recording" ? ` · 正在錄 ${string} 弦` : ""}` : `免手操作測量 · ${string} 弦 ${pitch}`}</h2>
										<p>{batchMode ? "任意順序拉 G／D／A／E 空弦，每弦約 1 秒。首次準備 5 秒；完成一條後自行換弦，不需按鍵或等待固定倒數。" : "按一次開始 → 5 秒準備 → 拉約 1 秒單音 → 自動停止。若中斷會重試，最多等待 60 秒；成功後再確認保存。"}</p>
										<p className="tone-handsfree-instruction" role="status">{handsFree.message}</p>
										{handsFree.phase === "countdown" && <output className="tone-handsfree-count" aria-live="off" aria-label="準備倒數">{handsFree.seconds}</output>}
										{["waiting", "recording"].includes(handsFree.phase) && <progress aria-label="長音擷取進度" value={handsFree.progress} max={1} />}
										{autoActive ? <button onClick={stopCapture}>取消免手測量</button> : <div className="tone-live-actions"><button className="tone-primary" disabled={busy || recording} onClick={() => void startHandsFree(true)}>開始四弦自動巡測</button><button disabled={busy || recording} onClick={() => void startHandsFree()}>開始免手測量</button></div>}
										<p className="tone-caption">四弦巡測自動辨識空弦 G3／D4／A4／E5，不限順序、已完成不重錄。請勿按音或拉雙音；相同音高的按音無法判定實際弦別。音高不同，頻譜差異不能直接判斷弦的好壞；同音高比較請使用單弦測量。</p>
										{batchDrafts.length > 0 && <fieldset aria-label="本次四弦錄音結果"><ul>{batchDrafts.map(draft => <li key={draft.id}>{draft.string} 弦 {draft.pitch} · {draft.metrics.rmsDbfs?.toFixed(1) ?? "−∞"} dBFS · 已取得穩定區段</li>)}</ul><button disabled={autoActive || busy || batchSaved} onClick={() => void saveBatch()}>{batchSaved ? "本批已保存" : `一次保存 ${batchDrafts.length} 條弦測量`}</button><p>這些片段尚在記憶體；重新開始巡測會替換未保存的本批片段。</p></fieldset>}
										<p className="tone-caption">先在下方設定弦別、音高與錄音條件。辨識音高後立即錄一秒，不另等穩定期；弦別由你設定。請盡量不揉弦，畫面亮起「完成」後即可停弓。</p>
									</section>
									{livePanel(true)}
									<fieldset className="tone-capture-fields" disabled={autoActive}>
									<div className="tone-form-grid">
										<label>
											測量批次名稱
											<input
												value={sessionLabel}
												placeholder="例如：10月 E 弦測試"
												onChange={(e) => setSessionLabel(e.target.value)}
											/>
										</label>
										<label>
											換弦階段
											<select
												value={stage}
												onChange={(e) =>
													setStage(e.target.value as typeof stage)
												}
											>
												{Object.entries(stageLabels).map(([key, label]) => (
													<option key={key} value={key}>
														{label}
													</option>
												))}
											</select>
										</label>
										<label>
											弦別
											<select
												value={string}
												onChange={(e) => setString(e.target.value)}
											>
												{["G", "D", "A", "E"].map((v) => (
													<option key={v}>{v}</option>
												))}
											</select>
										</label>
										<label>
											音高
											<input
												value={pitch}
												onChange={(e) => setPitch(e.target.value)}
											/>
										</label>
										<label>
											力度
											<input
												value={dynamic}
												onChange={(e) => setDynamic(e.target.value)}
											/>
										</label>
										<label>
											奏法
											<input
												value={technique}
												onChange={(e) => setTechnique(e.target.value)}
											/>
										</label>
									</div>
									<details open>
										<summary>琴與錄音條件</summary>
										<div className="tone-form-grid">
											{(Object.keys(labels) as (keyof Profile)[]).map((key) => (
												<label key={key}>
													{labels[key]}
													<input
														type={key === "changed" ? "date" : "text"}
														value={profile[key]}
														onChange={(e) =>
															setProfile({ ...profile, [key]: e.target.value })
														}
													/>
												</label>
											))}
											<label>
												演奏者／其他錄音條件
												<input
													value={notes}
													onChange={(e) => setNotes(e.target.value)}
												/>
											</label>
										</div>
									</details>
									<p className="tone-muted">
										每次保存包含設定快照；不同條件不會自動混成一組。建議每條件各錄三次穩定長音。
									</p>
									<label>
										匯入錄音（WAV 或系統可解碼格式）
										<input
											type="file"
											accept="audio/*"
											disabled={busy || recording}
											onChange={(e) => {
												const f = e.target.files?.[0];
												if (f) void load(f, f.name);
												e.target.value = "";
											}}
										/>
									</label>
									{recording && (
										<p className="tone-warnings">
										錄音中，請拉穩定長音。停止錄音後會載入片段；離開錄音畫面會關閉收音並取消未完成片段。
										</p>
									)}
									{file && !batchMode && (
										<div className="tone-file">
											{busy && analysisTask.current && (
												<button
													onClick={() => {
														if (analysisTask.current) {
															cancelAnalysis();
															setMessage("已取消分析，原選區與歷史未變更");
														}
													}}
												>
													取消分析
												</button>
											)}
											<button
												disabled={busy || recording}
												onClick={() => void suggest()}
											>
												建議穩定長音區段
											</button>
											<p>
												{file.name} —{" "}
												{(file.samples.length / file.rate).toFixed(2)} 秒
											</p>
											<div className="tone-form-grid">
												<label>
													穩定長音起點（秒）
													<input
														type="number"
														step="0.1"
														value={start}
														onChange={(e) => setStart(Number(e.target.value))}
													/>
												</label>
												<label>
													終點（秒）
													<input
														type="number"
														step="0.1"
														value={end}
														onChange={(e) => setEnd(Number(e.target.value))}
													/>
												</label>
											</div>
											<button
												className="tone-primary"
												disabled={busy || recording}
												onClick={() => void save()}
											>
												分析並保存本次測量
											</button>
										</div>
									)}
									<p role="status">{message}</p>
									</fieldset>
								</div>
							</section>
						</div>
					)}
				</section>
			)}
		</>
	);
}
