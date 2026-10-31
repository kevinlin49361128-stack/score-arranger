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

/** User-visible status must distinguish active uncertainty from stopped input. */
export function experimentalStatus(value:ExperimentalPosition):string {
 if(!value.busy)return value.snapshot?.status==='ended'?'已完成（保留最後估測）':'已停止（保留最後估測）';
 if(!value.snapshot)return '準備輸入';
 if(experimentalCursorVisible(value))return '估測定位中';
 return '定位未確認，游標已隱藏';
}
export function experimentalRecoveryHint(value:ExperimentalPosition):string {
 if(!value.busy)return '選「設定起點並重試」，在實驗面板選開始音後再按開始。';
 if(!value.snapshot)return '正在準備輸入；可按停止取消。';
 return experimentalCursorVisible(value)?'游標顯示估測位置，不代表每個音已辨識正確。':'可等待後續音，或先停止，再設定起點重試；不確定時不顯示移動游標。';
}
