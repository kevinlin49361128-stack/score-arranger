# docs 索引

規格與決策為長期文件；帶日期的資料夾是一次性的評估／驗證紀錄（內含 log 與截圖，只增不改）。

## 規格（現行）
- [architecture.md](architecture.md) 整體設計 · [ir-spec.md](ir-spec.md) IR · [harmony-analysis-spec.md](harmony-analysis-spec.md) · [phrase-detection-spec.md](phrase-detection-spec.md) · [player-layout-spec.md](player-layout-spec.md) · [i18n-spec.md](i18n-spec.md) · [mcp-setup.md](mcp-setup.md)
- [accompaniment-spec.md](accompaniment-spec.md) 自動伴奏實作規格 · [accompaniment-acceptance.json](accompaniment-acceptance.json) 15 案驗收規則；既有實測與未測項目分開記錄。
- [accompaniment-shadow-20261023/](accompaniment-shadow-20261023/) 無聲原型實作與測試：compiler、非同步 pipe、控制狀態及 shadow 排程可執行；真錄音可靠性與 deadline 尚未通過，未接產品／實體收音。
- [accompaniment-app-20261023/](accompaniment-app-20261023/) 已接入主程式的排練工作區、獨立音訊排程與歷史；固定速度／合成示範可測，真錄音跟奏仍為試驗，未驗證實體收音或 K423。
- [accompaniment-k423-20261023/](accompaniment-k423-20261023/) K423 前三小節固定速度排練、標準一二房與明確短段直奏；保留裝飾音資訊，主音練習不展開發聲。真琴跟奏仍未驗證。

## 決策文件（自包含 HTML，可勾選）
`*decision*.html`、`*_decisions.html`、`*-direction.html`、`decision-*.html`、`decisions/`；方向性取捨先看 `decision-next-phase.html`。規劃草稿在 [planning/](planning/)。

## OMR
- 引擎與策略：[omr-engines.md](omr-engines.md) · [omr-multi-engine-decision-20260928.md](omr-multi-engine-decision-20260928.md) · [pdf-omr-assessment-20260928.md](pdf-omr-assessment-20260928.md)
- 驗證紀錄：[omr-update-20260928/](omr-update-20260928/)（Audiveris 5.11）· [omr-workspace-20260928/](omr-workspace-20260928/)（共用工作區、SMT）
- 評估：[technology-20261022/](technology-20261022/) 內含 PDF→MIDI、CP-SAT 樂句求解、Transkun、**合成 OMR 評估結果**；人工核對集仍待真實樂譜

## 音訊／音色／跟譜
- [timbre-interpretation-20261023/](timbre-interpretation-20261023/) 音色解讀、重測條件與數據依據、CC0 離線參考／本機參考；名琴音檔未取得的缺口分開列出。
- [timbre-tuner-20261023/](timbre-tuner-20261023/) 音色工作區調音器：空弦辨識、偏高／偏低與調整方向、cents 量表。
- [timbre-unordered-20261023/](timbre-unordered-20261023/) 現行四弦空弦自動辨識：任意順序、每弦約一秒、略過已完成弦，取代固定換弦順序與倒數。
- [timbre-four-strings-20261023/](timbre-four-strings-20261023/) 現行一秒擷取與四弦自動巡測：G→D→A→E、批次保存、取消與原始錄音驗證；取代前版四秒運弓需求。
- [timbre-handsfree-20261023/](timbre-handsfree-20261023/) 免手長音測量：一次啟動、倒數、品質判斷、自動錄製／重試／停止與人工確認保存。
- [timbre/](timbre/) · [workbench/](workbench/) · [poc-ddsp-findings.md](poc-ddsp-findings.md)
- [timbre-microphone-20261023/](timbre-microphone-20261023/) 音色分析的即時麥克風監看、獨立逐弦錄音與本機保存；區分合成音訊驗證與尚未進行的實體收音。
- 2026-10-23（Codex）：[real-classical-20261023/](real-classical-20261023/) 真實古典素材測試 → [real-classical-fixes-20261023/](real-classical-fixes-20261023/) 修正與前後比較 → [matchmaker-probe-20261023/](matchmaker-probe-20261023/) 隔離安裝與因果重播（結論：僅作 shadow follower 候選）→ [accompaniment-architecture-20261023/](accompaniment-architecture-20261023/) 小提琴＋中提琴自動伴奏架構（只有設計，未實作）

## 其他
[gui-review-20260928/](gui-review-20260928/) · [product-market-analysis.md](product-market-analysis.md) · [import-expansion-plan.md](import-expansion-plan.md)

## 資料與實驗（專案根目錄）
- `data/classical-midi-20261023/` 40 個古典 MIDI，多為 CC BY-SA 3.0，逐檔署名；尚未接入曲庫
- `experiments/matchmaker-20261023/` 隔離的 Python 3.12 環境與 adapter（venv 等已 ignore，約 1 GB）
- `experiments/accompaniment-shadow-20261023/` 沿用上述環境的無聲伴奏原型；README 含啟動與完整測試命令
- `test-data/` 真實錄音（已 ignore，不進版控）· `evaluation/` 評估資料與 `omr-synth/`

- [排練功能擴充與1–6驗收矩陣（2026-10-25）](rehearsal-expansion-20261025/README.md)：分段、速度圖、錄音版本與真錄音跟奏尚未通過的限制。

- [排練續作：視覺校對、譜面註記與靜音重入驗證](rehearsal-followup-20261025/README.md)：400項前端測試、22項UI案例；真錄音跟隨仍未完成驗收。
