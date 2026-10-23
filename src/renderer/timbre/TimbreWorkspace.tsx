import { analyzeBackground, suggestBackground } from "./backgroundAnalysis";
import { useEffect, useRef, useState } from "react";
import { matchGain, pitchHz } from "./analysis";
import { history, type Measurement, type Profile } from "./storage";
import "./timbre.css";
import { Spectrum, Harmonics, Ranges } from "./Charts";
import {
	formatLevel,
	groupKey,
	groupTitle,
	repeatGroups,
	stageLabels,
	warnings,
	type ComparisonMode,
} from "./comparison";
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
	const [open, setOpen] = useState(false),
		[profile, setProfile] = useState<Profile>(defaults);
	const [string, setString] = useState("E"),
		[pitch, setPitch] = useState("F#5"),
		[dynamic, setDynamic] = useState("mf"),
		[technique, setTechnique] = useState("穩定長弓"),
		[notes, setNotes] = useState("");
	const [file, setFile] = useState<{
		blob: Blob;
		name: string;
		samples: Float32Array;
		rate: number;
	} | null>(null);
	const [start, setStart] = useState(0),
		[end, setEnd] = useState(0),
		[records, setRecords] = useState<Measurement[]>([]);
	const [a, setA] = useState(""),
		[b, setB] = useState(""),
		[message, setMessage] = useState(""),
		[busy, setBusy] = useState(false),
		[recording, setRecording] = useState(false);
	const [mode, setMode] = useState<ComparisonMode>("strings");
	const [sessionLabel, setSessionLabel] = useState("");
	const [stage, setStage] =
		useState<NonNullable<Measurement["stage"]>>("baseline");
	const [captureOpen, setCaptureOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [matched, setMatched] = useState(false);
	const [playing, setPlaying] = useState("");
	const workspaceRef = useRef<HTMLElement>(null),
		captureAllowed = useRef(false),
		playbackSerial = useRef(0);
	const recorder = useRef<MediaRecorder | null>(null),
		stream = useRef<MediaStream | null>(null),
		player = useRef<AudioContext | null>(null),
		mounted = useRef(true),
		loading = useRef(false);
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
			.then(setRecords)
			.catch((e) => setMessage(`無法讀取歷史：${String(e)}`));
		return () => {
			mounted.current = false;
			analysisTask.current?.abort();
			if (recorder.current?.state === "recording") recorder.current.stop();
			stream.current?.getTracks().forEach((t) => {
				t.stop();
			});
			player.current &&
				player.current.state !== "closed" &&
				void player.current.close();
		};
	}, [repository]);
	async function load(blob: Blob, name: string) {
		if (loading.current) return;
		loading.current = true;
		setBusy(true);
		setFile(null);
		const context = new AudioContext();
		try {
			if (!blob.size || blob.size > 100 * 1024 * 1024)
				throw new Error("請選擇非空且小於 100 MB 的音訊");
			const buffer = await context.decodeAudioData(await blob.arrayBuffer());
			if (buffer.duration < 0.1 || buffer.duration > 180)
				throw new Error("請匯入 0.1 至 180 秒的逐弦長音");
			if (!mounted.current) return;
			setFile({
				blob,
				name,
				samples: buffer.getChannelData(0).slice(),
				rate: buffer.sampleRate,
			});
			setStart(buffer.duration > 2 ? 0.5 : 0);
			setEnd(buffer.duration > 2 ? buffer.duration - 0.5 : buffer.duration);
			setMessage(
				`已載入 ${buffer.duration.toFixed(2)} 秒；分析第一聲道，請確認穩定區段。原始檔保留所有聲道。`,
			);
		} catch (e) {
			if (mounted.current) setMessage(`匯入失敗：${String(e)}`);
		} finally {
			await context.close();
			loading.current = false;
			if (mounted.current) setBusy(false);
		}
	}
	async function record() {
		stopPlayback();
		captureAllowed.current = true;
		if (recording || busy) return;
		setBusy(true);
		try {
			const media = await navigator.mediaDevices.getUserMedia({
				audio: {
					echoCancellation: false,
					noiseSuppression: false,
					autoGainControl: false,
				},
				video: false,
			});
			if (!mounted.current || !captureAllowed.current) {
				media.getTracks().forEach((t) => {
					t.stop();
				});
				return;
			}
			stream.current = media;
			const rec = new MediaRecorder(media),
				chunks: Blob[] = [];
			recorder.current = rec;
			rec.ondataavailable = (event) => {
				if (event.data.size) chunks.push(event.data);
			};
			rec.onerror = () => {
				media.getTracks().forEach((t) => {
					t.stop();
				});
				setRecording(false);
				setMessage("錄音失敗，請改用匯入音訊");
			};
			rec.onstop = () => {
				media.getTracks().forEach((t) => {
					t.stop();
				});
				if (mounted.current) {
					setRecording(false);
					void load(
						new Blob(chunks, { type: rec.mimeType }),
						`逐弦錄音-${Date.now()}.${rec.mimeType.includes("mp4") ? "mp4" : "webm"}`,
					);
				}
			};
			rec.start();
			setRecording(true);
			setMessage("錄音中；請拉穩定長音，完成後按停止。最長 180 秒。");
			setTimeout(() => {
				if (rec.state === "recording") rec.stop();
			}, 180000);
		} catch (e) {
			stream.current?.getTracks().forEach((t) => {
				t.stop();
			});
			setMessage(`無法開始錄音：${String(e)}`);
		} finally {
			setBusy(false);
		}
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
				? 1200 * Math.log2(result.hz / pitchHz(pitch))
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
				id: crypto.randomUUID(),
				created: new Date().toISOString(),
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
				metrics: await analyzeBackground(
					file.samples,
					file.rate,
					start,
					end,
					pitchHz(pitch),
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
	const selected = [
		records.find((r) => r.id === a),
		records.find((r) => r.id === b),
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
		records.find((r) => r.id === a),
		records.find((r) => r.id === b),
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
	function close() {
		captureAllowed.current = false;
		if (recorder.current?.state === "recording") recorder.current.stop();
		stopPlayback();
		setOpen(false);
		if (embedded) onReturnToScore?.();
	}
	useEffect(() => {
		if (!embedded) return;
		setOpen(active);
		if (!active) {
			captureAllowed.current = false;
			if (recorder.current?.state === "recording") recorder.current.stop();
			stopPlayback();
		}
	}, [embedded, active]);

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
				captureAllowed.current = false;
				if (recorder.current?.state === "recording") recorder.current.stop();
				stopPlayback();
				if (captureOpen) setCaptureOpen(false);
				else setOpen(false);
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
							schemaVersion: 1,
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
						<button
							onClick={() => {
								close();
								onReturnToScore?.();
							}}
						>
							返回樂譜工作區
						</button>
					</header>
					<div className="tone-layout">
						<aside className="tone-sidebar" aria-label="測量紀錄">
							<div className="tone-sidebar-heading">
								<h2>測量紀錄</h2>
								<span>{records.length} 次</span>
							</div>
							<label className="tone-search">
								搜尋紀錄
								<input
									value={query}
									onChange={(e) => setQuery(e.target.value)}
									placeholder="日期、弦別、琴弦配置…"
								/>
							</label>
							{!records.length && (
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
										{rows[0].sessionLabel || rows[0].created.slice(0, 10)}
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
														{r.string}弦 {r.pitch} · {r.dynamic}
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
										aria-pressed={mode === "change"}
										onClick={() => setComparisonMode("change")}
									>
										換弦前後
									</button>
								</fieldset>
							</div>
							<p className="tone-muted">
								琴＋演奏者＋房間＋錄音鏈。同音高、同條件比較，讓數據為聽感提供參考。
							</p>
							<div className="tone-source-row">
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
													: records.map((r) => (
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
							<details className="tone-conditions">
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
							<strong>A/B 試聽</strong>
							{slots.map((r, i) => (
								<button
									key={i}
									className={`tone-play source-${i ? "b" : "a"}`}
									disabled={!r || recording || (matched && !matchingAvailable)}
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
										onClick={() => {
											captureAllowed.current = false;
											if (analysisTask.current) cancelAnalysis();
											if (recorder.current?.state === "recording")
												recorder.current.stop();
											setCaptureOpen(false);
										}}
									>
										返回比較
									</button>
								</header>
								<div className="tone-capture-body">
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
									<div className="tone-capture-actions">
										<button
											className="tone-primary"
											disabled={busy || recording}
											onClick={() => void record()}
										>
											主動開始逐弦錄音
										</button>
										<button
											disabled={!recording}
											onClick={() => recorder.current?.stop()}
										>
											停止錄音
										</button>
									</div>
									{recording && (
										<p className="tone-warnings">
											錄音中，請拉穩定長音。停止或離開錄音畫面即停止收音。
										</p>
									)}
									{file && (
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
								</div>
							</section>
						</div>
					)}
				</section>
			)}
		</>
	);
}
