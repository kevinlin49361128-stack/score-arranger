# PDF → MIDI 與技術升級第一版

2026-10-22，本機開發版。保留原有未提交工作，沒有 push、發布、改寫記憶或上傳樂譜。上一輪 `dist/installers/20261022-local/` 安裝檔尚不包含本輪修改；本輪沒有重新打包 DMG。

## 可以直接操作的部分

1. **原譜 MIDI**：載入／校對完成 PDF 後，在「匯出 → MIDI（原譜／改編譜）」選原譜，不必先改編。匯出階段直接讀原始 MusicXML，保留 music21 可處理的結尾／跳躍資訊；不以較簡化的 IR 取代原稿。PDF 辨識仍可能讀錯，並非無需校對。
2. **明確的演奏政策**：預設按譜面一次；可選依反覆展開、套用試聽表情。修正 music21 MIDI writer 會隱式展開反覆，導致「一次」選項失效的問題。表情處理共用 `prepare_midi`；原譜、快取與記譜資料不被修改。
3. **改編的單純反覆**：parser／IR／music21 與直接 MusicXML writer 保存前後反覆、次數；改編建立目標小節時延續條線及速度。parser 持久快取版本初升至 2；自主測試修正 MIDI 實音後升至 3，舊快取自然失效，沒有刪除舊資料。複雜結尾／跳躍尚未完整進入目標 IR，有此來源標記時拒絕展開改編 MIDI，改用原譜或按譜面一次，避免悄悄猜測。
4. **音色背景分析**：FFT 在專用 Worker 執行；原始 sample buffer 不轉移／正規化。新增「建議穩定長音區段」，以電平穩定的一秒區段作候選，估計基頻並提示與手動標記音高的差異。仍需使用者試聽與確認，不自動修改弦別／音高。
5. **練習收音**：AudioWorklet 依音訊時鐘擷取原始 frame，Pitchy 在收到 frame 時做單音基頻估計。保留明確開始／停止，音訊不落地；新增等待授權期間取消的清理。這不等於把所有音高計算都移到音訊執行緒。
6. **串流跟譜**：新的 banded edit-DTW 記錄已消耗的時間戳；新的起音可以區分連續同音，持續音不反覆推進。容忍插入／略過，低匹配度不更新內部位置；樂譜更換會重建對齊狀態。只追既有抽出的單旋律，尚無完整節拍／速度狀態模型，亦不支援多樂器混合音的精準對齊。
7. **結構化改譜**：本機 Ollama 改譜請求附帶 JSON Schema；所有供應者回應均再經本機結構、聲部、座標、數值與操作清單驗證。越界不再悄悄夾到其他小節。保留既有預覽、使用者套用與引擎驗證流程。未自動切換模型或呼叫付費服務。

舊開發視窗可能仍載入舊 preload；會要求重新啟動，而非忽略新匯出選項。主程式可用 `npm run dev` 啟動，完整功能需要 Electron／Python，瀏覽器展示頁不能代替 IPC。

## 可執行的實驗工具

### Verovio 音符時間圖

改編完成後，「匯出 → 匯出音符時間圖（實驗）」下載 JSON。使用現有 Verovio `renderToTimemap`，可保留同一音符在反覆中的重訪。`scoreTiming.ts` 可依播放時間取得發聲 ID。

此階段尚未把這些 ID 接到 OSMD 音符游標，也沒有把它們對應到原 PDF 的辨識座標；不可當成已完成逐音校對定位。[Verovio API](https://book.verovio.org/toolkit-reference/toolkit-methods.html)

### CP-SAT 局部樂句分配

`core/phrase_solver.py` 的一個變數對應整個樂句，避免樂句中途換演奏者；重疊樂句不能分給同一演奏者。輸入候選須先由現有音域／可演奏性檢查確認，實驗求解器本身沒有重新實作弦樂和弦、弓法等完整規則，也不會自動套用、取代定向修復。

OR-Tools 9.14.6206 從官方 PyPI 安裝於 `/tmp/score-tech-eval-20261022` 的 Python 3.12 venv，約 196 MB；沒有加入核心或安裝版依賴。選擇固定可重現版本，未宣稱為最新版本。依賴清單見 `solver-environment.txt`。

```sh
/tmp/score-tech-eval-20261022/bin/python engine/scripts/phrase_solver_eval.py \
  docs/technology-20261022/phrase-example.json \
  --output /tmp/phrase-cp-sat.json

# 無新依賴的小型獨立基準（限制 100,000 組合）
engine/.venv/bin/python engine/scripts/phrase_solver_eval.py \
  docs/technology-20261022/phrase-example.json --backend exhaustive \
  --output /tmp/phrase-exhaustive.json
```

固定合成例最小代價 2，兩求解器提案相同。另 12 個可行合成例的最小代價一致，無解案例正確回報 INFEASIBLE；見 `phrase-*.json` 與 `solver-verification.json`。沒有真實總譜改編品質結論。[官方 CP-SAT](https://developers.google.com/optimization/cp/cp_solver)

### Transkun 鋼琴錄音轉譜

「檔案」選單可選 Basic Pitch／Transkun。Transkun adapter 要求獨立 CLI 與本機權重、config，否則顯示未就緒原因；不自動下載。設定：

```sh
SCORE_ARRANGER_TRANSKUN=/絕對路徑/獨立環境/bin/transkun
SCORE_ARRANGER_TRANSKUN_WEIGHT=/絕對路徑/本機權重.pt
SCORE_ARRANGER_TRANSKUN_CONF=/絕對路徑/模型設定.json
```

設定須由使用者在啟動 App 前提供。本輪**沒有安裝 Transkun 或取得／執行模型權重**。測試以 stub CLI 驗證參數、失敗處理、原始 MIDI 保留與 MusicXML 轉換；不代表鋼琴實錄準確率。預設 CPU、600 秒上限，仍是同步轉譜，尚未新增此流程的 GUI 取消功能。僅鋼琴候選，不承諾混合管弦樂辨識。[官方 Transkun](https://github.com/Yujia-Yan/Transkun)

## OMR 評估集與尚缺的資料

`omr-benchmark.template.json` 建立 20 頁槽位，分為乾淨印刷、舊掃描、鋼琴、管弦樂及跨頁；目前所有頁面均標記未核對，沒有捏造原稿或答案。`omr-benchmark-status.json` 明確回報 awaiting_reviewed_ground_truth。

填入人工確認的每頁 MusicXML、候選、引擎名稱、可選聲部名稱對應、修正分鐘數及耗時後執行：

```sh
PYTHONPATH=engine engine/.venv/bin/python -m core.omr.benchmark \
  docs/technology-20261022/omr-benchmark.template.json \
  --output /tmp/omr-benchmark.json
```

評估以聲部、絕對起音、時值及音高完全一致的事件計數，輸出缺少／變更、多出／變更及 F1；不是感知品質評分，也不自動做聲部匹配。跨頁或小節偏移可能造成大量差異，需先確認對齊。人工修正時間沒有填就保持 null，不以推論耗時冒充。

Audiveris 仍為預設；沒有升格 SMT／LEGATO、自動融合模型、安裝 homr 或導入商用數位 PDF 解析器。真實問題 PDF、人工答案與修正工時尚缺，不能宣稱這輪提高了 OMR 準確率。

## 驗證證據

後續自主測試的修正與最新驗證結果見 [autonomous-qa.md](autonomous-qa.md)。以下數量為技術升級初次驗收紀錄。

- 前端 121 項 Vitest、TypeScript 與 build 通過；模組 lint 通過。保留既有大型 chunk／Verovio externalization 警告。
- 相關 Python 測試分批通過；最終整合組合 190 通過、2 跳過。跳過原因為核心環境沒有可選 OR-Tools，以及既有測例沒有 octave-shift 適用 issue；CP-SAT 另於隔離環境實跑。
- 合成 MIDI：反覆三次 2→6 音、按譜面一次 2 音、第一／第二結尾 C-D-C-E、連結線合併、弱起、B♭單簧管實音、速度標記、原檔不變、表情版與試聽事件一致。
- 真實 built preload → IPC → Python：不用 arrangement，匯出 Bach 範例 MIDI，1640 bytes、MThd 標頭；兩選項通過 IPC 保留。儲存對話框指定測試暫存路徑，沒有覆寫使用者檔案。
- Worker 合成 A4：RMS -9.0308998667 dBFS、基頻估計 440.005 Hz；AudioWorklet 合成 740 Hz 擷取通過、停止釋放、延遲授權取消通過。測試未使用實體麥克風。
- production `file://` 的 Worker／AudioWorklet 通過，修正小型 worklet 被 Vite inline 成 data URL 而不符合現有 CSP 的打包風險；未放寬 CSP。
- 既有音色流程 5 次保存、6.0206318388 dB 差、靜音、無效檔案恢復、A/B、模擬拒絕、合成錄音、舊歷史重載均通過。
- Ollama 請求測試使用 mock fetch，驗證 Schema 真正帶入請求與本機拒絕非法操作；**尚未向實際 LLM 服務發請求**。
- 原生 Electron 檢查未改編原譜可開 MIDI 對話框，畫面為 `midi-dialog.png`。首次舊 preload 檢查發現 contextBridge proxy 的 function.length 不能作版本判斷；已改用明確 capability，並以 built preload IPC 測試通過。

執行：`node_modules/.bin/electron scripts/technology-qa.cjs`、`technology-production-qa.cjs`、`technology-ipc-qa.cjs`（前兩個需 Vite／production build；IPC 測試需 build 與 Vite）。測試 App 使用隔離暫存 profile。紀錄存於本目錄 `verification/`。

## 修改範圍

- MIDI：`core/midi_export.py`、`parser.py`、`ir.py`、`ir_to_music21.py`、`ir_to_musicxml.py`、`arranger.py`、`server.py`；main／preload／bridge／renderer 型別；`MidiExportDialog`、`ExportMenu`、`ExportPanel`、Workbench 匯出啟用條件。
- 音訊：`analysis.worker.ts`、`backgroundAnalysis.ts`、`segment.ts`、`TimbreWorkspace.tsx`、`pitch-capture.worklet.js`、`pitchMonitor.ts`、Vite worklet 資產設定。
- 跟譜：`onlineFollower.ts`、`MicPracticePanel.tsx`。
- Schema：`shared/editPlanSchema.ts`、`main/llm.ts`。
- 實驗／評估：`scoreTiming.ts`、`pdfExport.ts`、`phrase_solver.py`、`phrase_solver_eval.py`、`amt/transkun.py`、`omr/benchmark.py`、Toolbar 引擎選擇、相關測試與 QA 腳本。
- 打包設定排除 `dist/installers/**`，避免下次把前一輪的 DMG／ZIP 再包進 App；沒有刪除既有安裝檔。

尚未做真琴／實體麥克風／專業演奏、Transkun 實錄、真實 LLM、20 頁 OMR 準確率、完整 OSMD 逐音定位或本輪安裝版驗收。

## 合成 OMR 評估（2026-10-22 補）

`engine/scripts/omr_synth_eval.py`：公有領域 MusicXML → Verovio → Chrome PDF → Audiveris 5.11 → `benchmark.py`。答案是渲染來源本身，所以只代表**乾淨印刷的樂觀上限**，manifest 標 `synthetic: true`；舊掃描、管弦樂總譜仍需人工核對（上方 20 頁槽位）。輸出在 `evaluation/omr-synth/`。

### 合成評估結果（Audiveris 5.11，8 案例，固定種子可重現）

| 類別 | 曲目 | 完全一致 F1 | 不計起音 F1 |
| --- | --- | --- | --- |
| 乾淨印刷 | BWV 66.6 | 1.000 | 1.000 |
| 乾淨印刷 | BWV 277 | 0.368 | 1.000 |
| 乾淨印刷 | chorale 024 | 0.656 | 0.684 |
| 乾淨印刷 | BWV 269 | 0.004 | 0.582 |
| 鋼琴 | WTC1 前奏曲 | 0.031 | 0.850 |
| 管弦（5 聲部、6 頁） | BWV 1047 慢板 | 0.414 | 0.415 |
| 老掃描（劣化） | BWV 66.6 | 0.019 | 0.228 |
| 老掃描（劣化） | WTC1 前奏曲 | 0.044 | 0.673 |

「老掃描」是對渲染 PDF 做 150dpi 點陣化、0.8° 歪斜、模糊、雜訊與降對比，**只是壓力測試的代理，不是真實舊掃描**。結論：乾淨印刷音高大致可讀，但起音／小節結構常與來源不一致；同一曲劣化後從 1.000 掉到 0.228，說明掃描品質是主要風險。真實舊掃描與實際管弦樂總譜仍須人工核對 ground truth（上方 20 頁槽位）。
