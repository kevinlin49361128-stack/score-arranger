import { expect, it } from "vitest";
import { editPlanSchema, assertSchema } from "./editPlanSchema";
const schema = editPlanSchema({
	measureCount: 8,
	parts: [{ part_id: "violin_1" }],
});
const plan = (extra = {}) => ({
	summary: "移八度",
	notes: "",
	operations: [
		{
			op: "transpose",
			part_id: "violin_1",
			measure_start: 1,
			measure_end: 4,
			semitones: -12,
			reason: "降低音域",
			...extra,
		},
	],
});
it("驗證合法計畫，拒絕未知聲部、超界、反向範圍與未知操作", () => {
	expect(() => assertSchema(plan(), schema)).not.toThrow();
	for (const extra of [
		{ part_id: "invented" },
		{ measure_start: 0 },
		{ measure_end: 9 },
		{ measure_start: 5 },
		{ semitones: Infinity },
		{ op: "system_exec" },
		{ unknown: true },
	])
		expect(() => assertSchema(plan(extra), schema)).toThrow();
});
