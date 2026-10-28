# 任意順序四弦自動辨識（2026-10-23）

MBP `/Users/kevinlin/樂譜改編` 開發版。延續一秒測量，取代固定 G→D→A→E 順序及換弦三秒倒數；舊報告保留為歷史。

## 操作

`npm run dev`（已有服務與視窗時直接使用）。音色分析 → 錄製逐弦測量 → 開始四弦自動巡測。倒數五秒拿好琴後，任意選一條空弦拉約一秒。完成後自行換另一條，無須按鍵、無固定換弦倒數；畫面顯示已完成數、正在錄的弦及尚缺的弦。持續拉已完成的弦會略過。四條收齊關閉麥克風，再一次確認保存。

自動辨識是在「使用者拉空弦、A4=440」前提下，依基頻匹配 G3/D4/A4/E5（容許約 ±65 cents）；不是辨識實際發聲的物理弦。按音若恰好等於另一條空弦，僅依音高無法區分。雙音、泛音或基頻誤估也可能誤判；按音比較請選既有單弦指定方式。四條不同音高不能直接拿頻譜比較品質高低。

錄製時使用原有一秒品質檢查；中斷或音高改變則捨棄未完成片段，下一次可改拉任一未完成空弦。已完成片段不受重試影響。取消、六十秒等待逾時或錄後複核失敗會關閉收音，保留本批已完成草稿；歷史仍需按保存才寫入。原始檔不正規化，自動分析使用其中 0.8 秒有效區段。

## 實作與測試

- `src/renderer/timbre/handsFree.ts`：新增 `OpenStringsGate`，包住既有一秒 gate；任意弦選取、已完成排除、中斷解鎖、整次等待期限。
- `handsFree.test.ts`：24 種順序全部測試，每一種都驗證四弦標記與一秒完成、已完成弦略過；中斷後換別弦、低信心／無效幀／非空弦／倍頻／倒數／逾時。
- `TimbreWorkspace.tsx`：根據當次辨識更新保存弦別與基頻；下一次等待使用已完成集合，畫面不指定換弦順序。
- `scripts/timbre-mic-qa/unordered*.{cjs,js}`：獨立合成 UI 測試。README 與 docs 索引更新。

Typecheck、音色模組 lint 通過；前端 **36 檔 373/373** 測試通過。未變動 Python 引擎。

`runs/2026-10-23T14-42-15.159Z/results.json`：UI **5/5 通過**。實際經 WebAudio→MediaRecorder→解碼→worker→IndexedDB，測試 E→G→A→D，首弦完成後繼續播放 E 1.3 秒確認不重錄。四筆標記正確、4/4 原始與保存 blob SHA-256 相同、歷史重載一致。案例包括初始五秒準備、刻意重複 E 與保存驗證合計約 11.23 秒；這不是要求連續拉弓的時間。分析窗每筆 0.8 秒，RMS 為 −15.0522／−15.0521／−15.0480／−15.0470 dBFS，輸入為振幅 0.25 正弦波。取消保留草稿、自動重試、重啟清除舊草稿、批次寫入失敗回滾均通過。

測試使用獨立 Electron profile，拒絕實體設備權限並靜音；權限請求 0、所有 tracks/context 釋放。未碰使用者歷史、未開實體麥克風、未測真琴，合成測試不能代表真琴辨識準確率。未新增依賴、未重新打包或推送。

```sh
npm run typecheck
npx biome lint src/renderer/timbre
npm test
# Vite 已啟動
node_modules/.bin/electron scripts/timbre-mic-qa/unordered.cjs
npm run build
node_modules/.bin/electron scripts/timbre-mic-qa/unordered-production.cjs
```

建置與正式 bundle 驗證：`npm run build` 通過，保留既有 Verovio externalized、MIDI 混合匯入與大型 chunk 警告。`runs/production-2026-10-23T14-44-27.894Z/production-results.json` 通過 E→G→A→D 四弦、一次保存、原始 bytes 雜湊、正式 preload／worklet、歷史重載、返回樂譜工作區與資源釋放檢查；實體權限請求 0，preload errors 0。Python IPC 為測試替身。MBP 原本開啟的主視窗也已確認顯示不限順序說明，麥克風保持關閉。
