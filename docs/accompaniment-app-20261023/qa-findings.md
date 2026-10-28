# 自動伴奏產品 QA：實測結果與限制

執行位置為 `KevindeMacBook-Pro.local` 的 `/Users/kevinlin/樂譜改編`。本文件記錄 2026-10-23 本機隔離測試，不是安裝版、真麥克風或實體輸出驗收。原始錄音、原有使用者歷史及舊報告均未修改。完整執行清單見 `qa-run-inventory.json`，同一 Bach 樣本各候選比較見 `replay-comparison.json`。

最終產品來源候選於 12:29–12:30 通過 **16/16 UI 流程、兩次獨立完整合成示範、5/5 離線訊號測試**；12:39 的 MIDI 生命週期 UI 及 12:40 的最終 production build smoke 也通過。新檔案路徑改為由音訊時鐘釋出已可用 PCM；麥克風仍使用嚴格檢查缺段的 worklet。此改動讓檔案重播不依賴觀察到會倒退的 worklet currentFrame，但沒有宣稱修復真收音路徑。真錄音跟譜仍為 no-go（首段 8.643 秒即 hold），不能以合成示範取代真演奏驗收。

## 範圍與隔離

- 真實 React `AccompanimentWorkspace`、`Workbench`、WebAudio、AudioWorklet 執行於全新 Electron userData，WebContents 及命令列均靜音；每輪禁止實體裝置權限與第三方請求。
- 原譜匯入的 engine bridge 回應使用測試 stub，因此不把此項當成完整 Electron preload／Python 整合通過。新 MusicXML 本機檔案解析、音訊解碼、跟奏、取消與獨立歷史使用產品實作。
- 麥克風測試只有明確的 `NotAllowedError` 與等待中假 stream；測到取消後晚到 stream 的 `stop()`，從未呼叫原始 getUserMedia。所有實際裝置權限請求為 0。
- UI 的合成示範不是古典真錄音；真錄音 Bach 重播另列。沒有使用者小提琴的音色／弦間平衡、K423 真琴、閉迴路伴奏或端到端延遲驗證。

## UI 已通過的流程

最後完整 16 項流程見 `ui-final-results.json`（原始 run `12-29-26.300Z`），16/16 通過、14 個受觀察 AudioContext 全關閉、無 console error／外部裝置權限，產品 hash 前後穩定。除了以下早期 11 項與換曲／交接測試，補入：從長音中間 q4.25 開始仍完整完成 9/9 剩餘伴奏音至 q16；非法起點 -1／譜尾16、非整數預備拍1.5、BPM0 共4種條件不新增任何 AudioContext 或 mock mic 呼叫。

最後兩次完整示範（`12:29:26` 與 `12:30:12`）皆 13/13 起音、q16 完成、480 個 causal file adapter frame、worklet frame=0；逐 frame 驗證 `availableTime <= 接收時 audio.currentTime`，sequence 與 sample hop 連續。最終起音 schedule MAE=11.5598 ms、max=33.4701 ms，兩次分母各13；詳見 `ui-final-results.json`、`demo-repeat-results.json`。兩次測試沒有使用未來樣本，沒有可聽輸出，也沒有實體麥克風。

`ui-2026-10-23T12-03-13.254Z` 的 11/11 流程通過：示範／兩聲部選擇、固定速度開始停止與重試、手動起點與播放中 seek 清理、同一聲部拒絕、局部合成 AudioWorklet 跟奏、無效／有效 XML 重試、無效／有效錄音重試、模擬麥克風拒絕與恢復、等待權限時取消、完整原譜／改編譜載入、匯出與保存冪等性、歷史重載、工作區往返。11 個受觀察 AudioContext 全部關閉，沒有實際權限請求或 console error。800 px 視窗沒有水平溢位，截圖另存於本目錄。

後續加入的換曲快照失效測試通過：切換 activeTabId 後清空舊聲部與可開始狀態、關閉音訊、不再排舊譜。這個 case 在 `12-05-22`、`12-07-11` 兩次皆通過。

舊播放器交接於 `ui-2026-10-23T12-17-14.591Z` 通過。使用實際 `PlaybackControls` 與 Tone 本機合成器、6 秒 MIDI 測試 engine 回應；切換前 Transport 為 started、destination meter 線性值 0.004045，切換自動伴奏並等待 250 ms 後為 stopped、activePlaybackSide=null、meter=0。沒有下載取樣，沒有可聽輸出。這不是原譜轉 MIDI 的 Python 準確度測試。

## 找到並已修正的 XML 錯誤

無效 MusicXML 的錯誤原本會被吞掉：`loadXML` 先呼叫 `stop`，改變匯入 generation；驗證拋錯後外層 catch 認定是舊工作而不顯示。改為驗證通過後才停止舊工作，11 項 UI 回歸確認無效檔顯示錯誤且可重試有效檔。

## 舊 worklet 檔案路徑的失敗基準

舊 worklet 檔案路徑的完整 16 quarter／13 個伴奏起音測試共 8 次：3 次完成、4 次捕獲 sample sequence gap 後安全停止、1 次受測期間 HMR 清空快照而無效。這些是開發診斷執行，不是隨機成功率抽樣，不能挑選成功 run 宣稱穩定完成。

| 執行時間 UTC | 結果 | 證據 |
| --- | --- | --- |
| 12:05:22 | 無效／HMR | codeUnchanged=false，載入中改動導致 stop |
| 12:07:11 | 失敗 | 8/13 起音、287 frame、audio_sequence_gap；產品 hash 穩定 |
| 12:09:34 | 通過 | 13/13、16 quarter、525 captured=525 delivered、complete；hash 穩定 |
| 12:14:10 | 失敗 | 新音訊候選 4/13、147 frame；seq145→146 連續，但 firstSample140736→143232（+2496，預期+960） |
| 12:14:41 | 失敗 | 新音訊候選 4/13、151 frame；seq149→150 連續，但 firstSample145344→148096（+2752，預期+960） |
| 12:20:43 | 通過 | 13/13、526 frame、complete；加入 sourceGap 診斷，沒有 gap |
| 12:21:50 | 通過 | 13/13、525 frame、complete；沒有 gap |
| 12:22:12 | 失敗 | 3/13、106 frame；sourceGap=clock_jump，expectedSample104704、actualSample104576，倒退128 samples |

12:14 兩輪捕獲與交付的樣本位置一致，而且 frame.availableTime 不超前 receive 時的 AudioContext.currentTime，故不是主執行緒 future-frame guard 丟包；缺段已出現在 worklet 捕獲訊息。12:22 新增 process 診斷取得 currentFrame **倒退128 samples**（expected104704、actual104576、inputLength128），因此不能把它說成實際 PCM dropout 或麥克風漏音。尚未判明 Chromium 時鐘／圖更新／環境的深層原因。安全停止沒有被放寬。future-frame 小佇列修正解決的是另一個可重現單元邊界，不能聲稱它消除了這次失敗。

12:20 與 12:21 兩個成功 run 保存完整 schedule／cancel 事件，對13個最終未在起音前取消的事件，與已知合成音訊 startAt + quarter×60/100 比較：起音 schedule MAE **11.5598 ms**、max **33.4701 ms**（兩輪一致）。分母皆13；這是排程時鐘誤差，不是聲學起音或真mic latency。新產品示範與此前 shadow 20 音素材不同，不能宣稱同一基線從119ms改善為這個數值。失敗 run 未被納入完整起音統計，仍列於上表。

## OfflineAudioContext 真節點訊號測試

最終音訊候選 `offline-2026-10-23T12-30-35.612Z` 為 5/5 通過（本目錄 `offline-final-results.json`）。每 case 為 48 kHz／0.5 秒，直接呼叫產品 `AccompanimentAudio.schedule`，注入真正 OfflineAudioContext 節點及時鐘；只略過合成路徑不需要的錄音 worklet 載入。較早兩輪相同測例亦為5/5，但未刪除或覆寫其結果。

| 測例 | 實測 |
| --- | --- |
| 沒有 lease 不發聲 | 24,000 samples RMS=0、peak=0 |
| A4 合成與尾端釋放 | 440.0047009 Hz；訊號 RMS=0.02546296、peak=0.04368398；尾端 RMS=0 |
| renderer 不回呼時 lease 在 0.2 秒到期 | 到期前 RMS=0.03187386；0.21 秒後 RMS=0 |
| 未來音符取消 | 全段 RMS=0、peak=0 |
| 同音高獨立句柄／全停 | 取消其中一音後另一音仍有 RMS=0.02546297；cancelAll 後 RMS=0 |

此項測到輸出訊號與安全清理，沒有測到音箱聲音、弦樂音色逼真程度或硬體 latency。

## 真錄音因果逐幀診斷

使用原有合法 John Garner Bach BWV 1002 第二樂章錄音，來源、演奏與授權見 `../real-classical-20261023/sources.json`。所有候選使用同一個 60 秒／48 kHz PCM 與同一個 reference-only 編譯檔；沒有新增或改寫錄音。每次 2,998 個 frame，window=2048、hop=960，約 50 Hz。逐幀只使用已可取得的樣本；估計 alignment 在所有候選 pass 結束後才讀，沒有作為控制輸入。

直接 t=0 起步會在 0.462667 秒因開頭靜音安全 hold。另有「目前 frame 已支持第一個指定音」才 arm 的測試診斷，arm=0.721333 秒；這是 harness 輔助，不是宣稱產品已支援自動找開頭。

| 候選時間 | 第一個 hold（錄音秒） | 原因 | active frames | 計算時間 p95／max |
| --- | ---: | --- | ---: | --- |
| 11:57 | 1.722667 | implausible_attack_tempo | 49 | 0.8／1.6 ms |
| 12:00 | 2.942667 | pitch_evidence_expired | 110 | 0.7／1.2 ms |
| 12:06 | 4.542667 | pitch_evidence_expired | 190 | 2.5／4.8 ms |
| 12:15 | 8.642667 | pitch_evidence_expired | 395 | 1.0／1.8 ms |

最後候選 tracking=237、coast=158、hold=2568（首音 arm 後 2963 frame）。最後 anchor=7.75 quarter @7.861333 s，hold quarter=8.648980／BPM=69.0343。最近一次改善主要來自低音域頻帶反證修正；`single_note_recovery_pending` 有 7 frame，但 `confirmed_single_note_recovery` 為 0，不能宣稱此復歸在真錄音已成功。下一個目標 MIDI73 的證據不連續，後續 MIDI74 短暫支持候選，第二個後續目標 MIDI66 未支持，因而停止，沒有放寬 coast。

51 個估計小節標籤診斷由 mean absolute measure difference 4.5490／within-one 13，變為 3.0980／21；它包含大量 hold frame，且估計標籤不是人工真值，因此**不是準確率**。計算時間只統計仍 active 的 follower frame，不是即時串流佇列或真 mic 端到端 latency。仍無法完成 60 秒，真實演奏自動伴奏判為 no-go，需保留實驗標示與固定速度替代流程。

## 分母與重現

### 第一輪 production build smoke

`production-2026-10-23T12-32-36.156Z` 使用實際 `dist/renderer/index.html`、其 CSP、已輸出 JavaScript/CSS 及實際 built preload；main IPC 是隔離測試回應，沒有啟動 Python／雲端／既有主程序。實際畫面完成13/13示範（481 frame）、JSON匯出、摘要保存與reload一致、mock mic拒絕的繁中提示、返回樂譜；兩個 AudioContext 關閉、build hashes不變、無console/preload錯誤或外部請求。`capture.worklet-DXUlC_wK.js` 在實際CSP下成功載入兩次，測到模組載入，沒有宣稱真mic processing或硬體延遲。

此輪 script exit1 的原因是最後「不得有非預期裝置權限請求」斷言：整個既有App初次mount與reload各提出一次 `midiSysex`（兩次皆由隔離主程序拒絕），不是microphone。追查到始終mount的 `MeasureEditor` 無條件呼叫 `useMidiInput`，後者 mount 即 `navigator.requestMIDIAccess()`；此輪沒有點選MIDI或編輯器。產品流程通過與這項被捕獲的既有請求分開記錄，詳見 `production-baseline-results.json`。沒有允許裝置以繞過此失敗。

之後產品改為明確按「啟用 MIDI 輸入」才呼叫 Web MIDI，關閉／隱藏會解除訂閱。`ui-2026-10-23T12-39-01.736Z` 的實際 MeasureEditor + 全模擬 MIDIAccess 回歸為1/1通過：closed與visible初始皆0 request；3次明確啟用均傳 `{sysex:false}`；等待時關閉後晚到的access沒有掛listener；成功連線後關閉清除listener並close已接port；拒絕顯示錯誤且可重試。沒有真實裝置請求，結果見 `midi-ui-results.json`。重新build後的production smoke已另確認不再自動請求，見下一段。

### 最終 production build smoke

`production-2026-10-23T12-40-24.652Z` 為 **PASS，exit0**，完整結果見 `production-final-results.json`、前後對照見 `production-comparison.json`。Actual built renderer／CSP／preload 完成13/13、480 frame、q16的合成示範，載入同一 emitted worklet模組2次、匯出JSON、保存摘要並reload一致、mock mic1次顯示繁中拒絕提示、返回實際樂譜工作區；2個AudioContext全關閉。**真實權限請求0**、console error0、preload error0、外部請求0、build hashes不變。未點MIDI啟用、未開實體mic，沒有用允許權限繞過前一輪失敗。main IPC仍是隔離回應，故不宣稱完整Python／安裝版驗收。

截至上述結果，UI 有 63 個 case 執行，53 pass／10 fail；另有 3 次初始 harness 啟動失敗（服務未啟動／入口等待／缺少 Vite React refresh preamble），沒有混算為產品 case。10 個 fail 包含：已修 XML 問題 2、HMR 汙染 2、舊 worklet 檔案路徑捕獲 gap 4、舊播放器測試 fixture 未建立 tab 而被正常 TabStrip 初始化清空 2。兩次 fixture 問題修正測試準備後成功，未修改產品來遷就測試。這個累計包含不同開發候選與故障診斷，不能作為最終產品失敗率；最後伴奏候選為16/16，加獨立重跑的完整示範1/1、既有MIDI修正的獨立UI1/1。失敗與通過結果都保留於 `qa-run-inventory.json` 及忽略提交的原始 artifacts。

啟動既有 Vite 後，在專案根執行：

```sh
SCORE_QA_CASES=complete_synthetic_demo node_modules/.bin/electron scripts/accompaniment-qa/ui.cjs
SCORE_QA_CASES=legacy_player_handoff_stops_transport_and_output node_modules/.bin/electron scripts/accompaniment-qa/ui.cjs
node_modules/.bin/electron scripts/accompaniment-qa/offline.cjs
node_modules/.bin/electron scripts/accompaniment-qa/replay.cjs
```

每次輸出新目錄，拒絕覆蓋已存在的結果。測試過程不要修改產品來源以免 HMR 取消播放；產品 hash 前後一致性另有記錄。正式 build／單元測試與包裝結果由主控文件記錄，本文件不借用啟動成功宣稱功能通過。
