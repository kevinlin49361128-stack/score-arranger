# 最後自主驗證：檔案伴奏輸出與自然錄音覆核

本輪於 MBP `/Users/kevinlin/樂譜改編` 完成。沒有開實體麥克風、錄環境、修改使用者歷史、安裝套件、上傳、推送或重新打包。完整矩陣見 [acceptance.json](acceptance.json)。原始錄音與先前失敗報告保留。

## 實作結果

實驗檔案入口預設關閉。新增明確的「實驗檔案伴奏聲音」選項，只有使用者勾選並按開始才開聲音引擎；正式固定速度與原有麥克風模式未切成新候選。另有離線產生 WAV 預聽，HTML audio 不自動播放。停止、換檔、離開與取消啟用會停止並清除資源。

找到「位置確認成功、音訊卻被每次換音切斷」的實際問題。加入有界正常換音等待、恢復後尚未確認時禁止重新排程，以及只供此實驗入口使用的剩餘音長重接。不是把整體失鎖 timeout 放寬，也沒有降低確認信心門檻。

修改產品檔案：`SequenceShadowPanel.tsx`、`sequenceShadow.ts` / `.test.ts`、`session.ts` / `.test.ts`；新增 `shadowOutput.ts` / `.test.ts`，皆在 `src/renderer/accompaniment/`。實驗腳本在 `experiments/final-accompaniment-20261025/`。

## 測試與實際輸出

- 47 檔、446/446 Vitest 通過；typecheck、伴奏模組 Biome lint、build 通過。build 仍有既有大型 bundle 提示。此輪無 Python 產品變更，未重跑完整 Python suite。
- 真實 Web Audio 排程之 UI 停止與重試 2/2 通過，contexts 全部關閉、mic 呼叫 0；Electron process 和 window 雙重靜音，未在使用者環境自動出聲。見 `live-ui-final.json`。
- OfflineAudioContext 實際產生 PCM：440 Hz；120→180 BPM 排程；停止後間隔與尾段 RMS=0；重接正常。這個固定速度圖測試不能當自適應證據。見 `offline-output.json`。
- 受控 16 小節自適應 UI→解碼→因果跟譜→排程→離線 WAV：原先只有約 0.427 秒存活音長，修正後 27.269 秒；65 排程版本、64 正時長片段，WAV RMS 0.046334，峰值 0.174261。預聽 paused=true/autoplay=false。見 `known-render-ui-reattack.json`。
- 上項包含未預告停頓前的短預測聲，最新回歸為 18.51 ms，隨後取消；不能宣稱零錯誤伴奏。63/63 主奏確認與伴奏實際發音是不同指標。此素材現為開發回歸，不再稱獨立留出。

## 自然錄音：範圍完成不等於精準通過

沿用合法 Bach BWV1002 第六樂章、John Garner 錄音與既有譜；來源/授權見 `../real-classical-20261023/`，未新下載。完整展開參考核對沿用 `../sequence-shadow-20261025/reference-review.json`，569/569 音高時值吻合不代表演奏時序真值。

30 秒原檔、從 2.1 秒開始輸入，1391 因果幀：初始 90 BPM 在24幀後 missed_attack 安全停止；從首小節可覆核間隔估出的167 BPM 能跑到範圍結束，130個確認事件、最後reference index150。max compute8.5ms、dispatch lag13.17ms是本機檔案處理測值，並非真mic端到端延遲。未確認事件仍存在，240次排程/取消亦非240個正確音符。

獨立於 follower 輸出檢視頻譜，核對原檔2.08–3.70秒的9個音高轉換區間（B4、D5、F♯5、G5、E5、D5、C♯5、A5、G5）。見 `spectrogram.png`、`annotation-review.json`。採2048樣本中心窗，半窗約21ms，區間60–80ms，僅供離線覆核，沒有把未來窗用於因果推論。

最新9/9有確認，僅3/9估計起音落在覆核區間；其餘超出區間5.33–55.33ms。見 `reviewed-event-comparison-current.json`。先前版本2/9保留於`reviewed-event-comparison-final.json`，不要混用。約100ms抽樣UI trace不足做逐幀位置準確率。

具體標註阻擋：連奏的音高過渡、前音混響與MP3編碼，使頻譜無法唯一辨認「弓的實際起音」。目前能負責的是音高轉換區間，不能把資料集estimated alignment或自動頻譜峰當人工精確真值。最小請音樂人先覆核上述9音的起音定義與區間；完整16展開小節有139事件，`human-review-16bars.json`保留空時間欄、played、reviewer、comment，可填起音上下界，不必重新提供既有音檔。

## 1–6 範圍

1. 聲部/分段可用：兩角色音量與靜音、循環、預備拍、休息、加速、保存；K423僅核對3小節，不稱完整樂句現場驗收。
2. 校對可用但有限：原譜/副本、音高時值、同拍同時值part互換、人工路線展開、復原；不自動理解所有DC/DS/Coda，不支援任意多voice移音。
3. 預設速度圖可用；不冒稱即時AI。
4. 分軌錄音/保存重載/A/B已以隔離合成stream驗證；硬體同步與實際錄音未驗收。
5. 逐音指弓法、圖層、筆記、排練字母、提示/匯出可用；不是完整刻譜器。
6. 實驗檔案端可操作，精準自然跟奏與真琴未完成。新版候選尚未接到mic；此項是剩餘工程範圍，不能說只差使用者拉琴。前1–5的詳細限制與既有23項UI結果見 `../rehearsal-editing-20261025/README.md`；本輪沒有冒稱重新執行該23項。

## 啟動與最小協作步驟

專案根目錄執行 `npm start` 使用本輪 build；開發模式用 `npm run dev`。不要開舊安裝包當成此次新版。進入自動伴奏工作區，載入譜並指定主奏/伴奏，啟用「多候選檔案驗證」；輸入錄音起點和相近初始速度，先靜音驗證，完成後可離線產生預聽。要即時聽檔案伴奏必須自行勾選實驗聲音並開始。

自製 `16-bar-check.musicxml` / `.txt` 是72 BPM、16小節、A4–E5驗收素材，不是K423。使用者若願意，戴耳機主動錄製穩定速度、漸慢回速、第四小節後停2秒重進、第九小節漏一音等獨立take，再從檔案入口測。不得把此步稱為已做的真mic閉迴路驗收；新版候選mic橋接與硬體延遲需後續受控整合。

重現：`npm test`、`npm run typecheck`、`node_modules/.bin/biome lint src/renderer/accompaniment`、`npm run build`；Vite啟動後 `node_modules/.bin/electron experiments/final-accompaniment-20261025/live-ui-final.cjs`。其餘有界測試同目錄，報告保留各失敗版本。Python標註比較可跑 `python3 experiments/final-accompaniment-20261025/compare_annotations_current.py`。
