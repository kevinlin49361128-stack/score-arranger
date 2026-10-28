import { describe, it, expect } from "vitest";
import { groupKey, groupStats, repeatGroups, warnings } from "./comparison";
import type { Measurement } from "./storage";
function take(overrides: Partial<Measurement> = {}): Measurement {
	return {
		id: "a",
		created: "2026-10-22T10:00:00Z",
		profile: {
			instrument: "琴",
			strings: "Evah",
			changed: "2026-10-01",
			bow: "弓",
			microphone: "麥克風",
			distance: "1m",
			gain: "20dB",
			room: "房間",
		},
		string: "E",
		pitch: "F#5",
		dynamic: "mf",
		technique: "長弓",
		notes: "演奏者甲",
		filename: "test.wav",
		original: new Blob(),
		metrics: {
			rms: 0.1,
			rmsDbfs: -20,
			peak: 0.2,
			peakDbfs: -14,
			centroidHz: 2000,
			spectrum: [],
			harmonics: [],
			warnings: [],
			start: 0,
			end: 1,
		},
		...overrides,
	};
}
describe("比較群組與換弦條件", () => {
	it("舊歷史不需新增欄位亦可分組；日期和條件分開", () => {
		const a = take(),
			b = take({ id: "b" });
		expect(repeatGroups([a, b]).size).toBe(1);
		expect(groupKey(a)).not.toBe(
			groupKey(take({ created: "2026-10-21T10:00:00Z" })),
		);
		expect(groupKey(a)).not.toBe(groupKey(take({ notes: "演奏者乙" })));
	});
	it("換弦階段與配置明確分組，不依測量日期猜測", () => {
		const a = take({ stage: "before" }),
			b = take({ id: "b", stage: "after" });
		expect(repeatGroups([a, b]).size).toBe(2);
		expect(warnings(a, b, "change")).toEqual([]);
		expect(warnings(take(), take({ id: "b" }), "change").join()).toContain(
			"日期不會自動判定",
		);
	});
	it("同音高異名正確比較，缺失條件仍提醒", () => {
		expect(
			warnings(take(), take({ id: "b", pitch: "Gb5" }), "strings"),
		).toEqual([]);
		expect(
			warnings(take(), take({ id: "b", pitch: "G5" }), "strings").join(),
		).toContain("音高不同");
		const b = take();
		b.profile.microphone = "";
		expect(warnings(take(), b, "strings").join()).toContain("尚未填寫");
	});
	it("統計保留靜音，群組不混合增益或琴弦配置", () => {
		const a = take(),
			b = take({ id: "b", metrics: { ...a.metrics, rms: 0, rmsDbfs: null } });
		expect(groupStats([a, b]).rms.min).toBe(-Infinity);
		expect(groupKey(a)).not.toBe(
			groupKey({ ...a, profile: { ...a.profile, gain: "30dB" } }),
		);
		expect(groupKey(a)).not.toBe(
			groupKey({ ...a, profile: { ...a.profile, strings: "測試弦" } }),
		);
	});
	it("同筆、不同琴、弦別、演奏條件的比較會提示", () => {
		const a = take(),
			b = take({
				string: "A",
				stage: "after",
				dynamic: "p",
				profile: { ...a.profile, instrument: "另一把琴" },
			});
		const result = warnings(a, b, "change").join();
		expect(result).toContain("同一次");
		expect(result).toContain("琴的設定檔不同");
		expect(result).toContain("錄音或演奏條件不同");
		expect(result).toContain("相同弦別");
	});
});

it("舊記錄維持440，415同音名不混進同音高重測群組",()=>{
 const legacy=take(), standard=take({tuningHz:440}),baroque=take({tuningHz:415});expect(groupKey(legacy)).toBe(groupKey(standard));expect(groupKey(legacy)).not.toBe(groupKey(baroque));expect(warnings(legacy,baroque,"strings").join()).toContain("音高不同");
});
