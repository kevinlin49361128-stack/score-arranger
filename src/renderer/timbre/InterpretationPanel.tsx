import { interpret, balance, features } from "./interpretation";
import type { Measurement } from "./storage";
import type { ComparisonMode } from "./comparison";
export function InterpretationPanel({a,b,records,mode}:{a?:Measurement;b?:Measurement;records:Measurement[];mode:ComparisonMode}){
 const report=interpret(a,b,records,mode),rows=balance(records,a?.reference?b:a);
 function exportReport(){const data={...report,balance:rows,references:[a,b].filter(r=>r?.reference).map(r=>({id:r!.id,...r!.reference})),created:new Date().toISOString()};const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:"application/json"}));const link=document.createElement("a");link.href=url;link.download="timbre-interpretation.json";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
 return <section className="tone-interpretation" aria-label="音色解讀"><h2>音色解讀 · 有依據的觀察</h2>
  {report.labels.map(text=><p key={text}>{text}</p>)}
  <details><summary>數據依據與限制</summary><table><thead><tr><th>錄音</th><th>重心 Hz</th><th>低次泛音 1–3</th><th>前三強泛音占比</th></tr></thead><tbody>{[a,b].map((r,i)=>{const f=r&&features(r);return <tr key={i}><th>{i?"B":"A"}</th><td>{f?f.centroid.toFixed(0):"無有效數據"}</td><td>{f?`${f.low.toFixed(1)}%`:"—"}</td><td>{f?`${f.concentration.toFixed(1)}%`:"—"}</td></tr>;})}</tbody></table><p>泛音比例以「前 12 泛音總能量」為分母。集中度不代表非泛音噪音較少；本版不估計粗糙度或投射力。</p>{report.evidence&&<p>有效重測 A {report.evidence.countA} 次／B {report.evidence.countB} 次；文字差值採各組中位數，上表為目前選取的單次。</p>}{report.caveats.map(text=><p className="tone-caption" key={text}>{text}</p>)}{[a,b].filter(r=>r?.reference).map(r=><p key={r!.id}>參考來源：{r!.reference!.source}；授權：{r!.reference!.license}；署名：{r!.reference!.attribution}</p>)}</details>
  <details><summary>同批弦間電平概覽</summary><p>同琴、同批次與條件的各「弦別＋音高」分開統計。不同空弦音高不能直接判定音色失衡；請先保持相同麥克風位置與增益，再核對相鄰弦同音高。</p>{rows.length?<table><thead><tr><th>弦／音高</th><th>有效次數</th><th>RMS 中位數 dBFS</th><th>範圍 dBFS</th></tr></thead><tbody>{rows.map(r=><tr key={r.label}><td>{r.label}</td><td>{r.count}</td><td>{r.median.toFixed(1)}</td><td>{r.min.toFixed(1)}–{r.max.toFixed(1)}</td></tr>)}</tbody></table>:<p>請先選擇自己的有效測量；外部參考不參與四弦平衡統計。</p>}<p>{new Set(rows.map(r=>r.string).filter(s=>["G","D","A","E"].includes(s))).size<4?"資料尚未涵蓋四條弦；不判定四弦平衡。":"這是錄音電平概覽，不是四弦音色平衡評分。"} 每條件建議至少三次；每次約一秒、使用相同批次名稱。</p></details>
  <button disabled={!a||!b} onClick={exportReport}>匯出本次解讀 JSON</button>
 </section>;
}
