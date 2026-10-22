export interface PlanContext {
	measureCount: number;
	parts: { part_id: string }[];
	sourceParts?: { part_id: string }[];
}
const enumeration = (values: unknown[]) => ({ enum: values });
export function editPlanSchema(ctx: PlanContext): Record<string, unknown> {
	const text = { type: "string" },
		measure = {
			type: "integer",
			minimum: 1,
			maximum: Math.max(1, ctx.measureCount),
		};
	const common = {
		part_id: enumeration(ctx.parts.map((p) => p.part_id)),
		measure_start: measure,
		measure_end: measure,
		reason: text,
	};
	const variants: Record<string, Record<string, unknown>> = {
		transpose: { semitones: { type: "integer", minimum: -48, maximum: 48 } },
		articulation: {
			articulation: enumeration([
				"staccato",
				"legato",
				"accent",
				"tenuto",
				"marcato",
				"pizzicato",
				"staccatissimo",
				"spiccato",
				null,
			]),
			mode: enumeration(["set", "add", "clear"]),
		},
		dynamic: {
			dynamic: enumeration([
				"ppp",
				"pp",
				"p",
				"mp",
				"mf",
				"f",
				"ff",
				"fff",
				"sf",
				"fp",
			]),
		},
		rest: {},
		enrich: {
			density: enumeration(["light", "medium", "full"]),
			texture: enumeration([
				"block",
				"arpeggio",
				"strum",
				"octave",
				"alberti",
				"waltz",
			]),
		},
		simplify: { level: enumeration(["light", "medium", "full"]) },
		level: { target_difficulty: { type: "integer", minimum: 1, maximum: 5 } },
	};
	const anyOf: Record<string, unknown>[] = Object.entries(variants).map(
		([op, extra]) => {
			const properties = { op: { const: op }, ...common, ...extra };
			return {
				type: "object",
				properties,
				required: Object.keys(properties),
				additionalProperties: false,
			};
		},
	);
	if (ctx.sourceParts?.length) {
		const properties = {
			op: { const: "reassign" },
			source_part_id: enumeration(ctx.sourceParts.map((p) => p.part_id)),
			target_part_id: enumeration(ctx.parts.map((p) => p.part_id)),
			reason: text,
		};
		anyOf.push({
			type: "object",
			properties,
			required: Object.keys(properties),
			additionalProperties: false,
		});
	}
	return {
		type: "object",
		properties: {
			summary: text,
			operations: { type: "array", maxItems: 32, items: { anyOf } },
			notes: text,
		},
		required: ["summary", "operations", "notes"],
		additionalProperties: false,
	};
}
/** Validate the same limited schema locally even when a provider ignores it. */
export function assertSchema(
	value: unknown,
	schema: Record<string, any>,
): void {
	if (schema.anyOf) {
		if (
			!schema.anyOf.some((branch: Record<string, any>) => {
				try {
					assertSchema(value, branch);
					return true;
				} catch {
					return false;
				}
			})
		)
			throw Error("改譜操作不符合允許的結構或範圍");
		return;
	}
	if ("const" in schema && value !== schema.const) throw Error("操作種類不符");
	if (schema.enum && !schema.enum.includes(value))
		throw Error("欄位不在允許清單中");
	if (schema.type === "string" && typeof value !== "string")
		throw Error("文字欄位無效");
	if (
		schema.type === "integer" &&
		(!Number.isInteger(value) ||
			(value as number) < schema.minimum ||
			(value as number) > schema.maximum)
	)
		throw Error("數值超出允許範圍");
	if (schema.type === "array") {
		if (!Array.isArray(value) || value.length > schema.maxItems)
			throw Error("操作清單無效");
		for (const item of value) assertSchema(item, schema.items);
	}
	if (schema.type === "object") {
		if (!value || typeof value !== "object" || Array.isArray(value))
			throw Error("改譜計畫必須是物件");
		const record = value as Record<string, unknown>;
		for (const key of schema.required ?? [])
			if (!(key in record)) throw Error(`缺少欄位：${key}`);
		for (const [key, item] of Object.entries(record)) {
			if (!Object.hasOwn(schema.properties, key)) throw Error(`不支援的欄位：${key}`);
			assertSchema(item, schema.properties[key]);
		}
		if (
			typeof record.measure_start === "number" &&
			typeof record.measure_end === "number" &&
			record.measure_start > record.measure_end
		)
			throw Error("小節範圍順序錯誤");
	}
}
