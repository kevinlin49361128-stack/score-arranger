import { safeTuning } from "../utils/tuning";
import type { CompiledAccompaniment } from "./score";

/** Synthetic source for checking the workflow, never evidence of real violin accuracy. */
export function renderDemo(score: CompiledAccompaniment, bpm: number, start: number, rate: number, a4 = 440): AudioBuffer {
	if (!Number.isFinite(bpm) || bpm < 30 || bpm > 240 ||
		!Number.isFinite(score.duration) || score.duration <= 0 ||
		!Number.isFinite(start) || start < 0 || start >= score.duration ||
		!Number.isInteger(rate) || rate < 8000 || rate > 192000)
		throw Error("合成示範的速度、起點或取樣率無效。");
	const duration = (score.duration - start) * 60 / bpm;
	if (duration > 180) throw Error("合成示範限三分鐘，請縮短樂譜。");
	const buffer = new AudioBuffer({ length: Math.ceil((duration + 0.1) * rate), numberOfChannels: 1, sampleRate: rate });
	const data = buffer.getChannelData(0);
	for (const note of score.solo) {
		const end = Math.min(score.duration, note.quarter + note.duration);
		if (end <= start || note.pitches.length !== 1) continue;
		// Manual seeking deliberately reattacks the surviving portion, matching
		// the accompaniment scheduler and the follower's known-start contract.
		const beginning = Math.max(note.quarter, start);
		const on = Math.round((beginning - start) * 60 / bpm * rate);
		const length = Math.round((end - beginning) * 60 / bpm * rate);
		const frequency = safeTuning(a4) * 2 ** ((note.pitches[0] - 69) / 12);
		for (let i = 0; i < length && on + i < data.length; i++) {
			const envelope = Math.min(1, i / (rate * 0.006), (length - i) / (rate * 0.016));
			data[on + i] += 0.15 * envelope * (Math.sin(2 * Math.PI * frequency * i / rate) + 0.25 * Math.sin(4 * Math.PI * frequency * i / rate));
		}
	}
	return buffer;
}

/** Original short engineering exercise, authored for this project (not Mozart K423).
 * Both parts enter at q0 after the app's user-selected count-in.
 */
export const DEMO_MUSIC_XML = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">
  <work><work-title>伴奏入門練習（原創測試短曲）</work-title></work>
  <part-list>
    <score-part id="Violin"><part-name>小提琴</part-name><score-instrument id="Vln"><instrument-name>Violin</instrument-name></score-instrument></score-part>
    <score-part id="Viola"><part-name>中提琴</part-name><score-instrument id="Vla"><instrument-name>Viola</instrument-name></score-instrument></score-part>
  </part-list>
  <part id="Violin">
    <measure number="1"><attributes><divisions>2</divisions><key><fifths>1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
      <direction><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>90</per-minute></metronome></direction-type><sound tempo="90"/></direction>
      <direction><direction-type><dynamics><mf/></dynamics></direction-type></direction>
      <note id="v1"><pitch><step>D</step><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="v2"><pitch><step>E</step><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="v3"><pitch><step>F</step><alter>1</alter><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="v4"><pitch><step>A</step><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
    </measure>
    <measure number="2">
      <note id="v5"><pitch><step>G</step><octave>5</octave></pitch><duration>4</duration><type>half</type></note>
      <note id="v6"><pitch><step>E</step><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="v7"><pitch><step>D</step><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
    </measure>
    <measure number="3">
      <note id="v8"><pitch><step>F</step><alter>1</alter><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="v9"><pitch><step>G</step><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="v10"><pitch><step>A</step><octave>5</octave></pitch><duration>4</duration><type>half</type></note>
    </measure>
    <measure number="4">
      <note id="v11"><pitch><step>E</step><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="v12"><pitch><step>F</step><alter>1</alter><octave>5</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="v13"><pitch><step>D</step><octave>5</octave></pitch><duration>4</duration><type>half</type></note>
    </measure>
  </part>
  <part id="Viola">
    <measure number="1"><attributes><divisions>2</divisions><key><fifths>1</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>C</sign><line>3</line></clef></attributes>
      <direction><direction-type><dynamics><mp/></dynamics></direction-type></direction>
      <note id="a1"><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="a2"><pitch><step>A</step><octave>3</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="a3"><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="a4"><pitch><step>A</step><octave>3</octave></pitch><duration>2</duration><type>quarter</type></note>
    </measure>
    <measure number="2">
      <note id="a5"><pitch><step>C</step><octave>4</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="a6"><pitch><step>G</step><octave>3</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="a7"><pitch><step>A</step><octave>3</octave></pitch><duration>4</duration><type>half</type></note>
    </measure>
    <measure number="3">
      <note id="a8"><pitch><step>D</step><octave>4</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="a9"><pitch><step>E</step><octave>4</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="a10"><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><type>half</type></note>
    </measure>
    <measure number="4">
      <note id="a11"><pitch><step>A</step><octave>3</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="a12"><pitch><step>A</step><octave>3</octave></pitch><duration>2</duration><type>quarter</type></note>
      <note id="a13"><pitch><step>D</step><octave>4</octave></pitch><duration>4</duration><type>half</type></note>
    </measure>
  </part>
</score-partwise>`;
