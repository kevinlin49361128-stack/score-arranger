# 真實古典素材測試

2026-10-23；測試版本 `4559b82`，Score Arranger 0.1.119。本輪以實際演奏檔案和缺陷報告為主，沒有修改產品程式、安裝工具／模型、開啟實體麥克風、覆寫使用者歷史、套用改譜、上傳、push 或重新打包。

## 素材、來源與授權

共 **3 段不同真實演奏，368.592 秒（6 分 8.6 秒）**。同一鋼琴演奏的兩種編碼，以及小提琴節錄，不重複算成新演奏。下載檔案 URL、bytes、SHA-256 與資料集固定 revision 見 [sources.json](sources.json)。原檔在專案 `test-data/real-classical-20261023/`，由該目錄的 `.gitignore` 排除，沒有把錄音納入產品或安裝版。

| 素材 | 原始編碼／長度 | 音訊授權 | 樂譜授權、對應性 |
| --- | --- | --- | --- |
| Bach BWV 1002 第 2 樂章 Double，John Garner，小提琴獨奏、單音旋律 | MP3 320 kbps、44.1 kHz、stereo；191.714 秒 | Bach Violin Dataset 的 `audio/john-garner/LICENSE` 明示 John Garner，CC BY 3.0 | 資料集 `scores/LICENSE` 明示 Public Domain。對應 movement MusicXML；展開反覆後 760 音與該資料集 note CSV 音高逐項一致。 |
| Bach BWV 1002 第 6 樂章 Double，John Garner，小提琴獨奏、單音旋律 | MP3 128 kbps、44.1 kHz、stereo；108.305 秒 | 同上 | 對應 movement MusicXML，展開後 569 音與 note CSV 一致。原檔起點需加 `info.csv` 所列 1 秒，不能直接套用裁切後 alignment。 |
| Bach BWV 988 Goldberg Variations，第 4 變奏，Kimiko Ishizaka，鋼琴真實演奏 | FLAC 96 kHz／24 bit／stereo，及 MP3；同一演奏均 68.573 秒 | Open Goldberg 計畫聲明所有使用皆可；Internet Archive 下載項明示 CC0 1.0 | 同項目提供 CC0 PDF，取原 PDF 第 9 頁，對應第 4 變奏。沒有這次演奏的逐音時間 ground truth；譜面裝飾音、反覆與演奏處理不視為完全相同的時間答案。 |

主要來源：[Bach Violin Dataset 下載與逐檔授權說明](https://salu133445.github.io/bach-violin-dataset/download.html)、[固定版本 John Garner 授權](https://github.com/salu133445/bach-violin-dataset/blob/36d687439af24112722e9f0832dfe2157280883c/bach-violin/audio/john-garner/LICENSE)、[參考譜授權](https://github.com/salu133445/bach-violin-dataset/blob/36d687439af24112722e9f0832dfe2157280883c/bach-violin/scores/LICENSE)、[Open Goldberg 官方說明](https://opengoldbergvariations.org/)、[下載項及 CC0 聲明](https://archive.org/details/OpenGoldbergVariations)。小提琴資料集元資料列原始來源為 Musopen；本輪直接取授權資料集提供的檔案，未擷取 YouTube 音軌。

Bach Violin 的 alignment 是**估計對齊**，不是人工核對答案。已修正本輪測試工具最初漏加第 6 樂章 1 秒來源偏移的問題；最終 `audio-results.json`、`follow-trace.csv` 使用修正後資料。第 2 樂章尾段估計長音位置與實際基頻仍不一致，保留為對齊可靠性反例，沒有把差異算成 App 音高錯誤率。

## 實際執行結果

| 測試 | 結果 | 證據與範圍 |
| --- | --- | --- |
| 解碼、背景分析 | PASS：5 個檔案版本 | 2 個原始小提琴 MP3、90 秒 WAV 節錄、鋼琴 FLAC／MP3。原始 FLAC／MP3 的 68.573 秒長度一致。Chromium AudioContext 解碼至 48 kHz；這是解碼／重取樣，沒有正規化。 |
| UI 匯入 | PASS：4 次；1 次按限制拒絕 | 191.714 秒原曲被現有 180 秒上限拒絕，錯誤可見且可恢復。另以既有 ffmpeg 製作原檔前 90 秒 PCM 16-bit stereo 節錄，不正規化、不改原檔。其餘 3 個檔案版本可匯入。 |
| 原檔保存、重複操作、歷史重載 | PASS：4 筆 | 真正操作 React 的匯入、建議、分析保存、切換比較；4 筆原始 Blob 的 SHA-256 與匯入檔一致，重新載入仍 4 筆。使用隔離 Electron userData／IndexedDB。 |
| RMS、頻譜重心 | PASS：獨立數值核對 | ffmpeg 解碼＋NumPy FFT 核對同一區段的第一聲道。5 個檔案 RMS 差最大 0.00107 dB，Hann 功率加權頻譜重心差最大 3.37 Hz，均在預先設定 0.05 dB／10 Hz 容許值內；非 dB SPL 或跨設備聲學校準。 |
| 自動「穩定長音」建議 | FAIL：不能保證音高穩定 | 小提琴第 6 樂章 15.4–16.4 秒被選中，frame 基頻由約 666、592、566 到 748 Hz，中間不明確。第 2 樂章 90 秒節錄在 61.4–62.4 秒亦跨多音。電平穩定不等於單一長音；UI 仍要求確認，沒有自動改音高標記。 |
| 手動持續音探查 | PASS（有限範圍） | 第 6 樂章原檔 104.3–105.3 秒，對應尾音 B5：多 frame 約 987.3–992.2 Hz，clarity 約 0.99–1.00；譜面 B5 為 987.77 Hz。RMS -17.063 dBFS，peak -7.299 dBFS，功率重心 1371.10 Hz。前三泛音能量約 78.6／17.9／2.6%。這是該錄音的合理性檢查，沒有評分琴、弦或演奏者音準。電平包絡仍被提示不穩定。 |
| 鋼琴單音基頻 | 符合限制／非複音辨識 | 第 4 變奏的和聲段清晰度不足，建議回傳 `hz: null`。短 frame 可能出現次諧波；不能用 Pitchy 當多音鋼琴轉譜，也不給該段填入單一音高答案。 |
| A/B 原音量、RMS 匹配 | PASS：UI 增益與音訊圖 | 實際截取 UI 建立的 GainNode 與 source.start：原音量 gain=1；較響小提琴樣本 RMS 匹配 gain=0.3829191（約 -8.338 dB），使用保存的區段。第一聲道預期 RMS 均 -25.05839 dBFS；另外做 OfflineAudioContext downmix 輸出核對。stereo downmix 兩者相差約 0.074 dB，說明匹配第一聲道不等於匹配所有聲道或完整感知等響度。測試視窗靜音，未做主觀聽感或實體聲卡輸出驗收。 |
| FLAC／MP3 相同演奏 | PASS：可重複分析，非獨立重測 | 同選 41.5–42.5 秒，RMS 差 0.000131 dB，功率重心差 0.00284 Hz。只代表這個片段、這兩個編碼；不能推廣成壓縮永遠不影響音色。 |
| 真錄音檔案離線跟譜 | FAIL：未達可用可靠度 | 每段小提琴前 60 秒，實際解碼 frame → 現有 Pitchy → OnlineScoreFollower，沒有用標籤代替偵測。第 2 樂章約 40 秒時落在第 4 小節，估計對齊約第 11；第 6 樂章約 40 秒落在第 7，估計對齊約第 16。次諧波、無信心片段、弱起及反覆均有影響。這是可檢查的落後現象，沒有音符／起音準確率。App 目前沒有一般音訊檔跟譜 UI，本測項是相同模組的離線 harness，非已完成的新功能。 |
| Basic Pitch／Transkun 音訊轉譜 | 未測：環境阻擋 | 對 `piano-var4.flac` 呼叫現有轉譜方法。Basic Pitch 回報未安裝；Transkun 缺 CLI／本機權重設定。失敗訊息可取得，但未執行推論、沒有 MIDI、沒有準確率。未另裝工具或模型。 |
| 真正即時收音、使用者小提琴弦間平衡 | 未測 | 沒有開麥克風。網路演奏不能代替 Kevin 的 Plaman Edrev 2017、琴弦、運弓、房間與錄音鏈測量。 |

原始數值：[audio-results.json](audio-results.json)、[sustained-probes.json](sustained-probes.json)、[verification.json](verification.json)、[follow-trace.csv](follow-trace.csv)。[audio-ui.png](audio-ui.png) 是隔離測試歷史畫面；錄音不含已知弦別／力度／器材，欄位只用測試佔位並註記未知，不是有效的逐弦特性資料。這也顯示目前小提琴專用資料模型不能完整表達鋼琴與未知弦別。

## PDF → MusicXML → MIDI

小型樣本為 **2 個含樂譜的頁面**：

1. **小提琴 4 小節、64 音**：用下載的公版 MusicXML 透過既有 Verovio 重新排成一頁乾淨數位譜，再交現有 Audiveris。這是實際曲目的數位譜重排版測試，不是掃描舊譜、不是真實錄音 ground truth。原始 4 小節可作精確答案。
2. **鋼琴原版下載 PDF 第 9 頁**：整頁第 4 變奏，34 小節。未重排樂譜，透過 macOS PDFKit 抽頁，仍保留原 PDF。

兩者都跑了舊 `pdf_to_musicxml` 介面及目前讀譜工作區 `prepare → start → status → candidate` 後端，後者指定隔離 `SCORE_ARRANGER_OMR_HOME`。未 finalize 到使用者樂譜。新工作區 GUI 的人工校對操作未做完整驗收。

| 檢查 | 結果 |
| --- | --- |
| 小提琴音符內容 | 不計聲部分配，64/64 的音高、絕對起音、時值完全一致；沒有音符內容缺失。但 Audiveris 把「Violin」與下一系統「Vln.」拆成兩個互補休止的聲部，保留聲部身分的 exact event F1 僅 0.5。這不是 50% 音符讀錯。 |
| 小提琴工作區品質提示 | 缺陷：候選為 `ready` 且 issues 空白，assembly 把兩個名字保留為獨立目標；沒有提示可能是同樂器跨系統斷裂。未自動合併或套用。 |
| 小提琴 MIDI | 實際產出 684 bytes、64 音、MThd。產出成功不代表聲部結構正確。 |
| 鋼琴首兩小節 | 對照下載 PDF 目視讀出的 9 個音（兩譜表、起音與時值），9/9 相符。明確答案列在 verification.json；只適用這兩小節，不能當成整頁準確率。 |
| 鋼琴全頁 | 轉出 298 個記譜音符；MIDI 297 音、2498 bytes、MThd。記譜與 MIDI 計數不同可能包含連結線合併，未把它直接算成漏音。新工作區為 `partial`，第 23 小節有 `overfull_measure` 提示，需要人工校對；未核對其餘 32 小節。 |
| 原始 MusicXML → MIDI | 兩小提琴完整 movement 的 380／299 音按譜面一次匯出，音高序列保持，3501／2773 bytes。這是格式轉換測試，與真錄音轉譜完全分開。 |

結果見 [omr-results.json](omr-results.json)、[workflow-results.json](workflow-results.json)、[score-preparation.json](score-preparation.json)、[verification.json](verification.json)。初次 PDF 測試工具因 A4 邊界取整附加了一張空白頁，legacy runner 正確排除後輸出；紀錄保存為 `omr-initial-with-blank.log`。測試工具已改為只列印含樂譜第一頁，最終兩個 fixture 各一頁，再重跑；沒有把測試工具空白頁當成產品缺陷。

## 優先改善建議

1. **先處理建議區段的有效性**：除了電平，檢查多 frame 基頻連續性與信心；跨音／無清楚單音時拒絕稱為長音，維持手動試聽與確認。把穩定音高與穩定電平分開提示。
2. **跟譜需真正錄音回歸集**：加入弱起、反覆、次諧波、無信心輸入的恢復策略與時間／速度狀態；先建立少量人工核對錨點，再談準確率。現有 confidence 不是經校準的可靠度機率。
3. **OMR 同樂器跨系統斷裂提示**：在互補休止、相同音域與 Violin／Vln. 這類別名情況提示人工確認；不能無條件合併所有同名小提琴，因為真實總譜可能確有多聲部。
4. **中優先資料模型／匯入**：支援未知弦別與不適用的樂器欄位；長檔提供選區再分析，仍保留來源。另修正 `16.4-15.4` 浮點差造成恰好一秒卻提示少於一秒的邊界問題。
5. **AMT 保持未就緒狀態**：目前不能比較模型；未取得可用本機模型前，不以合成 adapter 測試或啟動成功宣稱真錄音轉譜提升。

本輪沒有修改上述產品行為。任何錄音的音色／電平都包含演奏者、運弓、房間混響、麥克風、stereo、mastering 與編碼；不能跨這些素材排名琴、琴價或琴弦。

## 重現

使用既有依賴（含本機 ffmpeg、Audiveris 5.11.0、macOS PDFKit），不安裝新套件。抓取工具需要已下載的 `sources/goldberg.json`（Internet Archive 公開 metadata）；下列命令補列取得方式。

```sh
mkdir -p test-data/real-classical-20261023/sources
curl -fLsS https://archive.org/metadata/OpenGoldbergVariations \
  -o test-data/real-classical-20261023/sources/goldberg.json
python3 scripts/real-classical-qa/fetch.py
PYTHONPATH=engine engine/.venv/bin/python scripts/real-classical-qa/prepare.py
swift scripts/real-classical-qa/pdf-page.swift \
  test-data/real-classical-20261023/goldberg-score.pdf 9 \
  test-data/real-classical-20261023/goldberg-source-page9.pdf
node_modules/.bin/electron scripts/real-classical-qa/render-score.cjs

# 獨立終端保持 Vite；所有 UI 測試採隔離 profile
npm run dev:renderer -- --host 127.0.0.1

# 另一終端
node_modules/.bin/electron scripts/real-classical-qa/audio.cjs
node_modules/.bin/electron scripts/real-classical-qa/probe.cjs
PYTHONPATH=engine engine/.venv/bin/python scripts/real-classical-qa/omr.py
PYTHONPATH=engine engine/.venv/bin/python scripts/real-classical-qa/workflow.py
PYTHONPATH=engine engine/.venv/bin/python scripts/real-classical-qa/verify.py
```

沒有依賴其他專案、登入、付費或第三方上傳。測試只讀公開素材；工作區只新增本目錄、`scripts/real-classical-qa/` 與隔離 `test-data/real-classical-20261023/`。真正即時收音與個人逐弦測量保留未測狀態。
