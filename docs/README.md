# docs 索引

規格與決策為長期文件；帶日期的資料夾是一次性的評估／驗證紀錄（內含 log 與截圖，只增不改）。

## 規格（現行）
- [architecture.md](architecture.md) 整體設計 · [ir-spec.md](ir-spec.md) IR · [harmony-analysis-spec.md](harmony-analysis-spec.md) · [phrase-detection-spec.md](phrase-detection-spec.md) · [player-layout-spec.md](player-layout-spec.md) · [i18n-spec.md](i18n-spec.md) · [mcp-setup.md](mcp-setup.md)

## 決策文件（自包含 HTML，可勾選）
`*decision*.html`、`*_decisions.html`、`*-direction.html`、`decision-*.html`、`decisions/`；方向性取捨先看 `decision-next-phase.html`。規劃草稿在 [planning/](planning/)。

## OMR
- 引擎與策略：[omr-engines.md](omr-engines.md) · [omr-multi-engine-decision-20260928.md](omr-multi-engine-decision-20260928.md) · [pdf-omr-assessment-20260928.md](pdf-omr-assessment-20260928.md)
- 驗證紀錄：[omr-update-20260928/](omr-update-20260928/)（Audiveris 5.11）· [omr-workspace-20260928/](omr-workspace-20260928/)（共用工作區、SMT）
- 評估：[technology-20261022/](technology-20261022/) 內含 PDF→MIDI、CP-SAT 樂句求解、Transkun、**合成 OMR 評估結果**；人工核對集仍待真實樂譜

## 音訊／音色／跟譜
- [timbre/](timbre/) · [workbench/](workbench/) · [poc-ddsp-findings.md](poc-ddsp-findings.md)
- 2026-10-23（Codex）：[real-classical-20261023/](real-classical-20261023/) 真實古典素材測試 → [real-classical-fixes-20261023/](real-classical-fixes-20261023/) 修正與前後比較 → [matchmaker-probe-20261023/](matchmaker-probe-20261023/) 隔離安裝與因果重播（結論：僅作 shadow follower 候選）→ [accompaniment-architecture-20261023/](accompaniment-architecture-20261023/) 小提琴＋中提琴自動伴奏架構（只有設計，未實作）

## 其他
[gui-review-20260928/](gui-review-20260928/) · [product-market-analysis.md](product-market-analysis.md) · [import-expansion-plan.md](import-expansion-plan.md)

## 資料與實驗（專案根目錄）
- `data/classical-midi-20261023/` 40 個古典 MIDI，多為 CC BY-SA 3.0，逐檔署名；尚未接入曲庫
- `experiments/matchmaker-20261023/` 隔離的 Python 3.12 環境與 adapter（venv 等已 ignore，約 1 GB）
- `test-data/` 真實錄音（已 ignore，不進版控）· `evaluation/` 評估資料與 `omr-synth/`
