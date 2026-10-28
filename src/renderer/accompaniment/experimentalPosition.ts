import type { SessionSnapshot } from "./session";
export interface ExperimentalPosition { source:"file"|"mic"; snapshot:SessionSnapshot|null; busy:boolean }
/** Only an active producer may claim the stand. Idle sibling effects cannot erase it.
 * Retain the last estimate after stopping, but never extrapolate it or keep its cursor lit.
 */
export function experimentalPosition(old:ExperimentalPosition|null,source:ExperimentalPosition["source"],snapshot:SessionSnapshot|null,busy:boolean):ExperimentalPosition|null {
 if(!busy&&old?.source!==source)return old;
 return {source,snapshot,busy};
}

export function experimentalCursorVisible(value:ExperimentalPosition|null):boolean {
 return !!value?.busy && value.snapshot?.status === "tracking" && Number.isFinite(value.snapshot.quarter) && value.snapshot.confidence>=.75;
}
