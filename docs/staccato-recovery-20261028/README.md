# 第五輪：修復短斷奏恢復時提前漏掉下一音

## 採用的最小修正
產品修改僅session.ts的恢復分類條件，新增staccatoRecovery.test.ts三項PCM回歸。上一輪被拒絕的相位等待器與短窗取消沒有帶入產品，第一輪定位邊界修正保留。

根因已用正式scheduler的內部omitted集合逐時刻重現：
- 1.010秒時還是已確認的音1，quarter=1.938345；恢復處理把40ms前推的projected推過音2的quarter=2。
- 音2尚未真正到達current.quarter，因此不能當已進入的音重新接入，卻被else永久放入omitted。
- 音2直到1.085333秒才被確認，之後排程仍因omitted跳過。音4在2.010秒發生同樣問題。

修正：evidenceGatedStarts路徑只對confirmedWindow.end之前的事件作恢復分類；尚未進入已確認範圍的未來音不預先略過。不是取消omitted/played保護，不補播已過期事件，不重發已響同occurrence。固定速度與舊非gated路徑條件保持原樣。

## 最小重現與保留測試
120 BPM，六個交替A4/B4、每拍0.36秒音+0.14秒空隙，48kHz量化PCM走正式特徵→follower→session→ledger。

|指標|修前|修後|
|---|---:|---:|
|主奏確認|6/6|6/6|
|伴奏發聲|4/6|6/6|
|漏事件（零起算）|2、4|無|
|同occurrence重複|0|0|
|發聲起音（秒）|.142,.602,1.602,2.602|.142,.602,1.102,1.602,2.102,2.602|

新增兩個事先固定保留參數100 BPM gate .78、144 BPM gate .8；修前100通過、144只4音，修後皆6/6、0重複。before.log保留2項失敗/1項通過；targeted.log修後27項通過。沒有對保留集再次調參。

以真正OfflineAudioContext渲染ledger（不接喇叭）再驗證缺聲：來源1.2–1.3秒、2.2–2.3秒，修前RMS皆0，修後皆約.050926，見render-proof.json。這是未校準的數位波形，不是dB SPL或聽感評分。其餘原本發聲事件沒有靠重複觸發補上。

同音A4六次斷奏重入另外測試：修前/修後皆6確認、6發聲、0重複；後五音均落後約62ms，初音142ms，時刻完全一致。真實同音重奏與同事件重複是不同情況。

## 完整因果前後對照
14組16小節tempo/停頓/漏奏、15組短干擾/弱起音/長音細分，以及12組尾留/合法空隙/弱音/掉塊；各兩版共82次，再加同音對照2次。使用相同follower與原始聲學輸入，只有session類別切換。baselineSession.ts保留修前版本，沒有覆蓋舊失敗資料。

- 14組tempo的每個實際shadow事件起止時間完全相同（tempo/voice-comparison.json）。位置、起音P50/P95、漏事件、重複與wrong-jump比較無退步，完整分母在tempo/summary.json。
- 12組尾留只有目標交替斷奏改善；持續長音、20/40/55/70ms空隙、弱音/漸弱、雜訊、掉塊、兩個突停的聲長/末端輸出皆維持基線。
- 15組負面/細分案例錯發未增加。近拍180ms錯音仍提前138ms錯發；長音細分突停仍錯發90ms，沒有宣稱本次解決。
- 漸弱仍可能低於有效輸入門檻、近拍意圖仍模糊；此修正不代表自然音色辨識或現場伴奏已達標。

資料路徑為實際WAV解碼與正式模組的加速因果模擬，不餵後續tempo答案、不偷看未來、不開實體mic/喇叭；數位render與硬體延遲分開。各案原始positions/events/voices保留。

## 真實瀏覽器UI回歸
隔離headless、真工作區DOM、32小節測試MusicXML透過檔案input上傳，固定速度靜音模式；使用者profile與正常100%入口未動。不是桌面人工操作或真琴跟奏。
- 240 BPM、0預備拍、首小節兩輪：觀察到第2/2輪並正常完成。
- 手動翻頁後指定第17小節開始；使用「回目前頁」到第3/6頁，藍色逐音游標位於17小節。returned-current-page.png已親自查看像素。
- 兩次快速雙擊開始、停止、重試：無錯誤，最終contexts全部closed、0liveTracks、0pending、getUserMedia替身requests=0。
- 同事件取消後重入、repeat occurrence/新epoch/seek與stop冪等既有session回歸仍通過；固定模式loop的UI回歸不冒充實驗跟奏模式支援loop。

最初兩次UI腳本錯假定大視窗65%縮放下必有下一頁，按鈕不可用/等待逾時；保留check-first/second.log。改用明確1000×760、100%縮放後才驗真正多頁，沒有改產品或用sleep掩蓋問題。不是把這兩次失敗說成產品已修。

## 檢查與交付狀態
- 完整69檔623/623通過（maxWorkers=2，未放寬timeout/斷言）。
- typecheck通過；lint通過、1項既有info；build通過、既有大chunk/Verovio外部化提醒保留。
- 本輪未改Python，未重跑Python。
- 修改保留在原專案工作樹；source hash於整批比較前後一致。尚未commit/push、重打包或改正常桌面入口，不能把舊包當本修正版。
- 沒有新套件、刪除、上傳、系統音量/設備變更或使用者資料變更。自有測試browser/Electron/server收尾關閉。

重現：本機5199以既有round36 Vite config啟動，執行 `node_modules/.bin/electron experiments/staccato-recovery-20261028/run.cjs`，既有結果拒覆寫，重跑需指定新的輸出目錄；tempo下的summary/comparison由同實驗目錄Python腳本產出。UI腳本位於本目錄ui，另有三項正式Vitest回歸。

下一步可在既有合法自然檔案上比較此次omitted修正是否改變事件分類，沒有可信真值就只報診斷；再整理可交付源碼與舊包差異。真琴/實體聲學閉環與近拍錯音仍是未解限制，今日22:00任務尚未結案。
