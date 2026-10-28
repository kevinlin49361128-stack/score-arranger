# 第28輪：最終包狀態保全複驗

本輪無產品程式改動，沿用 round27-delivery 確切產物。桌面回歸於2026-10-27台灣12:15起進行，前景應用切換後停止點擊，不假稱完成受阻的播放步驟。

## 已實際通過

- 展開完整問題清單，取得95筆逐條文字，涵蓋第1–24小節、piano_1_lower、平行八度；不是只讀角標數量。
- 原生選檔→取消：95筆全文逐項相同，來源路徑/標題、小提琴+鋼琴、120BPM、440Hz保持。
- 原生選取損壞invalid.musicxml：顯示ParseError，仍保留上述95筆全文、原譜/改編和改編模式。
- 原生另存round28-preserved.sarr，不覆蓋前一測試檔。與round27-24bars-violin-piano.sarr逐欄JSON比較，format/version/sources/arrangements/active/layouts/practice/rehearsal_notes/variants全部完全相同，包含來源ID、路徑及真正編制資料。
- 正常Quit→經隔離腳本重開→檔案/開啟.sarr：95筆全文再次逐項相同，兩聲部、120BPM、440Hz一致。這是保存檔重開；啟動時分頁快取只恢復來源XML，不能當作完整改編自動還原。
- 最新包自動伴奏→載入完整原譜→指定Vln/Vla，固定譜架及開始入口就緒，未勾實體收音、發聲、實驗模式。

完整正常路徑的最後「開始看譜」操作受到CUA `frontmostApplicationChanged`阻擋；沒有重試搶焦點，沒有把它記作播放成功。較早一個原生選單舊ID失效，重新讀畫面後可選成功，與這個前景切換分開記錄。未檢查其他App或敏感瀏覽器頁。

## 交付產物與安全啟動

- `.app`：`/Users/kevinlin/build/score-arranger/local-20261027-round27-delivery/mac-arm64/Score Arranger.app`
- 可執行 `.command`：`/Users/kevinlin/樂譜改編/docs/integration-delivery-20261027/啟動隔離靜音驗收版.command`，權限 `-rwxr-xr-x`，zsh shebang，可由Finder雙擊交給Terminal；本輪已實際以相同腳本啟動。Finder雙擊本身未實測，若macOS要求額外許可須使用者處理，未代接受。
- 腳本設 `SCORE_ARRANGER_ACCEPTANCE=1`。程式在ready之前設定資料目錄 `~/Library/Application Support/Score Arranger Acceptance`、`mute-audio`；media permission request/check均拒絕，停用自動更新。視窗標題明示隔離資料/靜音。
- **不要直接雙擊.app作隔離驗收**：不帶旗標會使用一般profile；也不要點/Applications舊版來驗新功能。
- round27/delivery-package-verification.json：最新dist/main與dist/renderer共29/29 hash吻合app.asar；本輪無程式再改動。
- `/Applications/Score Arranger.app`未被本任務覆蓋。本輪記錄其asar仍為2026-09-28修改時間、88,866,435bytes和當前hash，詳round28/evidence.json；沒有原始歷史hash，不冒稱做了歷史hash比對。沒有讀取使用者profile內容作這次核對，也沒有遷移/刪除原始資料。

## 檢查與限制

最終產品檢查沿用第27輪603前端通過、typecheck/lint/build成功，Python1363通過/3跳過：缺sample.pdf、可選OR-Tools未安裝、沒有適用octave-shift issue。本輪未改程式，不重跑相同整套來增加數量。lint既有1info、bundle警告仍列明。

真實mic/喇叭/真琴閉環仍未測；自然跟奏的近拍錯音/長音突停限制不變；完整K458仍有不支援語義。PNAS是文獻參考，不是名琴音訊或優劣比較。四弦8筆測試全為合成fixture，不是使用者演奏。固定速度靜音巡檢不代表自適應驗收。

回復：保留舊/Applications安裝版與各輪包。原始碼復原須逐檔核對manifest目前hash再使用backup，含round26-manifest、round27/manifest；已有後續修改時不得直接覆蓋。禁止reset/clean或還原整個userData。分頁快照的本輪修正未更改磁碟格式。

因前景切換不再操作桌面，也不強退可能已被使用者接手的視窗。只讀核對後保留可啟動最新版；本報告不是全部功能完成或13:00終局時間已到的聲明。

## 12:20 非侵入收尾核對

已再次確認.command可執行且指向存在的round27-delivery。打包分支使用loadFile包內renderer/index.html，實際原生視窗URL亦為file:///…/app.asar/dist/renderer/index.html；引擎PID70270來自同一.app內Resources/engine。新版不依賴localhost:5173或Vite存活。隔離模式另有webContents.setAudioMuted(true)，與mute-audio雙重限制；runtime audio service命令列明示mute-audio和Score Arranger Acceptance資料目錄。程序摘要在round28/process-check.json，主程序沒有helper旗標不代表未隔離。

仍存在本任務較早的dev驗收視窗PID32544（launcher32540）及Vite31747；它們不是已確認無視窗的孤兒服務，也可能被使用者接手，沒有終止。新版PID70261及子程序正常存在，沒有強退。此次限定程序查詢未找到需清理的本任務headless runner；不據此宣稱系統所有程序已清空。待機，不再桌面點擊、不修改產品、不新開測試。

最後start仍未驗，前輪同路徑通過不替代本輪受阻操作。剩餘時間窗口交由父任務保持，只有明確條件變更才續桌面驗證。
