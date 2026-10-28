import { useState } from "react";
import { usePlaybackPrefs, setTuningHz } from "../stores/playbackPrefsStore";
export function TuningControl() {
 const { tuningHz } = usePlaybackPrefs(); const [error, setError] = useState("");
 return <div><label>標準音 A4 <select aria-label="全域標準音 A4" value={tuningHz} onChange={e => setError(setTuningHz(Number(e.target.value)) ? "" : "請先停止播放、收音或分析，再切換標準音。")}>{[415,440,442,...([415,440,442].includes(tuningHz)?[]:[tuningHz])].map(hz=><option key={hz} value={hz}>{hz} Hz</option>)}</select></label><small> 調音、跟奏及內部伴奏共用；原始錄音與 MIDI 音符不移調。匯出 MIDI 不含標準音調律，外部音源請另設 A4。</small>{error&&<span role="alert">{error}</span>}</div>;
}
