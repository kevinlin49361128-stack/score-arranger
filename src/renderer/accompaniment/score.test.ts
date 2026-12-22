import { createHash } from 'node:crypto';
import { openingExcerpt } from './excerpt';
import { existsSync, readFileSync } from "node:fs";
import { DOMParser as XmlParser, XMLSerializer } from "@xmldom/xmldom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { DEMO_MUSIC_XML } from "./demo";
import { compileAccompaniment, listScoreParts } from "./score";

// Test-only existing electron-builder -> plist dependency. Product uses native
// Chromium DOMParser. Make this parser fail as strictly as Chromium does.
class StrictParser {
	parseFromString(xml: string, mime: string) {
		const fail = (message: string) => { throw new Error(`無法解析樂譜：${message}`); };
		return new XmlParser({ errorHandler: { warning: fail, error: fail, fatalError: fail } }).parseFromString(xml, mime);
	}
}
beforeAll(() => vi.stubGlobal("DOMParser", StrictParser));
afterAll(() => vi.unstubAllGlobals());

const attrs = '<attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>';
function note(step = "C", duration = 4, extra = "", octave = 5): string {
	return `<note>${extra}<pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${duration}</duration></note>`;
}
function measure(notes: string, index = 1, extra = "", implicit = false): string {
	return `<measure number="${index}"${implicit ? ' implicit="yes"' : ""}>${index === 1 ? attrs : ""}${extra}${notes}</measure>`;
}
function score(solo: string, accompaniment = solo, extra = ""): string {
	return `<score-partwise>${extra}<part-list><score-part id="V"><part-name>Violin</part-name></score-part><score-part id="A"><part-name>Viola</part-name></score-part></part-list><part id="V">${solo}</part><part id="A">${accompaniment}</part></score-partwise>`;
}
const fullMeasure = measure(note("C", 16));
const compile = (xml: string) => compileAccompaniment(xml, "V", "A");
const repeatStart = '<barline location="left"><repeat direction="forward"/></barline>';
const firstStart = '<barline location="left"><ending number="1" type="start"/></barline>';
const firstEnd = '<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline>';
const secondStart = '<barline location="left"><ending number="2" type="start"/></barline>';
const secondEnd = '<barline location="right"><ending number="2" type="discontinue"/></barline>';
const twoEndings = () => measure(note("C", 16), 1, repeatStart) + measure(note("D", 16), 2) +
	measure(note("E", 16), 3, firstStart + firstEnd) + measure(note("F", 16), 4, secondStart + secondEnd);
const grace = (step: string, extra = "", attributes = ' slash="yes"') =>
	`<note><grace${attributes}/>${extra}<pitch><step>${step}</step><octave>5</octave></pitch><type>16th</type></note>`;
const compileMainNotes = (xml: string) => compileAccompaniment(xml, "V", "A", { gracePolicy: "notated-main-notes" });

describe("explicit role MusicXML accompaniment compiler", () => {
	it("compiles the original demo, q0 entries, declared tempo and fixed score dynamics", () => {
		const result = compileAccompaniment(DEMO_MUSIC_XML, "Violin", "Viola");
		expect(result.bpm).toBe(90);
		expect(result.duration).toBe(16);
		expect(result.solo).toHaveLength(13);
		expect(result.accompaniment).toHaveLength(13);
		expect(result.solo[0]).toMatchObject({ quarter: 0, duration: 1, pitches: [74], velocity: 80 });
		expect(result.accompaniment[0]).toMatchObject({ quarter: 0, pitches: [62], velocity: 64 });
		expect(result.warnings).toEqual([]);
		expect(result.title).toContain("原創測試短曲");
	});
	it("lists exactly the source part identities and decoded names", () => {
		expect(listScoreParts(score(fullMeasure).replace("Violin", "Violin &amp; Solo"))).toEqual([
			{ id: "V", name: "Violin & Solo" }, { id: "A", name: "Viola" },
		]);
	});
	it("requires distinct, existent explicit roles", () => {
		expect(() => compileAccompaniment(score(fullMeasure), "V", "V")).toThrow(/不同/);
		expect(() => compileAccompaniment(score(fullMeasure), "V", "Missing")).toThrow(/找不到/);
	});
	it("does not infer higher pitches or change part choice", () => {
		const result = compile(score(measure(note("C", 16, "", 3)), measure(note("C", 16, "", 6))));
		expect(result.solo[0].pitches).toEqual([48]);
		expect(result.accompaniment[0].pitches).toEqual([84]);
	});
	it("preserves a pickup, complementary final measure, and continuous quarter units", () => {
		const result = compile(score(measure(note("C", 4)) + measure(note("D", 16), 2) + measure(note("E", 12), 3)));
		expect(result.duration).toBe(8);
		expect(result.solo.map((event) => event.quarter)).toEqual([0, 1, 5]);
	});
	it("expands simple repeats with unique occurrences and stable source identity", () => {
		const a = measure(note("C", 16), 1, '<barline location="left"><repeat direction="forward"/></barline>');
		const b = measure(note("D", 16), 2, '<barline location="right"><repeat direction="backward" times="3"/></barline>');
		const result = compile(score(a + b));
		expect(result.duration).toBe(24);
		expect(result.solo.map((n) => n.quarter)).toEqual([0, 4, 8, 12, 16, 20]);
		expect(result.solo.map((n) => n.occurrence)).toEqual([0, 1, 2, 3, 4, 5]);
		expect(result.solo[0].sourceId).toBe(result.solo[2].sourceId);
		expect(new Set(result.solo.map((n) => n.id)).size).toBe(6);
	});
	it("supports a backward repeat from score start without an explicit opening", () => {
		const result = compile(score(measure(note("C", 16), 1, '<barline><repeat direction="backward"/></barline>')));
		expect(result.solo).toHaveLength(2);
		expect(result.duration).toBe(8);
	});
	it("expands first/second endings with stable source IDs and unique traversal occurrences", () => {
		const result = compile(score(twoEndings()));
		expect(result.solo.map((n) => n.measure)).toEqual(["1", "2", "3", "1", "2", "4"]);
		expect(result.solo.map((n) => n.quarter)).toEqual([0, 4, 8, 12, 16, 20]);
		expect(result.solo.map((n) => n.occurrence)).toEqual([0, 1, 2, 3, 4, 5]);
		expect(result.solo[0].sourceId).toBe(result.solo[3].sourceId);
		expect(new Set(result.solo.map((n) => n.id)).size).toBe(6);
		expect(result.duration).toBe(24);
	});
	it("supports multiple-measure endings, implicit repeat starts and a later independent repeat", () => {
		const music = measure(note("C", 16)) + measure(note("D", 16), 2, firstStart) +
			measure(note("E", 16), 3, firstEnd) + measure(note("F", 16), 4, secondStart) +
			measure(note("G", 16), 5, secondEnd) + measure(note("A", 16), 6, repeatStart) +
			measure(note("B", 16), 7, '<barline><repeat direction="backward"/></barline>');
		const result = compile(score(music));
		expect(result.solo.map((n) => n.measure)).toEqual(["1", "2", "3", "1", "4", "5", "6", "7", "6", "7"]);
	});
	it("keeps pickup durations and ties correct on both ending paths", () => {
		const music = measure(note("D", 4), 1, repeatStart) + measure(note("C", 16, '<tie type="start"/>'), 2) +
			measure(note("C", 12, '<tie type="stop"/>'), 3, firstStart + firstEnd) +
			measure(note("C", 12, '<tie type="stop"/>'), 4, secondStart + secondEnd);
		const result = compile(score(music));
		expect(result.duration).toBe(16);
		expect(result.solo.map((n) => [n.quarter, n.duration, n.occurrence])).toEqual([[0, 1, 0], [1, 7, 1], [8, 1, 3], [9, 7, 4]]);
	});
	it("requires identical ending routes across the two selected parts", () => {
		const mismatch = measure(note("C", 16), 1, repeatStart) + measure(note("D", 16), 2, firstStart + firstEnd) +
			measure(note("E", 16), 3, secondStart) + measure(note("F", 16), 4, secondEnd);
		expect(() => compile(score(twoEndings(), mismatch))).toThrow(/路線不一致/);
	});
	it.each([
		["empty number", (xml: string) => xml.replaceAll('number="1" type=', 'number="" type=')],
		["mixed number", (xml: string) => xml.replaceAll('number="1" type=', 'number="1,2" type=')],
		["missing start", (xml: string) => xml.replace(firstStart, "")],
		["missing end", (xml: string) => xml.replace(secondEnd, "")],
		["nonadjacent second ending", (xml: string) => xml.replace(secondStart, "")],
		["nested repeat", (xml: string) => xml.replace(secondStart, secondStart + repeatStart)],
		["third pass", (xml: string) => xml.replace('direction="backward"', 'direction="backward" times="3"')],
		["mismatched closing number", (xml: string) => xml.replace('number="1" type="stop"', 'number="2" type="stop"')],
	])("rejects ambiguous ending notation: %s", (_name, change) => {
		expect(() => compile(score(change(twoEndings())))).toThrow(/房|巢狀/);
	});
	it("bounds repeat expansion before allocating an excessive route", () => {
		const music = Array.from({ length: 2100 }, (_, i) => measure(note("C", 16), i + 1,
			i === 2099 ? '<barline><repeat direction="backward" times="8"/></barline>' : "")).join("");
		expect(() => compile(score(music))).toThrow(/16384/);
	});
	it("preserves explicit rests and full chords instead of collapsing to highest note", () => {
		const music = measure(`${note("C", 8)}${note("E", 8, "<chord/>")}<note><rest/><duration>8</duration></note>`);
		const result = compile(score(music));
		expect(result.solo.map((n) => [n.quarter, n.duration, n.pitches])).toEqual([[0, 2, [72, 76]], [2, 2, []]]);
		expect(result.warnings.join()).toContain("雙音");
	});
	it("merges continuous ties across measures and retains the fermata at their end", () => {
		const result = compile(score(measure(note("C", 16, '<tie type="start"/>')) + measure(note("C", 16, '<tie type="stop"/><notations><fermata/></notations>'), 2)));
		expect(result.solo).toHaveLength(1);
		expect(result.solo[0]).toMatchObject({ duration: 8, quarter: 0, fermata: true });
		expect(result.warnings.join()).toContain("延長記號");
	});
	it("handles exact triplet divisions without spurious overflow or tie gaps", () => {
		const triplet = measure(Array.from({ length: 12 }, () => note("C", 1)).join("")).replace('<divisions>4</divisions>', '<divisions>3</divisions>');
		const result = compile(score(triplet));
		expect(result.duration).toBeCloseTo(4, 12);
		expect(result.solo).toHaveLength(12);
	});
	it("converts dotted metronome marks to quarter BPM and allows a user starting BPM", () => {
		const opening = '<direction><direction-type><metronome><beat-unit>quarter</beat-unit><beat-unit-dot/><per-minute>60</per-minute></metronome></direction-type></direction>';
		const xml = score(measure(note("C", 16), 1, opening));
		expect(compile(xml).bpm).toBe(90);
		expect(compileAccompaniment(xml, "V", "A", { bpm: 75 }).bpm).toBe(75);
		expect(() => compileAccompaniment(xml, "V", "A", { bpm: Number.NaN })).toThrow();
	});
	it("warns honestly about missing tempo and dynamics", () => {
		expect(compile(score(fullMeasure)).warnings).toHaveLength(3);
		expect(compile(score(fullMeasure)).bpm).toBe(120);
	});
	it.each([
		["incomplete volta", '<barline><ending number="1" type="start"/></barline>', /一、二房/],
		["D.C.", '<direction><sound dacapo="yes"/></direction>', /跳躍/],
		["written D.S.", '<direction><direction-type><words>D.S. al Coda</words></direction-type></direction>', /跳躍/],
		["transpose", '<attributes><transpose><chromatic>2</chromatic></transpose></attributes>', /移調/],
		["backup", '<backup><duration>4</duration></backup>', /回移/],
		["grace", '<note><grace/><pitch><step>C</step><octave>5</octave></pitch></note>', /裝飾小音符/],
	])("rejects unsupported %s rather than silently changing the traversal", (_name, markup, error) => {
		expect(() => compile(score(measure(note("C", 16), 1, markup as string)))).toThrow(error as RegExp);
	});
	it("requires explicit grace consent and retains ordered notation without inventing timing", () => {
		const xml = score(measure(grace("D") + grace("E", "<dot/>", ' slash="no"') + note("C", 16)));
		expect(() => compile(xml)).toThrow(/裝飾小音符/);
		const result = compileMainNotes(xml);
		expect(result.duration).toBe(4);
		expect(result.solo).toHaveLength(1);
		expect(result.solo[0]).toMatchObject({ quarter: 0, duration: 4, pitches: [72], graceBefore: [
			{ pitches: [74], type: "16th", slash: true, dots: 0 },
			{ pitches: [76], type: "16th", slash: false, dots: 1 },
		] });
		expect(result.solo[0].graceBefore?.map((g) => g.sourceId)).toEqual(['["V",0,0,null]', '["V",0,1,null]']);
		expect(result.warnings.join()).toContain("不播放、不跟隨裝飾音");
	});
	it("preserves grace chords and copies repeated grace metadata without shared mutation", () => {
		const xml = score(measure(grace("D") + grace("F", "<chord/>") + note("C", 16), 1,
			'<barline><repeat direction="backward"/></barline>'));
		const result = compileMainNotes(xml);
		expect(result.solo[0].graceBefore?.[0].pitches).toEqual([74, 77]);
		expect(result.solo[1].graceBefore).toEqual(result.solo[0].graceBefore);
		const firstGrace = result.solo[0].graceBefore?.[0];
		if (firstGrace) firstGrace.pitches[0] = 1;
		expect(result.solo[1].graceBefore?.[0].pitches).toEqual([74, 77]);
		expect(compileMainNotes(xml).solo[0].graceBefore?.[0].pitches).toEqual([74, 77]);
	});
	it("rejects grace notes whose anchor, ties or time manipulation cannot be preserved", () => {
		expect(() => compileMainNotes(score(measure(note("C", 16) + grace("D"))))).toThrow(/後續主音/);
		expect(() => compileMainNotes(score(measure(`${grace("D")}<note><rest/><duration>16</duration></note>`)))).toThrow(/主音起音/);
		expect(() => compileMainNotes(score(measure(grace("D", "", ' steal-time-previous="20"') + note("C", 16))))).toThrow(/借時/);
		expect(() => compileMainNotes(score(measure(grace("D", '<tie type="start"/>') + note("C", 16))))).toThrow(/延音線/);
		expect(() => compileMainNotes(score(measure(note("C", 16) + grace("D") + note("E", 16, "<chord/>"))))).toThrow(/和弦成員/);
	});
	it.skipIf(!existsSync("test-data/k423-20261023/k458-corpus.musicxml"))(
		"compiles the actual K458 corpus opening only with explicit main-note grace practice", () => {
			// Optional local integration fixture: this is K458, not K423, and no
			// performance accuracy claim is made. Preserve all notation in bars 0–7.
			const xml = readFileSync("test-data/k423-20261023/k458-corpus.musicxml", "utf8");
			const document = new StrictParser().parseFromString(xml, "application/xml");
			for (const part of Array.from(document.getElementsByTagName("part"))) {
				for (const bar of Array.from(part.getElementsByTagName("measure")).slice(8)) part.removeChild(bar);
			}
			const opening = new XMLSerializer().serializeToString(document);
			expect(() => compileAccompaniment(opening, "P1", "P2")).toThrow(/裝飾小音符/);
			const result = compileAccompaniment(opening, "P1", "P2", { gracePolicy: "notated-main-notes" });
			expect(result.duration).toBe(21.5);
			expect(result.solo.filter((n) => n.graceBefore).map((n) => [n.measure, n.graceBefore?.[0].pitches])).toEqual([
				["3", [77]], ["7", [77]],
			]);
			expect(result.solo.every((n) => n.quarter + n.duration <= 21.5)).toBe(true);
			expect(result.accompaniment.some((n) => n.graceBefore)).toBe(false);
		},
	);
	it.skipIf(!existsSync("test-data/k423-20261023/k458-corpus.musicxml"))(
		"rejects the actual K458 empty first-ending number without guessing a route", () => {
			const xml = readFileSync("test-data/k423-20261023/k458-corpus.musicxml", "utf8");
			const document = new StrictParser().parseFromString(xml, "application/xml");
			for (const part of Array.from(document.getElementsByTagName("part"))) {
				const bars = Array.from(part.getElementsByTagName("measure"));
				const openingAttributes = bars[0].getElementsByTagName("attributes")[0].cloneNode(true);
				for (const bar of bars) if (!["231", "232", "233"].includes(bar.getAttribute("number") ?? "")) part.removeChild(bar);
				const firstBar = part.getElementsByTagName("measure")[0];
				// Materialize the inherited initial attributes on this isolated
				// notation excerpt. All original ending numbers remain untouched.
				firstBar.insertBefore(openingAttributes, firstBar.firstChild);
			}
			const excerpt = new XMLSerializer().serializeToString(document);
			expect(() => compileAccompaniment(excerpt, "P1", "P2", { gracePolicy: "notated-main-notes" })).toThrow(/房號未確定/);
		},
	);
	it("rejects multiple voice and staff identities", () => {
		expect(() => compile(score(measure(note("C", 8, '<voice>1</voice>') + note("D", 8, '<voice>2</voice>'))))).toThrow(/voice/);
		expect(() => compile(score(measure(note("C", 8, '<staff>1</staff>') + note("D", 8, '<staff>2</staff>'))))).toThrow(/staff/);
	});
	it("rejects microtones, inconsistent chord duration and partial ties", () => {
		expect(() => compile(score(fullMeasure.replace('<step>C</step>', '<step>C</step><alter>0.5</alter>')))).toThrow(/微分音/);
		expect(() => compile(score(measure(note("C", 16) + note("E", 8, '<chord/>'))))).toThrow(/一致時值/);
		expect(() => compile(score(measure(note("C", 16, '<tie type="start"/>') + note("E", 16, '<chord/>'))))).toThrow(/完整延音線/);
	});
	it("rejects incomplete or pitch-mismatched ties", () => {
		expect(() => compile(score(measure(note("C", 16, '<tie type="start"/>'))))).toThrow(/未閉合/);
		expect(() => compile(score(measure(note("C", 16, '<tie type="stop"/>'))))).toThrow(/延音線/);
		expect(() => compile(score(measure(note("C", 16, '<tie type="start"/>')) + measure(note("D", 16, '<tie type="stop"/>'), 2)))).toThrow(/延音線/);
	});
	it("rejects nested, open or incompatible repeat routes", () => {
		const opening = '<barline location="left"><repeat direction="forward"/></barline>';
		expect(() => compile(score(measure(note("C", 16), 1, opening)))).toThrow(/結束/);
		expect(() => compile(score(measure(note("C", 16), 1, opening) + measure(note("D", 16), 2, opening)))).toThrow(/巢狀/);
		expect(() => compile(score(measure(note("C", 16), 1, '<barline><repeat direction="backward"/></barline>'), fullMeasure))).toThrow(/路線不一致/);
	});
	it("rejects changed tempo even when an override is supplied", () => {
		const xml = score(measure(note("C", 16), 1, '<direction><sound tempo="90"/></direction>') + measure(note("D", 16), 2, '<direction><sound tempo="120"/></direction>'));
		expect(() => compileAccompaniment(xml, "V", "A", { bpm: 90 })).toThrow(/中途變速/);
	});
	it("does not move a later first tempo instruction to the start", () => {
		expect(() => compile(score(fullMeasure + measure(note("D", 16), 2, '<direction><sound tempo="90"/></direction>')))).toThrow(/首次速度/);
	});
	it("rejects unmarked missing beats, unequal part durations, and overfull measures", () => {
		expect(() => compile(score(fullMeasure + measure(note("D", 4), 2)))).toThrow(/短小節/);
		expect(() => compile(score(fullMeasure, measure(note("D", 4))))).toThrow(/時值/);
		expect(() => compile(score(measure(note("C", 20))))).toThrow(/時值超出/);
	});
	it("rejects malformed input, internal entities, duplicate IDs, and numeric tricks", () => {
		expect(() => compile("<score-partwise><broken>")).toThrow();
		expect(() => compile(`<!DOCTYPE score-partwise [<!ENTITY a "b">]>${score(fullMeasure)}`)).toThrow(/實體/);
		expect(() => compile(score(fullMeasure).replace('<part id="A">', '<part id="V">'))).toThrow(/重複/);
		expect(() => compile(score(fullMeasure.replace('<duration>16</duration>', '<duration>0x10</duration>')))).toThrow(/十進位/);
	});
	it("accepts an ordinary external DOCTYPE without retrieving its URL", () => {
		const xml = `<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "https://www.musicxml.org/dtds/partwise.dtd">${score(fullMeasure)}`;
		expect(compile(xml).duration).toBe(4);
	});
	it("is repeatable without mutating the source or sharing mutable chord arrays", () => {
		const xml = score(measure(note("C", 16) + note("E", 16, "<chord/>")));
		const before = compile(xml), after = compile(xml);
		expect(after).toEqual(before);
		before.solo[0].pitches[0] = 1;
		expect(after.solo[0].pitches).toEqual([72, 76]);
	});
});


describe('actionable unsupported score diagnostics',()=>{
 it('preserves fp timing with explicit attack and sustain',()=>{const r=compile(score(measure(note('C',8)+note('D',8),1,'<direction><direction-type><dynamics><fp/></dynamics></direction-type></direction>')));expect(r.solo.map(n=>[n.quarter,n.duration,n.velocity,n.sustainVelocity])).toEqual([[0,2,96,54],[2,2,54,undefined]]);expect(r.warnings.join(' ')).toContain('fp 近似播放');});
 it('identifies unknown dynamics while fixed dynamics still compile',()=>{expect(()=>compile(score(measure(note('C',16),1,'<direction><direction-type><dynamics><other-dynamics>custom</other-dynamics></dynamics></direction-type></direction>')))).toThrow(/other-dynamics/);expect(compile(score(measure(note('C',16),1,'<direction><direction-type><dynamics><f/></dynamics></direction-type></direction>'))).solo[0].velocity).toBe(96);});
 it('reports short measure location and actual duration without padding',()=>{expect(()=>compile(score(fullMeasure+measure(note('D',2),2)))).toThrow(/第 2 小節只有 0.5 四分音符拍，拍號需要 4 拍/);});
});

it.skipIf(!existsSync("test-data/k423-20261023/k458-corpus.musicxml"))('preserves K458 opening main-note timing against independent XML duration/pitch sums',()=>{
 vi.stubGlobal('XMLSerializer',XMLSerializer);
 const raw=readFileSync('test-data/k423-20261023/k458-corpus.musicxml','utf8');
 const r=compileAccompaniment(openingExcerpt(raw,8).xml,'P1','P3',{gracePolicy:'notated-main-notes'});
 expect(r.duration).toBe(21.5);expect(r.measures?.map(m=>m.sourceIndex)).toEqual([0,1,2,3,4,5,6,7]);
 const digest=(events:typeof r.solo)=>createHash('sha256').update(events.map(e=>`${e.measure}|${e.quarter.toFixed(4)}|${e.duration.toFixed(4)}|${e.pitches.join(',')}`).join('\n')).digest('hex');
 expect(r.solo).toHaveLength(39);expect(digest(r.solo)).toBe('cb19238a2824e7546d711ae6a465d0033eb42660dd0c5173f0834af5b0dec55f');
 expect(r.accompaniment).toHaveLength(31);expect(digest(r.accompaniment)).toBe('e0b935c888978d833563f13cba780012d9eb2068eba6a8003d86a943d6965298');
});

it('preserves fp across rests and repeats without invented attacks',()=>{const fp='<direction><direction-type><dynamics><fp/></dynamics></direction-type></direction>';const m=measure(`<note><rest/><duration>4</duration></note>${note('E',12)}`,1,repeatStart+fp)+measure(note('D',16),2,'<barline location="right"><repeat direction="backward"/></barline>');const r=compile(score(m));expect(r.duration).toBe(16);expect(r.solo.filter(n=>n.sustainVelocity!==undefined).map(n=>[n.quarter,n.duration])).toEqual([[1,3],[9,3]]);expect(r.solo.filter(n=>!n.pitches.length).map(n=>n.quarter)).toEqual([0,8]);});
it('refuses fp on tie continuation, invalid numeric dynamics and dangling fp',()=>{const fp='<direction><direction-type><dynamics><fp/></dynamics></direction-type></direction>';expect(()=>compile(score(measure(note('C',16,'<tie type="start"/>'))+measure(note('C',16,'<tie type="stop"/>'),2,fp)))).toThrow(/續音上的 fp/);expect(()=>compile(score(measure(note('C',16),1,fp.replace('</direction>','<sound dynamics="-1"/></direction>'))))).toThrow(/力度/);expect(()=>compile(score(measure('<note><rest/><duration>16</duration></note>',1,fp)))).toThrow(/沒有可用/);});

it('uses explicit numeric fp attack without changing subsequent piano or timing',()=>{const r=compile(score(measure(note('C',8)+note('D',8),1,'<direction><direction-type><dynamics><fp/></dynamics></direction-type><sound dynamics="95"/></direction>')));expect(r.solo.map(n=>[n.quarter,n.duration,n.velocity,n.sustainVelocity])).toEqual([[0,2,86,48.375],[2,2,48.375,undefined]]);});

it('K458 fp excerpt preserves every main event and measure traversal',()=>{const r=compileAccompaniment(readFileSync('src/renderer/accompaniment/fixtures/k458-fp-38-41.musicxml','utf8'),'P4','P1');expect(r.duration).toBe(12);expect(r.measures?.map(m=>m.label)).toEqual(['38','39','40','41']);const digest=(events:typeof r.solo)=>createHash('sha256').update(events.map(e=>`${e.measure}|${e.quarter.toFixed(4)}|${e.duration.toFixed(4)}|${e.pitches.join(',')}`).join('\n')).digest('hex');
expect(r.solo).toHaveLength(9);expect(digest(r.solo)).toBe('a75de86abe4031fe2b177ba34e023b77dad58b9f47f612383f734beb7ceb135d');
expect(r.accompaniment).toHaveLength(20);expect(digest(r.accompaniment)).toBe('6c857a996db1b7a2fa72516313d60ce5a38ad73a46e051feb64f00c512c388ea');
expect(r.solo.filter(n=>n.sustainVelocity!==undefined)).toHaveLength(0);expect(r.accompaniment.filter(n=>n.sustainVelocity!==undefined)).toHaveLength(4);});

it('retains the offset blocker in K458 second violin rather than discarding directions',()=>{expect(()=>compileAccompaniment(readFileSync('src/renderer/accompaniment/fixtures/k458-fp-38-41.musicxml','utf8'),'P1','P2')).toThrow(/時間偏移/);});

it('maps MusicXML numeric dynamics to percent of forte 90, allowing values over 100',()=>{for(const [value,velocity] of [[50,45],[100,90],[120,108],[200,127]]){const r=compile(score(measure(note('C',16),1,`<direction><sound dynamics="${value}"/></direction>`)));expect(r.solo[0].velocity).toBe(velocity);}});

it.skipIf(!existsSync("test-data/k423-20261023/k458-corpus.musicxml"))('still refuses ambiguous ending numbers in complete K458 after split support',()=>{expect(()=>compileAccompaniment(readFileSync('test-data/k423-20261023/k458-corpus.musicxml','utf8'),'P1','P3',{gracePolicy:'notated-main-notes'})).toThrow(/房號/);});

function splitFixture(pickup=2,ending=10):string {
 const body=measure(note('C',pickup),1)+measure(note('D',ending),2,'<barline location="right"><repeat direction="backward"/></barline>')+measure(note('E',pickup),3,repeatStart)+measure(note('F',12),4)+measure(note('G',ending),5,'<barline location="right"><repeat direction="backward"/></barline>');
 return score(body).replaceAll('<beats>4</beats>','<beats>3</beats>');
}
it('preserves split repeat boundary duration and source occurrences without padding',()=>{const r=compile(splitFixture());expect(r.duration).toBe(18);expect(r.measures?.map(m=>m.sourceIndex)).toEqual([0,1,0,1,2,3,4,2,3,4]);expect(r.solo.map(n=>n.quarter)).toEqual([0,.5,3,3.5,6,6.5,9.5,12,12.5,15.5]);expect(r.solo.map(n=>n.pitches[0])).toEqual([72,74,72,74,76,77,79,76,77,79]);expect(r.warnings.join(' ')).toContain('未補拍');});
it('uses durations rather than numeric measure names for an independent split size',()=>{const xml=splitFixture(3,9).replaceAll('number="3"','number="pickup-X"');const r=compile(xml);expect(r.duration).toBe(18);expect(r.measures?.filter(m=>m.label==='pickup-X').map(m=>[m.quarter,m.duration])).toEqual([[6,.75],[12,.75]]);});
it('refuses noncomplementary, missing-repeat and inconsistent unselected-part splits',()=>{expect(()=>compile(splitFixture(2,9))).toThrow(/短小節/);expect(()=>compile(splitFixture().replaceAll(repeatStart,''))).toThrow(/短小節/);const xml=splitFixture();const extra='<score-part id="Z"><part-name>Other</part-name></score-part>';const doc=new StrictParser().parseFromString(xml,'application/xml');const part=doc.getElementsByTagName('part')[0].cloneNode(true) as unknown as Element;part.setAttribute('id','Z');part.getElementsByTagName('measure')[2].getElementsByTagName('duration')[0].textContent='3';const changed=xml.replace('</part-list>',`${extra}</part-list>`).replace('</score-partwise>',`${new XMLSerializer().serializeToString(part as never)}</score-partwise>`);expect(()=>compile(changed)).toThrow(/各聲部不一致/);});

it.skipIf(!existsSync("test-data/k423-20261023/k458-corpus.musicxml"))('validates actual K458 90/91 geometry while keeping an unfinished route blocked',()=>{const doc=new StrictParser().parseFromString(readFileSync('test-data/k423-20261023/k458-corpus.musicxml','utf8'),'application/xml');for(const part of Array.from(doc.getElementsByTagName('part'))){for(const m of Array.from(part.getElementsByTagName('measure')).slice(92))part.removeChild(m);}const xml=new XMLSerializer().serializeToString(doc);expect(()=>compileAccompaniment(xml,'P1','P3',{gracePolicy:'notated-main-notes'})).toThrow(/反覆起點沒有結束/);const other=Array.from(doc.getElementsByTagName('part')).find(p=>p.getAttribute('id')==='P2')!;other.getElementsByTagName('measure')[91].getElementsByTagName('duration')[0].textContent='2520';expect(()=>compileAccompaniment(new XMLSerializer().serializeToString(doc),'P1','P3',{gracePolicy:'notated-main-notes'})).toThrow(/各聲部不一致/);});

it('distinguishes legal unknown ending numbers from a known route without guessing',()=>{const unknown='<barline location="left"><ending number="" type="start"/></barline>';expect(()=>compile(score(measure(note('C',16),1,unknown)))).toThrow(/房號未確定/);expect(()=>compile(score(measure(note('C',16),1,unknown.replace('number=""',''))))).toThrow(/缺值/);});
