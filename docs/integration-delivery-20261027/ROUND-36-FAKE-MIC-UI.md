# Round36 — 現場觀察完整假串流 UI 驗證

## 結果
本輪補上 Round35 缺的「現場面板從 UI 開始，到實際音訊擷取／跟譜／譜面，再停止清理」瀏覽器整合驗證。沒有修改產品程式，沒有重打包。正常桌面入口和資料維持 Round35。

使用已安裝 Chrome headless、Node WebSocket/CDP、現有 Vite，獨立 localhost:5199、round36/profile。依此次明確授權沿用 headless 注入串流方式；不操作使用者 Chrome session。測試頁掛載實際 AccompanimentWorkspace、SequenceMicPanel、AccompanimentAudio、capture.worklet.js、SequenceCaptureAdapter、SequenceShadowFollower及PagedRehearsalScore。僅把 navigator.mediaDevices.getUserMedia 替換成測試邊界，完全不保留／呼叫原始方法；純記憶體 AudioContext→MediaStreamDestination 產生合成PCM。Chrome --mute-audio，capture sink gain=0，不接觸硬體mic，不接受OS權限，不發聲、不保存錄音。

這是**真實瀏覽器DOM及WebAudio/AudioWorklet、假裝置輸入**，不是純函式單元測試，也不是打包Electron權限／硬體／真琴閉環驗收。隔離頁沒有完整桌面殼樣式，截圖不作新版視覺設計評分。

## 驗收矩陣
| 情境 | 觀察與斷言 | 結果 |
|---|---|---|
| 權限拒絕 | fake NotAllowedError，畫面顯示麥克風拒絕，可再開始，沒有存活track/context | 通過 |
| 等待授權／arming | deferred promise未返回，面板busy、可停止，沒有track | 通過 |
| 等待時取消、之後才返回stream | 操作停止後release deferred；遲到stream被stop，context全部closed，pending=0 | 通過 |
| 拒絕後重試＋輸入音符 | UI上傳16小節MusicXML、指定Vln/Vla、120BPM；開始觀察，固定合成WAV經真正Worklet→定位；畫面到第2小節有藍線 | 通過 |
| 低信心／等待證據 | 25個100ms間隔樣本，有14個顯示、11個隱藏；每個樣本游標可見性均與畫面「等待可靠定位」狀態相反一致 | 通過；14/25不是辨識準確率 |
| 手動停止 | track=0、全部context closed、游標隱藏 | 通過 |
| 靜音／失位 | 零輸入時信心0，無活動游標；其後自動hold/停止並清理 | 通過 |
| 裝置消失 | fake live track ended事件，面板錯誤／停止，0track、全部context closed | 通過 |
| 進行中切工作區 | active=false走正式效果清理，停止；返回仍停止且可再開始 | 通過 |
| 快速連按開始／停止 | 同一DOM按鈕兩次click只增加1次getUserMedia替身請求；連按停止無錯 | 通過 |
| 停止後殘留更新 | 停止後再等650ms，面板幀／位置文字不變，無未處理錯誤 | 通過；非任意長期timer洩漏證明 |

最終7次替身請求，0存活track、14個建立過的AudioContext全closed、0 pending、0 window error/unhandledrejection。具體trace與完整畫面文字保留 results.json；summary.json、verify.log為可重現斷言結果。tracking.png、silence.png、final-stopped.png已親自查看像素：1400×900，正常譜面可見、非空間不足造成的假「游標消失」。

## 兩項測試工具問題與修正
- 第一輪中斷替身對舊closed tracks重送ended、重複close producer context，出現4個InvalidStateError。修成只對live track發ended、stop冪等；保留baseline-results.json/baseline-run.log。產品沒有這次替身錯誤。
- CDP Emulation viewport只屬連線，setup關閉後下一個連線回到預設756×469，停止畫面因譜架過小出現提示，不能拿它當低信心隱藏證據。已在每條測試CDP連線固定1400×900並加斷言沒有「譜架空間不足」，整組重跑；小視窗那次結果保留small-viewport-*。
- 尋找舊測試工具曾有一次目錄搜尋範圍過大，產生系統存取拒絕清單；未讀取那些檔案內容、未重試受拒路徑。後續所有查找限既有專案測試目錄。

## 重現
無需新依賴。於repo：
1. `node node_modules/vite/bin/vite.js --config docs/integration-delivery-20261027/round36/vite.config.mts`
2. 已安裝Chrome以獨立profile啟動：`--headless --mute-audio --disable-background-networking --disable-sync --no-first-run --no-default-browser-check --autoplay-policy=no-user-gesture-required --remote-debugging-address=127.0.0.1 --remote-debugging-port=0 --user-data-dir=<repo>/docs/integration-delivery-20261027/round36/profile about:blank`
3. 依序 `node .../round36/setup.mjs`、`node .../round36/run.mjs`、`node .../round36/verify.mjs`。
輸入沿用round31/sequence-16bars.musicxml與docs/tempo-fix-20261026/development/fixed.wav，沒有新大型fixture。

## 剩餘界線
Round35「完整fake-device現場面板UI未驗」現在由本輪瀏覽器整合覆蓋；**打包Electron的OS權限對話、真實裝置拔插、真琴音高／起音品質、揚聲器回授與有聲閉環仍未驗**。QA Electron原本拒絕media權限保持不變，本輪沒有繞過它；用獨立瀏覽器測試頁提供假stream。既有單音無休止／和弦限制、自然false attack與因果延遲不因此消失。
沒有產品修改，故沿用Round35的616測試/typecheck/lint/build及簽章結果，不冒稱本輪重跑或新發行。僅新增測試harness、log、截圖及報告；profile已gitignore，不刪其他資料，未公開發布。已正常關閉本輪headless及localhost測試server，正常使用版不動。
