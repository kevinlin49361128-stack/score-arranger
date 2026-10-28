import type { CompiledAccompaniment } from "./score";
type Measure = NonNullable<CompiledAccompaniment["measures"]>[number];
/** Map performance order to the actual XML measure index, including repeat visits. */
export function rehearsalPosition(measures: Measure[] | undefined, quarter: number, ended=false): Measure | undefined {
 if(!Number.isFinite(quarter))return undefined;
 const position=ended && quarter>0 ? quarter-1e-7 : quarter;
 return measures?.find(m=>m.quarter<=position && position<m.quarter+m.duration);
}
