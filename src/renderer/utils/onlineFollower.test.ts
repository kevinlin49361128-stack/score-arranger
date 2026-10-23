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
it("弱起第0小節不能因預設hint=1被跳過", () => {
	const follower = new OnlineScoreFollower([
		{ measure: 0, midi: 66 },
		{ measure: 1, midi: 71 },
		{ measure: 2, midi: 74 },
	]);
	expect(follower.update([sample(0, 66, true)], 1).measure).toBe(0);
	expect(follower.update([sample(200, 71, true)], 0).measure).toBe(1);
	expect(follower.update([sample(400, 74, true)], 1).measure).toBe(2);
});
it("錯音、漏音後保留路徑，正確後續音可恢復", () => {
	const follower = new OnlineScoreFollower(
		[60, 62, 64, 65, 67].map((midi, i) => ({ measure: i + 1, midi })),
	);
	follower.update([sample(0, 60, true), sample(200, 61, true)], 1);
	const result = follower.update(
		[sample(400, 64, true), sample(600, 65, true), sample(800, 67, true)],
		1,
	);
	expect(result.measure).toBe(5);
	expect(result.confidence).toBeGreaterThanOrEqual(0.6);
});
it("啟動前噪音不能封鎖第一音，持續錯音不顯示可靠前進", () => {
	const follower = new OnlineScoreFollower(
		[60, 62, 64].map((midi, i) => ({ measure: i + 1, midi })),
	);
	for (let t = 0; t < 1000; t += 100) {
		const result = follower.update([sample(t, 66, true)], 1);
		expect(result.confidence).toBeLessThan(0.5);
		expect(result.measure).toBe(1);
	}
	expect(follower.update([sample(1100, 60, true)], 1).measure).toBe(1);
	expect(follower.update([sample(1300, 62, true)], 1).measure).toBe(2);
});
it("長時間低信心不前進，資料重送不把舊信心當新證據", () => {
	const follower = new OnlineScoreFollower([
		{ measure: 1, midi: 60 },
		{ measure: 2, midi: 62 },
	]);
	follower.update([sample(0, 60, true)], 1);
	for (let t = 100; t < 10000; t += 100)
		expect(
			follower.update([{ ...sample(t, 62, true), clarity: 0.2 }], 1),
		).toEqual({ measure: 1, confidence: 0 });
	expect(follower.update([sample(11000, 62, true)], 1).measure).toBe(2);
	expect(follower.update([sample(11000, 62, true)], 2).confidence).toBe(0);
});
it("無起音的單frame跳音不推進，連續兩frame才接受連奏換音", () => {
	const follower = new OnlineScoreFollower([
		{ measure: 1, midi: 60 },
		{ measure: 2, midi: 62 },
	]);
	follower.update([sample(0, 60, true)], 1);
	expect(follower.update([sample(100, 62), sample(133, 60)], 1).measure).toBe(
		1,
	);
	expect(follower.update([sample(200, 62), sample(233, 62)], 1).measure).toBe(
		2,
	);
});
it("已開始跟譜後不因連續雜訊重新啟用全曲起點路徑", () => {
	const follower=new OnlineScoreFollower([60,62,64,65,67,69,71,72].map((midi,i)=>({measure:i+1,midi})));
	for(const [i,midi] of [60,62,64,65,67,69,71,72].entries())follower.update([sample(i*200,midi,true)],1);
	for(let t=2000;t<10000;t+=100)follower.update([sample(t,66,true)],8);
	expect(follower.update([sample(10000,60,true)],8).measure).toBeGreaterThan(1);
});
