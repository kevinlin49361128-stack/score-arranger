import { pitchHz, summary } from "./analysis";
import type { Measurement } from "./storage";
export type ComparisonMode = "strings" | "change";
export const stageLabels = {
	baseline: "一般測量",
	before: "換弦前",
	after: "換弦後",
};
export function groupKey(r: Measurement): string {
	return JSON.stringify([
		r.sessionLabel || r.created.slice(0, 10),
		r.stage ?? "baseline",
		...(
			[
				"instrument",
				"strings",
				"changed",
				"bow",
				"microphone",
				"distance",
				"gain",
				"room",
			] as const
		).map((k) => r.profile[k]),
		r.string,
		normalizedPitch(r.pitch, r.tuningHz),
		r.dynamic,
		r.technique,
		r.notes,
	]);
}
function normalizedPitch(pitch: string, a4 = 440): number | string {
	try {
		return Math.round(pitchHz(pitch, a4) * 1000) / 1000;
	} catch {
		return pitch;
	}
}
export function repeatGroups(
	records: Measurement[],
): Map<string, Measurement[]> {
	const groups = new Map<string, Measurement[]>();
	for (const r of records) {
		const key = groupKey(r);
		groups.set(key, [...(groups.get(key) ?? []), r]);
	}
	return groups;
}
export function warnings(
	a: Measurement,
	b: Measurement,
	mode: ComparisonMode,
): string[] {
	const result: string[] = [];
	if (a.id === b.id) result.push("目前選了同一次測量，請選兩次不同測量。");
	if (normalizedPitch(a.pitch,a.tuningHz) !== normalizedPitch(b.pitch,b.tuningHz))
		result.push("音高不同：僅供觀察，請優先比較同音高。");
	if (a.profile.instrument !== b.profile.instrument)
		result.push("琴的設定檔不同，無法直接歸因於琴弦差異。");
	const fields = ["bow", "microphone", "distance", "gain", "room"] as const;
	if (
		fields.some((k) => a.profile[k] !== b.profile[k]) ||
		a.dynamic !== b.dynamic ||
		a.technique !== b.technique ||
		a.notes !== b.notes
	)
		result.push("錄音或演奏條件不同，請核對增益、麥克風、力度與備註。");
	if (fields.some((k) => !a.profile[k].trim() || !b.profile[k].trim()))
		result.push("部分錄音條件尚未填寫，不能確認兩次條件一致。");
	if (mode === "change") {
		if (a.string !== b.string) result.push("換弦前後請選相同弦別。");
		if (a.stage !== "before" || b.stage !== "after")
			result.push("請將 A 設為換弦前、B 設為換弦後；日期不會自動判定階段。");
		if (groupKey(a) === groupKey(b))
			result.push("兩次測量屬同一重測群組，尚未形成換弦前後對照。");
	}
	return result;
}
export function groupStats(rows: Measurement[]) {
	return {
		count: rows.length,
		rms: summary(rows.map((r) => r.metrics.rmsDbfs ?? -Infinity)),
		centroid: summary(rows.map((r) => r.metrics.centroidHz)),
	};
}
export function formatLevel(v: number | null): string {
	return v === null || !Number.isFinite(v) ? "−∞" : v.toFixed(1);
}
export function groupTitle(r: Measurement): string {
	return `${stageLabels[r.stage ?? "baseline"]} · ${r.sessionLabel || r.created.slice(0, 10)} · ${r.string}弦 ${r.pitch} ${r.dynamic}`;
}
