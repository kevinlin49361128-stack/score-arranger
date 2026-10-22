import { expect, it } from "vitest";
import { OnlineScoreFollower } from "./onlineFollower";
import type { PitchSample } from "./pitchMonitor";
const sample = (
	t: number,
	midi: number | null,
	onset = false,
): PitchSample => ({ t, midi, onset, hz: 440, cents: 0, clarity: 0.98 });
it("同音持續不推進，新的起音才推進；重複輸入不重算", () => {
	const f = new OnlineScoreFollower([
		{ measure: 1, midi: 60 },
		{ measure: 2, midi: 60 },
		{ measure: 3, midi: 62 },
	]);
	expect(f.update([sample(0, 60, true)], 1).measure).toBe(1);
	expect(f.update([sample(0, 60, true), sample(300, 60)], 1).measure).toBe(1);
	expect(f.update([sample(700, 60, true)], 1).measure).toBe(2);
	expect(
		f.update([sample(700, 60, true), sample(1200, 62, true)], 2).measure,
	).toBe(3);
});
it("速度變動與八度誤判容忍，靜音無信心，不無限前進", () => {
	const f = new OnlineScoreFollower([
		{ measure: 1, midi: 60 },
		{ measure: 2, midi: 64 },
		{ measure: 3, midi: 67 },
	]);
	f.update([sample(0, 72, true)], 1);
	expect(f.update([sample(900, 76, true)], 1).measure).toBe(2);
	expect(f.update([sample(1000, null)], 2).confidence).toBe(0);
	expect(f.update([sample(3000, 79, true)], 2).measure).toBe(3);
});
it("快速相鄰音不被100ms去彈跳吃掉", () => {
	const f = new OnlineScoreFollower(
		[60, 62, 64, 65].map((midi, i) => ({ measure: i + 1, midi })),
	);
	const result = f.update(
		[
			sample(0, 60, true),
			sample(60, 62, true),
			sample(120, 64, true),
			sample(180, 65, true),
		],
		1,
	);
	expect(result.measure).toBe(4);
});
it("一個掉訊frame不把持續同音當成下一音", () => {
	const f = new OnlineScoreFollower([
		{ measure: 1, midi: 60 },
		{ measure: 2, midi: 60 },
	]);
	f.update([sample(0, 60, true)], 1);
	expect(f.update([sample(400, null), sample(433, 60)], 1).measure).toBe(1);
});
it("無效時間戳不能永久封鎖之後有效資料", () => {
	const f = new OnlineScoreFollower([
		{ measure: 1, midi: 60 },
		{ measure: 2, midi: 62 },
	]);
	f.update([sample(0, 60, true), sample(Infinity, 60)], 1);
	expect(f.update([sample(500, 62, true)], 1).measure).toBe(2);
});
