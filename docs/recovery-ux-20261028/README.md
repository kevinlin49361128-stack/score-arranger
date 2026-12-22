# Round 16 — 失跟狀態、重試與同音修正交付

2026-10-28。這是一輪里程碑，不代表 My Pianist 品質或真人閉環驗收完成。

## 本輪修正

沿用 Round 15 已接受的同音譜位修正（`../repeated-position-20261028/README.md`），沒有降低 0.75 信心門檻或帶入先前被否決方案。

當次畫面發現三個操作問題，已修正：

1. 假串流正在等待定位時，標題混用「已停止」「固定速度排練」，面板又顯示「觀察中」。現在區分準備、定位未確認、追蹤、停止／結束，低信心隱藏游標並提供下一步。
2. 實驗跟奏停止後，主要重試入口可能回到固定速度模式。現在「設定起點並重試」打開設定，焦點到對應實驗的起點選單，不自行開始收音或播放。
3. 實驗期間通用重新定位滑桿能改數字，卻未改變實驗位置。現在停用並說明使用實驗起點選單，避免假定位。

產品修改：AccompanimentWorkspace.tsx、SequenceMicPanel.tsx、experimentalPosition.ts；相應測試 experimentalPosition.test.ts。Round 15 的 sequenceShadow.ts / repeatedPosition.test.ts 一併封裝。

## 實際操作驗收

| 步驟 | 方式與結果 | 健康狀態 |
|---|---|---|
| 1. 開始、拒絕、取消、重試 | 隔離 headless 真 DOM + fake stream；拒絕無 track、取消後遲到 stream 關閉 | 通過；非實體權限測試 |
| 2. 靜音／低信心 | 真 AudioWorklet 路徑；顯示定位未確認，游標全部隱藏，運行時重試按鈕與通用 seek 停用 | 通過 |
| 3. 停止後指定起點 | 真 DOM 點重試，焦點到「觀察開始音」；選 quarter 16 後觀察事件從指定參考位置開始 | 通過；合成音訊 |
| 4. 手動翻頁、回目前頁 | 三頁 fixture、100% 縮放；手動第二頁保持，回目前頁回第一頁 | 通過 |
| 5. 設定捲動 | DOM scroll 前後固定譜 bbox 均 x348,y240.390625,w1025,h640.609375 | 通過；非實體滾輪 |
| 6. 跨頁循環 | 固定 240 BPM，quarter 48–56，兩輪；65次取樣，55.76→48重置，經頁1/2，最後56 ended，context關閉 | 通過；靜音測試，非音訊延遲量測 |
| 7. 檔案跟奏停止／重試 | 真檔案 input 上傳4秒合成WAV；開始靜音驗證、停止，主要入口聚焦「驗證手動定位」 | 通過 |
| 8. 封裝桌面 App | 原生滑鼠／鍵盤載入完整既有 Bach 譜，選兩聲部，開始看譜、翻頁、回目前頁、停止；3頁，最後第7小節25.44667拍停止 | 通過；QA強制靜音，無真mic |

桌面實測沒有假裝完成實體收音。fake stream 與錯誤流程在隔離 headless 渲染器完成；完整封裝 App 用原生 UI 驗證固定排練路徑。

## 當次畫面證據

- 修前混淆狀態（僅留本機：`01-recovering-before.png`）
- 修後定位未確認（僅留本機：`02-recovery-after.png`）
- 重試聚焦起點（僅留本機：`03-retry-start.png`）
- 指定起點與分頁（僅留本機：`04-start16-pages.png`）
- 檔案模式重試（僅留本機：`05-file-retry.png`）
- 最新封裝桌面停止畫面（僅留本機：`06-packaged-stopped.png`）

以上畫面已實際查看。資料與操作證據：flows.json、seek-before.json、loop.json、file-flow.json。檔案上傳前兩次腳本失敗（stale DOM／設定重建面板後找不到 input）保留於 file-flow-attempt1/2.json；調整腳本操作次序後才通過，未將失敗算通過。

## 檢查與封裝

- 前端 71 檔、631 測試通過；typecheck、lint、build 通過。
- lint 保留原有 useTemplate 資訊；build 保留大 chunk 提醒。Python 未變更，本輪未重跑 Python。
- 新包：`/Users/kevinlin/build/score-arranger/local-20261028-accepted/app-repeated/mac-arm64/Score Arranger.app`
- manifest.json：29 個 main/renderer 編譯檔與 asar 一致，307 個既有資源 hash 一致。
- signature-final.log：deep / strict 驗證通過。這是本機 ad-hoc 簽章，不是 Apple notarization。
- 首次 manifest 範圍含非 asar 安裝器檔而失敗；修正核對範圍為 dist/main 與 dist/renderer 後重驗，不把該工具失敗誤稱產品損壞。

## 使用入口與回復

桌面 `/Users/kevinlin/Desktop/Score Arranger 正常伴奏.command` 與 repo `docs/integration-delivery-20261027/啟動正常伴奏版.command` 已精確更新至新包；兩者可執行，保留 SCORE_ARRANGER_REHEARSAL=1、unset SCORE_ARRANGER_ACCEPTANCE，沒有 mute 參數，不依賴 Vite。未改正常使用者音量／資料，既有100%設定不受 QA 影響；本輪沒有自動開正常入口播放。

launcher-0.before / launcher-1.before 保留原入口；舊 app-authorized 包保留，可將兩腳本還原以回復。未覆蓋已安裝 App、原始樂譜／錄音／使用者 profile，也未強退使用者視窗。

自身 headless 已正常 Browser.close，專用 Vite 已停止。cleanup.json 顯示 liveTracks=0、3個context全closed、pending=0。原生 QA 視窗保留停止畫面，沒有強制關閉。

## 限制

- 同音漏奏後重入仍有資訊歧義；Round15剩餘2個開發案例漏音、holdout同音重入限制不因UI修正消失。近拍干擾與不可預知突停仍非全面解決。
- 真琴、實體麥克風、喇叭與雙向合演未做；不能由逐音游標推論音訊辨識精準或競品品質追平。
- 固定速度停止時譜下仍有「譜位未確認，保留最近位置」文字，可再精簡；目前標題已明示停止，不影響停止／重試。
