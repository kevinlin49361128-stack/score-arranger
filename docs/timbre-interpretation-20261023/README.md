# 音色解讀與參考音色庫第一版（2026-10-23）

實作位置：MBP `KevindeMacBook-Pro.local`，`/Users/kevinlin/樂譜改編`。沿用現有 Electron/React/TypeScript、WebAudio 與 worker，沒有新套件、模型、上傳、推送、部署或重新打包。

## 已完成／尚未完成

已完成可運作的音色解讀、同批弦間電平概覽、報告匯出、三段離線 CC0 小提琴參考、本機自備參考檔、既有原音量／RMS 匹配 A/B 試聽。參考紀錄與使用者歷史隔離，不寫入使用者 IndexedDB。

**未完成名琴音檔庫**：2022 年 Stradivari 比較研究確實指向聲音附件；本輪 OSF `https://osf.io/aws49/` 回傳 HTTP 403，出版商列出的補充材料連結亦無法由工具取得。未繞過存取限制、未確認每個錄音的再散布授權，所以沒有下載、內建或用普通琴冒充。介面顯示研究來源與「尚未提供音檔」。

Good-sounds 官方採 CC BY-NC 4.0，不作可自由商用的內建資料。本輪沒有下載其大型資料集。

## 使用

開發版沿用目前開啟的 MBP App；冷啟動 `npm run dev`。

1. 進入音色分析，選自己的錄音為 A、另一筆為 B，查看「音色解讀」。
2. 想用外部音色：展開「參考音色庫」，選 G3、A4 或 E5，按「載入參考並設為 B」。選擇和 A 相同音高才有可比數值；不同音高停止暖／亮判讀。
3. 下方使用原音量或 RMS 匹配試聽。RMS 匹配是衰減至共同電平，不是完整感知等響度。
4. 自備參考檔可填音高、來源、錄音署名與授權註記後本機分析；需 1–180 秒、含可辨識單音區段，非空且小於 100 MB。無效檔／不符音高不取代既有比較。
5. 「匯出本次解讀 JSON」包含規則版本、比較 IDs、有效重測 IDs／分母／範圍、數值差異、文字限制與參考授權／來源／SHA-256。沒有音訊上傳。

外部參考只存在本次工作區記憶體；App 重啟後內建可重新載入，自備檔需重選。參考不混入自己的歷史、重測與四弦概覽。切換到換弦前後模式會清除外部比較選擇，避免誤當換弦測量。

## 解讀規則與邊界

- 暖／亮：同音高比較「功率頻譜重心」與前 1–3 泛音占前 12 泛音總能量的比例。兩指標方向相符才產生候選描述，不把單一重心當暖度評分。
- 集中：前三個最強泛音占前 12 泛音總量的比例；不宣稱非泛音噪音較少、穿透力、投射力或品質較高。
- 電平：相對 dBFS；分開報 RMS 差異與頻譜差異。沒有校準 SPL，跨來源 RMS 差可能只是錄音增益。
- 趨勢條件：兩個不同重測群組、各至少 3 次有效測量，琴、錄音與演奏條件填齊且一致；每次仍約一秒。缺資料時僅呈現數字與補測建議。三次巡測要沿用相同批次名稱。
- 差值必須超過兩組各自 min–max 波動與工程門檻（重心 5%、泛音 5 個百分點、電平 1 dB）的最大值。這些是透明的保守提示規則，**未經聽感校準，不是統計顯著性或感知閾值**。
- 削波、靜音、電平不穩或無效泛音資料暫不做音色判讀；短分析窗另提示限制。同一筆、不同音高或外部參考不產生自身琴的暖亮趨勢判定。
- 四弦概覽按照同批次、琴／弦配置與錄音／演奏條件分組，分別顯示「弦別＋音高」的有效次數、中位數／範圍。四空弦音高不同，不能據此宣布琴弦失衡；不足四種弦明確提示資料不全。需同音高、反覆出現的差異輔助核對。

未提供名琴相似度、價格、刺耳百分比、勝負排行、自動 EQ、主觀暖度分數。沒有經聽眾評分驗證語意模型；用語是需要試聽核對的提示。

## 來源與下載

[官方 VSCO CE 頁面](https://versilian-studios.com/vsco-community/) 與 [來源庫](https://github.com/sgossner/VSCO-2-CE) 明確列出 CC0。固定 commit `440300901dfe9275fd84e0b7763af1f8443ae62e`。三個 `Strings/Solo Violin/Arco Vib/*_p.wav` 原檔共 **7,918,038 bytes / 44.886 秒**，均 44.1 kHz、16-bit、雙聲道，未正規化、未裁切保存來源。App 分析第一聲道選定區段，原始檔保留全部聲道。

- G3 15.809 秒；A4 14.808 秒；E5 14.269 秒。
- 1、2、3 秒位置的 pitchy 抽查：G3 約 195.61–195.64 Hz；A4 約 440.34–441.32 Hz；E5 約 660.59–662.09 Hz，確認音名／八度；不是演奏音準評分。
- 錄音：Sam Gossner & Simon Dalzell；剪輯：Elan Hickler / Soundemote；發布：Versilian Studios。單筆演奏者、實際物理弦、琴型與收音條件未確認，保留未知，不能由音高推定所用物理弦。
- 這是經製作的真實小提琴取樣錄音，不是合成 MIDI、名琴或量測基準；不保證原始增益與製作處理。
- [sources.json](sources.json) 保存精確下載 URL、雜湊、編碼、長度與授權；`src/renderer/timbre/reference-audio/` 含 LICENSE.txt／ATTRIBUTION.md。
- [Stradivari 研究](https://doi.org/10.1121/10.0009320)／[Good-sounds 官方條件](https://www.upf.edu/web/mtg/good-sounds) 為另列候選，不混成已內建資料。

Python urllib 初次 GitHub metadata 讀取遇本機 certificate verify failed；改用原生 curl 並正常驗證 TLS 成功，沒有關閉憑證驗證。只下載普通 WAV 與授權文字，未執行第三方程式。

## 測試

- Typecheck、音色模組 lint、`git diff --check` 通過。
- 前端 **38 檔 380/380** 測試通過。新增合成已知振幅 +6.0206 dB 但音色不變、暖亮反向、同音高／重測／波動門檻、外部與缺條件阻擋、無效品質、換弦階段、分組隔離測試。
- `npm run build` 通過，三個 WAV 正確進入 bundle；保留既有 Verovio externalized、MIDI 混合匯入與大型 chunk 警告。
- `runs/2026-10-23T15-26-11.578Z/results.json`：**6/6 UI 通過**。三段真實開放錄音逐一載入、音高複核、來源與歷史隔離、原始檔雜湊；匹配音量播放、解讀 JSON、取消 worker／重試、重載不重複、換弦模式排除參考、自備無效／有效檔。歷史重載一致、所有 context 釋放、實體權限請求 0。
- `runs/production-2026-10-23T15-26-10.471Z/production-results.json`：正式 bundle／真 preload 與原 CSP 下，3/3 參考載入及下載雜湊一致，試聽與資源釋放、返回樂譜工作區通過，歷史 0 筆；Python IPC 使用隔離測試替身。
- `runs/manual-regression-20261023T232640/results.json`：原錄音／麥克風流程 **10/10 通過**，涵蓋合成靜音削波、拒絕與重試、取消／離開、無效匯入、保存、歷史重載、A/B 與原始下載。
- MBP 主視窗唯讀確認原 K458 及使用者既有兩筆測量仍在，新參考庫與解讀入口可見，麥克風關閉。未開實體麥克風、未改原始錄音或使用者歷史。

真實取樣檔測試與合成驗證分開：三段 WAV 證實檔案／分析／播放流程能運作；不能把它當作真琴「暖、亮、集中」語意準確率。這輪沒有實體收音或聽眾主觀驗證。

```sh
npm run typecheck
npx biome lint src/renderer/timbre
npm test
# Vite 已運行
node_modules/.bin/electron scripts/timbre-mic-qa/interpretation.cjs
npm run build
node_modules/.bin/electron scripts/timbre-mic-qa/interpretation-production.cjs
```

## 修改檔案

新增 `interpretation.ts`／`.test.ts`、`InterpretationPanel.tsx`、`ReferenceLibrary.tsx`、`references.ts`、三個 WAV／授權與署名文件；修改 `TimbreWorkspace.tsx`、`storage.ts`（只加 optional reference，無 DB migration）、`timbre.css`；新增隔離 QA runners、來源／測試報告，更新專案與 docs README。其他既有未提交變更保留。
