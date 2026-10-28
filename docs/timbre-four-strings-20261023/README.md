# 一秒音色測量與四弦自動巡測（2026-10-23）

本輪在 MBP `/Users/kevinlin/樂譜改編` 實作。取代上一輪「先穩定一秒，再錄三秒」的操作；保留樂譜與既有測量功能。這是開發版，沒有重打安裝包。

## 使用

開發服務已運行時使用現有 Score Arranger 視窗；冷啟動可在專案執行 `npm run dev`。進入「音色分析」→「錄製逐弦測量」，先填琴與錄音條件，再按「開始四弦自動巡測」。

- 首次倒數五秒，依大字提示拉 G3、D4、A4、E5 空弦；每弦約一秒，不再額外等穩定一秒。
- 每弦錄好後自動分析並換下一條，換弦前倒數三秒。等待期間不會把錯誤音高當成指定弦。
- 錄製期間若停弓、音高不符、低信心、削波或電平變化過大，捨棄該次片段並自動重試。每弦等待上限六十秒。
- 四弦完成後自動關閉收音，按一次「一次保存 4 條弦測量」確認保存；四筆使用單一 IndexedDB transaction，失敗全部回滾，成功後停用重複保存。
- 中途取消會關閉收音，已完成的本批片段仍可一次保存；未完成片段不保存。重新開始巡測會替換未保存的本批片段。
- 保留「開始免手測量」的單弦／指定按音方式，可用 A／E 弦同音高比較。四條空弦音高不同，不能直接以頻譜差異評好壞。

每筆保存獨立原始錄音及開始巡測時的條件快照。麥克風錄音採瀏覽器支持的格式（本機為 WebM/Opus），不正規化原始檔；並非無損 PCM。約一秒錄音經編碼可能略短，因此自動流程從錄音中複核 0.8 秒有效單音區段，保留原始整段。短區段會提示頻譜／泛音估計可能較不穩定；手動匯入的預設建議窗仍為一秒。

## 變更檔案

- `src/renderer/timbre/handsFree.ts`、`.test.ts`：一秒因果品質閘門、可設定準備時間、G/D/A/E 計畫與邊界測試。
- `TimbreWorkspace.tsx`：四弦生命週期、條件快照、取消／重試、結果與批次保存 UI；批次時隱藏前次單檔保存區，避免錯套弦別。
- `segment.ts`、`.test.ts`、`backgroundAnalysis.ts`、`analysis.worker.ts`：可指定短分析窗，透過 worker 傳遞。
- `analysis.ts`、`LiveMicrophonePanel.tsx`：短片段及保存提示。
- `storage.ts`：原子批次保存，無 schema migration。
- `scripts/timbre-mic-qa/four-strings{,-production}.cjs`、`four-strings-checks.js`：隔離 UI 驗證；README 與 docs 索引。

## 驗證方法與結果

所有音訊 QA 為**合成 WebAudio oscillator → MediaStreamDestination**，經真正 AudioWorklet、MediaRecorder、解碼、worker、IndexedDB；獨立 Electron profile、靜音、拒絕實體設備權限與外部網路。未使用使用者歷史。

- Typecheck、音色模組 lint 通過；前端 36 檔 **370/370** 測試通過。新增一秒觸發、四弦計畫、四種頻率的短分析窗、不越界與靜音／跨音／無效參數反例。
- `npm run build` 成功；既有大型 chunk、Verovio node:module externalized、MIDI 混合匯入警告仍在。
- 初版 UI 執行 `runs/2026-10-23T14-21-34.231Z/`：4/4 失敗，起因是一秒 MediaRecorder 音訊解碼不足一秒，仍套用一秒分析下限；後續依賴樣本也因此失敗。保留結果，不覆寫。
- 修正後 `runs/2026-10-23T14-26-29.947Z/results.json`：4/4 通過。單弦包含準備與分析共 6.498 秒，錄音解碼 0.960 秒；四弦案例含保存檢查 18.703 秒，並非需要連續運弓十八秒。
- 上述四弦分析窗各 0.8 秒，G/D/A/E RMS 分別 −15.0513／−15.0387／−14.9906／−15.0519 dBFS（合成振幅 0.25 正弦預期約 −15.0515；包含編碼影響）。4/4 原始 blob 與保存 blob SHA-256 相同，重載後一致。
- 最終流程 `runs/2026-10-23T14-29-13.247Z/results.json`：**5/5 通過**，額外驗證錯音捨棄後不再點擊即可自動重錄、取消後重新啟動不帶入舊草稿、交易失敗回滾。歷史重載／原始雜湊一致，全部收音資源釋放，實體權限請求 0。
- 手動錄音回歸 `runs/manual-regression-20261023T223039/results.json`：**10/10 通過**，含拒絕權限與重試、延後 stream 取消隔離、手動錄製保存、無效匯入、離開／Escape／拔除裝置、分析取消、A/B 與原始下載；歷史重載與全部資源釋放通過。
- 正式 bundle `runs/production-2026-10-23T14-28-16.022Z/production-results.json`：一次啟動四弦、四筆保存、原始 bytes、真 preload／打包 worklet、歷史重載與返回樂譜工作區通過；權限請求 0、preload error 0，tracks/context 全部釋放。Python IPC 使用測試替身，沒有宣稱完整引擎測試。

重現（UI runner 需要本機 Vite 已啟動）：

```sh
npm run typecheck
npx biome lint src/renderer/timbre
npm test
node_modules/.bin/electron scripts/timbre-mic-qa/four-strings.cjs
npm run build
node_modules/.bin/electron scripts/timbre-mic-qa/four-strings-production.cjs
```

MBP 實際主視窗亦已唯讀檢查：原 K458 樂譜保留；音色表單可見「開始四弦自動巡測」，麥克風關閉，使用者歷史仍為 0。未按任何收音啟動按鈕。

## 限制

沒有開啟實體麥克風、沒有真琴／業餘演奏者實測，不能把合成成功率當成實際辨識準確率。空弦巡測以 A4=440 為基準，不是從一般樂曲分離四弦。提示目前是畫面大字與倒數，不會播提示音干擾收音。若錄後複核或解碼失敗，停止本批並保留先前完成片段，需手動重新開始；錄製期間的品質不合格才是免手自動重試。未保存草稿不會跨 app 重啟保留。這是相對 dBFS 與設定檔比較，不是校準 SPL、純琴音色指紋或品質分數。
