/** Read-only, bounded MusicXML compiler for explicitly selected accompaniment roles.
 * All positions are quarter notes along the expanded traversal; the first pickup
 * starts at zero. Source IDs identify source notes, occurrence IDs distinguish visits.
 * This module does not infer a melody, edit a score, request audio, or fetch anything.
 */
export type GracePolicy = "reject" | "notated-main-notes";
export interface AccompanimentGraceNote {
	sourceId: string;
	pitches: number[];
	type: string | null;
	dots: number;
	slash: boolean;
}
export interface AccompanimentNote {
	id: string;
	/** Source note coordinates (JSON), independent of repeat visit. Not a file hash. */
	sourceId: string;
	/** Zero-based visit of the source measure in the expanded traversal. */
	occurrence: number;
	measure: string;
	quarter: number;
	duration: number;
	pitches: number[];
	velocity: number;
	/** Approximate fp: strong attack followed by this sustain velocity. */
	sustainVelocity?: number;
	/** Source-order grace notation, retained only in explicit main-note practice.
	 * These notes are not scheduled, and do not alter the following main note's timing.
	 */
	graceBefore?: AccompanimentGraceNote[];
	/** Hold at quarter + duration, after the notated sustain. */
	fermata?: boolean;
}

export interface ScorePart { id: string; name: string }
export interface CompiledAccompaniment {
	title: string;
	bpm: number;
	duration: number;
	solo: AccompanimentNote[];
	accompaniment: AccompanimentNote[];
	parts: ScorePart[];
	warnings: string[];
	measures?: Array<{ label: string; quarter: number; duration: number; sourceIndex: number; occurrence: number }>; 
}

interface RawNote extends Omit<AccompanimentNote, "id" | "occurrence" | "measure"> {
	tieStart: boolean;
	tieStop: boolean;
}
interface Measure {
	label: string;
	duration: number;
	nominal: number;
	notes: RawNote[];
	forward: boolean;
	backward: number | null;
	endingStart: 1 | 2 | null;
	endingEnd: 1 | 2 | null;
 splitPickup?: boolean;
}

const MAX_XML = 8 * 1024 * 1024;
const MAX_MEASURES = 4096;
const MAX_VISITS = 16384;
const MAX_EVENTS = 100000;
const EPS = 1e-8;
const DYNAMICS: Record<string, number> = {
	pppp: 24, ppp: 32, pp: 42, p: 54, mp: 64, mf: 80, f: 96, ff: 110, fff: 120, ffff: 127,
};

function fail(message: string): never { throw new Error(message); }
function children(element: Element, name?: string): Element[] {
	return Array.from(element.childNodes).filter((node): node is Element =>
		node.nodeType === 1 && (!name || (node as Element).localName === name));
}
function first(element: Element, name: string): Element | undefined {
	return children(element, name)[0];
}
function descendants(element: Element, name: string): Element[] {
	return Array.from(element.getElementsByTagName("*")).filter((child) => child.localName === name);
}
function content(element: Element, name: string, fallback = ""): string {
	return first(element, name)?.textContent?.trim() ?? fallback;
}
function number(value: string | null | undefined, name: string, min = 0, max = 1e9): number {
	if (value === null || value === undefined || value.trim() === "") fail(`${name}缺漏。`);
	if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(value.trim())) fail(`${name}必須為有限的十進位數。`);
	const result = Number(value);
	if (!Number.isFinite(result) || result < min || result > max) fail(`${name}超出支援範圍。`);
	return result;
}
function equal(a: number, b: number): boolean { return Math.abs(a - b) < EPS; }

function parse(xml: string): Element {
	if (!xml || xml.length > MAX_XML || xml.includes("\0")) fail("樂譜為空、包含無效字元或超過 8 MB 限制。");
	// No external access is performed by the browser's XML parser. An ordinary
	// external MusicXML DOCTYPE is allowed, but internal entities/subsets are not.
	if (/<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(xml)) fail("不接受內部 DTD 或實體宣告。");
	const doc = new DOMParser().parseFromString(xml, "application/xml");
	const root = doc.documentElement;
	if (!root || root.localName !== "score-partwise" || doc.getElementsByTagName("parsererror").length) {
		fail("無法解析樂譜；請使用有效的 score-partwise MusicXML。");
	}
	if (descendants(root, "note").length > MAX_EVENTS) fail("樂譜音符數超出支援範圍。");
	return root;
}

function partsOf(root: Element): ScorePart[] {
	const names = new Map<string, string>();
	for (const part of descendants(root, "score-part")) {
		const id = part.getAttribute("id") ?? "";
		if (!id || names.has(id)) fail("聲部清單的 ID 缺漏或重複。");
		names.set(id, content(part, "part-name", id));
	}
	const ids = new Set<string>();
	return children(root, "part").map((part) => {
		const id = part.getAttribute("id") ?? "";
		if (!id || ids.has(id)) fail("聲部 ID 缺漏或重複。");
		ids.add(id);
		return { id, name: names.get(id) ?? id };
	});
}

export function listScoreParts(xml: string): ScorePart[] { return partsOf(parse(xml)); }

function pitch(note: Element): number | null {
	if (first(note, "rest")) return null;
	const p = first(note, "pitch");
	if (!p) fail("不支援無音高音符；請選擇已核對的有音高聲部。");
	const steps: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
	const step = steps[content(p, "step")];
	const octave = number(content(p, "octave"), "八度", -1, 9);
	const alter = number(content(p, "alter", "0"), "升降記號", -12, 12);
	const midi = 12 * (octave + 1) + step + alter;
	if (step === undefined || !Number.isInteger(octave) || !Number.isInteger(alter) || midi < 0 || midi > 127) {
		fail("首版只支援 MIDI 0–127 的十二平均律整數音高，不支援微分音。");
	}
	return midi;
}

function guardNotation(part: Element, gracePolicy: GracePolicy): void {
	const unsupported: Record<string, string> = {
		segno: "跳躍記號", coda: "尾奏跳躍", transpose: "移調聲部",
		backup: "多聲部時間回移", forward: "時間前移", "measure-style": "小節重複或合併休止",
		cue: "提示音符", play: "自訂演奏指示", tremolo: "震音展開",
	};
	if (gracePolicy === "reject" && descendants(part, "grace").length) {
		fail("樂譜含裝飾小音符；請明確啟用「裝飾音採主音練習」，或使用不含裝飾音的已核對短段。");
	}
	for (const [tag, description] of Object.entries(unsupported)) {
		if (descendants(part, tag).length) fail(`首版尚不支援${description}；請先使用已核對的單一聲部分譜。`);
	}
	for (const sound of descendants(part, "sound")) {
		if (["dacapo", "dalsegno", "tocoda", "fine", "segno", "coda", "forward-repeat"].some((key) => sound.hasAttribute(key))) {
			fail("首版不支援 D.C.／D.S. 或其他跳躍路線。");
		}
	}
	for (const words of descendants(part, "words")) {
		if (/\b(?:D\s*\.?\s*[CS]\s*\.?|da\s+capo|dal\s+segno|to\s+coda|fine)\b/i.test(words.textContent ?? "")) {
			fail("偵測到尚未核對的文字跳躍指示。");
		}
	}
	const voices = new Set(descendants(part, "note").map((n) => content(n, "voice", "1")));
	const staves = new Set(descendants(part, "note").map((n) => content(n, "staff", "1")));
	if (voices.size > 1 || staves.size > 1) fail("所選聲部含多個 voice／staff；首版需要單一聲部分譜。");
}

function readPart(part: Element, warnings: Set<string>, gracePolicy: GracePolicy): Measure[] {
	guardNotation(part, gracePolicy);
	const id = part.getAttribute("id") ?? "";
	const source = children(part, "measure");
	if (!source.length || source.length > MAX_MEASURES) fail("所選聲部沒有小節或超過 4096 小節。");
	let divisions = 0, nominal = 0, velocity = 80;
	let hasDynamics = false;
 let pendingFp = false;
 let fpAttack = DYNAMICS.f;
	const output: Measure[] = [];
	for (const [ordinal, measure] of source.entries()) {
		const notes: RawNote[] = [];
		let graceBefore: AccompanimentGraceNote[] = [];
		let cursor = 0, forward = false, backward: number | null = null, noteIndex = 0;
		let endingStart: 1 | 2 | null = null, endingEnd: 1 | 2 | null = null, endingCount = 0;
		for (const child of children(measure)) {
			if (child.localName === "attributes") {
				if (first(child, "divisions")) divisions = number(content(child, "divisions"), "divisions", EPS, 1e6);
				if (content(child, "staves", "1") !== "1") fail("每個所選聲部僅支援一個 staff。");
				const times = children(child, "time");
				if (times.length) {
					if (cursor || times.length !== 1 || children(times[0], "beats").length !== 1 || children(times[0], "beat-type").length !== 1) {
						fail("不支援小節中途更改拍號或加法拍號。");
					}
					const beats = number(content(times[0], "beats"), "拍數", 1, 64);
					const beatType = number(content(times[0], "beat-type"), "拍值", 1, 128);
					if (!Number.isInteger(beats) || ![1, 2, 4, 8, 16, 32, 64, 128].includes(beatType)) fail("拍號無效。");
					nominal = beats * 4 / beatType;
				}
			} else if (child.localName === "direction" || child.localName === "sound") {
				if (first(child, "offset") && number(content(child, "offset"), "指示偏移", -1e6) !== 0) {
					fail("首版不支援帶時間偏移的速度／力度指示。");
				}
				for (const dynamics of descendants(child, "dynamics")) {
					const marks = children(dynamics);
                    const mark = marks.map(m => m.localName).join('、') || '空白';
                    if (marks.length === 1 && mark === 'fp') {
                        pendingFp = true; fpAttack = DYNAMICS.f; velocity = DYNAMICS.p; hasDynamics = true;
                        warnings.add('fp 近似播放：首音強起後於最多 60 ms 內轉弱，後續採弱力度；不是演奏家力度重現。數值力度僅作起音強度，轉弱採 p 近似值。MIDI 匯出只保留起音力度，無音內轉弱。');
                    } else {
                        if (marks.length !== 1 || DYNAMICS[mark] === undefined) fail(`聲部 ${id}、第 ${measure.getAttribute("number") || ordinal + 1} 小節含尚未支援的力度記號「${mark}」；未忽略或改寫，請先核對原譜。`);
                        if (pendingFp) fail('fp 後尚無主音又出現其他力度；請核對力度位置。');
                        velocity = DYNAMICS[mark]; hasDynamics = true;
                    }
				}
				const sounds = child.localName === "sound" ? [child] : descendants(child, "sound");
				for (const sound of sounds) if (sound.hasAttribute("dynamics")) {
					const numericVelocity = Math.min(127, Math.round(number(sound.getAttribute("dynamics"), "力度", 0, 1e6) * 90 / 100));
                    if (pendingFp) { fpAttack = numericVelocity; velocity = fpAttack * DYNAMICS.p / DYNAMICS.f; } else velocity = numericVelocity;
					hasDynamics = true;
				}
				if (descendants(child, "wedge").length) warnings.add("漸強／漸弱尚未展開，伴奏採譜面的固定力度標記。");
			} else if (child.localName === "barline") {
				for (const ending of children(child, "ending")) {
					endingCount++;
					if (!ending.hasAttribute("number")) fail("反覆房號缺值：ending 必須有 number 屬性，請核對來源檔。");
					const label = ending.getAttribute("number")?.trim();
					if (label === '') fail(`聲部 ${id}、第 ${measure.getAttribute("number") || ordinal + 1} 小節的房號未確定（ending number 為空白）；MusicXML 可保留此未知狀態，但無法決定演奏路線。請對照原譜確認房號，未自動補成第一房。`);
                    if (label !== "1" && label !== "2") fail("一、二房反覆須有明確的單一房號 1 或 2；不猜測缺值或混合房號。");
					const endingNumber = label === "1" ? 1 : 2;
					const type = ending.getAttribute("type");
					if (type === "start") {
						if (endingStart !== null || (child.getAttribute("location") || "left") !== "left") fail("一、二房反覆起點重複或不在小節左側。");
						endingStart = endingNumber;
					} else if (type === "stop" || type === "discontinue") {
						if (endingEnd !== null || (child.getAttribute("location") || "right") !== "right") fail("一、二房反覆終點重複或不在小節右側。");
						endingEnd = endingNumber;
					} else fail("一、二房反覆缺少有效的 start／stop／discontinue 標記。");
				}
				for (const repeat of children(child, "repeat")) {
					if (Array.from(repeat.attributes).some((attribute) => !["direction", "times", "winged"].includes(attribute.name))) {
						fail("反覆包含未支援屬性。");
					}
					if (repeat.getAttribute("direction") === "forward") {
						if (forward || (child.getAttribute("location") || "left") !== "left") fail("反覆起點必須位於小節左側。");
						forward = true;
					} else if (repeat.getAttribute("direction") === "backward") {
						const times = number(repeat.getAttribute("times") || "2", "反覆次數", 2, 8);
						if (!Number.isInteger(times) || backward !== null || (child.getAttribute("location") || "right") !== "right") {
							fail("反覆次數或結束位置無效。");
						}
						backward = times;
					} else fail("無法辨識反覆方向。");
				}
			} else if (child.localName === "note") {
				if (!divisions || !nominal) fail("聲部缺少初始 divisions 或拍號。");
				if (["attack", "release", "time-only"].some((attribute) => child.hasAttribute(attribute))) {
					fail("首版不支援音符的起音／放音偏移或僅於指定反覆演奏的屬性。");
				}
				const midi = pitch(child);
				const ties = new Set([...children(child, "tie"), ...descendants(child, "tied")].map((tie) => tie.getAttribute("type")));
				if ([...ties].some((type) => type !== "start" && type !== "stop") || (midi === null && ties.size)) fail("延音線語法無效。");
				const fermata = descendants(child, "fermata").length > 0;
				if (descendants(child, "ornaments").length) warnings.add("顫音等裝飾奏法未展開，跟譜以譜面主音為準。");
				const sourceId = JSON.stringify([id, ordinal, noteIndex++, child.getAttribute("id") || null]);
				const tieStart = ties.has("start"), tieStop = ties.has("stop");
				const grace = first(child, "grace");
				if (grace) {
					if (gracePolicy !== "notated-main-notes") fail("裝飾小音符需要明確啟用主音練習。");
					if (first(child, "duration") || midi === null || ties.size || fermata ||
						Array.from(grace.attributes).some((attribute) => attribute.name !== "slash")) {
						fail("主音練習只支援前置裝飾音；不支援帶時值、延音線、休止、延長或自訂借時的裝飾音。");
					}
					if (grace.hasAttribute("slash") && !["yes", "no"].includes(grace.getAttribute("slash") ?? "")) fail("裝飾音斜線標記無效。");
					const type = content(child, "type") || null, dots = children(child, "dot").length, slash = grace.getAttribute("slash") === "yes";
					if (first(child, "chord")) {
						const previous = graceBefore.at(-1);
						if (!previous || previous.pitches.includes(midi) || previous.type !== type || previous.dots !== dots || previous.slash !== slash) {
							fail("裝飾音和弦缺少一致的前置裝飾音。");
						}
						previous.pitches.push(midi); previous.pitches.sort((a, b) => a - b);
						previous.sourceId = JSON.stringify([previous.sourceId, sourceId]);
					} else graceBefore.push({ sourceId, pitches: [midi], type, dots, slash });
					warnings.add("已啟用裝飾音主音練習：保留前置裝飾音的音高、順序與記號，但不播放、不跟隨裝飾音，也不改動主音時值。");
					continue;
				}
				const duration = number(content(child, "duration"), "音符時值", EPS) / divisions;
				if (first(child, "chord")) {
					if (graceBefore.length) fail("裝飾音不能插入一般和弦成員之間。");
					if (pendingFp) fail('和弦成員之間的 fp 尚未支援，請核對力度位置。');
					const previous = notes.at(-1);
					if (!previous || midi === null || !previous.pitches.length || previous.pitches.includes(midi)) fail("和弦成員缺少有效前置音符或音高重複。");
					if (!equal(previous.duration, duration) || previous.tieStart !== tieStart || previous.tieStop !== tieStop) fail("首版和弦須有一致時值及完整延音線。");
					previous.pitches.push(midi); previous.pitches.sort((a, b) => a - b);
					previous.sourceId = JSON.stringify([previous.sourceId, sourceId]);
					previous.fermata ||= fermata;
				} else {
					if (graceBefore.length && (midi === null || tieStop)) fail("前置裝飾音必須接有音高的主音起音，不能接休止或延音線續音。");
					if (pendingFp && tieStop) fail('延音線續音上的 fp 尚未支援，不重新起奏或改動時值。');
                    const applyFp = pendingFp && midi !== null;
                    notes.push({ sourceId, quarter: cursor, duration, pitches: midi === null ? [] : [midi], velocity: applyFp ? fpAttack : velocity, ...(applyFp ? { sustainVelocity: velocity } : {}), fermata, tieStart, tieStop,
						...(graceBefore.length ? { graceBefore } : {}) });
					graceBefore = [];
                    if (applyFp) pendingFp = false;
					cursor += duration;
				}
			}
		}
		if (graceBefore.length) fail("小節末的裝飾音沒有同小節的後續主音；請先核對其前後置關係。");
		if (endingCount !== descendants(measure, "ending").length) fail("一、二房反覆標記必須位於小節線。");
		if (!nominal || cursor <= 0 || cursor > nominal + EPS) fail("空小節、缺少拍號或單聲部小節時值超出拍號。");
		const previous = output.at(-1);
        const splitPickup = !!previous && cursor < nominal - EPS && forward && backward === null &&
            previous.backward !== null && previous.duration < nominal - EPS &&
            equal(previous.nominal, nominal) && equal(previous.duration + cursor, nominal) &&
            endingStart === null && endingEnd === null && previous.endingStart === null && previous.endingEnd === null;
        if (ordinal > 0 && !splitPickup && cursor < nominal - EPS && measure.getAttribute("implicit") !== "yes" && backward === null &&
			!(ordinal === source.length - 1 && output[0].duration < output[0].nominal && equal(cursor + output[0].duration, nominal))) {
			fail(`聲部 ${id}、第 ${measure.getAttribute("number") || ordinal + 1} 小節只有 ${cursor} 四分音符拍，拍號需要 ${nominal} 拍。未標示的短小節可能是分割弱起或缺音／休止；目前不自動補拍，請核對反覆邊界與原譜。`);
		}
		output.push({ label: measure.getAttribute("number") || String(ordinal + 1), duration: cursor, nominal, notes, forward, backward, endingStart, endingEnd, splitPickup });
	}
	if (pendingFp) fail('fp 後沒有可用的主音起音，請核對原譜。');
	if (!hasDynamics) warnings.add(`聲部 ${id} 未標固定力度，使用 MIDI velocity 80。`);
	return output;
}

/** Only accept a split at adjacent repeat boundaries when every source part agrees.
 * Measure labels identify matching barlines, never supply duration. Other voices
 * elsewhere remain subject to the selected-part compiler's existing guards. */
function validateSplitBoundaries(root: Element, measures: Measure[], warnings: Set<string>): void {
 for (const [index, measure] of measures.entries()) {
  if (!measure.splitPickup) continue;
  const expected = measures[index - 1];
  for (const part of children(root, 'part')) {
   const source = children(part, 'measure');
   if (!source[index]) fail('分割小節在其他聲部缺少對應小節，不能推定時間。');
   let divisions = 0, nominal = 0;
   for (let i = 0; i <= index; i++) {
    const bar = source[i];
    for (const attrs of children(bar, 'attributes')) {
     if (first(attrs, 'divisions')) divisions = number(content(attrs, 'divisions'), 'divisions', EPS, 1e6);
     for (const time of children(attrs, 'time')) {
      if (children(time, 'beats').length !== 1 || children(time, 'beat-type').length !== 1) fail('分割小節的拍號不明確。');
      nominal = number(content(time, 'beats'), '拍數', 1, 64) * 4 / number(content(time, 'beat-type'), '拍值', 1, 128);
     }
    }
    if (i < index - 1) continue;
    if (!divisions || !equal(nominal, measure.nominal) || bar.getAttribute('non-controlling') === 'yes' || descendants(bar, 'backup').length || descendants(bar, 'forward').length) fail('分割小節的聲部時間線不一致或尚未支援。');
    const boundaryChildren = children(bar);
    const firstNote = boundaryChildren.findIndex(n=>n.localName==='note');
    if (descendants(bar,'chord').length || (firstNote >= 0 && boundaryChildren.slice(firstNote).some(n=>n.localName==='attributes'))) fail('分割邊界含和弦或中途 divisions／拍號變更，尚未核對。');
    const notes = children(bar, 'note');
    if (new Set(notes.map(n=>content(n,'voice','1'))).size > 1 || new Set(notes.map(n=>content(n,'staff','1'))).size > 1) fail('分割小節含多聲部，不能推定時間。');
    const duration = notes.filter(n=>!first(n,'chord')&&!first(n,'grace')).reduce((sum,n)=>sum+number(content(n,'duration'),'音符時值',EPS)/divisions,0);
    const target = i === index ? measure : expected;
    const direction = i === index ? 'forward' : 'backward';
    const location = i === index ? 'left' : 'right';
    const repeats = children(bar,'barline').filter(b=>b.getAttribute('location')===location).flatMap(b=>children(b,'repeat')).filter(r=>r.getAttribute('direction')===direction);
    if (!equal(duration,target.duration) || (bar.getAttribute('number') || String(i+1)) !== target.label || repeats.length !== 1 || descendants(bar,'ending').length) fail('分割小節的時值、標籤或反覆邊界在各聲部不一致；未補拍或改譜。');
   }
  }
  warnings.add(`反覆邊界 ${expected.label}／${measure.label} 已按各聲部一致的 ${expected.duration}+${measure.duration}=${measure.nominal} 四分音符拍串接；未補拍或合併譜面小節。`);
 }
}

function route(measures: Measure[]): number[] {
	const visits: number[] = [];
	const append = (from: number, through: number) => {
		for (let index = from; index <= through; index++) {
			if (visits.length >= MAX_VISITS) fail("反覆展開超出 16384 次小節上限。");
			visits.push(index);
		}
	};
	// Deliberately bounded to adjacent, explicit first/second endings. Empty
	// numbers, overlapping endings, nested repeats and D.C./D.S. are not inferred.
	const endingEnd = (from: number, ending: 1 | 2): number => {
		for (let index = from; index < measures.length; index++) {
			const measure = measures[index];
			if (measure.endingStart !== (index === from ? ending : null) ||
				(measure.forward && (index !== from || ending === 2))) {
				fail("一、二房反覆有缺漏、重疊或巢狀起點。");
			}
			if (measure.endingEnd !== null) {
				if (measure.endingEnd !== ending) fail("一、二房反覆的起點與終點房號不一致。");
				if (ending === 1 ? measure.backward !== 2 : measure.backward !== null) {
					fail("第一房須以兩次反覆結束，第二房不可再包含反覆終點。");
				}
				return index;
			}
			if (measure.backward !== null) fail("一、二房反覆在房號終點前遇到反覆結束記號。");
		}
		return fail("一、二房反覆缺少明確的終點。");
	};
	let start = 0, open = false;
	for (let index = 0; index < measures.length; index++) {
		const measure = measures[index];
		if (measure.forward) {
			if (open) fail("首版不支援巢狀或未閉合的反覆。");
			start = index; open = true;
		}
		if (measure.endingStart === 1) {
			const firstEnd = endingEnd(index, 1);
			const secondEnd = endingEnd(firstEnd + 1, 2);
			append(index, firstEnd);
			append(start, index - 1);
			append(firstEnd + 1, secondEnd);
			index = secondEnd; start = secondEnd + 1; open = false;
			continue;
		}
		if (measure.endingStart !== null || measure.endingEnd !== null) fail("一、二房反覆缺少前置第一房或完整起點。");
		append(index, index);
		if (measure.backward !== null) {
			for (let repeat = 1; repeat < measure.backward; repeat++) {
				append(start, index);
			}
			start = index + 1; open = false;
		}
	}
	if (open) fail("反覆起點沒有結束記號。");
	return visits;
}

function expand(measures: Measure[], visits: number[]): AccompanimentNote[] {
	const output: AccompanimentNote[] = [];
	let quarter = 0;
	const ties = new Map<string, number>();
	for (const [occurrence, index] of visits.entries()) {
		const measure = measures[index];
		for (const raw of measure.notes) {
			const position = quarter + raw.quarter;
			const key = raw.pitches.join(",");
			if (raw.fermata && raw.tieStart) fail("首版不支援延音線中途的延長記號。");
			if (raw.tieStop) {
				const previousIndex = ties.get(key);
				const previous = previousIndex === undefined ? undefined : output[previousIndex];
				if (!previous || !equal(previous.quarter + previous.duration, position)) fail("延音線缺少連續且同音高的起音。");
				previous.duration += raw.duration;
				previous.sourceId = JSON.stringify([previous.sourceId, raw.sourceId]);
				previous.fermata ||= raw.fermata;
				if (!raw.tieStart) ties.delete(key);
			} else {
				if (ties.size) fail("延音線未閉合即遇到其他起音或休止。");
				output.push({ id: `${raw.sourceId}@${occurrence}`, sourceId: raw.sourceId, occurrence, measure: measure.label,
					quarter: position, duration: raw.duration, pitches: [...raw.pitches], velocity: raw.velocity, ...(raw.sustainVelocity !== undefined ? { sustainVelocity: raw.sustainVelocity } : {}), fermata: raw.fermata,
					...(raw.graceBefore ? { graceBefore: raw.graceBefore.map((grace) => ({ ...grace, pitches: [...grace.pitches] })) } : {}) });
				if (raw.tieStart) ties.set(key, output.length - 1);
			}
			if (output.length > MAX_EVENTS) fail("反覆展開的事件數超出上限。");
		}
		quarter += measure.duration;
	}
	if (ties.size) fail("所選演奏路線結束時仍有未閉合延音線。");
	return output;
}

function readTempo(parts: Element[], warnings: Set<string>): number {
	const tempos: number[] = [];
	let declaredAtStart = false;
	for (const part of parts) {
		const opening = children(part, "measure")[0];
		for (const child of children(opening)) {
			if (child.localName === "note") break;
			if (descendants(child, "metronome").length ||
				(child.localName === "sound" && child.hasAttribute("tempo")) ||
				descendants(child, "sound").some((sound) => sound.hasAttribute("tempo"))) declaredAtStart = true;
		}
		for (const sound of descendants(part, "sound")) {
			if (sound.hasAttribute("tempo")) tempos.push(number(sound.getAttribute("tempo"), "速度", 10, 400));
		}
		for (const metronome of descendants(part, "metronome")) {
			const units: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, "16th": 0.25 };
			const unit = units[content(metronome, "beat-unit")];
			const dots = children(metronome, "beat-unit-dot").length;
			if (unit === undefined || children(metronome, "beat-unit").length !== 1 || dots > 3) fail("首版不支援此節拍速度語法。");
			const value = number(content(metronome, "per-minute"), "節拍速度", 1, 1600);
			tempos.push(value * unit * (2 - 2 ** -dots));
		}
	}
	if (tempos.length && !declaredAtStart) fail("首次速度標記位於樂曲中途；請先核對起始速度與變速位置。");
	if (tempos.some((tempo) => !equal(tempo, tempos[0]))) fail("首版不支援譜面中途變速或互相矛盾的速度標記。");
	const bpm = tempos[0] ?? 120;
	if (bpm < 10 || bpm > 400) fail("速度超出 10–400 四分音符 BPM 範圍。");
	if (!tempos.length) warnings.add("樂譜未標速度；本次使用上方的練習 BPM，請依演奏需要調整。");
	return bpm;
}

export function compileAccompaniment(
	xml: string, soloId: string, accompanimentId: string, options: { bpm?: number; gracePolicy?: GracePolicy } = {},
): CompiledAccompaniment {
	if (!soloId || !accompanimentId || soloId === accompanimentId) fail("請明確選擇不同的獨奏與伴奏聲部。");
	const gracePolicy = options.gracePolicy ?? "reject";
	if (gracePolicy !== "reject" && gracePolicy !== "notated-main-notes") fail("裝飾音處理模式無效。");
	const root = parse(xml), parts = partsOf(root), warnings = new Set<string>();
	const selected = [soloId, accompanimentId].map((id) => {
		const part = children(root, "part").find((element) => element.getAttribute("id") === id);
		if (!part) fail(`找不到聲部 ${id}。`);
		return part;
	});
	const [soloMeasures, accompanimentMeasures] = selected.map((part) => readPart(part, warnings, gracePolicy));
	validateSplitBoundaries(root, soloMeasures, warnings);
 validateSplitBoundaries(root, accompanimentMeasures, warnings);
	const visits = route(soloMeasures), otherVisits = route(accompanimentMeasures);
	if (soloMeasures.length !== accompanimentMeasures.length || visits.join(",") !== otherVisits.join(",") ||
		soloMeasures.some((measure, i) => !equal(measure.duration, accompanimentMeasures[i].duration) || !equal(measure.nominal, accompanimentMeasures[i].nominal))) {
		fail("獨奏與伴奏的小節時值、拍號或反覆路線不一致，請先核對分譜。");
	}
	const declaredBpm = readTempo(selected, warnings);
	const bpm = options.bpm === undefined ? declaredBpm : number(String(options.bpm), "起始速度", 10, 400);
	const solo = expand(soloMeasures, visits), accompaniment = expand(accompanimentMeasures, visits);
	if (!solo.some((note) => note.pitches.length)) fail("獨奏聲部必須包含有音高的音符。");
	if (!accompaniment.some((note) => note.pitches.length)) fail("伴奏聲部必須包含有音高的音符。");
	if (solo.some((note) => note.pitches.length > 1)) warnings.add("獨奏含雙音或和弦；首版單音偵測可能降低跟譜信心，低信心時會暫停伴奏。");
	if (solo.some((note) => note.fermata) || accompaniment.some((note) => note.fermata)) warnings.add("延長記號處將等待人工重新定位，不自動猜測結束時間。");
  let measureQuarter = 0;
  const measures = visits.map((sourceIndex, occurrence) => {
    const source = soloMeasures[sourceIndex];
    const entry = {label: source.label, quarter: measureQuarter, duration: source.duration, sourceIndex, occurrence};
    measureQuarter += source.duration;
    return entry;
  });
	return {
    measures,
		title: descendants(root, "work-title")[0]?.textContent?.trim() || content(root, "movement-title") || "未命名樂譜",
		bpm, duration: visits.reduce((total, index) => total + soloMeasures[index].duration, 0),
		solo, accompaniment, parts, warnings: [...warnings],
	};
}
