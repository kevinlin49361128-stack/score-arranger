import { useState } from "react";
import { useSessionStore } from "../stores/sessionStore";
import { IssuePanel, shortLabel } from "../components/IssuePanel";
import { ExplanationPanel } from "../components/ExplanationPanel";
export function ContextInspector({
	onEditMeasure,
}: {
	onEditMeasure: (measure: number) => void;
}) {
	const { arrangementIssues, highlightedMeasure, setHighlightedMeasure } =
		useSessionStore();
	const [tools, setTools] = useState(false);
	const selected = highlightedMeasure ?? arrangementIssues[0]?.measure ?? 1;
	const issues = arrangementIssues.filter((i) => i.measure === selected);
	const measures = Array.from(
		new Set(arrangementIssues.map((i) => i.measure)),
	).sort((a, b) => a - b);
	function jump(direction: number) {
		const next =
			direction > 0
				? measures.find((m) => m > selected)
				: measures
						.slice()
						.reverse()
						.find((m) => m < selected);
		if (next !== undefined) setHighlightedMeasure(next);
	}
	return (
		<section className="workbench-inspector" aria-label="當前小節檢查">
			<header>
				<h2>第 {selected} 小節</h2>
				<div>
					<button
						disabled={!measures.some((m) => m < selected)}
						onClick={() => jump(-1)}
						aria-label="上一個問題小節"
					>
						上一處
					</button>
					<button
						disabled={!measures.some((m) => m > selected)}
						onClick={() => jump(1)}
						aria-label="下一個問題小節"
					>
						下一處
					</button>
				</div>
			</header>
			<p className="workbench-muted">
				{issues.length
					? `${issues.length} 項待檢查`
					: "目前沒有此小節的檢查提示。"}
			</p>
			{issues.map((issue, index) => (
				<article key={`${issue.code}-${index}`} className="workbench-issue">
					<span>
						{issue.severity === "error"
							? "錯誤"
							: issue.severity === "warning"
								? "提醒"
								: "資訊"}
					</span>
					<h3>{shortLabel(issue.code)}</h3>
					<p>
						{issue.part_id} · 第 {issue.measure} 小節
					</p>
					<button
						onClick={() => {
							setHighlightedMeasure(issue.measure);
							setTools(true);
						}}
					>
						檢視修復建議
					</button>
				</article>
			))}
			<button
				className="workbench-edit-measure"
				onClick={() => onEditMeasure(selected)}
			>
				編輯此小節
			</button>
			<details open={tools} onToggle={(e) => setTools(e.currentTarget.open)}>
				<summary>全部檢查與修復工具（{arrangementIssues.length}）</summary>
				<IssuePanel />
			</details>
			<details>
				<summary>聲部分配與改編說明</summary>
				<ExplanationPanel />
			</details>
		</section>
	);
}
