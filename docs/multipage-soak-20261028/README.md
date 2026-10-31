# Round19 — 連續多頁假音訊操作驗證（完成）

有效測試於2026-10-28 12:58:59.517–13:23:16.631 UTC，連續1457.114秒（24分17秒）、23輪，checkpoint complete=true。此段未中斷；前置無效嘗試不累計。

## 路徑與範圍
正式AccompanimentWorkspace / SequenceMicPanel、AudioWorklet、SequenceShadowFollower與session scheduler，隔離headless Chrome、獨立profile，fake MediaStream合成32小節128音。三個A4、穩速、±12%週期rubato、55ms錯音、180ms近拍干擾、停頓重入、固定循環與停止重試交替。現場面板為靜音觀察，不是實體mic或真人有聲閉環；排程呼叫不是可聽起音證據。

每輪100%確保真分頁>1，手動下一頁、回目前頁、85%待套用、明確重新開啟自動翻頁，停止後重排。固定循環取第12–15小節（quarter 44–60），跨100%下第13/14小節頁界。頁面每500ms取樣，32小節映射不只核對末頁。連續測試程序包含有意停止/重試，非連續不間斷音樂。

## 無效前置嘗試完整保留
- attempt1：腳本手動翻頁後沒有重新勾選自動翻頁，不能認定自動換頁；正常停止fake tracks後重跑。
- attempt2：額外CDP連線反覆設定device metrics後關閉，撤掉尺寸模擬；實際headless視窗回756×556。ResizeObserver記錄譜區457×28/70，因此出現空間不足。截圖工具暫時設回1400×900使畫面正常，不能用截圖掩蓋錯誤。原始log/觀察/截圖與resize-events保留。
- 改成Browser.setWindowBounds固定headless視窗1400×1000（content1400×913），只由driver控制；讀取連線不再更動metrics。這是測試儀器修正，未改產品。attempt3前置檢查另發現起點select值是quarter而非小節index，短段停止後更正44再開始有效長跑。
- 所有上述嘗試均不累加成有效連續24分鐘。

## 既有失敗不可抵消
原有415 accelerate與heldSustained各漏一音，以及其他同音漏奏/重入歧義、近拍錯音可造成提前發聲等仍屬失敗/known。本輪若特定near180 fixture成功，僅表示這個128音輸入，不推翻不同輸入的失敗。重複穩定性案例不是新獨立holdout。

## 低風險檢查
SessionComparison採樣日期由各筆created格式化；無效created顯示未知，換弦日期缺值顯示未填，不依採樣日期推定。Round18完整測試首次7項5秒timeout保留，maxWorkers=2同判準631/631通過；僅能稱環境敏感，未證明唯一根因。產品新變更仍只有Round18日期提示，未再次打包；正常app-journey入口維持不變。


## 結果與分母

|項目|本輪結果|界線|
|---|---|---|
|完整跟奏|20次×128音＝2560/2560確認、對應排程|含本fixture三次near180；不是所有歧義案例皆通過|
|刻意停止前綴|3次各24音，共72|分母以最後觀測到音為界，不宣稱停止瞬間漏音為0|
|固定跨頁loop|3次×2輪×16事件＝96排程|與跟奏分開；共2728排程呼叫|
|事件完整性|缺失0、同索引重複確認0、同事件ID重複排程0、console/promise errors0|僅上述有限樣本；不等同起音精準度|
|分頁|2874樣本，32小節映射皆合法，0版面error|100%三頁、停止套用85%後兩頁；沒有漏小節映射|
|手動翻頁/返回|23/23在6→9秒保持手動頁，23/23在11秒返回預期譜頁|500ms採樣，不能聲稱render-frame級延遲|
|自動翻頁|62次auto-on且同generation/同頁容量的頁碼轉換|包含開始/停止邊界，不當成62個獨立音樂邊界|
|計算時間|每輪frame compute P95 6.1–9.9ms；tick P95 14.1–22.1ms；active tick最大36.9ms；frame派送最大59.1ms|儀器與UI負載在內，不是硬體mic延遲|
|資源|23輪每輪末liveTracks0、pending0、contexts全部closed；heap22.55–102.44MiB並回落|保留telemetry/GC影響，不能推論永久無洩漏|

額外13:23:25.703–13:23:45.014 UTC雙輪自動loop：quarter44–60，第12–15小節；32排程、兩個transport epoch、一個loop reset。183畫面樣本中的153個tracking樣本，頁碼均符合當前quarter映射（0不一致）。這19秒不加入連續長跑時長。final-loop.png已親自檢視，完成後保留第15小節狀態。

原始cycle-*.json含truth、frames、confirmed events、scheduled/cancelled、ticks；events.csv逐預期音列出確認資料；summary.json/totals.json、page-observations.json/pages-summary.json、interaction-summary.json、final-loop*.json可重算。不同AudioContext尚未做聲學時鐘校準，因此沒有偽造本輪onset absolute error或實體出音延遲。

## 候選與交付狀態
source-manifest.json列5個關鍵來源SHA256，測試前後一致，未引入新的產品修正；已有同音譜位修正保留。日期提示仍是Round18待封裝變更。原正常app-journey及100%設定/啟動腳本未改，未碰使用者profile或原生App。既有631前端、typecheck/lint/build結果沿用Round18，本輪只有測試腳本/報告變更，未以重跑數字代替GUI。

已正常關閉專用headless、停止本輪localhost Vite PID17869；cleanup.json記錄零活躍輸入/contexts。未開實體mic/喇叭、不裝套件、不刪檔。K423仍fixture、完整K458語義限制與真人聲學閉環未驗收均不改變。

重現：用既有Vite config啟動localhost5200與獨立Chrome headless profile（mute-audio），固定實際window bounds1400×1000；setup.mjs載入fixture後soak.mjs與唯讀observe.mjs並行。cdp.mjs禁止讀取連線自動改device metrics；不可拿用戶Chrome profile替代。完成才執行final-loop.mjs，再執行summarize.py、pages-summary.py、interaction-summary.py、events-table.py。新重跑應使用新的本地結果目錄，不覆寫本次證據。
