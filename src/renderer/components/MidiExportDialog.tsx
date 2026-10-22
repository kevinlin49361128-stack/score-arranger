import { useEffect, useRef, useState } from "react";
import { useSessionStore } from "../stores/sessionStore";

export function MidiExportDialog({ onClose }: { onClose: () => void }) {
	const sourcePath = useSessionStore((s) => s.sourcePath);
	const target = useSessionStore((s) => s.targetMusicXML);
	const [source, setSource] = useState(!target);
	const [expression, setExpression] = useState(false);
	const [expand, setExpand] = useState(false);
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const el = dialog.current;
		el?.showModal();
		return () => el?.close();
	}, []);
	async function save() {
		setBusy(true);
		setMessage("");
		try {
			if (window.scoreArranger.engine.midiExportOptionsVersion !== 1)
				throw Error(
					"請先關閉並重新啟動 Score Arranger，載入新版 MIDI 匯出介面。",
				);
			const path = await window.scoreArranger.exportFileDialog("midi");
			if (!path) return;
			const result = await window.scoreArranger.engine.exportTargetMidi(path, {
				...(source && sourcePath ? { source_path: sourcePath } : {}),
				expression,
				expand_repeats: expand,
			});
			if (!result.ok) throw Error(result.error ?? "MIDI 匯出失敗");
			setMessage("MIDI 已匯出；原始 MusicXML 與樂譜未修改。");
		} catch (error) {
			setMessage(String(error));
		} finally {
			setBusy(false);
		}
	}
	return (
		<dialog
			ref={dialog}
			onCancel={(e) => {
				if (busy) e.preventDefault();
				else onClose();
			}}
			style={{
				background: "var(--bg-panel)",
				color: "var(--fg-primary)",
				border: "1px solid var(--border)",
				borderRadius: 12,
				padding: 24,
				maxWidth: 520,
				width: "80vw",
			}}
		>
			<h2>匯出 MIDI</h2>
			<p>PDF 請先完成逐頁校對；原譜可以直接匯出，無須先改編。</p>
			<label>
				匯出來源{" "}
				<select
					aria-label="MIDI 匯出來源"
					disabled={busy}
					value={source ? "source" : "target"}
					onChange={(e) => setSource(e.target.value === "source")}
				>
					<option value="source" disabled={!sourcePath}>
						原譜／已校對 PDF
					</option>
					<option value="target" disabled={!target}>
						改編譜
					</option>
				</select>
			</label>
			<p>
				<label>
					<input
						type="checkbox"
						disabled={busy}
						checked={expression}
						onChange={(e) => setExpression(e.target.checked)}
					/>
					套用試聽表情（力度與奏法）
				</label>
			</p>
			<p>
				<label>
					<input
						type="checkbox"
						disabled={busy}
						checked={expand}
						onChange={(e) => setExpand(e.target.checked)}
					/>
					依反覆記號展開演奏；未勾選則按譜面一次
				</label>
			</p>
			<p>
				原譜以原始 MusicXML
				轉換；改編譜目前支援單純反覆。跳躍與結尾需核對，無法安全展開時會回報錯誤。
			</p>
			<p role="status">{busy ? "正在匯出…" : message}</p>
			<button
				disabled={busy || (source ? !sourcePath : !target)}
				onClick={() => void save()}
			>
				選擇位置並匯出
			</button>{" "}
			<button disabled={busy} onClick={onClose}>
				關閉
			</button>
		</dialog>
	);
}
