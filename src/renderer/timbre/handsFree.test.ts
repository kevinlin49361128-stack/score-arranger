import { describe, expect, it } from "vitest";
import { HandsFreeGate, OpenStringsGate, openStringPlan } from "./handsFree";
import { pitchHz } from "./analysis";
import type { TimbreLiveSample } from "./liveMicrophone";

const frame = (time: number, patch: Partial<TimbreLiveSample> = {}): TimbreLiveSample => ({ time, sampleRate: 48000, hz: 740, midi: 78, cents: 0, clarity: .99, rms: .17, peak: .25, rmsDbfs: -15, peakDbfs: -12, clipped: false, silent: false, recordingSeconds: 0, ...patch });
function warm(gate: HandsFreeGate, offset = 5) {
	return gate.step(offset * 1000, frame(offset));
}
describe("causal hands-free long-tone gate", () => {
	it("guides G/D/A/E open strings with three-second preparation between one-second takes", () => {
		expect(openStringPlan.map(item => item.string)).toEqual(["G", "D", "A", "E"]);
		for (const item of openStringPlan) {
			const hz = pitchHz(item.pitch), gate = new HandsFreeGate(hz, 0, 3);
			expect(gate.step(2999, frame(2.999, { hz })).view.phase).toBe("countdown");
			expect(gate.step(3000, frame(3, { hz })).action).toBe("start");
			let finish: ReturnType<HandsFreeGate["step"]> | undefined;
			for (let i = 1; i <= 15; i++) finish = gate.step(3000 + i * 1000 / 15, frame(3 + i / 15, { hz }));
			expect(finish?.action).toBe("finish");
		}
	});
	it("never records in five-second countdown, even with a stable signal", () => {
		const gate = new HandsFreeGate(740, 0);
		for (let i = 0; i < 75; i++) expect(gate.step(i * 1000 / 15, frame(i / 15)).action).toBeUndefined();
		expect(gate.step(4999).view.phase).toBe("countdown");
		expect(gate.step(5000).view.phase).toBe("waiting");
	});
	it("starts on the first valid frame and finishes after one second without a pre-roll hold", () => {
		const gate = new HandsFreeGate(740, 0), actions: string[] = [];
		const times: number[] = [];
		for (let i = 0; i <= 100; i++) {
			const action = gate.step(i * 1000 / 15, frame(i / 15)).action;
			if (action) { actions.push(action); times.push(i / 15); }
		}
		expect(actions).toEqual(["start", "finish"]);
		expect(times).toEqual([5, 6]);
		expect(gate.step(999999).view.phase).toBe("processing");
	});
	it.each([
		["silence", { hz: null, rmsDbfs: null, silent: true }],
		["quiet", { rmsDbfs: -65 }],
		["noise", { clarity: .6 }],
		["semitone", { hz: 740 * 2 ** (1 / 12) }],
		["octave", { hz: 370 }],
		["clipping", { peak: 1, clipped: true }],
		["near clipping", { peak: .99 }],
		["invalid pitch", { hz: NaN }],
		["invalid confidence", { clarity: NaN }],
	] as const)("does not record %s, discards interrupted take, then can retry", (_name, patch) => {
		const gate = new HandsFreeGate(740, 0);
		for (let i = 0; i < 30; i++) expect(gate.step(5000 + i * 1000 / 15, frame(5 + i / 15, patch)).action).not.toBe("finish");
		gate.step(8000, frame(8));
		warm(gate, 8.067);
		expect(gate.step(9200, frame(9.2, patch)).action).toBe("discard");
		expect(gate.step(9267, frame(9.267, patch)).action).toBeUndefined();
		gate.step(10000, frame(10));
		expect(gate.step(10067, frame(10.067)).action).toBe("start");
	});
	it("rejects glissando inside the target tolerance and large level swings", () => {
		for (const kind of ["pitch", "level"]) {
			const gate = new HandsFreeGate(740, 0);
			for (let i = 0; i < 60; i++) {
				const patch = kind === "pitch" ? { hz: 740 * 2 ** ((i % 2 ? 50 : -50) / 1200) } : { rmsDbfs: i % 2 ? -15 : -25 };
				expect(gate.step(5000 + i * 1000 / 15, frame(5 + i / 15, patch)).action).not.toBe("finish");
			}
		}
	});
	it("permits moderate vibrato without mistaking it for a new note", () => {
		const gate = new HandsFreeGate(740, 0), actions: string[] = [];
		for (let i = 0; i < 80; i++) {
			const time = 5 + i / 15;
			const result = gate.step(time * 1000, frame(time, { hz: 740 * 2 ** (25 * Math.sin(i) / 1200) }));
			if (result.action) actions.push(result.action);
		}
		expect(actions).toEqual(["start", "finish"]);
	});
	it("gaps and backwards sample clocks cannot finish a recording", () => {
		for (const time of [8, 2]) {
			const gate = new HandsFreeGate(740, 0); warm(gate);
			expect(gate.step(8000, frame(time)).action).toBe("discard");
		}
	});
	it("repeated frames cannot build coverage or recording duration", () => {
		const gate = new HandsFreeGate(740, 0);
		expect(gate.step(5000, frame(5)).action).toBe("start");
		for (let i = 1; i < 100; i++) expect(gate.step(5000 + i * 20, frame(5)).action).toBeUndefined();
	});
	it("times out even without frames or while recording; timeout is emitted once", () => {
		for (const recording of [false, true]) {
			const gate = new HandsFreeGate(740, 0);
			if (recording) warm(gate);
			expect(gate.step(65000).action).toBe("timeout");
			expect(gate.step(66000).action).toBeUndefined();
		}
	});
	it("rejects unsupported target pitches", () => {
		for (const hz of [0, NaN, Infinity, 49, 3001]) expect(() => new HandsFreeGate(hz, 0)).toThrow();
	});
});

describe("unordered open-string collection", () => {
 const permutations = (items: string[]): string[][] => items.length ? items.flatMap((item, i) => permutations(items.filter((_, j) => i !== j)).map(rest => [item, ...rest])) : [[]];
 it("accepts all 24 orders, completes each in one second and ignores completed strings", () => {
  for (const order of permutations(["G", "D", "A", "E"])) {
   const completed: string[] = [];
   for (const name of order) {
    const gate = new OpenStringsGate(0, 0, completed);
    for (const previous of completed) {
     const hz = pitchHz(openStringPlan.find(item => item.string === previous)!.pitch);
     expect(gate.step(0, frame(0, { hz })).action).toBeUndefined();
     expect(gate.currentItem).toBeNull();
    }
    const hz = pitchHz(openStringPlan.find(item => item.string === name)!.pitch);
    expect(gate.step(0, frame(0, { hz })).action).toBe("start");
    expect(gate.currentItem?.string).toBe(name);
    for (let i = 1; i <= 15; i++) {
     const result = gate.step(i * 1000 / 15, frame(i / 15, { hz }));
     expect(result.action).toBe(i === 15 ? "finish" : undefined);
    }
    expect(gate.step(1100, frame(1.1, { hz })).action).toBeUndefined();
    completed.push(name);
   }
  }
 });
 it("unlocks after an interrupted tone and can retry a different string", () => {
  const gate = new OpenStringsGate(0, 0);
  expect(gate.step(0, frame(0, { hz: 440 })).action).toBe("start");
  expect(gate.step(100, frame(.1, { hz: 800 })).action).toBe("discard");
  expect(gate.currentItem).toBeNull();
  expect(gate.step(200, frame(.2, { hz: 293.664768 })).action).toBe("start");
  expect(gate.currentItem?.string).toBe("D");
 });
 it("does not lock on invalid/low confidence/out-of-range frames and preserves countdown/timeout", () => {
  const gate = new OpenStringsGate(0);
  expect(gate.step(4999, frame(4.999, { hz: 440 })).action).toBeUndefined();
  for (const patch of [{hz:800}, {hz:880}, {hz:NaN}, {hz:440, clarity:.4}, {hz:440, silent:true}, {hz:440, clipped:true}, {hz:440, peak:NaN}, {hz:440, rmsDbfs:-70}, {hz:440, clarity:NaN}, {hz:440, time:NaN}]) {
   expect(gate.step(5000, frame(5, patch)).action).toBeUndefined();
   expect(gate.currentItem).toBeNull();
  }
  expect(gate.step(65000).action).toBe("timeout");
  expect(gate.step(66000, frame(66, {hz:440})).action).toBeUndefined();
 });
});
