# 第二輪：A/B 持久化修正與桌面鎖定阻擋

## 已完成

- 實際 UI 核對：6筆測量、A/B原先均未選、全域442Hz、mic關閉、播放器未啟動。K458原譜保留。
- 442Hz不是本輪殘留：第一輪隔離測試只把5188 profile改415；原5173在第一輪修前即442。本輪沒有操作標準音選單。10/26四筆已存測量亦標442，建立時間16:52早於本輪UI操作。未觀察使用者當時點選過程，不擅自恢復440。
- 修前操作A=10/23 A4，B=10/26 A4；截圖14-ab-selected-before.png。正常退出後重新啟動，實際看到A/B歸未選、6筆與442仍在，確認重設問題。
- 修正TimbreWorkspace：只保存A/B測量ID與比較模式。歷史載入成功後核對ID、清除不存在項；不在空的載入中清單上覆寫偏好。暫時參考樣本不跨重開保存。不更動Measurement／Blob／IndexedDB schema。儲存失敗有文字提示。
- 4個新增回歸案例：兩筆ID與模式往返；缺失／參考ID只清除對應一側；壞JSON／非法型別安全預設；儲存拒絕安全失敗。
- 原專案53檔480測試全部通過；typecheck/lint/build exit0。既有lint info與bundle warning未擴大。精確檔案見ab-changed-files.json，備份保留before-source。
- 準備本機原創24小節 MusicXML，5–8小節反覆、換行/換頁標記；預期28個小節訪次、112四分音符拍、120BPM無預備拍56秒。位於test-data/ux-20261026，未當成已匯入或UI驗收。

## 真實阻擋（未繞過）

修後在原版用UI選同一對A4測量，正常退出，再npm start成功啟動程序。隨後 cua_repl / getAXState 回報：

> The Mac is locked and automatic unlock could not unlock it. Ask the user to unlock the Mac manually before continuing.

因此**修後A/B重開還原尚未完成視覺複驗**。不能把480工程測試當成UI通過。App啟動程序仍在，但鎖定後畫面未知。沒有進一步嘗試解鎖、權限變更、鍵盤繞過或實體收音。

多頁／反覆跳轉、段落循環、真正wheel手動捲譜後返回、窄視窗、外部原生選檔替代操作，均待解鎖後接續。第一輪的系統選檔Enter/Escape異常是工具操作限制，並非已知權限拒絕；本輪未在鎖定後再嘗試。

## 解鎖後最小接續

1. 只需使用者手動解鎖MBP；不用開麥克風、不用提供密碼。
2. 讀取App實際畫面、關閉devtools，進音色頁核對A=10/23 A4、B=10/26 A4與442、6筆。保存修後截圖。
3. 這兩個選擇是本輪測試選擇，初始為空。若使用者沒有改動，複驗後回復初始未選；不得覆蓋使用者新選擇。
4. 在獨立profile接續24小節測試譜真實UI匯入、28訪次、循環、捲動、縮放窄視窗驗收；不可透過直接注入store替代選檔。
5. 最後恢復原K458與可用開發版。真琴／有聲閉環仍另列未驗。

## 解鎖後實測（2026-10-26 18:00 UTC 前後）

已解鎖且原版 localhost:5173 可操作。實際開音色頁看到 A=10/23 A4、B=10/26 A4 正確還原，6筆、442Hz、麥克風關閉仍在（15、16截圖及AX）。兩筆為本輪測試選擇，驗證後由UI回復原先均未選。原K458保留，測試期間未改標準音。

獨立 localhost:5188 profile、同版renderer與Electron，wrapper強制mute並拒絕麥克風權限；未開任何實體收音／發聲。

| 實際UI流程 | 結果與證據 |
|---|---|
| A/B正常退出重開 | 通過，兩個歷史ID還原；16-ab-restored.png 下方可見兩個A4試聽選項 |
| 原生MusicXML外部選檔 | 通過：點選檔、Cmd Shift G、setValue目錄、Return、選檔Open。先前鍵盤問題此次未再出現；沒有注入store |
| 取消再次選檔 | 通過，取消後24小節副本及Vln/Vla選擇保留 |
| 反覆路徑 | 選單28訪次符合1..8、5..24；從第8小節開始後觀察到第6/路徑10，綠游標在第6（20-repeat-running.png）；之後停止在第9/路徑13。不是完整逐幀28訪次驗收 |
| 兩輪循環 | 第8小節至第5第二訪次之前，100BPM、0預備、2秒輪休、2輪，實際完成2/2，32.00拍，第8小節段落結束，每輪4伴奏音。23/24截圖。固定時鐘靜音，不是跟奏準確率 |
| 縮放與手動捲譜返回 | 65→100%，實際鍵盤End/Home使自動捲譜關閉，回到目前位置重新勾選且游標可見；21-keyboard-scroll、22-return-position |
| 多行／真正分頁 | 24小節在100%渲染多行可捲動。OSMD目前連續畫布，未宣稱實體分頁/換頁通過 |
| 滾輪與窄視窗 | 工具阻擋：scroll(48,down,1) windowNotFoundAtPosition((750.5,529.5))；拖視窗邊緣報((1453.5,923.0))。未改系統設定或繞過。窄視窗未驗 |

### 本輪具體修正

- 測試fixture原先direction只有sound、缺direction-type，OSMD略過第一小節內容並產生StaffEntries錯誤（18）。補上metronome direction-type後重新透過選檔匯入，首小節/游標正確（19）。原錯誤fixture保留fixture-before.musicxml；此項是測試資料修正，不算產品反覆定位修復。App對不完整XML仍可能顯示技術錯誤，尚未改善其錯誤文案。
- 實際循環測出段落完成卻顯示『已到樂譜結尾』。AccompanimentWorkspace.tsx complete提示改為『本次排練段落已完成。』；原稿before-loop-text.tsx。HMR後以原生選檔重匯、重選聲部與同一兩輪流程複驗，24-loop-after.png確認修後文案。
- 本輪原專案480/480、53/53通過；typecheck/lint/build均exit0。resume-*.log保留；未改Python、沒有重跑Python。未新增依賴。

最小剩餘人工驗收：在原版縮窄視窗確認控制項可達，實際滾輪捲譜並按回到目前位置。真正分頁模式尚未驗，不能視為工具一解鎖即已完成。自然／麥克風跟奏與有聲閉環仍未驗。
