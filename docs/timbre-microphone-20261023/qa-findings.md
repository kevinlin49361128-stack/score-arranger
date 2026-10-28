# 即時音色收音 QA 結果

最終完整 **10/10 UI 案例通過**，另有 **1/1 正式建置流程通過**。所有收音皆由程式合成 MediaStream 提供，未開啟實體麥克風。產品檔案未由 QA 修改，所有歷史只在新建的暫存 profile。

| 執行 | 結果 | 原始證據 |
|---|---:|---|
| 修正 QA 等待條件後完整回歸 | 10/10 | [results.json](runs/2026-10-23T13-42-46.659Z/results.json) |
| 正式 dist renderer / preload / CSP | 1/1 | [production-results.json](runs/production-2026-10-23T13-41-30.136Z/production-results.json) |
| 首輪產品流程 | 9/10；1 個 QA 腳本時序錯誤 | [首輪結果](runs/2026-10-23T13-40-18.991Z/results.json) |
| 修正等待條件的 focused retry | 1/1 | [單案結果](runs/2026-10-23T13-40-50.492Z/results.json) |

完整歷史分母：UI 案例執行 **21 次，20 pass／1 fail**；production **1 pass／1 次**；另有 **2 次 setup failure**。沒有將失敗執行刪除或算成產品通過。

## 已驗證

- 首頁／新增測量不自動要求收音；明確啟用後才讀取音高、RMS、峰值。監看沒有建立 MediaRecorder，也不寫測量歷史。
- 拒絕後可重試；pending 取消、重新啟用與舊 stream 晚到時，新 stream 保持有效、舊 stream 釋放。
- 真 MediaRecorder 錄音、停止後繼續監看、手動區段分析並保存；原始編碼 Blob 保留。離開錄音畫面會取消未完成片段，不產生晚到檔案或歷史。
- active=false、Escape、返回比較、返回樂譜、卸載與模擬 track ended 都釋放所有 tracks/context。裝置中斷有提示且可重試。
- 無效匯入後可改匯有效 WAV；分析取消／重試、分析時離開均不暗中保存。取消案例明確使用 test-only 750 ms worker 訊息延遲，正常分析仍使用真正背景 Worker。
- A/B 使用 RMS 衰減匹配；開啟 mic 停止試聽，監看中 A/B 失效，避免回授。原音訊另存與歷史重載的 SHA-256 保持一致。

## 數值結果

合成輸入為 48 kHz、740 Hz 正弦、peak 0.25。產品 worklet＋Pitchy 實測：

| 項目 | 實測 |
|---|---:|
| 基頻 | 739.997843 Hz |
| RMS | 0.176655978 |
| RMS 電平 | -15.057433 dBFS |
| 峰值電平 | -12.041200 dBFS |
| 振幅減半後 RMS 電平 | -21.078033 dBFS |
| 前後差 | 6.0205998 dB（理論 6.0205999） |

靜音回傳 rms=0、hz=null、rmsDbfs=null；介面不顯示虛構音高。浮點過滿刻度測試輸入使 peak 約 1.098、削波提示觸發；這是數位閾值檢查，並非刺耳百分比或校準 SPL。

監看 0.6 秒後另行錄製 1.6 秒，解碼 Opus 檔長 **1.68 秒**（含 codec padding），沒有把先前監看時間納入。檔案 **27225 bytes**；選 0.3–1.3 秒分析得 RMS **-15.027831 dBFS**、重心 **739.999758 Hz**。有損錄音數值允許與直接 live PCM 不同。

MediaRecorder chunks、保存原 Blob、另存檔案與 reload 後的 SHA-256 均為：

`116ad1dd0eb4b58c9b331225f60e93e199cf2574d3d64b17ab617c5a2de2e949`

A/B 衰減倍率預期 0.498633147，實際 GainNode 為 0.498633146。另存／試聽未修改已存原音訊。最終兩筆測量（1 筆合成錄音、1 筆未壓縮 WAV 匯入）重載完全相同。

## 正式建置

實際 dist/preload/CSP 下，首頁啟用→即時讀值→錄音→停止載入→關閉 mic→背景分析保存→返回樂譜流程通過。正式輸出的 `pitch-capture.worklet-OhTdFgtj.js` 載入成功；1 次 synthetic getUserMedia、1 個真 MediaRecorder。保存 RMS **-15.046343 dBFS**、重心 **739.999805 Hz**，原 Blob hash 與 native chunks、reload 後相同。所有 tracks ended／context closed、真權限要求 0、preload error 0、build hash 未變。

正式 smoke 的 live 截取點是剛開始收到的 frame，RMS −16.8 dBFS 包含輸入暖機過渡，沒有拿它當穩態誤差判定；上表數值來自明確等待穩態的完整 UI 測試。原始資料完整保留。

## 失敗與環境紀錄

1. 首次 QA entry 少了一個函式結束括號，Vite 無法載入，未執行產品。只修 test entry，Babel parse 驗證通過。[setup failure](runs/2026-10-23T13-39-25.825Z/failure.json)
2. 首輪 pending 取消案在同一 JavaScript tick 立即找「啟用麥克風」，React 尚未呈現按鈕，屬腳本等待缺漏。只加等待 render，focused retry 與完整 10 案均過；產品未變。
3. 一次完整重跑在建立新報告目錄前遭 ENOSPC。只退出自己的失敗 QA Electron，沒有刪除其他資料；一次小量寫入檢查成功後，唯一一次完整重試得到上列 10/10。當時 Data 容量顯示 100%／可用 2.6 GiB。目前不是阻擋，但磁碟狀況可能再次影響測試。[環境事件](runs/setup-enospc-2026-10-23T13-41-53.json)

## 界線與重現

這些結果沒有替代實體麥克風／ADC／macOS 授權、真琴與房間、端到端聲學延遲或校準 dB SPL 測試。沒有測完整 179 秒自動停止、100 MB 邊界或真硬體斷線；UI 的中斷以合成 track ended 事件注入。MediaRecorder 為有損 Opus，原始編碼 bytes 保留不等於無損 PCM。RMS 匹配不是完整感知等響度。

在既有 Vite renderer 啟動後執行 `./node_modules/.bin/electron scripts/timbre-mic-qa/ui.cjs`；正式 smoke 執行 `./node_modules/.bin/electron scripts/timbre-mic-qa/production.cjs`（讀既有 dist，不建置、不安裝、不打包）。兩者都使用新的隔離 profile、拒絕真權限、阻擋非本機請求、視窗靜音。機器可讀總結：[qa-results.json](qa-results.json)。
