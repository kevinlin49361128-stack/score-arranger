# Round18 — 兩次完整四弦比較操作回歸

2026-10-28，約12:27–12:37 UTC。使用新建、獨立 headless Chrome profile `docs/timbre-journey-20261028/profile`，localhost正式 TimbreWorkspace 元件／分析worker／IndexedDB／localStorage。不是用戶資料、不是實體錄音，也不是原生Electron權限測試。假裝置邊界直接拒絕getUserMedia；未啟動mic或喇叭、未下載任何音訊。

## 實際UI路徑

從空白畫面「新增一次測量」開始，以真正file input匯入8個合成WAV（兩次E5/A4/D4/G3，每檔2秒24kHz），填弦別、音高、力度、奏法、設備/距離/增益/房間，再按「分析並保存」。不是直接seed measurement資料。

之後用分組表單建立：完整一、完整二、缺三弦、沿用一、混合415、混合442，共6個session。另2筆對應基準的E5錄音用於跨A4條件測試；最終10筆、10個unique ID，原音訊共960440 bytes。所有產物僅隔離profile。

|操作|結果與證據|
|---|---|
|E/E、A/A、D/D、G/G|完整兩組逐弦對應；分組下拉只列同弦採樣，未用E代G。sessions.json|
|整體線性增幅|第一組振幅0.12、第二組0.16；各弦約+2.5dBFS，減去各自四弦平均後顯示±0.0dB，符合全體等比例增幅。這不是琴品質／改善分數|
|部分session|只選E保存未完成；不能得到完整四弦總結，其他三弦明示缺資料|
|相同sample跨session|四弦皆沿用第一組來源時，每弦明示不是兩次錄製，完整總結不顯示|
|取消分組|草稿取消後session數仍4（建立跨A4組之前）|
|不同A4|加入基準415、442的E與440的A/D/G，同次混合及跨次差異均提示；不產生完整平衡結論；不改舊440紀錄|
|不同設備/增益|跨基準E另記設備、增益與換弦日期；比較列明示差異，禁止完整結論。這是測試metadata，不宣稱真設備量測|
|保存後重開|Page reload重新掛載正式元件，選擇A/B與資料從真storage還原；8筆後與10筆後均驗。不是僅React state保留|
|匯入後返回、不保存|再次匯入1-E.wav→返回比較，資料仍10筆；未偷偷保存。cancel.json|
|返回工作區再開|關閉面板／重新開啟／reload，跨A4限制仍在|
|PNAS卡片|實際展開來源區與研究卡，明示只有文獻、不同採樣協定、未提供研究音訊／可比數據、無相似度與品質分數。未點外連／未複製原論文資產|

## 持久化故障驗證

- **真IndexedDB commit後讀回失敗**：在測試profile的`IDBObjectStore.getAll`注入一次例外；第一筆已存在，UI顯示保存失敗；同一載入檔與設定再按保存，仍1筆、同ID，後續8筆唯一。沒有用替代repository冒稱交易層。imports.json保留失敗提示與當時已commit的紀錄。
- **session localStorage寫入拒絕**：只對session key的setItem拋一次例外，草稿保留、錯誤可見；再次保存成功，沒有重複session。sessions.json。
- 已知文案仍籠統稱「儲存失敗」，不區分write與readback；重試的資料安全已驗，本輪未擴大改寫交易流程。

## 本輪小修正：比較日期可追溯

當次比較畫面有設備/增益與A4，卻沒有每一對的採樣時間及換弦日期，必須另找左邊紀錄。現在每弦列出 A/B 採樣時間、換弦日期，未填顯示未填、無效採樣日期顯示未知。只改`src/renderer/timbre/SessionComparison.tsx`，不改原始資料或比較門檻。

修前03-comparison-before.png、修後04-conditions-after.png；都已親自查看。其他證據：01-empty.png、02-eight-imported.png、05-research.png、06-small.png。1000×700實際headless截圖顯示主要新增／返回／試聽控制可見；音色頁無樂譜，沒有把此頁捲動當固定譜架驗收。

## 回歸與封裝狀態

首次預設並行全測：624通過、7項超過既有5秒上限（4個計算密集測試檔）；原log保留。沒有數值斷言失敗。機器當時有其他負載，不能斷言唯一根因；未操作其他App。

用 `npm test -- --maxWorkers=2` 重跑，不延長timeout、不改算法：71檔631測試通過。typecheck、lint、build通過（既有lint資訊、大chunk提醒保留）。Python無修改／未重跑。

**這次日期提示尚未打包。** 正常launcher仍指向Round17 `app-journey`，沒有換成QA靜音版、沒有更動使用者100%音量或原profile。原始碼已準備給最後整合驗收；`SessionComparison.before.tsx`可比對回復，不可整個repo reset。

自身headless已正常Browser.close，專用Vite已停止；profile及小fixture保留供重現。無實體mic／音箱、無外部上傳、未讀或改使用者錄音。

## 沒有宣稱通過的項目

- 不同ID但內容相同的檔案不是現有sample-ID重用檢查能辨識；沒有建立模糊演奏唯一性算法。
- 不同線性增益仍可能被目前保守條件門檻擋掉完整總結；本輪不更動已知保守規則，不宣稱AGC/未知條件可校正。
- 本輪未完成真四弦自動收音、實體裝置權限、聲學試聽；沒有用合成WAV取代真人驗收。
- 檔案選取取消的原生對話框已在Round17驗；本輪測的是已匯入後返回而未保存，不把兩者混稱同一動作。
