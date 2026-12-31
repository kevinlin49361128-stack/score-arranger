/**
 * OpenSheetMusicDisplay adapter: draws a score as one horizontal line and reads its geometry.
 * Typed by shape, so it compiles against whichever OSMD version the app has.
 * Everything OSMD-specific is in this file. Another renderer only has to produce a ScoreGeometry.
 */
import type { NotatedBar } from './alignBars';
import { ScoreMap, type MeasureGeometry, type ScoreGeometry } from './scoreMap';

interface FractionLike { RealValue: number }
interface BoxLike { AbsolutePosition: { x: number; y: number }; Size: { width: number; height: number } }
interface SourceNoteLike {
  isRest(): boolean;
  Length: FractionLike;
  IsGraceNote?: boolean;
  NoteTie?: { StartNote?: unknown };
}
interface NoteLike { sourceNote?: SourceNoteLike }
interface StaffEntryLike {
  relInMeasureTimestamp?: FractionLike;
  PositionAndShape: BoxLike;
  graphicalVoiceEntries: ReadonlyArray<{ notes: ReadonlyArray<NoteLike> }>;
}
interface GraphicalMeasureLike {
  beginInstructionsWidth: number;
  staffEntries: ReadonlyArray<StaffEntryLike>;
  PositionAndShape: BoxLike;
  parentSourceMeasure: { Duration: FractionLike };
}
export interface OsmdLike {
  zoom?: number;
  Zoom?: number;
  GraphicSheet: { MeasureList: ReadonlyArray<ReadonlyArray<GraphicalMeasureLike | undefined>> };
  Sheet: {
    Instruments: ReadonlyArray<{ Name: string; Staves: ReadonlyArray<unknown> }>;
  };
  EngravingRules?: {
    SheetMaximumWidth?: number;
    RenderMultipleRestMeasures?: boolean;
  };
  render(): void;
}

/** Pass these to the OSMD constructor (or setOptions) for the instance that draws the strip. */
export const stripOptions = {
  backend: 'svg',
  autoResize: false,
  renderSingleHorizontalStaffline: true,
  drawTitle: false,
  drawSubtitle: false,
  drawComposer: false,
  drawLyricist: false,
  drawCredits: false,
  drawPartNames: false,
  drawPartAbbreviations: false,
  disableCursor: true,
  // Merged rest bars would leave bars without a place on the line.
  autoGenerateMultipleRestMeasuresFromRestMeasures: false,
} as const;

/** OSMD lays out in units of 10 px, times the zoom. */
const UNIT = 10;
const pxPerUnit = (osmd: OsmdLike) => UNIT * (osmd.zoom ?? osmd.Zoom ?? 1);

export interface DrawnMeasure extends MeasureGeometry, NotatedBar {}
export interface DrawnGeometry extends ScoreGeometry { measures: ReadonlyArray<DrawnMeasure> }

/**
 * Read after render(). Positions are pixels from the left edge of the SVG that OSMD drew.
 * `order` is the played order of the bars. Leave it out while playback goes straight through:
 * the engine's playback MIDI does not expand repeats.
 */
export function readGeometry(osmd: OsmdLike, order?: ReadonlyArray<number>): DrawnGeometry {
  const px = pxPerUnit(osmd);
  const measures = osmd.GraphicSheet.MeasureList.map((staves, index): DrawnMeasure => {
    const shown = staves.filter((m): m is GraphicalMeasureLike => !!m);
    const first = shown[0];
    if (!first) throw new Error(`readGeometry: measure ${index} was not laid out (hidden or outside the drawn range)`);
    const box = first.PositionAndShape;
    const length = first.parentSourceMeasure.Duration.RealValue * 4;
    const begin = Math.max(...shown.map(m => m.beginInstructionsWidth || 0));

    const onsets = new Map<number, number>();
    const struck = new Set<number>();
    const rests = new Set<number>();
    let soundingEnd = 0;
    for (const measure of shown) {
      for (const entry of measure.staffEntries) {
        const at = (entry.relInMeasureTimestamp?.RealValue ?? 0) * 4;
        const notes = entry.graphicalVoiceEntries.flatMap(v => [...v.notes]);
        for (const { sourceNote } of notes) {
          if (!sourceNote || sourceNote.IsGraceNote) continue;
          if (sourceNote.isRest()) { rests.add(round(at)); continue; }
          soundingEnd = Math.max(soundingEnd, at + sourceNote.Length.RealValue * 4);
          const tie = sourceNote.NoteTie;
          if (!tie || tie.StartNote === sourceNote) struck.add(round(at));
        }
        // A whole-bar rest is engraved in the middle of the bar but starts on beat 0.
        if (notes.length === 0 || notes.every(n => isWholeBarRest(n, length))) continue;
        const x = (entry.PositionAndShape.AbsolutePosition.x - NOTEHEAD_LEFT) * px;
        const key = round(at);
        onsets.set(key, Math.min(onsets.get(key) ?? Infinity, x));
      }
    }
    return {
      length,
      struck: [...struck],
      possibleLengths: soundingEnd > 0 ? [...rests].filter(at => at >= soundingEnd - 1e-6 && at < length - 1e-6) : [],
      xStart: (box.AbsolutePosition.x + begin) * px,
      xEnd: (box.AbsolutePosition.x + box.Size.width) * px,
      onsets: [...onsets].map(([at, x]) => ({ at, x })).sort((a, b) => a.at - b.at),
    };
  });
  measures.forEach((m, i) => {
    if (i && m.xEnd <= measures[i - 1]!.xEnd)
      throw new Error(`readGeometry: bar ${i + 1} is on a new line. Draw with stripOptions, and through drawStrip for long scores`);
  });
  return { measures, order };
}

/** Staff entries are positioned near the notehead's centre. This many units left of it, the notehead begins. */
const NOTEHEAD_LEFT = 0.6;
const round = (value: number) => Math.round(value * 1e4) / 1e4;

function isWholeBarRest(note: NoteLike, barLength: number): boolean {
  const source = note.sourceNote;
  return !!source?.isRest() && source.Length.RealValue * 4 >= barLength - 1e-6;
}

/** One label per instrument, centred on its staves. y is in surface pixels. */
export function readStaffLabels(osmd: OsmdLike, rename: (name: string) => string = n => n): Array<{ text: string; y: number }> {
  const px = pxPerUnit(osmd);
  const firstBar = osmd.GraphicSheet.MeasureList[0] ?? [];
  let staff = 0;
  return osmd.Sheet.Instruments.flatMap(instrument => {
    const rows = firstBar.slice(staff, staff + instrument.Staves.length).filter((m): m is GraphicalMeasureLike => !!m);
    staff += instrument.Staves.length;
    const top = rows[0]?.PositionAndShape.AbsolutePosition.y;
    const bottom = rows[rows.length - 1]?.PositionAndShape.AbsolutePosition.y;
    return top === undefined || bottom === undefined ? [] : [{ text: rename(instrument.Name), y: ((top + bottom) / 2 + 2) * px }];
  });
}

export interface DrawnStrip { map: ScoreMap; geometry: DrawnGeometry; staffLabels: Array<{ text: string; y: number }> }

/** Render an already loaded OSMD instance and return everything PlayedScoreStrip needs. */
export function drawStrip(
  osmd: OsmdLike,
  options: { zoom?: number; order?: ReadonlyArray<number>; labels?: (name: string) => string } = {},
): DrawnStrip {
  if (options.zoom) {
    if ('zoom' in osmd) osmd.zoom = options.zoom;
    osmd.Zoom = options.zoom;
  }
  // OSMD starts a second line at 32,767 px, the limit of a canvas. SVG has no such limit.
  if (osmd.EngravingRules) Object.assign(osmd.EngravingRules, {
    SheetMaximumWidth: 10_000_000,
    RenderMultipleRestMeasures: false,
  });
  osmd.render();
  const geometry = readGeometry(osmd, options.order);
  return { geometry, map: new ScoreMap(geometry), staffLabels: readStaffLabels(osmd, options.labels) };
}
