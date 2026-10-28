# Round35 — 逐音入口驗收、兩項渲染修正與封裝

## 本輪確定修正
1. **切回樂譜後定位失準**：24小節fixture在微調播放→匯出→微調，舊版暫停於第14小節曾捲到空白處，綠色小節框錯位。ScoreViewer現在由自己的ResizeObserver管理重排，load/render完成後通知layoutRevision，再重算小節框與逐音位置；不是以固定延遲猜排版完成。修後同路徑於第5、第17小節兩次返回均有譜與正確所在系統，暫停藍線隱藏。
2. **多張譜游標互相搬移**：OSMD預設依全域page ID找頁。校對原譜、待套用副本與固定譜架同時存在，曾缺少自己的游標。RevisionScore也改用renderer-scoped bindCursorPages；render後重新綁定。三張譜現在各有獨立游標；校對預覽改依容器可用寬度排列，避免側欄只有約244px一欄卻仍硬排兩欄、音符擠在一起。

本輪產品檔：src/renderer/components/ScoreViewer.tsx、src/renderer/accompaniment/RevisionScore.tsx、src/renderer/accompaniment/accompaniment.css。修改前副本在round35/。共用cursorPages為上一輪已新增模組。保留所有其他未提交變更。

## 資料與實際操作
`round35/cursor-boundaries.musicxml`：手工定義24小節、兩聲部。每4小節包含重複A4四分音符、四分休止、D4/F4和弦、E4二分音符、G4跨小節tie及休止；第4小節反覆至第1。不是自然演奏。由原生選檔匯入，沒有注入App狀態。
原譜匯入music21會重建XML；本輪同一份實際輸入在普通播放及伴奏兩種時間線分別檢查，不把普通直奏與反覆展開混為一談。

本次桌面工具截圖在本執行緒工具結果中，親自檢視像素；不是headless或程式碼推測。沒有另稱已保存本機PNG。使用實際打包Electron、Acceptance隔離資料與強制靜音，不碰正常Rehearsal資料、不開實體mic。

## 完整入口矩陣
「桌面通過」代表列出的實際操作；共用模型測試不是每一個入口乘上每個音型都拍攝過的宣稱。

| 入口／範圍 | 實際桌面證據 | 自動／共用邊界證據 | 明確限制與狀態 |
|---|---|---|---|
| 準備／原譜預覽 | 原生匯入24小節；60BPM逐音、暫停、seek回第5小節、續播、停止 | scoreCursor及positionPipeline涵蓋同小節多音、重複音、和弦欄、休止、延音、反向seek | 通過所列直奏路徑；普通MIDI試聽不新增印刷反覆自動展開 |
| 分析頁原譜 | 最終包實際播放，首音藍線與綠框對齊；再切移植 | 同上，同一ScoreViewer與PlaybackControls | 通過所列切頁／播放路徑；不是另一路跟奏辨識 |
| 改編／雙譜比較 | 實際生成小提琴+鋼琴，35問題；最終包左右各自首音藍線；停止清除 | scoped cursor兩渲染器正反翻頁回歸 | 通過；改編音符內容可能不同，兩譜游標表示相同譜時而非音高完全相同 |
| 移植頁 | 原譜播放中切入，位置持續至第5/6小節；沒有目標時不畫假目標譜 | 共用位置／重排回歸 | 通過實際顯示路徑；未新增移植算法功能 |
| 微調／只看改編譜 | tie／和弦所在小節、進度seek、暫停續播；匯出往返失準已修、兩次複驗 | 共用位置與layout完成後重算 | 本輪已修且複驗；普通工作區是連續譜，不冒稱固定分頁譜架 |
| 匯出頁 | 播放可延續；回微調定位已修 | 同一transport | 此頁本身無譜，不能顯示不存在的逐音譜；返回有譜頁正常接回 |
| 固定速度伴奏譜架 | 40BPM：第1→4→反覆第1；第1休止、第3/4tie；100%縮放兩頁，展開q92正確對應來源第20小節第2頁，手動前頁關自動翻頁，回目前頁至第24小節第2頁；停止游標消失 | rehearsalPosition、scoreCursor、cursorPages、分頁與循環回歸 | 通過所列反覆、末頁seek、手動翻頁／返回／停止；Round34已驗跨頁反覆與重試。固定播放位置不稱聽音識別 |
| 校對載入原譜／待套用副本 | 展開兩譜，修後各有自己的藍線；原譜與主譜第3小節tie同步；待套用譜反覆回第1小節第二個A4，與主譜對齊；停止三游標均清除 | 共用source/occurrence映射與scoped page adapter | 本輪已修且實際複驗；校對預覽可獨立捲動，主譜架保持固定。校對預覽不是另一個獨立播放器 |
| 多候選檔案驗證 | 最終包原生選sequence-16bars.musicxml與fixed.wav，120BPM；等待證據無游標、tracking第9小節q32.57有游標；離開工作區再返回已停止、無活動游標；關閉啟用開關正常退出 | fake PCM→CaptureAdapter→Follower→可見性→cursor全鏈；低信心、coast/recovering/hold/ended/停止隱藏 | 通過上述本機檔案UI路徑；WAV為合成32.15秒，非自然／真琴；此輪未重新量測識別準確率 |
| 多候選現場觀察 | 只展開選項，確認預設關閉、明示單音限制，未按開始 | Round32且本輪重跑：2048幀→4096窗→實際follower→四個音欄；停止／無效信心／失位隱藏 | **資料鏈通過，完整fake-device面板UI未驗，實體mic未驗。** QA main明確拒絕media權限；本輪未繞過此隔離保護，也未在正常profile開mic。不能稱只剩真琴：仍欠能不碰實體設備的整個面板測試裝置層 |
| 原有單音自適應／麥克風練習 | 此輪不啟動實體收音 | 原有session/position狀態回歸；新游標共用映射 | 實體與完整fake-device面板未驗；自然品質不由游標動畫證明 |
| 練習段落入口／compact controls | 共用PlaybackControls及requestLoop，非新獨立音訊播放器 | 加速loop時間映射、pause/stop/seek回歸；既有跨頁循環回歸 | 機制回歸通過；沒有聲稱每個compact外觀都做完整桌面笛卡兒積測試 |
| OMR辨識預覽／音色A/B／排練錄音回聽 | OMR無獨立有譜播放transport；純錄音未建立可靠譜時序 | 不硬套游標 | 不適用逐音播放；不偽造音訊與譜面對齊 |

### 合法不支援，不當作通過
- 實驗多候選只支援C3–C7單音、無休止／延長記號；不能將本輪含和弦／休止的fixture拿來聲稱跟奏已通過。
- 普通工作區直奏不是伴奏編譯器的反覆路徑；自動反覆應在已驗證伴奏模式，或核對展開副本後播放。
- 游標是當前記譜時間欄；和弦同時音共用垂直欄，tie續接不代表重新起弓。估測confidence非正確率。
- 自然跟奏false attack、突停預測因果限制及現場閉環品質仍存在；本輪只修呈現與映射，不宣稱追平MyPianist。

## 檢查
`npm test` 616/616、67檔通過；typecheck通過；lint通過（既有1條info）；build通過（既有chunk size警告）。本輪Python未修改，沒有重新跑Python，也不把歷史數字當本輪結果。完整log在round35/。

## 封裝失敗與恢復，不隱藏
第一次更新暫存的程式把整個dist複製，連dist/installers約465MB也誤帶入，暫存675MB、QA包1.3GB，磁碟剩224MB，codesign對Electron Framework報internal error。這是本輪封裝清單錯誤，不能單一歸咎OS。
修正update-qa.cjs只更新dist/main及dist/renderer，createPackageFromFiles明確排除dist/installers；覆寫自己失敗的QA asar，沒有新增整包或刪除其他資料夾。重簽及codesign --verify --deep --strict通過，29/29程式資源hash相符，並實際啟動複驗。package-retry.log、package-hashes.json保留。未改安全設定／quarantine，沒有憑證／公證授權。
暫存中的冗餘installers仍保留（未擅刪），磁碟最後約778MiB；不建議繼續完整封裝直到有更多餘裕。沒有再刪先前批准四目錄之外的項目。

## 正常入口與回復
桌面 `Score Arranger 正常伴奏.command` 及repo同名正常入口已指向：
`/Users/kevinlin/build/score-arranger/local-20261027-round33-integrity/mac-arm64/Score Arranger.app`
**資料夾沿用round33名稱以避免整包複製，但內容是本輪Round35，精確身分以round35/package-hashes.json為準。** 正常腳本unset ACCEPTANCE、啟用REHEARSAL，沒有強制靜音／無devserver依賴，權限755。QA才帶ACCEPTANCE=1。
未重啟使用者原有正常視窗，未改其音量或設定；原本100%版不自動放聲。使用者保存並正常退出舊視窗後，再雙擊正常入口才載入本輪修正。QA視窗已正常退出，實驗開關關閉。
上一個有效round34-cursor包仍保留；round35/launcher-*.before可回復入口。程式修改前3份備份在round35/，回復需比對後續改動，不能整目錄reset。

## 剩餘真正缺口
普通有譜播放的本輪確定渲染bug已閉環；以上矩陣逐入口列出實際與模型覆蓋，沒有宣稱全入口乘全部組合的桌面測試全通過。完整fake-device現場面板仍欠隔離裝置層測試，不能要求使用者真琴來替代這個工程缺口；現有QA有意拒絕media，本輪未修改權限或繞過。真琴／實體收音與有聲閉環另需使用者配合。磁碟空間限制目前阻止再產生大型測試包，並非游標功能無法運作。

### Round36 後續驗證更新
現場面板完整假stream瀏覽器UI已補驗，見 `ROUND-36-FAKE-MIC-UI.md`。它補足裝置邊界→正式Worklet→面板狀態→游標→清理；仍不等於Electron實體權限或真琴驗收。Round35的「尚未驗」是當時狀態，現在請以Round36更新為準。
