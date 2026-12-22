# 免手操作長音測量

在 MBP 的 Score Arranger 音色工作區加入按一次即可完成錄製的流程，避免演奏者拿著琴和弓操作開始／停止。沿用現有 Pitchy、AudioWorklet、MediaRecorder 和本機分析，不新增依賴。

## 使用方式

1. 音色分析 → 錄製逐弦測量。先填弦別、指定音高、力度、奏法與錄音條件。
2. 按「開始免手測量」。這次點擊才啟用麥克風；若首次需系統授權，允許後才開始 5 秒倒數。
3. 拿好琴，倒數結束後拉約 4 秒單音長弓：先確認約 1 秒穩定音高，再錄製約 3 秒。畫面顯示進度，不必按停止。
4. 中途錯音、停弓、削波或過大起伏會捨棄未完成片段並自動重試。倒數後最多等待 60 秒；逾時或裝置中斷會關閉收音。
5. 完成後自動關閉麥克風並複核解碼錄音，選一秒穩定區段。顯示「完成，可以放下琴」後，人工確認／調整區段，再按「分析並保存本次測量」。自動錄製不會自動寫入歷史。

可以隨時按「取消免手測量」、返回比較／樂譜或隱藏視窗。取消不寫歷史、不讓晚到的音訊覆蓋原檔。開始期間鎖定條件與手動錄音按鈕；原有手動錄音與音檔匯入仍可使用。大字倒數與進度是視覺提示，此版不加入會被麥克風錄入的語音／提示聲。

## 判斷方法與限制

因果狀態機 `handsFree.ts` 只讀當下及先前 PCM 分析結果，不使用未來音訊。規則為工程上的初版門檻，尚未用真琴校驗：

- 指定音高須在 50–3000 Hz；依既有 A4=440 Hz。即時音高與指定音高差不超過 ±65 cents，clarity ≥ 0.9。
- 電平 RMS ≥ −50 dBFS、峰值 < 0.98、無削波／靜音提示。沒有校準 SPL，也不是自動辨識「這一定是小提琴」。同音高的持續外部聲源仍可能觸發；需使用安靜環境。
- 一秒視窗的音高寬度 ≤75 cents、電平寬度 ≤6 dB，至少十個不同時間 frame。允許適度揉弦，但建議不揉弦測量；大幅揉弦可能持續被拒絕。
- 相鄰 frame 不可倒退或中斷超過 0.25 秒；重複 frame 不計進度。錄製期間仍持續套用檢查，失敗即丟棄該次 MediaRecorder chunks，保持監看再等下一段。
- 錄音結束後仍由既有背景 `suggestSegment` 重新檢查音高、覆蓋率與穩定性，並核對指定音高。若無可靠區段，顯示失敗並保留先前有效檔案，不假裝取得合格樣本。
- 只判斷指定音高下是否有可用長音，弦別由演奏者先標記。同音高可能由不同弦演奏，不承諾自動辨識弦別。
- 保留原始瀏覽器編碼 Blob、不正規化；通常為有損 Opus，非無損 PCM。已完成片段仍需確認後保存。本輪只自動取得一段，沒有自動錄三次、切換弦別或自動保存的批次流程。

## 實作檔案

- `src/renderer/timbre/handsFree.ts`、`handsFree.test.ts`：純狀態機及反例／邊界測試。
- `liveMicrophone.ts`、`liveMicrophone.test.ts`：可丟棄當次錄音並保留監看的 API，舊 recorder 事件隔離。
- `TimbreWorkspace.tsx`、`LiveMicrophonePanel.tsx`、`timbre.css`：按一次開始、倒數／進度／取消、條件鎖定、自動停止與區段複核。
- `scripts/timbre-mic-qa/handsfree.cjs`、`handsfree-checks.js`：獨立 Electron profile、合成 MediaStream 的真瀏覽器流程測試。
- `scripts/timbre-mic-qa/handsfree-production.cjs`：正式 dist/preload/CSP 的免手流程；`checks.js` 修正裝置中斷回歸的提示定位，避免命中教學文字。

## 重現與驗證

從專案目錄執行 `npm run dev`。既有 5173 伺服器運行時不需另起一份。

```sh
npm run typecheck
npm test
npm run lint
npm run build
# 使用既有 Vite，獨立 profile；實體權限拒絕且音訊靜音
node_modules/.bin/electron scripts/timbre-mic-qa/handsfree.cjs
node_modules/.bin/electron scripts/timbre-mic-qa/handsfree-production.cjs
```

367/367 單元測試通過（36 檔；本輪 17 個狀態機案例與 1 個 recorder 丟棄／重試案例）。typecheck、音色模組 lint、正式 build 通過；build 保留既有 Verovio／MIDI chunk 與 bundle 大小提示。

瀏覽器測試使用真 WebAudio→MediaStream→MediaRecorder→Worker→IndexedDB；訊號為合成，不是實體麥克風。當次結果保存於 `runs/`，未覆蓋上一輪收音驗證。本輪未開實體麥克風、未改使用者歷史、未重新打包／推送／部署。Python 未修改，未重跑 Python 測試。

## 完成結果

| 測試 | 結果 | 證據 |
|---|---|---|
| 免手流程 | 8/8 pass | 完整 run（僅留本機：`runs/2026-10-23T14-05-33.792Z/results.json`） |
| 正式 bundle 免手流程 | 1/1 pass | production run（僅留本機：`runs/production-2026-10-23T14-07-55.153Z/production-results.json`） |
| 既有手動收音／匯入／保存／A/B | 修正腳本後 10/10 pass | 回歸（僅留本機：`manual-regression-2/results.json`） |
| typecheck / lint / build / diff | pass | lint 僅既有 `src/main/index.ts:117` info；build 提示如上 |
| 真正桌面 UI | 入口與預設關閉狀態 pass | CUA 觀察：原 K458 保留，新表單頂端顯示「開始免手測量」，麥克風關閉；未點開始 |

免手成功案例使用 740 Hz、振幅 0.25 合成正弦，自開始到錄製／區段複核完成約 **9.412 秒**；取得 **47,527 bytes** 原始 Opus Blob，選取 **0.5–1.5 秒**區段，分析 RMS **−15.019608 dBFS**。瀏覽器 chunks、保存原檔與歷史重載 hash 相同。這是合成音測值，不是小提琴準確率或聲學延遲。

其他案例涵蓋：錄到一半改為 880 Hz，捨棄後自動回到 740 Hz 成功（兩次 recorder、一份待確認檔）；錯音／靜音／過滿刻度不啟動；等待授權及倒數時取消；拒絕後重試；模擬 track ended；錄製中離開；區段複核中取消（以 1500 ms test-only worker 延後讓取消可重現）。**持續靜音的 5 秒倒數＋60 秒等待使用實際牆鐘執行約 65.118 秒，沒有建立 recorder，最後關閉收音。**所有測試 contexts／tracks 清理、歷史重載一致、真麥克風權限請求 0。正式測試使用真 renderer/preload/CSP，主程序外部整合使用隔離 IPC 回應，不是 Python 全流程驗證。

保留一份回歸失敗 manual-regression-1（僅留本機：`manual-regression-1/results.json`）：9/10 pass，裝置中斷測例原本搜尋整頁「中斷」，被新增教學「若中斷會重試」提前命中，未等待 React 呈現重試按鈕。改為查 `.tone-live-message` 與啟用按鈕後完整重跑 10/10；產品未改。此輪總 UI 案例執行 28 次，27 pass／1 測試腳本 fail；正式 bundle 另 1/1 pass。

未驗證：實體麥克風、macOS 授權操作、真琴弓噪／顫音／揉弦、環境聲誤觸發率、不同設備 AGC 行為。低信心單元測試只注入 clarity 值，沒有冒稱測過真實噪音語料。沒有批次換弦／三次重測自動保存；可在放下琴後保存，再啟動下一次。
