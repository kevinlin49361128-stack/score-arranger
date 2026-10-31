# 2026-10-28 最終交付 — Score Arranger

本日自主開發已凍結並在22:00前安全收束，不再啟動新功能或長跑。這是可使用的本機候選版，不代表已追平My Pianist，也不代表真人聲學閉環已通過。

## 如何開啟

1. 先保存並正常關閉你正在使用的舊版（我們沒有強退使用者視窗）。
2. 雙擊桌面的 **`Score Arranger 正常伴奏.command`**。
3. 視窗標題應是 **「Score Arranger — 正常伴奏版（獨立資料／可出聲）」**，不能是「QA 驗收（強制靜音）」。
4. 進入自動伴奏，載入樂譜、指定主奏和伴奏、確認A4／起點。要出聲請勾選 **「發出伴奏聲音」** 再開始。伴奏預設音量為100%，主奏示範為0%；不更改OS音量或輸出裝置。

正常入口：`/Users/kevinlin/Desktop/Score Arranger 正常伴奏.command`。相同入口副本：`docs/integration-delivery-20261027/啟動正常伴奏版.command`。兩者可執行、取消QA環境旗標、設定REHEARSAL=1、無`--mute-audio`；未自動啟動正常版或播放。

最終App：
`/Users/kevinlin/build/score-arranger/local-20261028-accepted/app-final-20261028/mac-arm64/Score Arranger.app`

版本仍為 **0.1.119**，不同本機候選沒有另改版本號；以以上入口／包路徑及hash辨識本次版本，不能只看0.1.119就認定最新。請優先用.command；直接開.app不帶正常獨立profile旗標，可能讀到另一套資料。

`app.asar` SHA256：
`8801ed30fcf6c269ef936bb47b9508bed50c7b12aff36ef51976a4d47e9d7f8e`

29個main/renderer編譯檔與當前dist逐一一致；307個engine/samples/legal資源與前一已核對資源一致；261個來源檔hash列在manifest.json。`codesign --verify --deep --strict`在啟動前及smoke後均通過。Signature=adhoc，**不是Apple Developer簽署或notarization**，未修改Gatekeeper/quarantine/安全設定。

## 今天真正採用的改進

- 定位邊界只使用已確認音符的時值，不能借用未授權候選的時值或終音豁免。
- 修復短斷奏恢復時把尚未確認的未來伴奏音永久略過：已知六音案例由4/6到6/6，保持同事件防重複；離線render原本兩段RMS=0，修後約0.050926。
- 低音域改用頻譜插值，並清除可靠回到原音後留下的過期早奏候選。沒有增加窗長、全域放寬信心門檻，或把已拒絕的固定等待／短窗取消方案放進產品。
- 同音連續譜位用新的起音與譜定時間約束，避免同一攻音太早競爭後一個同音位置。30案例漏音由7/240降至2/240；剩下的失敗仍保留。
- 演奏中縮放／重排延後到停止，顯示「停止後套用」；不因翻頁／縮放打斷排程。未確認跟奏位置隱藏游標，明示等待／重試，不把固定速度動畫說成聽音成功。
- 音色完整session比較顯示每弦A/B採樣時間與換弦日期；未填換弦日期明示未填，不依錄音日推定。原始錄音、舊紀錄、完整四弦與單筆試聽分界保持。

修改的產品檔：accompaniment/sequenceShadow.ts、session.ts、PagedRehearsalScore.tsx、scorePages.ts、AccompanimentWorkspace.tsx、SequenceMicPanel.tsx、experimentalPosition.ts；timbre/SessionComparison.tsx。新增／更新6個相關測試檔，具體差異保留於工作樹與來源manifest，沒有reset、commit、push。

## 可重現驗證

|層級|結果|限制|
|---|---|---|
|最終前端|71檔，631/631；maxWorkers=2；本輪無timeout重跑|Round18首跑7個timeout另保留，不能抹除|
|最終Python|1363 passed，3 skipped，124.50秒，coverage81.67%|缺sample.pdf；未安裝可選OR-Tools；樣本無可用octave-shift issue|
|typecheck / lint / build|全通過|lint1項既有info；build既有大chunk等提示；未放寬規則|
|低音授權保留集|96案例、288/288確認，0重複；確認落後P50/P95約125.3/134.4ms|合成輸入；不是硬體mic或伴奏起音延遲|
|同音修正獨立集|144案例與baseline無新退步；126 exact／144|18個刻意漏奏同音重入案例仍歧義，不把它算全過|
|連續多頁長跑|12:58:59.517–13:23:16.631 UTC，24分17秒、23輪；20完整回合2560/2560確認；72前綴音、96固定loop事件另列；總2728排程、0重複ID|合成fake-stream、靜音shadow；不是實體出音。前置儀器錯誤嘗試未累加時長|
|分頁長跑|2874取樣、32小節皆有映射、0版面error；23/23手動頁保持／返回|500ms取樣，非毫秒級翻頁延遲證明|
|補充自動loop|32事件、153播放中取樣0頁位不一致|與長跑分開19秒|
|最終封裝版原生UI|原譜播放逐音游標、停止、完整Bach載入、保存段落還原80BPM/起點16/A4415、100%伴奏level、固定伴奏預備拍/手動翻頁/返回/停止、8筆QA採樣與完整session/date呈現|實際MBP視窗操作，強制靜音；本輪沒有重做所有舊全入口Cartesian邊界|

本輪原生截圖01-original-playing.png、02-paged-playing.png、03-session-dates.png已親自檢視。音色頁明示當年QA資料的裝置／增益未知而不給完整總結；8筆均為先前QA合成紀錄，不是使用者真琴。

詳細報告：../staccato-recovery-20261028/README.md、../authorization-20261028/README.md、../repeated-position-20261028/README.md、../multipage-soak-20261028/README.md、../timbre-journey-20261028/README.md。完整失敗、拒絕候選與原始事件都保留，不拿測試總數宣稱競品水準。

## 尚未達標

- 近拍180ms錯音在既有高音案例仍可提前約138ms錯發；長音細分前不可預知突停仍有約90ms錯發片段。
- 415 accelerate／heldSustained各有一音同音譜位歧義；漏奏後同音重入的18個保留案例仍不能可靠判斷。
- 自然演奏逐音真值仍有限，實體mic／回授／真人雙向有聲閉環本日未做。真琴試用應由使用者主動開始並用耳機，不能用本輪合成測試代替。
- K423目前只有核對過的短段fixture；完整K458仍有不支援的多聲部／反覆語義，不能把節錄成功當全曲成功。
- 音色每弦一筆只能描述量測差異，不能判定器材原因、統計信心或名琴優劣。PNAS僅文獻參考，未打包研究音訊或造formant比較。

## 資料與回復

正常REHEARSAL profile與QA Acceptance profile分離；本輪沒有寫使用者正常profile、改系統音量、開mic、強退正常視窗或刪任何檔案。已正常退出本輪QA及前輪專用headless/Vite，沒有保留假輸入。engine本日未改，封裝重用既有已凍結引擎且資源hash一致；本輪仍跑了完整Python測試。

舊可用包保留：`/Users/kevinlin/build/score-arranger/local-20261028-accepted/app-journey/mac-arm64/Score Arranger.app`。兩個入口的原文備份為launcher-0.before、launcher-1.before；必要時只把入口改回app-journey，保持相同REHEARSAL資料目錄，**不要重置資料或刪profile**。沒有覆蓋/更新Applications裡的舊安裝版。
