import { expect, it } from "vitest";
import { visitsAtTime } from "./scoreTiming";
it("時間圖保留重訪音符、和弦與停音，不把反覆定位到第一次", () => {
	const map = [
		{ tstamp: 0, on: ["a", "b"] },
		{ tstamp: 500, off: ["a", "b"] },
		{ tstamp: 1000, on: ["a"] },
	];
	expect(visitsAtTime(map, 200)).toEqual(["a", "b"]);
	expect(visitsAtTime(map, 700)).toEqual([]);
	expect(visitsAtTime(map, 1200)).toEqual(["a"]);
});
