# 第 6 項：有界靜音重新定位與可重現驗收

本輪在 MBP `KevindeMacBook-Pro.local` 接續既有工作。沒有開實體麥克風、安裝依賴、改使用者歷史、原始錄音、推送、部署或重新打包。先前報告與本輪失敗產物均保留。

## 實作與失敗修正

`pauseRecovery.ts` 新增局部重新定位：失去音高證據後立即進入既有 recovering 靜音路徑，凍結顯示位置，最多等待 8 秒。只在原 cursor 起算附近 5 組相鄰音中尋找唯一的兩音匹配；每音至少 3 幀、39ms、高信心，速度需在初始速度的 0.5–2 倍。重複／同音配對、fermata、超出範圍、低信心不直接恢復。第二音確認後重建速度和位置錨點，沿用 Session 的 cancelAll 與只排程未來音符。預設 `silentRecovery=false` 不變，capture timeout／sequence gap 仍安全停止。

首輪全測試 411/412：錯誤序列案例在後續重複旋律出現時誤接到舊位置，這是真缺陷，保留 `tests.log`。修正為高信心且持續的音高與局部譜面衝突時終止等待，要求明確重新指定位置；沒有降低 clarity、延長可發聲 coast 或折疊八度。另修正等待逾時轉 hold 時位置跳動，保留凍結 quarter。此策略偏保守，仍可能在合法但偵測錯的自然演奏上停止，不是全譜搜索。

## 已知真值的取樣音訊（不是自然演奏）

使用現有 `src/renderer/timbre/reference-audio/LLVln_ArcoVib_A4_p.wav`，VSCO CC0 原始錄音取樣，來源授權沿用專案音色參考資料。測試於記憶體內重取樣成已知 64 音、16 小節原創序列，12/18ms 起落音包絡、40/90ms 輕微反射，48kHz。原始檔未修改。六變體各跑預設基準與實驗候選，共 12 replay；六種聲音內容總長約 197.55 秒，不能算 12 首獨立真實演奏。

變體：120BPM固定；每音減／增0.5BPM；第16音前停2秒；漏第31音；停頓加漏音。每次只用已到達的2048樣本窗口、960樣本hop，沒有未來音訊／事後 alignment 輸入。音高與起音真值來自渲染程序，不從偵測結果反推。

| 變體 | 秒數 | 輸入幀 | tracking 位置誤差p95（四分音符拍） | 已確認起音平均絕對誤差ms | 已確認錨點／總音符 |
|---|---:|---:|---:|---:|---:|
| steady | 32.000 | 1604 | 0.0476 | 12.56 | 64/64 |
| slower | 37.128 | 1861 | 0.0400 | 11.10 | 64/64 |
| faster | 28.419 | 1425 | 0.0609 | 13.76 | 64/64 |
| pause | 34.000 | 1704 | 0.0483 | 12.42 | 63/64 |
| drop | 32.000 | 1604 | 0.0476 | 12.92 | 62/64 |
| pause-drop | 34.000 | 1704 | 0.0483 | 12.79 | 61/64 |

基準六案例：穩速、漸慢、漸快完成；pause/drop/pause-drop 安全 hold，不能自動接回。候選六案例全部到結尾，無 terminal hold，p95均低於0.25拍測試門檻。分母與原始數值在 `sample-final/*.json`。這些誤差只計 tracking 幀與已確認錨點，不把失鎖靜音區間當成精準追蹤；漏掉的音不計入已確認起音。

停頓後第16音開始，到第二音17確認恢復約0.563秒；漏音後第32音開始，到第二音33確認恢復約0.583秒。相對第二音真實起音為62.7／82.7ms，包含觀測窗口與證據等待；不是硬體麥克風或聲學伴奏輸出延遲。PCM測試中的固定音源、有限音域與規律節奏不能替代真琴泛化。

## 自然 Bach 對照與根因邊界

沿用合法 John Garner / BWV1002 第二、六樂章；音訊 CC BY3.0、譜來源public-domain宣告見 `../real-classical-20261023/sources.json`。使用完全相同 PCM、參考與計分規則重跑；源檔雜湊保持不變。60秒2998幀及20秒998幀。第六樂章僅反覆前7小節參考；不是完整作品路線驗收。

| 素材 | 預設首次hold | 上輪實驗首次hold | 本輪實驗首次hold | 本輪tracking/coast/recovering/hold幀 |
|---|---:|---:|---:|---|
| 第二樂章 | 8.6427s | 11.1427s | 13.5027s | 347 / 231 / 60 / 2325 |
| 第六樂章 | 4.9027s | 4.9027s | 9.4227s | 187 / 141 / 37 / 529 |

第二樂章新增11.6627秒接到q11.75；第六樂章5.2427秒接到q8.5。後來皆因 `pause_reentry_conflict` 安全停止。**更晚hold不等於更準確**；目前仍不通過可靠自然演奏驗收。

第二樂章13.50秒附近偵測MIDI55，而參考q13–14.25為74/79/71/67/64/61；第六樂章9.42秒偵測MIDI45、clarity約0.927，已低於小提琴最低G3(55)，參考q18–20.5為62/66/71/61/71/69。高clarity不保證是正確音高，次諧波／多週期鎖定是可信候選原因，但尚不能把它當作已證實的演奏音符。第二樂章編譯參考沒有多音和弦事件，沒有證據便不以「雙音曲目不合適」推卸問題。

目前能確認的責任範圍：短期單基頻證據與局部定位互相影響；延長等待只能改變症狀。離線測試沒有伴奏排程／喇叭回灌，故不能把這次失鎖歸因為排程延遲。兩自然錄音都不具獨立人工逐音時序真值；estimated alignment只在推論後讀作診斷，不算準確率。它們保留為壓力測試，沒有用自動估計冒充真值。

`bach/`、`bach-mov6/` 保存尚未加入衝突保護的候選，其較晚hold大部分是靜音等待，不能挑它當最佳結果。最終採 `bach-final/`、`bach-mov6-final/`。

## 1–5 狀態仍有明確格式邊界

1. 兩角色音量／靜音、分段、循環、休息、逐輪加速、預備拍、保存完成自動驗證；任意多軌仍沿用原播放器，K423僅既有核對3小節。
2. 原譜／副本視覺對照、游標、音高／時值編輯、復原可用；複雜聲部／tie需進階XML。D.C./D.S./Coda、多voice/staff仍明確拒絕。不是任意格式完整圖形校對器。
3. 預設速度圖與停頓可用，非即時跟隨。
4. 分軌錄音、明確保存、重載、相同經過時間A/B在合成MediaStream完成驗證；實體兩軌延遲未校準。
5. 分層文字註記、譜面匯出、休止提示可用；不是完整逐音technical指法／弓法模型。
6. 本輪完成有真值的16小節六變體與安全反例自動驗證。自然演奏仍部分、不適合宣稱可靠發布，實驗預設關閉。

## 重現與檔案

`npm test`；`npm run typecheck`；`node_modules/.bin/biome lint src/renderer/accompaniment`；`npm run build`。

`SCORE_SAMPLE_REPLAY_OUTPUT=<不存在的新目錄> npm test -- src/renderer/accompaniment/sampleReplay.test.ts`，輸出拒絕覆寫。

Vite已啟動時：`SCORE_QA_OUTPUT=<新目錄> node_modules/.bin/electron scripts/accompaniment-qa/replay.cjs`；第六樂章加 `SCORE_QA_MOVEMENT=6`。UI使用相同環境變數執行 `scripts/accompaniment-qa/ui.cjs`；編譯版使用 `production.cjs`。測試隔離profile、禁裝置權限與靜音。

本輪產品修改：`follower.ts`、新增`pauseRecovery.ts`、`AccompanimentWorkspace.tsx`原因說明；測試新增`pauseRecovery.test.ts`、`sampleReplay.test.ts`，追加`follower.test.ts`。報告存此目錄，舊結果保留。編譯後開發版 `npm start`；不是重新打包安裝版。

## 下一個真琴驗收（未執行）

不需要使用者人工標註才能完成上述功能驗證，已由已知時序取樣音訊補齊。自然演奏的精確準確率仍需可核對的音符／起音證據；現階段不宣稱只差使用者提供資料。演算法仍有單基頻錯誤、重複旋律局部歧義等工程限制。

使用者願意實測時：耳機、已核對單音譜、指定起點，先穩速；再漸慢／漸快、停兩秒、漏一音、重新進入。本人按麥克風開啟，實驗選項另外啟用；確認失鎖必須靜音，錯位則手動選小節重啟。只有需要保存時才主動勾錄音及保存。K423完整16–32小節、真mic端到端延遲、喇叭回灌尚未驗證。

## 最終回歸結果

- `tests-confirmed.log`：43檔、419/419通過；新增取樣基準/候選12例、局部重入6個反例與8秒到期位置保持測試。
- `typecheck-confirmed.log`、`lint-confirmed.log` 通過。`build-final.log` 成功，保留既有chunk大小警告。formatter依專案設定停用，未變更全域設定。
- `ui-final/ui-results.json`：22/22通過，codeUnchanged=true、所有AudioContext關閉、history重載一致、裝置權限請求0、800px無水平溢出；實際兩張OSMD譜面截圖已檢視。初次`ui/`雖22個功能案例皆過，但執行中原始碼排版變更造成codeUnchanged=false，整輪視為無效並完整重跑，未刪除該證據。
- `production/production-results.json`：編譯版示範13音完成、480幀、歷史重載一致、contexts全關閉；preload/引擎橋接沿用隔離stub，非安裝版或真mic驗收。最終build只比該執行版本多了等義排版。
- Python產品未修改，沿用前輪1349 passed/3 skipped，未冒稱本輪重跑。
- 詳細來源授權：`../timbre-interpretation-20261023/sources.json`中的A4樣本，固定VSCO commit `440300901dfe9275fd84e0b7763af1f8443ae62e`，SHA256 `0d05607b46b78690893006d5aa7923ac304c7fb497df1e96536dc88ac5ac487f`。
