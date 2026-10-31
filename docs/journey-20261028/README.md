# Round17 — 開譜到保存重開的操作驗收

2026-10-28 約12:09–12:26 UTC。本輪不是22:00整體任務結案，也不宣稱已達My Pianist品質。

## 實際完成的旅程

|步驟|實際證據|結果／限制|
|---|---|---|
|既有合法長譜|封裝桌面Bach Invention 11原譜，23小節、兩聲部、伴奏3頁|原生UI開啟、選聲部；非K423全曲、非K458全曲|
|設定標準音／起點|原生A4選415、BPM80、起點16（第5小節）|伴奏摘要與前面試聽頁同步415；保存段落成功|
|原譜與不同播放頁|原譜播放→停止→分析→播放中切移植；生成小提琴＋鋼琴改編→雙譜播放→微調只看改編譜|當次看到藍色逐音線及綠框；移植、雙譜、微調截圖保存並檢視。它們是播放位置，非聽音辨識|
|改編結果|當次生成23小節改編、9項待檢查問題|9項明示，不將改編當無問題完成品|
|保存專案|原生儲存對話框寫journey-20261028.sarr；原生匯入對話框取消|取消後標題、編制、9問題、415不變；沒有修改使用者profile|
|正常退出與新包重開|以正常Quit退出自己的QA，再開新app-journey；原生開啟剛保存的.sarr|雙譜、Violin/Piano、9問題還原。啟動本身先載入原MusicXML；改編稿需開保存的.sarr，不冒稱啟動自動還原全部編輯|
|載入排練段落|原生「載入已保存段落」→開始→停止|兩聲部、80 BPM、起點16還原；全域A4仍415。開始後正常計拍，停止游標隱藏|
|音感啟動|隔離headless真DOM＋fake MediaStream＋正式Worklet|待命請求中取消、遲到stream關閉、再次待命、起奏觸發固定速度、停止。觸發後liveTracks0；不是持續自適應跟奏|
|失跟與重入|本輪重跑Round16實驗面板流程|拒絕、取消、低信心隱藏游標、停止→設定起點→從16重試、手動翻頁／回目前頁通過；合成輸入，不是自然演奏準確率|
|跨頁loop|隔離真DOM，240 BPM、q120–128、兩輪|65次取樣，重置1次；頁1/2→2/2→回首段，結束q128。停止後重新排版為1頁，不是播放中漏頁|
|損壞檔|真file input選invalid.musicxml|顯示無法解析，原標題、聲部及32小節page mapping完全不變，無假播放／收音|

## 修正的具體小問題

停止後譜架原本顯示「譜位未確認」，讓固定速度的正常停止看似跟丟。`AccompanimentWorkspace.tsx` 現在依 `reason=stopped` 顯示「已停止，保留最後位置；可從設定起點重試」，自然結束顯示「已完成」。真正coast/recovering/hold仍保留不確定提示，沒有改定位、信心或排程。修前檔保存為 AccompanimentWorkspace.before.tsx；新封裝原生UI複驗見05-packaged-restored-stop.png。

## 小視窗／固定譜面

headless視口1000×700、800×600、1400×900，正式元件與CSS；不是實體桌面resize。設定DOM捲動前後譜bbox不變，主要控制項在viewport內，無水平文件溢出。100%於800×600超出譜系頁高時明示警告，不能算可讀通過；收起設定、有效選項65%後得到5頁完整譜，已親自查看截圖。1000與1400截圖亦已查看。

最初測試腳本錯用select value `.65`（有效值為`0.65`），造成空值；保留layout-800-invalid-test.png，修正腳本後重走，不把該腳本錯誤當產品缺陷。沒有放寬裁切檢查。

## 音訊證據與安全分界

本輪以正式 `AccompanimentAudio` 注入OfflineAudioContext節點工廠，使用正式schedule、bus gain、lease與cancelAll；只替代resume/Worklet註冊的離線裝置邊界，不連實體destination。A4 MIDI69、velocity100：

|A4|實測Hz|RMS（線性PCM）|尾段／釋放|
|---|---:|---:|---|
|415|414.9999879|0.03184347|尾段0，activeNotes0|
|440|439.9999851|0.03182871|尾段0，activeNotes0|
|442|442.0000285|0.03178259|尾段0，activeNotes0|

這證明目前伴奏合成鏈非零且精確使用基準，不等於聽到使用者喇叭，也不是所有Tone／取樣樂器的新PCM驗收。封裝compiled hash相同用來核對版本；QA強制靜音與正常入口不同profile。沒有開真mic、沒有有聲自動播放、未改系統音量。

## 封裝／檢查／入口

- 71檔631前端測試、typecheck、lint、build通過；原有lint資訊與大chunk提醒仍在。沒有新增數值算法測試來包裝文案修改；Python未變更、本輪未重跑。
- 新包：`/Users/kevinlin/build/score-arranger/local-20261028-accepted/app-journey/mac-arm64/Score Arranger.app`
- manifest.json：29個main/renderer compiled與asar一致，307資源hash一致；deep/strict簽章通過（本機ad-hoc，非notarization）。
- 桌面 `Score Arranger 正常伴奏.command` 與repo正常command已指向新包，保留正常REHEARSAL profile、無mute參數、可執行，不依賴devserver；原有100%未被QA覆寫。未自動啟動正常版。
- launcher-0.before／launcher-1.before可回復至保留的app-repeated。沒有覆蓋安裝App或使用者樂譜／音訊／歷史。
- 自身headless正常關閉、專用Vite停止；cleanup.json：0 liveTracks、5 contexts closed、pending0。原生QA留在停止畫面。

## 仍未在本輪重新驗證

完整入口矩陣沿用ROUND35／36與Round16證據，本輪沒有把它們冒稱新測：校對雙譜獨立預覽、檔案跟奏面板、練習compact外觀並未逐個重跑全部組合。原生小視窗resize／實體滾輪未測，headless代替的是layout與DOM互動。K423仍只有3小節fixture；K458完整多聲部語義仍有不支援，不以8小節節錄冒稱全曲可排練。自然音訊逐音真值、近拍干擾、同音漏奏重入歧義、真琴有聲閉環仍未達完整驗收。

原生工具有一次AX index過期及中文typeText/paste路徑輸入未生效，查明實際狀態後以原生setValue完成，無繞過權限；sarr保存／重開實際成功。使用者正常視窗與資料未操作。
