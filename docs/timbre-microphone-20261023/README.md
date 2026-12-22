# 音色分析：麥克風即時監看

2026-10-23，於 MBP `KevindeMacBook-Pro.local` 的 `/Users/kevinlin/樂譜改編` 實作。此輪只新增音色工作區收音操作，保留原有譜面、伴奏模組、測量歷史與其他未提交變更。未安裝依賴、未重新打包、未部署／推送。

## 操作

1. 進入「音色分析」，按「啟用麥克風」。若系統首次詢問收音權限，由使用者允許。首頁與新增測量視窗共用同一個收音 session，不會因切到此頁就自動開麥克風。
2. 像調音器一樣查看即時音名、Hz、相對手動標記音高的 cents、RMS／峰值 dBFS，並查看靜音／接近削波／音高不清楚提示。A4 基準為 440 Hz；單音估計不會自動更動弦別或音高標記。
3. 要保存比較，按「錄製逐弦測量」，填入弦別、音高、力度、奏法與錄音條件，再按「開始逐弦錄音」。只監看時不建立 MediaRecorder，不保留音訊。
4. 按「停止錄音並載入」，選取並人工確認穩定長音區段，按「分析並保存」。這時才把測量與未正規化原始錄音存到本機 IndexedDB。停止錄音後仍持續監看；可按「關閉麥克風」。
5. 關閉麥克風後，可以原音量或 RMS 匹配方式 A/B 試聽，並匯出數據／原始錄音。開啟麥克風會停止既有試聽與樂譜播放；收音時停用 A/B 發聲。

按「取消錄音並關閉麥克風」、關閉測量視窗、返回樂譜、隱藏視窗或離開頁面，都會停止 tracks 並取消未完成錄音；既有檔案與歷史保留。權限拒絕可重試；等待權限時可取消，之後才到達的舊 stream 會關閉。拔除裝置、音訊處理中斷或持續沒有資料時，停止收音並提示。

建議以相同錄音設定測 A／E 弦上的 F♯5、G5，每個條件重複數次。運弓、按弦、位置、房間與錄音鏈仍是變因。這不是琴的品質評分或跨裝置純音色指紋。

## 技術與資料界線

- 沿用 Pitchy 與調音器既有 AudioWorklet，4096-sample 視窗、約 15 Hz 更新。worklet 接零增益輸出，不把麥克風聲音播放到喇叭。
- 顯示的 RMS／峰值是相對 dBFS，不是校準 dB SPL。靜音門檻 RMS < 0.0001，接近削波峰值 ≥ 0.999；提示不能排除更前端的類比削波。
- 音高需 clarity ≥ 0.85，範圍 50–4000 Hz。頻譜、泛音與穩定長音判讀仍在錄音停止後分析；此輪沒有新增即時頻譜圖或一般樂曲的自動弦別分離。
- 請求關閉 AGC、降噪與回音消除，但不假設裝置遵從；顯示並保存裝置實際回報設定，未回報就標示未知。新增可選 `capture` metadata，不保存 deviceId/groupId，不遷移或修改舊歷史。
- MediaRecorder 保留瀏覽器產生的原始位元組，優先 WebM/Opus，可為有損編碼；未正規化不等於無損 PCM。即時值取自 PCM，保存後數值取自解碼錄音，兩者可能受編碼影響。
- 保存後仍沿用第一聲道分析，原始檔保留所有聲道；即時 WebAudio 輸入可能混合聲道，多聲道設備的即時與保存數值不保證完全相同。
- 約 179 秒自動停止，為既有 180 秒匯入上限保留編碼 padding；100 MB 上限，停止錄音完成等待最多 5 秒。採系統預設輸入裝置，此輪未新增裝置選單。

## 重現

使用專案已安裝環境，不需另裝套件：

```sh
cd /Users/kevinlin/樂譜改編
npm run dev
```

既有開發伺服器若已在 5173 運行，不重複啟動。建置與驗證：

```sh
npm run typecheck
npm run lint
npm test
npm run build
# Vite 開發伺服器須先在 127.0.0.1:5173 啟動：
node_modules/.bin/electron scripts/timbre-mic-qa/ui.cjs
# 正式 dist 的獨立 profile 測試：
node_modules/.bin/electron scripts/timbre-mic-qa/production.cjs
```

QA scripts 使用合成音訊 MediaStream、真正的 MediaRecorder／AudioWorklet／Worker／IndexedDB；拒絕實體裝置權限，音訊靜音，以獨立 Electron profile 執行並保留每次獨立 run。未開啟實體麥克風，不接觸使用者歷史。

## 驗證紀錄

- TypeScript 前端與主程序 typecheck：通過。
- Vitest：35 個檔案，349/349 通過；本輪新增 25 個收音 runtime 測試。
- Biome：通過，保留 `src/main/index.ts:117` 既有 template literal info，無 error。
- 正式 build：通過；保留既有 Verovio browser externalization、MIDI 靜態／動態 import 與大 bundle 提示。
- 修正測試腳本後的完整 UI run：10/10 通過，包含明確啟用、拒絕／重試、取消後舊 stream 清理、錄製／分析／保存、無效匯入、取消／離開、裝置中斷、歷史重載、匯出及 A/B。見 完整結果（僅留本機：`runs/2026-10-23T13-42-46.659Z/results.json`）。所有測試 AudioContext 關閉、歷史重載 hash 一致，實體權限請求 0。
- 合成 740 Hz、峰值 0.25 的單音即時估計為 739.99784 Hz、RMS −15.05743 dBFS；峰值減為 0.125，RMS −21.07803 dBFS，差 6.02060 dB。靜音清除音高，數位滿幅／超滿幅輸入有削波提示；不代表已測過麥克風類比削波。
- 真 MediaRecorder 以合成 stream 錄得約 1.68 秒、27,225 bytes 的 Opus 檔，保存前後與另存原音的 SHA-256 完全相同。解碼後分析 RMS −15.02783 dBFS；A/B 應用 gain 0.49863315，符合計算值，沒有修改原檔。
- 正式 dist + 真 preload／CSP 的獨立測試：1/1 流程通過（即時監看→錄製→正式 worker 分析→IDB 保存／重載→返回樂譜），錄製分析 RMS −15.04634 dBFS，所有 tracks 結束、AudioContext 關閉、preload error 0。主程序的外部整合在此測試替換為隔離 IPC 回應；不是完整 Python 引擎測試。見 正式建置結果（僅留本機：`runs/production-2026-10-23T13-41-30.136Z/production-results.json`）。
- 真正桌面 UI 的導航與離開：通過，原有 `mozart/k458/movement1` 譜面仍顯示；最後停於「音色分析」，麥克風關閉，既有歷史未寫入。見 桌面觀察（僅留本機：`desktop-check.json`）。
- 已保留測試過程的失敗：一次 QA entry 語法 setup error（未跑產品）；一次取消後未等待 React 更新的腳本時序失敗（首次 9/10，修正後單案及完整 10/10 通過）；一次建立新 run 目錄時 ENOSPC（未跑案例）。空間恢復後唯一一次重試成功，未清理其他資料。詳見 `qa-results.json`、`qa-findings.md` 與 `runs/`。
- 本輪未改 Python，未重跑 Python 測試。未進行實體收音、真琴準確度、硬體端到端延遲或真實裝置權限對話驗證；合成通過不能替代這些測試。

## 修改檔案

- `src/renderer/timbre/liveMicrophone.ts`、`liveMicrophone.test.ts`：收音與錄音生命週期、取消／故障回復、已知音高與振幅測試。
- `src/renderer/timbre/LiveMicrophonePanel.tsx`：即時收音介面與品質提示。
- `src/renderer/timbre/TimbreWorkspace.tsx`：整合監看、錄製、解碼、保存、A/B 與離開清理。
- `src/renderer/timbre/storage.ts`、`timbre.css`：可選收音 metadata 與 UI 樣式。
- `scripts/timbre-mic-qa/`、本目錄、根 README 與 docs 索引：隔離測試及操作紀錄。
