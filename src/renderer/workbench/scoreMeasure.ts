/** Match the engine's MusicXML measure numbers, including pickups and slices. */
interface GraphicalMeasureNumber {
  MeasureNumber?: number;
  parentSourceMeasure?: { MeasureNumberXML?: number };
}
export function scoreMeasureNumber(measure: GraphicalMeasureNumber, fallback: number): number {
  const xml = measure.parentSourceMeasure?.MeasureNumberXML;
  if (typeof xml === 'number' && Number.isFinite(xml)) return xml;
  return typeof measure.MeasureNumber === 'number' && Number.isFinite(measure.MeasureNumber) ? measure.MeasureNumber : fallback;
}
export function scoreMeasureIndex(measures: GraphicalMeasureNumber[][], number: number): number {
  return measures.findIndex((row,index)=>row.some(measure=>scoreMeasureNumber(measure,index+1)===number));
}
