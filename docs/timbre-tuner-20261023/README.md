# 音色工作區調音器（2026-10-23）

MBP 開發版音色分析的「麥克風即時監看」已加入調音器。按「啟用麥克風」可只監看而不錄音，調好後再開始四弦巡測。A4=440 Hz，自動找最近的 G3/D4/A4/E5 空弦，或手動選弦／使用測量標記。±5 cents 顯示已對準，偏低顯示 ↑ 調高音高，偏高顯示 ↓ 調低音高；箭頭不是旋鈕轉向。顯示數值和音高差量表，超過量表 ±50 cents 的數值仍完整顯示。

靜音、低信心、削波、無效基頻或距目標超過 150 cents 時不給調整方向。自動模式限空弦；不是根據音高辨識實際物理弦，也不能取代雙音／泛音的人工核對。不自動調整錄音、琴弦或音訊。調音器目標選擇獨立於錄音標記與四弦收集流程。

修改：`src/renderer/timbre/tuner.ts`、`tuner.test.ts`、`LiveMicrophonePanel.tsx`、`timbre.css`；測試 runner `scripts/timbre-mic-qa/tuner.cjs`、`tuner-checks.js`。

驗證：typecheck、模組 lint、37 檔 376/376 單元測試、build 通過。既有 Verovio externalized、MIDI 混合匯入與大型 chunk 警告保留。

隔離 WebAudio 合成 UI 測試 `runs/2026-10-23T15-07-02.335Z/results.json` 4/4：A4 −25/0/+25 cents 對應調高／已對準／調低，靜音清除方向。真 worklet 音高偵測；未開實體 mic，權限請求 0、全部 context 釋放，無歷史新增。首輪 `15-06-38.098Z` 失敗因 runner 在合成 stream 完成建立前改頻率，被初始 440 Hz 覆蓋；修正測試先等待可用串流，產品未因該失敗調參。

MBP 主視窗已確認新調音器可見且麥克風關閉，使用者已有兩筆 A/E 測量保留；未改動或分析其錄音。真琴調音提示尚待使用者實測。開發服務沿用現有 `npm run dev`，未重包安裝版、未部署或新增依賴。
