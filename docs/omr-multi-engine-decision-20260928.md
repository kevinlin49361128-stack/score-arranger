# Audiveris 更新與 SMT／LEGATO 多引擎評估

查核日期：2026-09-28。本文保留最初評估與建議；後續已完成共用讀譜工作區及 SMT 實驗，最新交付與驗證見 [執行報告](omr-workspace-20260928/README.md)。LEGATO 依使用者決定先保留實驗介面。

## 建議

採「Audiveris 預設＋可選引擎＋共用逐頁工作流程」。第二引擎重新讀原圖，產生另一份候選結果；先標出差異供校對，通過實譜評估後才啟用自動選用。

**鋼琴譜先試 SMT；若卡點主要是管弦樂總譜，LEGATO 的比較實驗優先於 SMT 鋼琴模型。** LEGATO 尚不能直接成為這台 Mac 的預設引擎，需先解決權重存取、執行環境與轉換器的資料保留問題。管弦樂改編成鋼琴，不代表原始 PDF 適合鋼琴 OMR 模型。

單純依序執行 Audiveris → SMT → LEGATO，無法保證品質逐步提升。三者的辨識入口都是圖像；應共享來源、工作排程及品質檢查，各自辨識後再比較。

## 已完成：Audiveris 5.10.2 → 5.11.0

- 安裝位置：`/Applications/Audiveris.app`，Apple Silicon 版本。
- 舊版完整備份：`/Users/kevinlin/Library/Application Support/Score Arranger/omr-backups/Audiveris-5.10.2-20260928.app`，約 134 MB。
- 官方 ARM64 DMG 的 SHA-256 與 GitHub release metadata 一致：`17491af8b6d40153b031dd1f0815e37213f0999ef23f10586af46706e59b2eb6`。
- `codesign --verify --deep --strict` 通過；`-version` 實際回報 5.11.0、commit `9e1e55cd2746037d059345881c53e6a6754bffbd`，使用內建 Java 25.0.3、Tesseract 5.5.2。
- 專案版本偵測從 `-help` 改為 `-version`，解析新版多行輸出並保留舊式單行格式支援。已知版本現在回報 `5.11.0`。
- 修正整合檔頭的授權名稱為 AGPL-3.0，移除未經證實的授權豁免說法。

官方 5.11.0 包含譜線處理、多頁並行與部分掃描匯出錯誤修正，但不能推論所有漏譜已解決。[官方 release](https://github.com/Audiveris/audiveris/releases/tag/5.11.0)

### 實際辨識與解析結果

範例來自 [Audiveris 5.11.0 官方 examples](https://github.com/Audiveris/audiveris/tree/5.11.0/data/examples)，未使用使用者私人樂譜。

| 測試 | 結果 | 證據範圍 |
| --- | --- | --- |
| `SchbAvMaSample.pdf`，1 頁，新版 | 約 16.67 秒；MusicXML 可進 music21 及本專案 IR；164 個 note/chord events | **部分輸出**：Voice 8 小節，Piano 僅 6 小節。原始 MusicXML 缺 Piano 第 1、5 小節；log 含兩次 `w1.timeOffset` 為 null 的匯出例外。 |
| 同一 PDF，備份舊版 5.10.2 | 約 13.54 秒；163 個 note/chord events | 同樣缺 Piano 第 1、5 小節，且有相同例外；此缺漏不是此次更新新增。單次耗時不可作版本效能排名。 |
| `Dichterliebe01.pdf`，2 頁，新版 | 經專案後端 `_method_pdf_to_musicxml`，約 22.07 秒；兩頁均被處理／匯出；IR 解析成功 | music21 得到 Voice＋兩個 Piano 譜表，各 27 小節，共 403 個 note/chord events。Audiveris log 無 WARN／ERROR；music21 有一個 DynamicWedges 匯入警告。未逐音人工核對。 |
| 對應 Python 測試 | **28 passed，1 skipped** | 包含 5 個版本偵測回歸案例。既有真實 PDF fixture 缺少而 skip，另以上述實際 CLI／後端測試補驗。 |

`note/chord events` 將和弦計為一個事件，不是總音高數，也不是正確率。原始 PDF 已轉圖檢視；本輪未重跑 Electron GUI 匯入操作、未重新打包應用程式、未做大型總譜或逐音準確率驗收。

可重查的執行摘要、輸入雜湊及原始 log 保存在 omr-update-20260928（僅留本機：`omr-update-20260928/verification.json`）。目前狀態是「新版可執行且能匯入，部分譜例仍有已重現缺漏」。

## 引擎可用性與角色

| 引擎／模型 | 已查證資源 | 本專案建議角色 | 主要限制 |
| --- | --- | --- | --- |
| Audiveris 5.11.0 | 本機實際執行；直接匯出 MusicXML，保留 `.omr` | 預設引擎、人工編輯及既有功能基準 | 可輸出不完整 MusicXML，須另外驗證頁面、小節與聲部覆蓋。 |
| SMT 大譜表模型 | `antoniorv6/smt-grandstaff`、`smt-camera-grandstaff` 有 config 與權重，個別權重約 85.5 MB | 鋼琴「一組譜表」的可選／重讀模型 | 不能把整本長圖直接送入；GrandStaff config 的 `maxh=256`、`maxw=3056`，需匹配訓練尺度與輸入類型。 |
| SMT++ 整頁模型 | 已併入 SMT；`PRAIG/smt-fp-grandstaff` 可公開讀取 config，權重約 43.7 MB | 整頁鋼琴譜的優先 PoC | `maxh=2970`、`maxw=2100`、`maxlen=4353`；有尺寸和序列上限，不代表任意長頁面或總譜。 |
| SMT 弦樂四重奏 | README 有連結，但該模型 repository 只有 `.gitattributes` 與 README | 暫不列為可啟用功能 | 此入口沒有 config／權重；需要作者提供 checkpoint 或自行訓練。不是宣稱所有地方都不存在其他權重。 |
| SMT 另兩個整頁模型 | `PRAIG/smt-fp-polish-scores`、`smt-fp-mozarteum` metadata 列出權重 | 取得存取權後再評估 | API 回報 `gated=manual`；未授權下載 config 回 HTTP 401，本輪未申請。 |
| LEGATO 第一代 | 官方程式、`legato`／`legato-small` 模型入口，圖像 → ABC | 多種印刷編制的候選比較引擎；通過驗證後才做問題頁重讀 | 存取條件、GPU／Mac 執行成本、ABC → MusicXML 保真度，均需實測。 |
| LEGATO 2 | 論文描述逐組譜表辨識與合併 | 追蹤研究方向 | 論文仍寫發表後釋出程式；本輪未確認可取得第二代 checkpoint／程式，不列立即可交付功能。 |

SMT 資料來源：[主庫](https://github.com/antoniorv6/SMT)、[SMT++ 遷移公告](https://github.com/antoniorv6/SMT-plusplus)、[GrandStaff 檔案](https://huggingface.co/antoniorv6/smt-grandstaff/tree/main)、[Camera GrandStaff 檔案](https://huggingface.co/antoniorv6/smt-camera-grandstaff/tree/main)、[整頁模型集合](https://huggingface.co/collections/PRAIG/sheet-music-transformer)、[整頁 GrandStaff](https://huggingface.co/PRAIG/smt-fp-grandstaff/tree/main)、[四重奏模型檔案](https://huggingface.co/antoniorv6/smt-string-quartets/tree/main)。config 數值與存取條件另外透過官方 Hugging Face API 即時查核，摘要保存於驗證資料。

**SMT 與 SMT++ 應整合為同一個 adapter 下的不同模型設定。** 它們不是兩個獨立維護中的引擎；即使使用兩個 checkpoint，也不應視為兩張獨立的「正確答案票」。SMT 論文主要評估 pianoform，無法據此承諾大型管弦樂總譜準確率。[研究範圍](https://arxiv.org/abs/2405.12105)

### LEGATO 要先處理的具體問題

1. **執行環境與存取**：官方測試 Python 3.12／CUDA 12.4，CLI 預設 `cuda`；本機 MPS 尚未驗證。模型需同意 Hugging Face 存取條件，並取得 Llama 3.2 Vision encoder 存取權。官方卡記載 FP32 約需 20GB+ GPU 記憶體，這是上游說明，不是本機量測；也不能將模型卡顯示的約 0.1B 參數當成全部依賴大小。[模型卡](https://huggingface.co/guangyangmusic/legato)
2. **輸出長度與順序**：推論腳本設 `max_length=2048`，資料夾輸入使用未排序的 `os.listdir`。正式 adapter 應按 manifest 排序、保存頁碼，並檢查 EOS／截斷，不能照抄資料夾批次範例就當作整本讀譜。[推論程式](https://github.com/guang-yng/legato/blob/main/scripts/inference.py)
3. **轉換器會改寫資料**：`cleanup_abc` 將第一聲部名稱設為 Piano、去除歌詞／弦資訊；部分未完成輸出會被截短，或補休止符／空聲部以配齊小節。這些行為會讓不完整辨識看起來結構完整。應保存原始 ABC，分開記錄辨識及修補；正式匯入不得默默補成原譜內容。[轉換程式](https://github.com/guang-yng/legato/blob/main/utils/convert.py)
4. **MusicXML 路徑與授權**：官方流程另呼叫 `abc2xml.py`、MuseScore，含固定 Linux 路徑與顯示環境假設，需要平台適配。主程式 MIT，`abc2xml.py` 是 LGPL-3.0，基礎 encoder 另有 Llama 條件，不能將整條依賴鏈概括為 MIT。[官方流程](https://github.com/guang-yng/legato#-musicxml-conversion--evaluation)、[授權清單](https://github.com/guang-yng/legato/blob/main/LICENSE.md)

LEGATO 2 的逐組譜表處理值得借鏡，但其論文也描述在合併失敗時捨棄末端輸出。這不符合本專案「不可靜默漏譜」的目標；即使未來採用，也須將缺漏明確回報。[LEGATO 2 §2 與 Appendix A.3](https://arxiv.org/html/2607.05769v1)

## 可選、共用、串聯的取捨

| 做法 | 建議 | 優點 | 代價／反方 |
| --- | --- | --- | --- |
| 使用者選 Audiveris／SMT／LEGATO | 第一階段採用 | 接線清楚；能比較同一頁；不強制下載所有依賴 | 使用者須理解適用譜型，GUI 要顯示支援範圍與安裝狀態。 |
| 共用來源、逐頁任務、快取、校對及匯入 | **最高優先** | 解決漏頁、取消、重試、追溯；第三引擎也能沿用 | 不會直接讓模糊音符變清楚；仍須辨識評測。 |
| Audiveris 出問題 → 原始頁面交第二引擎 | 第二階段採用 | 只花時間重讀可疑頁；可保留原結果回復 | 品質規則可能漏抓錯誤；新增引擎也可能更差，不能自動覆寫。 |
| 兩引擎平行辨識、標出分歧 | 提供進階校對模式 | 找出難由單一樂理規則偵測的差異 | 增加耗時及資源；兩者都可能讀錯，信心分數不能直接相加或多數決。 |
| Audiveris 找版面 → 原圖裁切 → SMT | 後續實驗 | 可沿用版面資訊，減少模型單次輸入大小 | 上游切錯會連帶影響下游；必須保留完整同時演奏譜表，不能任意拆散大譜表。 |
| Audiveris MusicXML → SMT → LEGATO 修正 | 不採用 | 看似自動逐層修補 | SMT／LEGATO 都讀圖；若重渲染錯誤 MusicXML，再辨識只會失去原圖證據並延續錯誤。 |
| 共用模型權重／encoder、重新訓練融合模型 | 不列入近期範圍 | 理論上可針對資料集優化 | 三者架構不同，不是簡單串接；需資料、訓練成本與另一次架構決策。 |

```mermaid
flowchart TD
    A[原始 PDF 與頁面清單] --> B[預設 Audiveris]
    A --> C[使用者選用 SMT 或 LEGATO]
    B --> D[保存原生輸出並檢查完整性]
    C --> D
    D --> E{有缺頁、缺小節或可疑內容}
    E -->|有| F[原始問題頁交適合的第二引擎]
    F --> G[比較候選結果與原圖]
    E -->|未偵測到| G
    G --> H[使用者確認後匯入 MusicXML 與既有 IR]
```

## 共用層的最小範圍

- **來源清單**：原始 PDF 雜湊、頁數、頁面順序、譜表裁切座標、縮放轉換。每個引擎可有自己的灰階／尺度處理；共享原始來源，不強迫所有模型用同一張處理後圖片。
- **隔離執行**：Audiveris 外部 CLI；SMT／LEGATO 各用固定版本的 Python worker，避免把 PyTorch、CUDA、transformers 的版本限制帶入核心 music21 環境。是否接遠端 GPU 另作部署決策。
- **任務狀態**：排隊、處理中、成功、部分成功、失敗、取消。頁面獨立可重試；取消需停止子程序。快取鍵包含引擎／權重 revision、前處理設定和原圖雜湊。
- **輸出保留**：Audiveris `.omr`＋所有 MusicXML；SMT 原始 token／beKern；LEGATO 原始 ABC。附來源頁碼、模型版本、轉換紀錄、例外及截斷標記；不可只回傳第一個存在的檔案。
- **格式適配**：SMT 先還原模型符號到 Humdrum `**kern`，再驗證並轉 MusicXML；現有 music21 有 Humdrum parser，可作 PoC 候選，但須實測 beKern、連音、聲部與大譜表保留程度。LEGATO 的 ABC 轉換器要停用默默補齊／裁掉資料的行為。[music21 Humdrum parser](https://music21.org/music21docs/moduleReference/moduleHumdrumSpineParser.html)
- **檢查與合併**：頁面是否都有處理結果、樂章／小節是否缺漏、聲部身分及拍長是否相容。跨頁以樂器、譜表、譜號、時間位置等證據對齊；隱藏休止聲部不能當成不存在。無法判定時保留候選供人工確認，不依陣列 index 接譜。

SMT `predict` 有最大序列長度迴圈；碰到長度上限與正常 EOS 要分別處理。模型輸出可解析，仍不代表內容完整。[上游推論程式](https://github.com/antoniorv6/SMT/blob/master/smt_model/modeling_smt.py)

## 對應 GUI 與開發順序

1. **先防止靜默缺漏**：將本次 Ave Maria 的第 1、5 小節缺漏列為真實失敗樣本；修正現有 homr 的 8 頁截斷、引擎安裝檢查綁定錯誤，以及第一份輸出即成功的判定。現有問題清單見 [先前評估](pdf-omr-assessment-20260928.md)。
2. **接通共用逐頁工作**：匯入畫面顯示「已處理頁數／總頁數」、失敗／部分結果、取消與單頁重試。現有 `omr_jobs.py` 可作基礎；`omr_stitch.py` 的 index 接譜須先修正。
3. **提供引擎選單與原譜校對**：主畫面保留「一般辨識／問題頁重讀」，詳細設定顯示引擎和支援譜型。校對時原 PDF 與結果並排；有兩份候選時顯示差異，保留人工編輯，避免重讀覆蓋已修正內容。
4. **加入有範圍限制的 PoC**：鋼琴頁先 SMT；管弦樂總譜先 LEGATO 比較實驗。只有可重現地節省校對時間，才升格為正式可選引擎。
5. **最後才做自動分派及比較**：先用實譜確立什麼情況該重讀、由哪個模型處理，再實作自動流程。

此評估完成後，使用者已授權執行；後續實作、原生 GUI 驗證及 SMT 實跑結果見 [執行報告](omr-workspace-20260928/README.md)。

## 決策驗證門檻

建立約 20 頁、具有人工核對答案的實際譜集：乾淨鋼琴、舊掃描、聲樂＋鋼琴、密集管弦樂、跨頁隱藏／新增聲部，納入本次已重現錯誤。公開合成資料只作補充，不能取代實際失敗 PDF。

三種引擎使用同一批原圖，分別記錄：

- 頁面／小節／樂章覆蓋、聲部對齊、轉檔成功率與截斷率。
- 音高、起音、時值、聲部的事件正確性，以及連音、臨時記號、跨譜表等錯誤。
- 每頁人工修正分鐘數；「第二引擎是否真的少修」是主要採用依據。
- 冷啟動／暖啟動耗時、尖峰 RAM／GPU 記憶體、取消時間及失敗恢復。

建議初步採用條件：測試集沒有未告知的頁面／小節省略，且在指定譜型上人工修正時間穩定低於 Audiveris 基準。若新增引擎僅使 XML 更容易打開、卻增加人工找錯時間，維持研究選項。

**反方考量**：共用層先做會延後新模型展示；若實際卡點幾乎全是影像辨識錯誤，可同步先做很小的 LEGATO 比較實驗。但直接把未驗證模型接成預設，會把推論、格式轉換、漏譜和跨頁接譜問題混在一起，難以知道改善來自哪裡。

初次評估尚未量測本機推論；後續已完成 SMT 的 CPU／MPS 限定樣本實驗，速度及失敗結果見 [執行報告](omr-workspace-20260928/README.md)。LEGATO 尚未實跑，亦尚無人工答案資料集可驗證整體準確率或校對時間改善。未將資料上傳至公開 demo，亦未提交模型存取申請。
