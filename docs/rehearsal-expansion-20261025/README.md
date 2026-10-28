# 排練功能擴充：實作與驗收（2026-10-25）

執行主機 `KevindeMacBook-Pro.local`，專案 `/Users/kevinlin/樂譜改編`。本輪交付可執行的開發版核心，**不是六項需求全部完成的聲明**。未推送、部署、重新打包或安裝依賴；未操作實體麥克風，未讀寫使用者錄音歷史。所有錄音驗收使用隔離 Electron profile 與合成輸入。原有未提交變更保留。

## 驗收矩陣

| 項目 | 已實作／沿用 | 實際驗證 | 尚缺／界線 |
|---|---|---|---|
| 1 聲部與分段 | 沿用主播放器 MIDI 混音；伴奏工作區新增兩個指定聲部獨立音量／0% 靜音、展開後小節範圍、1–20 輪、0–60 秒輪間休息、每輪加速、保存／重載排練副本 | 兩輪範圍共 8 個伴奏事件；停止與重新定位清理；跨延音線的小節邊界由 compiler 保留 | 伴奏工作區仍是兩個角色，非任意多軌 mixer。預備拍為視覺倒數。K423 只有既有已核對 1–3 小節，未擴成完整 16–32 小節樂句 |
| 2 校對 | 既有主程式音符編輯保留；新增 MusicXML 排練副本編輯、編譜檢查、最多20次記憶體復原、修訂譜／主奏分譜匯出；原檔不改 | 改音高→檢查→套用→匯出→逐字復原；既有 compiler 反覆／延音語法測試 | 新編輯器是進階 XML 介面，未完成視覺化逐音校對及原譜／修訂譜並列。D.C.／D.S.、Coda、多 voice/staff 仍拒絕，沒有偷偷略過 |
| 3 預設速度圖 | 四分音符拍點、分段 BPM、線性漸變、起音前停頓、回原速；音訊時鐘積分排程；另行勾選才允許以圖決定 fermata 時值 | 純數學反函數測試；實際 scheduler 起音 0、0.575364、1.636294、2.636294 秒，符合獨立公式 | 固定速度模式專用；非即時 AI。速度點目前用展開後拍點輸入。未勾選時 fermata 仍安全停止；速度圖不推測演奏者呼吸 |
| 4 排練錄音 | 明確勾選＋開始才取麥克風；琴聲與內部伴奏分軌；停止後試聽、確認保存；獨立 IndexedDB；版本 A/B 與原始檔下載；十分鐘上限 | 真 MediaRecorder 編碼合成源；兩軌皆1.44秒、非零 RMS；同 ID 重存不複製；重載保留 | 不是實體收音驗收。兩個編碼器未做精確延遲校準；沒有音準／節奏評分。A/B 是分別回聽，尚非同步一鍵切換。伴奏軌記錄實際輸出，主音量關閉時可能靜音 |
| 5 室內樂 | 指法／弓法／排練字母／小節筆記側錄分層、明確保存與載入、JSON匯出；主奏休止時顯示距入奏拍數；主奏／伴奏／雙聲部段落 MIDI 匯出 | 註記匯出；MIDI 範圍裁切、角色、時值、不變更原譜的測試 | 尚未把註記疊在五線譜，也未做完整休止小節數倒數。註記儲存為一個明確保存的本機副本；段落 MIDI 只輸出一次，不含輪間休息、混音增益或裝飾音 |
| 6 自適應跟隨 | 沿用既有 causal pitch/onset follower、有限 coast、單漏音證據復歸、失鎖停奏、手動小節重新開始；新增可見定位信心（不是正確率） | 16小節合成事件及PCM的穩速／漸慢／加速；長停頓停奏與手動重入；原Bach60秒回放 | **真錄音仍失鎖，未通過第6項。** 沒有可靠人工真值，不能報真錄音音高／起音準確率。沒有現場小提琴、實體麥克風或喇叭回灌測試。未將研究 Matchmaker 切為產品預設 |

## 測試結果與失敗保留

- 前端：41 files，**392 passed**，`frontend-complete.log`。
- Python：在 `engine/` 執行 `.venv/bin/python -m pytest -q`，**1349 passed / 3 skipped**，146.34秒，coverage81.99%。此輪未修改Python；結果由執行終端確認。跳過：缺少 `sample.pdf`、未安裝可選 OR-Tools、樣本沒有可用 octave shift issue。沒有為跳過安裝新工具。
- TypeScript：通過，`typecheck-final.log`。模組 Biome lint 通過（23檔的先前紀錄 `lint-final2.log`，後續變更另見最後紀錄）。
- Build：通過，`build-complete.log`；保留既有 Verovio 外部化、MIDI import 與大型 chunk 警告。這是編譯，不是安裝版打包。
- UI：`ui-running` 首輪20/20；加入第21項速度圖後 `ui-final` 20/21。失敗原因是測試在 React 啟動尚未完成時把「停止按鈕仍 disabled」誤當已結束，留下 `Wrong tempo events 0`。修改測試為先等實際 schedule 再等結束，`ui-corrected` 該項與修訂操作 **2/2**；未放寬排程數值條件，沒有為通過修改產品時間。
- K423／反覆／裝飾音回歸：`k423` **9/9 通過**，包含 K423 既有3小節完整固定速度播放、重試、匯出與歷史重載；仍不擴大為全曲或真琴驗證。
- UI 最終有效不同案例為21項；不能說單一全套21/21的執行。所有紀錄：history reload一致、AudioContext已關閉、裝置權限請求0。800px畫面無水平溢出。
- `production`：實際 build＋preload、13個合成伴奏音完成、歷史重載、音訊清理、權限0；Python橋接為stub，不代表完整安裝版驗收。
- 初始 `ui-regression`、`ui-new`、`real-bach-replay` 因Vite未執行，`ERR_CONNECTION_REFUSED`，未進入功能測試；啟動本機服務後另建目錄重跑，不覆蓋失敗。

## 第6項的量化結果

### 合成音訊，有已知正解

每組64音／16小節，48kHz、2048 sample causal window、960 hop。三組合計4872幀；都是**合成單音PCM**，不是錄製的小提琴。每組64個確認起音。數值在 `synthetic-metrics/pcm-*.json`。

| 條件 | 時長 | 幀數 | 位置絕對誤差p95（四分音符拍） | 起音平均絕對誤差 | 最大起音誤差 |
|---|---:|---:|---:|---:|---:|
| 120 BPM固定 | 32.000s | 1598 | 0.0443 | 18.19ms | 21.33ms |
| 每音減0.5 BPM | 37.128s | 1855 | 0.0459 | 15.47ms | 28.71ms |
| 每音加0.5 BPM | 28.419s | 1419 | 0.0668 | 15.95ms | 27.51ms |

這些是跟譜位置／估計起音時間誤差，**不是伴奏聲學端到端延遲**。長停頓測試驗證失鎖後不繼續發聲，人工指定起點可重新取得證據；不宣稱任意停頓自動重入成功。既有單漏音復歸只處理受限的不同音高連續證據，不保證所有漏音與反覆定位。

### 真錄音，沒有人工逐音真值

沿用合法 John Garner Bach BWV1002第二樂章60秒，同一原始PCM及參考雜湊未變；來源／錄音CC BY3.0及譜面授權請見 `../real-classical-20261023/sources.json`。本輪沒有下載新素材。

`bach-running`：2998輸入幀。從錄音0秒強行對譜首，0.462667秒 `start_not_confirmed`。診斷用首音連續過去證據arm於0.721333秒後，2963幀分布：tracking237、coast158、hold2568；首次hold8.642667秒，`pitch_evidence_expired`。與既有基準8.643秒相同，**沒有改善**。395個有效計算幀p95約1.10ms、max1.90ms（只計本機推論時間）。資料集estimated alignment只作事後診斷，不作即時答案或準確率真值。

因此第6項當前為 **no-go：尚不能作為可靠真琴自適應伴奏交付**。應先擴充人工核對短句及失鎖案例，改進多候選定位／聲學特徵，再重做相同真錄音前後比較；不能單純放寬失鎖閾值讓它繼續播放。

## 操作與重現

```sh
cd /Users/kevinlin/樂譜改編
npm run dev
# 已有 renderer 服務時可 npm run build && npm start，避免重啟同埠服務。
npm run typecheck
npm test
npm run build
cd engine && .venv/bin/python -m pytest -q
```

1. 自動伴奏→載入示範（或K423短段，明確勾選裝飾音採主音練習）→固定速度。
2. 設定起始小節、結束邊界、輪數、休息、加速及兩聲部音量。先用靜音試跑，再按需求開啟伴奏聲。
3. 速度圖以展開後四分音符拍定位，勾漸變影響到下一點；pause在此拍起音前。修改後先檢查短段。
4. 錄音必須使用者勾選錄製及耳機確認，再按開始。停止後檢查兩軌，按確認保存才寫入獨立錄音庫。未保存的錄音不要離開／重載。
5. 真琴驗收仍需使用者：耳機、指定單音短段、先固定速度後跟奏；分別測穩速、慢下來、快起來、停頓、錯音、漏音。任何失鎖應立即靜音，手動選小節恢復。記錄結果，不把這份流程當已執行。

自動UI重現需先啟動Vite，輸出目錄必須全新：

```sh
SCORE_QA_OUTPUT=/tmp/score-qa-new-run node_modules/.bin/electron scripts/accompaniment-qa/ui.cjs
SCORE_QA_OUTPUT=/tmp/score-qa-new-build node_modules/.bin/electron scripts/accompaniment-qa/production.cjs
SCORE_QA_OUTPUT=/tmp/score-qa-new-bach node_modules/.bin/electron scripts/accompaniment-qa/replay.cjs
SCORE_ACCEPTANCE_OUTPUT=/tmp/score-qa-new-metrics npm test -- src/renderer/accompaniment/followerAcceptance.test.ts
```

## 本輪修改檔案

`src/renderer/accompaniment/`：
- 新增 `practice.ts`、`PracticePanel.tsx`、`practice.test.ts`：速度積分、範圍驗證、分段UI。
- 新增 `practiceExport.ts`、`practiceExport.test.ts`：範圍MIDI匯出。
- 新增 `RevisionsPanel.tsx`：XML副本／復原／分層註記。
- 新增 `takes.ts`、`TakesPanel.tsx`：分軌編碼、獨立IDB、回聽。
- 新增 `followerAcceptance.test.ts`：16小節事件及PCM、停頓重啟驗收。
- 修改 `session.ts`、`audio.ts`、`score.ts`、`AccompanimentWorkspace.tsx`、`accompaniment.css`：產品整合及時鐘／生命週期；本輪沒有修改 `follower.ts` 演算法。
- 修改 `scripts/accompaniment-qa/ui.cjs` 加4個案例；新增此報告與結果目錄。

既有音色模組、主播放器與其他工作區的未提交變更均不是本輪新作，不計入本輪成果。未承諾名琴資料庫、外放AEC、混合錄音聲源分離或自動反向EQ。
