# 自動伴奏 App 整合（2026-10-23）

本輪在 `KevindeMacBook-Pro.local` 的 `/Users/kevinlin/樂譜改編` 實作，可從既有 Score Arranger 的「自動伴奏」分頁操作。固定速度排練、合成示範、本機錄音測試、明確啟動的麥克風流程、音源排程、停止／重試與獨立歷史已接入產品。**跟隨真實演奏仍屬試驗：目前唯一 Bach 60 秒錄音未完整通過，不應稱為可可靠現場演出的自動伴奏成品。** 本報告以最終各 JSON 與測試 log 為準。

## 如何使用

既有依賴已在 MBP，這次沒有安裝套件。從專案目錄執行：

```sh
cd /Users/kevinlin/樂譜改編
npm run dev
```

若 5173 已由本專案的 renderer 開發服務占用，沿用該服務並執行 `npm start` 開啟主程式，避免啟動第二套 Vite。開啟主程式的「自動伴奏」→「載入示範」。預設靜音；需試聽時勾「發出伴奏聲音」。要用自己的譜，載入完整原譜、改編譜或 MusicXML，再明確選擇主奏與伴奏。壓縮 MXL／MIDI 先經原有樂譜匯入流程。單獨的 `timbre/preview.html` 是先前音色預覽，不是主程式入口。

固定速度模式依指定 BPM 播放；合成示範與錄音模式測試跟譜。錄音起點必須對齊所選譜面位置。麥克風模式需使用者選取、確認耳機並按「啟動麥克風跟奏」才要求裝置；本輪沒有開實體麥克風，也沒有驗證耳機閉迴路。伴奏用本機三角波合成音源，並非真中提琴取樣。預備拍目前為視覺倒數。

## 實作邊界

- 樂譜編譯：明確的兩個 part、四分音符拍單位、弱起、簡單反覆 occurrence、穩定來源座標、連音與和弦、固定譜面力度。載入原譜時請引擎提供全譜，不拿畫面分頁代替。延長記號在音符結束後停止，人工選新起點。
- 拒絕尚未可靠支援的譜：多 voice／staff、backup／forward、移調、跳躍／複雜反覆、裝飾音、微分音、速度改變等；不猜測、盲合併聲部或修改原譜。
- 跟譜：現有 Pitchy 加有界的頻譜佐證、連續證據與時序檢查，分開估計 phase 和 tempo。只跟所選主奏，伴奏輸出不送入分析。低信心有限 coast 後 hold；hold 不自動恢復。單漏音復歸須後續兩個不同音高與合理時序，不能靠猜測連跳。
- 輸入分流：檔案／示範使用依 AudioContext 時鐘進行的因果 PCM 重播，只交付當時已可取得的樣本，不把已解碼資料重新經 worklet 擷取；超過 150 ms 延遲即停止。麥克風仍用 AudioWorklet，保留 sample index 異常停止。原 worklet 檔案測試曾抓到時鐘倒退 128 samples，深層環境原因未確認；新檔案路徑通過不能當作麥克風已修好。
- 排程：獨立 WebAudio 時鐘、每音 handle、短視窗可撤回事件、40 ms 提交邊界、transport epoch、停止與切換清理。音訊時鐘上的 200 ms 發聲租約到期會靜音，即使 renderer 卡住也不任由長音持續。
- 保留：舊樂譜、音色與歷史；伴奏摘要使用獨立 localStorage key，最多 20 次，重複保存不重複新增。音檔不寫入歷史。JSON 可匯出本次設定、編譯音符與狀態 trace；不是自動評分。
- 既有播放交接：離開樂譜時停止 Tone transport，切斷舊音源／尾音並失效化晚回來的初始化結果；返回後可重新播放。隱藏的原練習收音也會收到停止事件。
- MIDI 輸入：修正編譯後主程式啟動／重載時，隱藏的小節編輯器自行要求 MIDI 權限的原有問題。只有在可見編輯器按「啟用 MIDI 輸入」才請求 `sysex: false`；取消、關閉、離開工作區、隱藏視窗後停止，晚回應不能復活舊連線。熱插拔與鍵盤改譜保留；本輪只用假 MIDIAccess，不操作硬體。依 [Web MIDI 規格](https://www.w3.org/TR/webmidi/)，加入輸入事件監聽會隱式開啟 port，因此啟用前也不掛監聽。

這是新 TypeScript 產品 adapter，**不是把 Matchmaker probe 切成產品預設**。原 Matchmaker 研究腳本、Python 3.12 隔離環境與基準結果保留。產品未新增 LLM 即時推論、模型下載或第三方服務。

## 驗證與原始證據

| 最終檢查 | 結果 |
| --- | --- |
| TypeScript typecheck | 通過 |
| 全專案 Vitest | 33 檔、279／279 通過 |
| Biome lint | 175 檔、無錯誤；既有 main/index.ts 一項 template literal 提示 |
| 生產編譯 | 通過；worklet 保留為獨立 JS 檔 |
| 編譯後主程式流程 | 最終 exit 0：13／13 示範、匯出、保存／重載、模擬麥克風拒絕、返回樂譜均通過；實際裝置權限請求 0 |
| 最終完整 UI | 16／16 通過，14 個受觀察 AudioContext 全部關閉 |
| 最終檔案 adapter 完整合成示範 | 2／2 次完成，每次 13／13 伴奏起音；各 480 個 frame |
| 從 q4.25 長音中間開始 | 9／9 剩餘伴奏音至 q16；起點前音符不混入 |
| 無效數值的裝置前置檢查 | 4 條件均不新增 AudioContext、不呼叫麥克風 |
| MIDI 明確啟用與取消 | 10／10 隔離單元測試；實際 MeasureEditor 的 mock 權限／晚回應／關閉流程通過 |
| OfflineAudioContext 實際音訊圖 | 5／5 通過 |
| 真錄音完整跟奏 | 未通過；同一 Bach 60 秒於 8.643 秒 hold |

合成示範的 13 個最終已提交起音，對已知 PCM 開始時刻加譜面拍點計算，schedule MAE 11.560 ms、max 33.470 ms。此為本產品原創示範的數位排程誤差，兩次均相同；不是實體聲學延遲，也不能和另一個 20 音 shadow fixture 直接算改善率。最終 file adapter 逐幀均滿足 `availableTime <= receive AudioContext.currentTime`，sample hop 連續；沒有繞過麥克風的 worklet 異常檢查。

編譯仍有既有 Verovio `node:module` browser externalization 與大 chunk 提示；沒有為這些提示安裝依賴或調整既有渲染架構。

編譯後驗證使用實際 `dist/renderer/index.html`、產品 CSP 與 `dist/main/main/preload.js`，在獨立 Electron 中以假的主程序 IPC 回應隔離 Python／OS 操作。最終 `production-2026-10-23T12-40-24.652Z` 完成 480 個檔案 frame、13 個伴奏音、q16；worklet JS 可載入、2 個 AudioContext 全關閉、無 preload error、build hash 前後一致。它證明編譯後前端／preload 的流程，不冒稱完整打包安裝、真 Python IPC 全鏈或實體裝置驗證。

驗證分開記錄：

- [qa-findings.md](qa-findings.md)：UI／音訊測試發現與限制。
- [qa-run-inventory.json](qa-run-inventory.json)：所有執行、失敗與 setup 問題，保留分母。
- [ui-final-results.json](ui-final-results.json)：最終 16 項 UI 流程；[demo-repeat-results.json](demo-repeat-results.json) 為獨立第二次完整示範，[midi-ui-results.json](midi-ui-results.json) 為追加 MIDI 明確啟用測試。早期 `ui-results.json` 保留。
- [offline-final-results.json](offline-final-results.json)：真正 OfflineAudioContext 最終輸出驗證，5／5；早期 `offline-results.json` 保留。
- [production-final-results.json](production-final-results.json)：編譯後流程；[production-comparison.json](production-comparison.json) 保留首輪 MIDI 啟動請求失敗與修正後比較。
- [replay-comparison.json](replay-comparison.json)：同一 Bach 原始資料與參考、各版本雜湊及前後結果。
- [workspace-final.png](workspace-final.png)、[workspace-compact-final.png](workspace-compact-final.png)：最終實際介面截圖；早期截圖保留。

UI 使用獨立 Electron 暫存 profile、拒絕裝置權限、視窗靜音；真 React／WebAudio；麥克風拒絕和晚回應用 mock。早期 worklet 檔案測試與最終因果檔案 adapter 分列，不混為同種通過。沒有讀寫使用者實際歷史。舊播放交接測試的 MIDI 回應是測試 stub，但播放器與 Tone 音訊圖是產品程式。

離線輸出：A4 測得 440.0047 Hz，RMS 0.025463、peak 0.043684（線性數位振幅）；沒有削波。取消前置音符、租約逾期、cancelAll 後的尾段 RMS 皆為 0；同音高重疊音符可分開取消。這是數位音訊結果，沒有校準 SPL 或聲學端到端延遲。

### 真錄音：仍未通過

唯一不同錄音為 John Garner 演奏 Bach BWV 1002 第 2 樂章，使用前 60 秒、48 kHz PCM、2048 samples／frame、960 samples／hop，共 2998 幀。錄音 CC BY 3.0，譜為資料集宣告 Public Domain；來源與版本詳見 [原素材清單](../real-classical-20261023/sources.json)。重跑不同版本不算新增素材。

這是**離線逐幀因果模擬**；每幀只使用當時已可取得的樣本，完成推論後才讀資料集估計 alignment 作診斷。不是實時麥克風、不是人工核對節拍真值，也不報音樂準確率。若直接從錄音 0 秒對譜首，因起奏前靜音在 0.463 秒安全停止。診斷 harness 以已知首音的連續過去證據啟動於 0.721333 秒，這項自動 arm 不在產品 UI 偷偷啟用。

| 相同因果首音 arm、同一 60 秒素材 | 首次 hold（錄音時間） |
| --- | ---: |
| 初版產品候選 | 1.723 s |
| 多起音間隔速度估計 | 2.943 s |
| 有界次諧波頻譜佐證 | 4.543 s |
| 低音域鄰半音反證修正／最終候選 | 8.643 s |

最終 arm 後 2963 幀：237 tracking、158 coast、2568 hold；395 有效計算幀 p95 約 1.0 ms、max 1.8 ms，僅為本機離線計算時間。最後在 q7.75 的 C♯4 後，下一 C♯5 有八度曖昧；後續 D5 單一證據不足以確認再下一 F♯4，故 `pitch_evidence_expired` 停止。單漏音復歸成功 **0 次**、候選 **7 幀**；不能把跟得較久說成復歸成功。

獨立研究探針 [analysis-next](../../experiments/accompaniment-shadow-20261023/analysis-next/README.md) 的 Matchmaker 首音 gate／音符邊界實驗有不同結果，但未接入產品，其 20 音合成誤差及資料集估計標籤結果不能代替本產品 13 音示範或真琴成績。

## 尚未驗證／阻擋

- 真琴、實體麥克風權限與裝置、耳機閉迴路、聲學端到端延遲、外放回授：未測。
- K423：尚無合法取得並人工核對的對應短譜，不稱為 K423 驗證。開啟 IMSLP 已確認公版的 1879 Breitkopf 檔案資訊 `https://imslp.org/wiki/File:PMLP54153-Mozart_Werke_Breitkopf_Serie_15_KV423.pdf` 時轉到 Bot Check，要求「verify you are human」；停止該動作，未繞過、未下載。官方 DIME 尚未取得可核對版本的 MEI 檔案。
- 真錄音跟譜尚未穩定；目前可用固定速度排練，跟奏維持試驗標示。下一步應擴充可人工核對的多樣短段與聲學特徵／多候選對位，而非為單一 Bach 放寬停止條件。
- 未推送、部署、重新打包或更動已安裝版本；原先的禁止重新打包範圍保留。本輪交付是可運行原始碼與本機編譯產物。

## 修改檔案與重現

新增模組 `src/renderer/accompaniment/`：`score.ts`／`demo.ts`（編譜與原創示範）、`follower.ts`、`audio.ts`／`capture.worklet.js`、`session.ts`、`storage.ts`、`AccompanimentWorkspace.tsx`／`accompaniment.css`，以及 compiler／follower／audio／session 的測試。

既有檔案修改：`Workbench.tsx`、`PlaybackControls.tsx`、`MicPracticePanel.tsx`、`useInstrumentEngine.ts`，並新增後者的生命週期測試；`vite.config.mts` 保留 worklet 為同來源獨立檔，避免打包成 data URL 違反 CSP。Python 產品引擎沒有修改。

編譯後檢查另修 `hooks/useMidiInput.ts`、`components/MeasureEditor.tsx` 與 `utils/i18n.editing.ts`，新增 `hooks/useMidiInput.test.ts` 的 10 項隔離生命週期測試。首輪生產編譯 UI 的伴奏與歷史流程雖通過，仍因初始化／重載時的兩次 MIDI 權限請求而 exit 1；測試全部拒絕，未取得實體裝置。此結果保留，不改測試規則來掩蓋，修正產品的啟用時機後重驗。

新增驗證工具 `scripts/accompaniment-qa/`，用法見 [測試說明](../../scripts/accompaniment-qa/README.md)。研究診斷獨立放在 `experiments/accompaniment-shadow-20261023/analysis-next/`。舊實驗／報告與未提交變更均保留。

```sh
npm run typecheck
npm run lint
npm test
npm run build
cd engine && .venv/bin/python -m pytest -q
```

完整 Python 測試首輪從 repository root 執行，1344 passed／5 failed／3 skipped；5 個失敗均與相對 fixture／子程序 import 的工作目錄有關。依 README 從 `engine/` 重跑該 5 項，5／5 通過。綜合為 1349 項通過、3 項 skip；不是宣稱首輪零失敗。

3 個 skip 已單獨核對：缺少 `tests/fixtures/sample.pdf`、未安裝可選 OR-Tools、樣本沒有可套用 octave shift 的 issue；未為此安裝新依賴。log 保存於本目錄 `logs/`。
