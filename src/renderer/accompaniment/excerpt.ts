/** Make an explicit, straight-through opening rehearsal copy.
 * The caller must preserve the original XML and request this operation explicitly.
 * Notes, voices, staves and performance instructions are never repaired here;
 * the accompaniment compiler still decides whether the retained notation is supported.
 */
export interface OpeningExcerpt {
	xml: string;
	label: string;
	warnings: string[];
}

const MAX_XML = 8 * 1024 * 1024;
const MAX_MEASURES = 4096;
const MAX_NOTES = 100000;

function fail(message: string): never { throw new Error(message); }
function children(element: Element, name?: string): Element[] {
	return Array.from(element.childNodes).filter((node): node is Element =>
		node.nodeType === 1 && (!name || (node as Element).localName === name));
}
function descendants(element: Element, name: string): Element[] {
	return Array.from(element.getElementsByTagName("*")).filter((node) => node.localName === name);
}
function text(element: Element, name: string, fallback = ""): string {
	return children(element, name)[0]?.textContent?.trim() || fallback;
}

function parse(xml: string): Document {
	if (typeof xml !== "string" || !xml || xml.length > MAX_XML || xml.includes("\0")) {
		fail("樂譜為空、包含無效字元或超過 8 MB 限制。");
	}
	// Native Chromium XML parsing does not retrieve an external MusicXML DTD.
	// Keep the same guard as the compiler: reject internal subsets and entities.
	if (/<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(xml)) fail("不接受內部 DTD 或實體宣告。");
	let doc: Document;
	try {
		doc = new DOMParser().parseFromString(xml, "application/xml");
	} catch {
		fail("無法解析樂譜；請使用有效的 score-partwise MusicXML。");
	}
	const root = doc.documentElement;
	if (!root || root.localName !== "score-partwise" || descendants(root, "parsererror").length) {
		fail("無法解析樂譜；請使用有效的 score-partwise MusicXML。");
	}
	if (descendants(root, "note").length > MAX_NOTES) fail("樂譜音符數超出支援範圍。");
	return doc;
}

/** Reject dangling ties instead of inventing a new release at the cut.
 * Voice/staff are part of the key so a stop in another voice cannot hide a cut tie.
 * Sounding <tie> and graphical <tied> often duplicate one another; deduplicate them.
 */
function guardTies(measures: Element[], partId: string): void {
	const open = new Set<string>();
	for (const measure of measures) {
		for (const note of children(measure, "note")) {
			const marks = [...children(note, "tie"), ...descendants(note, "tied")];
			if (!marks.length) continue;
			const types = new Set(marks.map((mark) => mark.getAttribute("type")));
			if ([...types].some((type) => type !== "start" && type !== "stop")) {
				fail(`聲部 ${partId} 含未支援的延音線語法，無法安全截取。`);
			}
			const pitch = children(note, "pitch")[0];
			if (!pitch || children(note, "rest").length) fail(`聲部 ${partId} 的延音線缺少有效音高。`);
			const key = JSON.stringify([text(note, "voice", "1"), text(note, "staff", "1"),
				text(pitch, "step"), text(pitch, "alter", "0"), text(pitch, "octave")]);
			if (types.has("stop")) {
				if (!open.delete(key)) fail(`聲部 ${partId} 的延音線缺少範圍內起點，無法製作直奏副本。`);
			}
			if (types.has("start")) {
				if (open.has(key)) fail(`聲部 ${partId} 有無法區分的重複延音線，請先核對原譜。`);
				open.add(key);
			}
		}
	}
	if (open.size) {
		fail(`聲部 ${partId} 的截取範圍有未閉合延音線，可能跨越截尾；請選擇包含完整延音線的範圍。`);
	}
}

function guardOtherRoutes(measures: Element[]): void {
	for (const measure of measures) {
		if (descendants(measure, "segno").length || descendants(measure, "coda").length) {
			fail("截取範圍含 D.S.／Coda 跳躍記號，無法只移除反覆就保證直奏。");
		}
		for (const sound of descendants(measure, "sound")) {
			if (["dacapo", "dalsegno", "tocoda", "fine", "segno", "coda", "forward-repeat"].some((name) => sound.hasAttribute(name))) {
				fail("截取範圍含其他演奏跳躍路線；請先核對，不能自動移除。");
			}
		}
		for (const words of descendants(measure, "words")) {
			if (/\b(?:D\s*\.?\s*[CS]\s*\.?|da\s+capo|dal\s+segno|to\s+coda|fine)\b/i.test(words.textContent ?? "")) {
				fail("截取範圍含尚未核對的文字跳躍指示，無法保證直奏。");
			}
		}
		for (const marker of [...descendants(measure, "repeat"), ...descendants(measure, "ending")]) {
			if ((marker.parentNode as Element | null)?.localName !== "barline") {
				fail("反覆或一、二房記號不在 barline 內，無法安全截取。");
			}
		}
	}
}

export function openingExcerpt(xml: string, count = 8): OpeningExcerpt {
	if (!Number.isInteger(count) || count < 1 || count > 32) fail("截取小節數必須為 1–32 的正整數。");
	const doc = parse(xml);
	const root = doc.documentElement;
	const parts = children(root, "part");
	const partLists = children(root, "part-list");
	if (!parts.length || partLists.length !== 1) fail("樂譜缺少聲部或唯一的 part-list。");
	const declarations = children(partLists[0], "score-part");
	const declaredIds = declarations.map((part) => part.getAttribute("id") || "");
	const ids = parts.map((part) => part.getAttribute("id") || "");
	if (ids.some((id) => !id) || new Set(ids).size !== ids.length || declaredIds.some((id) => !id) ||
		new Set(declaredIds).size !== declaredIds.length || declaredIds.length !== ids.length ||
		ids.some((id) => !declaredIds.includes(id))) {
		fail("聲部 ID 缺漏、重複，或 part-list 與實際聲部不一致。");
	}
	const measuresByPart = parts.map((part) => children(part, "measure"));
	const total = measuresByPart[0].length;
	if (measuresByPart.some((measures) => measures.length < count)) {
		fail(`至少一個聲部不足 ${count} 個譜面小節；不會自動縮短截取範圍。`);
	}
	if (total > MAX_MEASURES || measuresByPart.some((measures) => measures.length !== total)) {
		fail("各聲部的小節數不一致，或超過 4096 小節限制，無法確認共同截取邊界。");
	}
	const retained = measuresByPart.map((measures) => measures.slice(0, count));
	const measureSignature = (measure: Element): string => JSON.stringify([
		measure.getAttribute("number"), measure.getAttribute("implicit") || "no",
		measure.getAttribute("non-controlling") || "no",
	]);
	for (const [partIndex, measures] of retained.entries()) {
		for (const [index, measure] of measures.entries()) {
			if (!measure.getAttribute("number")?.trim() || measureSignature(measure) !== measureSignature(retained[0][index])) {
				fail(`聲部 ${ids[partIndex]} 的第 ${index + 1} 個譜面小節標號或弱起結構不一致，無法確認共同截取邊界。`);
			}
		}
		guardOtherRoutes(measures);
		guardTies(measures, ids[partIndex]);
	}

	let removedRepeats = 0, removedEndings = 0;
	for (const [index, measures] of measuresByPart.entries()) {
		for (const measure of measures.slice(count)) parts[index].removeChild(measure);
		for (const measure of retained[index]) {
			for (const tag of ["repeat", "ending"] as const) {
				for (const marker of descendants(measure, tag)) {
					marker.parentNode?.removeChild(marker);
					if (tag === "repeat") removedRepeats++;
					else removedEndings++;
				}
			}
		}
	}
	const first = retained[0][0], last = retained[0][count - 1];
	const firstLabel = first.getAttribute("number") ?? "";
	const lastLabel = last.getAttribute("number") ?? "";
	const pickup = firstLabel === "0" || first.getAttribute("implicit") === "yes";
	const range = count === 1 ? firstLabel : `${firstLabel}–${lastLabel}`;
	const warnings = [
		`這是原譜前 ${count} 個譜面小節的獨立排練副本，依書寫順序各奏一次，不走反覆或一、二房；不代表整曲路線。`,
		"原始樂譜未變更；副本保留所有聲部與音符，仍須通過伴奏編譜檢查。",
	];
	if (removedRepeats || removedEndings) {
		warnings.push(`已從副本移除 ${removedRepeats} 個反覆、${removedEndings} 個一、二房記號；其他小節線內容保留。`);
	}
	if (pickup) warnings.push("首小節標為 0 或 implicit=yes，弱起標記已計入截取格數，不會額外多取一小節。");
	return {
		xml: new XMLSerializer().serializeToString(doc),
		label: `前 ${count} 個譜面小節直奏（原譜 ${range}${pickup ? "，含弱起標記" : ""}）`,
		warnings,
	};
}
