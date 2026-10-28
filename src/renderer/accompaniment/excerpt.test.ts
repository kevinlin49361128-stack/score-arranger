import { DOMParser as XmlParser, XMLSerializer as XmlSerializer } from "@xmldom/xmldom";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { openingExcerpt } from "./excerpt";

// Reuse the existing test-only XML dependency; the product uses native Chromium.
class StrictParser {
	parseFromString(xml: string, mime: string) {
		const fail = (message: string) => { throw new Error(message); };
		return new XmlParser({ errorHandler: { warning: fail, error: fail, fatalError: fail } }).parseFromString(xml, mime);
	}
}
beforeAll(() => {
	vi.stubGlobal("DOMParser", StrictParser);
	vi.stubGlobal("XMLSerializer", XmlSerializer);
});
afterAll(() => vi.unstubAllGlobals());

function note(id: string, extra = "", voice = "1"): string {
	return `<note id="${id}"><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><voice>${voice}</voice>${extra}</note>`;
}
function measure(number: number | string, notes: string, extra = "", attributes = ""): string {
	return `<measure number="${number}"${attributes}>${notes}${extra}</measure>`;
}
function score(first: string, second = first): string {
	return `<score-partwise version="4.0"><work><work-title>來源譜 &amp; 排練</work-title></work><part-list><score-part id="V"><part-name>Violin</part-name></score-part><score-part id="A"><part-name>Viola</part-name></score-part></part-list><part id="V">${first}</part><part id="A">${second}</part></score-partwise>`;
}
function measures(length: number, prefix = "N"): string {
	return Array.from({ length }, (_, index) => measure(index + 1, note(`${prefix}${index}`))).join("");
}
function parse(xml: string) { return new StrictParser().parseFromString(xml, "application/xml"); }
function notesOf(xml: string) {
	return Array.from(parse(xml).getElementsByTagName("note")).map((element) => new XmlSerializer().serializeToString(element));
}

describe("explicit opening rehearsal excerpt", () => {
	it("keeps all parts and their first eight source measures without changing source notes", () => {
		const xml = score(measures(10, "V"), measures(10, "A"));
		const result = openingExcerpt(xml);
		const parts = Array.from(parse(result.xml).getElementsByTagName("part"));
		expect(parts.map((part) => part.getAttribute("id"))).toEqual(["V", "A"]);
		expect(parts.map((part) => part.getElementsByTagName("measure").length)).toEqual([8, 8]);
		expect(notesOf(result.xml)).toEqual(notesOf(score(measures(8, "V"), measures(8, "A"))));
		expect(parse(result.xml).getElementsByTagName("work-title")[0].textContent).toBe("來源譜 & 排練");
		expect(result.label).toContain("前 8 個譜面小節直奏");
		expect(result.warnings.join()).toContain("不代表整曲路線");
	});
	it("counts a pickup labelled zero among the eight measures, preserving source labels", () => {
		const content = Array.from({ length: 10 }, (_, i) => measure(i, note(`n${i}`), "", i === 0 ? ' implicit="yes"' : "")).join("");
		const result = openingExcerpt(score(content));
		expect(Array.from(parse(result.xml).getElementsByTagName("part")[0].getElementsByTagName("measure")).map((m) => m.getAttribute("number"))).toEqual(["0", "1", "2", "3", "4", "5", "6", "7"]);
		expect(result.label).toContain("0–7");
		expect(result.label).toContain("弱起");
	});
	it("removes only repeat and ending markers while preserving other barline content", () => {
		const bar = '<barline location="right"><bar-style>light-heavy</bar-style><fermata/><ending type="stop" number="1"/><repeat direction="backward" times="3"/></barline>';
		const xml = score(measure(1, note("n1"), bar) + measure(2, note("n2")));
		const result = openingExcerpt(xml, 1);
		const doc = parse(result.xml);
		expect(doc.getElementsByTagName("repeat").length).toBe(0);
		expect(doc.getElementsByTagName("ending").length).toBe(0);
		expect(doc.getElementsByTagName("barline")[0].getAttribute("location")).toBe("right");
		expect(doc.getElementsByTagName("bar-style")[0].textContent).toBe("light-heavy");
		expect(doc.getElementsByTagName("fermata").length).toBe(2);
		expect(result.warnings.join()).toContain("2 個反覆、2 個一、二房");
		expect(xml).toContain('<repeat direction="backward" times="3"/>');
	});
	it("is deterministic and leaves the original string and full score intact", () => {
		const xml = score(measures(9));
		const original = xml;
		expect(openingExcerpt(xml)).toEqual(openingExcerpt(xml));
		expect(xml).toBe(original);
		expect(parse(xml).getElementsByTagName("measure").length).toBe(18);
	});
	it.each([0, -1, 1.5, 33, Number.NaN, Number.POSITIVE_INFINITY])("rejects invalid count %s", (count) => {
		expect(() => openingExcerpt(score(measures(8)), count)).toThrow(/1–32/);
	});
	it("accepts both bounds, including a whole score exactly as long as the requested excerpt", () => {
		expect(parse(openingExcerpt(score(measures(1)), 1).xml).getElementsByTagName("measure").length).toBe(2);
		expect(parse(openingExcerpt(score(measures(32)), 32).xml).getElementsByTagName("measure").length).toBe(64);
	});
	it.each(["", "<score-partwise><broken>", "<score-timewise/>", "<score-partwise>\0</score-partwise>"])("rejects malformed or incompatible XML", (xml) => {
		expect(() => openingExcerpt(xml, 1)).toThrow();
	});
	it("rejects internal entities and oversized input, but preserves an ordinary external DOCTYPE", () => {
		const xml = score(measures(1));
		expect(() => openingExcerpt(`<!DOCTYPE score-partwise [<!ENTITY local "x">]>${xml}`, 1)).toThrow(/實體/);
		expect(() => openingExcerpt(" ".repeat(8 * 1024 * 1024 + 1), 1)).toThrow(/8 MB/);
		const external = `<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "https://www.musicxml.org/dtds/partwise.dtd">${xml}`;
		expect(openingExcerpt(external, 1).xml).toContain("<!DOCTYPE score-partwise");
	});
	it("rejects insufficient or unequal part lengths instead of silently choosing a shorter excerpt", () => {
		expect(() => openingExcerpt(score(measures(7)), 8)).toThrow(/不足/);
		expect(() => openingExcerpt(score(measures(9), measures(8)), 8)).toThrow(/小節數不一致/);
	});
	it("rejects mismatched labels or pickup structure at the retained boundary", () => {
		expect(() => openingExcerpt(score(measure(0, note("V")), measure(1, note("A"))), 1)).toThrow(/標號或弱起結構/);
		expect(() => openingExcerpt(score(measure(1, note("V"), "", ' implicit="yes"'), measure(1, note("A"))), 1)).toThrow(/標號或弱起結構/);
	});
	it("requires matching, unique part-list and actual part identities", () => {
		const xml = score(measures(1));
		expect(() => openingExcerpt(xml.replace('<part id="A">', '<part id="V">'), 1)).toThrow(/ID/);
		expect(() => openingExcerpt(xml.replace('<score-part id="A">', '<score-part id="Unknown">'), 1)).toThrow(/ID/);
	});
	it("rejects a tie crossing the cut, and preserves a complete tie chain without edits", () => {
		const a = measure(1, note("start", '<tie type="start"/><notations><tied type="start"/></notations>'));
		const b = measure(2, note("stop", '<tie type="stop"/><notations><tied type="stop"/></notations>'));
		const xml = score(a + b);
		expect(() => openingExcerpt(xml, 1)).toThrow(/未閉合延音線/);
		expect(notesOf(openingExcerpt(xml, 2).xml)).toEqual(notesOf(xml));
	});
	it("does not mistake a stop in a different voice for a complete tie", () => {
		const xml = score(measure(1, note("start", '<tie type="start"/>', "1")) + measure(2, note("stop", '<tie type="stop"/>', "2")));
		expect(() => openingExcerpt(xml, 2)).toThrow(/延音線缺少/);
	});
	it("keeps a stop/start tie chain open until its actual final stop", () => {
		const xml = score(measure(1, note("start", '<tie type="start"/>')) +
			measure(2, note("middle", '<tie type="stop"/><tie type="start"/>')) +
			measure(3, note("stop", '<tie type="stop"/>')));
		expect(() => openingExcerpt(xml, 2)).toThrow(/未閉合延音線/);
		expect(notesOf(openingExcerpt(xml, 3).xml)).toEqual(notesOf(xml));
	});
	it("rejects unknown tie syntax and repeat markers outside a barline", () => {
		expect(() => openingExcerpt(score(measure(1, note("n", '<notations><tied type="continue"/></notations>'))), 1)).toThrow(/延音線語法/);
		expect(() => openingExcerpt(score(measure(1, note("n"), '<repeat direction="backward"/>')), 1)).toThrow(/barline/);
	});
	it("preserves grace notes, multiple voices and unknown notation for downstream compiler checks", () => {
		const notation = `<note id="grace"><grace/><pitch><step>D</step><octave>5</octave></pitch><voice>1</voice></note>${note("v1")}<backup><duration>4</duration></backup>${note("v2", '<notations><technical><other-technical>來源註記</other-technical></technical></notations>', "2")}`;
		const xml = score(measure(1, notation) + measure(2, note("tail")));
		const result = openingExcerpt(xml, 1);
		expect(notesOf(result.xml)).toEqual(notesOf(score(measure(1, notation))));
		expect(parse(result.xml).getElementsByTagName("backup").length).toBe(2);
	});
	it("rejects other route semantics inside the retained excerpt rather than silently erasing them", () => {
		const jump = '<direction><sound dacapo="yes"/></direction>';
		expect(() => openingExcerpt(score(measure(1, note("n"), jump)), 1)).toThrow(/跳躍路線/);
		expect(() => openingExcerpt(score(measure(1, note("n"), '<direction><direction-type><words>D.S. al Coda</words></direction-type></direction>')), 1)).toThrow(/文字跳躍/);
	});
	it("does not interpret unknown later notation outside the requested opening", () => {
		const xml = score(measure(1, note("opening")) + measure(2, note("later"), '<direction><sound dacapo="yes"/></direction>'));
		expect(openingExcerpt(xml, 1).xml).not.toContain("dacapo");
		expect(xml).toContain("dacapo");
	});
	it("handles namespaced MusicXML using local element names", () => {
		const xml = score(measures(2)).replace('<score-partwise version="4.0">', '<score-partwise version="4.0" xmlns="http://www.musicxml.org/ns/musicxml">');
		expect(parse(openingExcerpt(xml, 1).xml).getElementsByTagName("measure").length).toBe(2);
	});
});
