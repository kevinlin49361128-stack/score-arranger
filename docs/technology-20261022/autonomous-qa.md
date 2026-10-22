# 自主測試與改善

2026-10-22，本機開發版。承接 PDF → MIDI 與技術升級工作；保留既有未提交變更，沒有 push、發布、重新打包安裝檔、使用實體麥克風或上傳資料。

## 已修正

| 問題與可重現條件 | 修正及驗證 |
| --- | --- |
| MIDI 的 GM 單簧管音色被當成移調記譜；實音 MIDI 72 再匯出變成 70 | MIDI 來源保留實音，已知實音的 stream 也不重複轉調；MusicXML 的 written → sounding 仍保留。合成 MIDI 往返與 MusicXML 單簧管測例均通過。parser 快取版本升至 3，讓先前解析結果自然失效。 |
| MIDI writer 中途失敗可能截斷既有目的檔 | 在目的目錄建立專用暫存檔，完成後以 `os.replace` 取代；失敗清理自己的暫存檔。注入部分寫入後失敗，原檔內容仍完整。匯出選項拒絕字串／整數冒充布林值。 |
| 60 ms 間隔的不同音高被 100 ms 起音去彈跳略過 | 音高改變立即送入跟譜；同音起音才去彈跳。合成 4 音序列正確走到第 4 音。這是演算法輸入測試，並非實體收音可辨識 60 ms 音符的承諾。 |
| 一個 33 ms 掉訊 frame 把持續同音當下一個音；Infinity 時間戳封鎖後續資料 | 同音需持續掉訊至少 80 ms 才視為重新起音，明確起音仍可推進；無效時間戳略過。回歸測試先失敗、修正後通過。 |
| 「穩定長音」偏選很安靜、較平穩的背景，而非較響的長音 | 一秒候選加上相對於持續電平的門檻，再比較電平變異；合成低電平 100 Hz 背景與有振幅變化的 440 Hz 長音，改選後者。仍為建議，不是已校準的噪音辨識，需試聽確認。 |
| 重複 stop、關閉尚未完成就 restart、舊授權較晚回來時，舊操作可能破壞新收音 | 使用 generation 與資源快照；同步移除舊資源參照後，才等待舊 AudioContext 關閉。舊請求只釋放自己的音軌，練習面板也略過已失效請求的錯誤回呼。無效擷取設定在要求收音前拒絕。單元測試與真實 AudioWorklet 的合成收音重啟均通過。 |

## 驗證結果

- TypeScript、production build、7 個本輪相關 TS／TSX 檔案 lint、`git diff --check` 通過。
- Vitest：22 個測試檔、128 項通過，包含新回歸案例。
- 相關 Python：196 項通過、1 項跳過。跳過是既有 server octave-shift 測例沒有適用問題；music21 在快取失效測例發出一則 DynamicWedges 匯入警告，測試通過。未宣稱全專案 Python 測試全部通過。
- Electron 開發環境：Worker 合成 A4 得 -9.0308998667 dBFS、440.005 Hz；AudioWorklet 合成 740 Hz、延遲授權取消、合成 660 Hz 快速停止／重啟、MIDI 對話框兩選項通過。
- Electron production `file://`：Worker 與 AudioWorklet 載入通過，沒有放寬 CSP。
- 真實 built preload → IPC → Python：Bach 範例匯出 1,640 bytes、`MThd` 標頭，表情與反覆選項保留；使用隔離 profile 與測試暫存輸出。
- 既有音色 UI：5 次保存、6.0206318388 dB 電平差、靜音、無效檔案恢復、A/B、模擬拒絕授權、合成錄音、換弦前後分組、重測範圍、舊歷史與重載通過。
- production build 仍有既有大型 chunk 與 Verovio externalization 警告；沒有在本輪任意重構第三方打包。

紀錄位於 `verification/autonomous-*`；`autonomous-reproduced.log`、`autonomous-monitor-before.log` 是修正前刻意重現的失敗，不是最新結果。最新版結果為 `autonomous-frontend.log`、`autonomous-python-final.log` 與四份 Electron 紀錄。

### 重跑方式

```sh
# 專案根目錄
npm run typecheck
npm test
npm run build
npm run dev

# 另一個終端；需 Vite 5173 與上述 build
node_modules/.bin/electron scripts/technology-qa.cjs
node_modules/.bin/electron scripts/technology-production-qa.cjs
node_modules/.bin/electron scripts/technology-ipc-qa.cjs
node_modules/.bin/electron scripts/timbre-qa.cjs

# Python 測試需從 engine 目錄執行
cd engine
.venv/bin/python -m pytest tests/test_midi_export.py tests/test_parser.py \
  tests/test_ir_serialize.py tests/test_ir_to_musicxml.py \
  tests/test_transposing_instruments.py tests/test_performance.py \
  tests/test_omr_workflow.py tests/test_omr_benchmark.py \
  tests/test_transkun_adapter.py tests/test_server.py tests/test_ensembles.py \
  tests/test_parse_disk_cache.py --no-cov -q
```

請完整重新啟動 Electron 開發視窗以載入 built preload。本輪未改套件依賴，也未重包 `dist/installers/20261022-local/`；既有 DMG／ZIP 不包含這些修正。

## 本輪修改檔案

- `engine/core/parser.py`、`engine/core/midi_export.py`、`engine/tests/test_midi_export.py`。
- `src/renderer/utils/onlineFollower.ts`、`onlineFollower.test.ts`、`pitchMonitor.ts`、`pitchMonitor.test.ts`。
- `src/renderer/timbre/segment.ts`、`segment.test.ts`。
- `src/renderer/components/MicPracticePanel.tsx`。
- `scripts/technology-qa.cjs`，本目錄 README、此報告及 `verification/autonomous-*`。

## 尚未驗證的界線

本輪改善的是資料正確性、失敗保護、跟譜輸入與收音生命週期。沒有新模型、真實 PDF 與人工答案，不能宣稱 OMR 準確率提升。真琴／實體麥克風、Transkun 模型推論、實際 LLM、20 頁 OMR 基準、OSMD 逐音定位與安裝版驗收仍未完成；原技術升級報告中的實驗工具維持實驗狀態。
