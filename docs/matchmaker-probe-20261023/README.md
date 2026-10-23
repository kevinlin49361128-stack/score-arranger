# Matchmaker 隔離安裝與因果重播實測

2026-10-23，於 **KevindeMacBook-Pro.local／macOS 27.0.1 arm64** 執行。接續[架構準備](../accompaniment-architecture-20261023/README.md)，本輪完成獨立環境、固定發布版 API 探針、因果檔案重播及既有 follower 對照。**產品預設沒有切換，沒有自動伴奏發聲、開實體麥克風、下載模型、上傳、推送或重新打包。**

結論：**可繼續作為 shadow follower 候選；尚不適合接實際發聲閉迴路。** 單純反覆案例可跟上，複雜結尾仍不成立，而且第 6 樂章反覆前的取樣診斷比既有 follower 差。沒有足夠資料證明音高／起音／節奏準確率提升。下一步應先補完整來源／反覆 occurrence、信心與 hold、獨立 queue／clock 契約，再談伴奏。

## 環境與來源

- 重用原有 `/Users/kevinlin/.local/bin/python3.12`，實際為 uv 管理的 **CPython 3.12.13**；沒有新裝直譯器。
- 新 venv：`/Users/kevinlin/樂譜改編/experiments/matchmaker-20261023/.venv`。原核心 `engine/.venv` 仍是 **3.14.3**，沒有安裝、更新或降級其套件，也沒有改系統預設 Python／PATH／網路或安全設定。
- 固定 **pymatchmaker 0.3.0**，只用 PyPI wheel，不安裝 devices extra。其 Arzt 源碼與先前固定 tag `v0.3.0` 逐位元組一致；cp312 macOS arm64 wheel SHA-256：`8bfc3ea43d609f415f3ccab36469251697d8c282b44a6b8170ae18edbf0cdd7b`。
- **52 個 runtime wheel**，全部 URL 為 `files.pythonhosted.org`，hash 與 PyPI resolver 相符；先下載、核對內附授權，再用本機 wheelhouse 與 `--require-hashes --no-index` 安裝，`pip check` 通過。無原始碼建置、無 Basic Pitch／Transkun、無音源或大型模型。pip 25.0.1 由原有 Python ensurepip 建立，未升級。
- 實際下載 wheel **156,024,293 bytes（156.0 MB）**。統計時 venv 約 **657.5 MB**、wheelhouse 156.0 MB、cache 165.1 MB、測試衍生物 23.3 MB，合計約 **1.00 GB**，皆在獨立目錄。cache／venv／wheelhouse／音訊衍生物均已 ignore，原錄音未複寫。

來源：[PyPI 固定發布版](https://pypi.org/project/pymatchmaker/0.3.0/)、[固定 Arzt API 源碼](https://github.com/pymatchmaker/matchmaker/blob/v0.3.0/matchmaker/dp/oltw_arzt.py)。本輪實際版本、授權與完整 wheel 內 notices 分別在 [DEPENDENCIES.md](DEPENDENCIES.md)、[dependencies.json](dependencies.json)、[wheels.json](wheels.json)、`licenses/`；來源／安裝原始資料在 `resolve.json`、`install.json`、`installed.txt`。Matchmaker／Partitura／Parangonar 為 Apache-2.0；NumPy、SciPy 等另有附帶二進位 notices，不能只看頂層授權。

**FluidSynth 邊界已實測**：原生 FluidSynth 不可用，Partitura 將其視為 optional；低階 `OnlineTimeWarpingArztFrame` 可正常匯入、建構與逐 frame 更新，不必新裝系統 library。pyfluidsynth wrapper 依套件要求裝在 venv，其實際 LICENSE 為 LGPL v2.1 本文。**官方高階「樂譜轉音訊」流程並未因此驗證**；本輪用自製簡單泛音參考。Partitura 1.9 若偵測到原生 FluidSynth，import 路徑可能下載預設 soundfont；本輪 runtime 在 third-party import 前阻擋網路，沒有該下載。未來不能未經檢查直接打開此路徑。

## 已完成的 API／時間戳契約

- API 探針以真正安裝的 0.3.0 簽名及源碼為準：`OnlineTimeWarpingArztFrame(reference_features, score_positions, ref_frame_to_beat, ...)`，逐步呼叫 `step`／`get_current_position`。缺少 frame→quarter 映射會報錯。沒有依 latest 文件猜測名稱。
- 官方 `ChromagramProcessor` smoke：48 kHz、3200 samples 產生 `(1,12)` 有限特徵，A4 的最大 pitch class 為 A；輸入時間戳原樣回傳。Partitura 可讀兩份既有小提琴譜，分別 380／299 音、各一個 Violin part。
- 實驗 adapter 帶 `epoch`、`sequence`、整數 `first_sample`／`end_sample`、sample rate、特徵 config hash。時間從來源 sample index 推導，未把 Python perf_counter 與 AudioContext／Date.now 直接相減。
- 48 kHz，hop **1600 samples／33.333 ms**，尾端 Hann window **3200 samples／66.667 ms**。沒有置中讀未來音訊或未來 padding；視窗中心比可用時刻早 **33.333 ms**，兩者各自保留。這個視窗時間不是聲卡延遲。
- replay 特徵是固定 tuning=0 的 12 維 power chroma，快取 librosa filter；已與 `librosa.feature.chroma_stft(...,center=False,tuning=0,norm=inf)` 數值核對。**不是官方 processor 預設的逐窗 auto-tuning，也不是多特徵／音高信心模型。** 參考與 performance 使用同一 transform／hash。
- chunk 可變長，缺樣／跳 sequence 時沖掉重疊區並記 gap，不補造音訊。拒絕重送、亂序、舊 epoch、重疊 index、非整數 index、NaN／非單聲道／非 float32／空輸入，以及未重設的 sample-rate 變更。adapter 拒絕錯誤 hash、無效／過時 feature。
- 合成 API 探針發現 0.3.0 的第一次 step 即使使用完全相同的 reference vector，也回傳 reference frame 1；其後 identity 序列正常且 reset 可重現。保留初次「期望零偏移」失敗 log，最終測試明確記錄此一 frame 邊界，沒有修改第三方程式掩蓋現象。

冷啟首次 import 花 **47.1 秒**，包含 Matplotlib 首次字型快取；後續「匯入＋官方 feature／兩份譜解析 smoke」約 **6.27 秒**。這兩者都不是逐 frame 處理耗時，必須在準備階段完成。

## 真錄音、參考與評分方法

僅使用上一輪已合法取得的兩段 **John Garner 真實小提琴錄音**，各測原檔時間 **0–60 秒**，共 **2 個獨立樣本／120 秒**。快速重播與 1 倍速各一輪，重跑不算新樣本。

| 素材 | 本輪來源檔 | 音訊／譜授權與對應 |
| --- | --- | --- |
| Bach BWV 1002，第 2 樂章 Double | `violin-mov2-first90.wav` 前 60 秒；由原 MP3 未正規化轉存 | John Garner 錄音 CC BY 3.0；對應 dataset MusicXML Public Domain。 |
| Bach BWV 1002，第 6 樂章 Double | `violin-john-garner_bwv1002_mov6.mp3` 前 60 秒 | 同上。原檔對齊標籤沿用已核對的 +1 秒偏移。 |

固定來源為 [Bach Violin Dataset revision](https://github.com/salu133445/bach-violin-dataset/tree/36d687439af24112722e9f0832dfe2157280883c)，實際下載 URL／作品／演奏者／音訊與譜各別授權見前輪 [sources.json](../real-classical-20261023/sources.json)／[provenance.json](../real-classical-20261023/provenance.json)。沒有新增網路錄音或 YouTube 擷取。MP3 編碼、殘響、演奏／譜版本差異仍影響特徵；不是使用者的琴、琴弦或錄音鏈。

瀏覽器與前輪同以 **48 kHz 第一聲道**解碼，輸出唯讀實驗用 float32 PCM。重跑當前已修正的 `OnlineScoreFollower`，使用前輪凍結的 Pitchy frame；每個結果與前輪 final trace 完全一致，micCalls=0。PCM SHA-256 與方案記在 [baseline.json](baseline.json)。兩者來自同來源與相同 60 秒、同評分時間點；feature 視窗與 representation 不同，**不能把結果差異全歸因於單一 DTW 演算法**。

Matchmaker 參考只由已知 **Violin 單一 part** 編譯：第 2 樂章展開單純反覆，760 音；第 6 樂章沿用產品單次 fallback，299 音並明確警告複雜結尾。音高／小節順序與當前 follower 的 plan 逐項相同。四分音符=1，tempo 取原譜 60／90 quarter BPM；以 8 個 `1/h` 泛音及簡單起落包絡生成**合成參考波形**，再用相同 transform 產生特徵。沒有將合成參考冒充真錄音，也沒有取真錄音或 alignment 的時間來製作 reference。此窄版編譯器不是完整 SourceMap／tie／double-stop／任意反覆編譯器。

performance 以一個新 chunk 一個新 chunk 推入，已知完整譜可以預處理；估計 alignment 檔案只在跟譜 pass 結束後讀取以評分。每段 1799 個尾端 frame。另把各段 30–60 秒換成固定 seed 雜訊，**30 秒以前各 899 個 position 結果完全相同**；feature 前綴另有合成污染控制。這是因果反例控制，不是新增真錄音樣本。

評分沿用前輪每秒取樣且有標籤的位置，報「平均絕對小節差」與「差距 ≤1 小節的點數」。**參考時間是資料集估計 alignment，未經人工逐點校勘；不是準確率、note-level truth 或現場延遲。** 小節號在反覆處重複，單看這個指標不能證明 occurrence 正確。既有 follower 沒有 quarter／occurrence 輸出，故無法在這批資料上宣稱 quarter 相位精度。

## 相同範圍基線結果

| 範圍 | 有標籤取樣點 | 既有修正版：平均小節差；≤1 點數 | Matchmaker：平均小節差；≤1 點數 |
| --- | ---: | --- | --- |
| 第 2 樂章完整 60 秒 | 51 | 0.0588；51/51 | 0.0196；51/51 |
| 第 2 樂章首次反覆前（46.752 秒） | 41 | 0.0488；41/41 | 0.0244；41/41 |
| 第 6 樂章首次反覆前（14.6 秒） | 10 | **0.200；10/10** | **0.400；10/10，較差** |
| 第 6 樂章完整 60 秒，**不支援路線的負例** | 40 | 2.900；16/40 | 1.950；24/40，仍失配 |

第 2 樂章差異很小，不能據此證明廣泛提升。第 6 樂章完整 60 秒的數值雖下降，仍是錯誤反覆路線的診斷，不能拿來通過伴奏驗收。[fast JSON／完整比較](results-mov2-fast.json)、[第 6 樂章](results-mov6-fast.json) 保留每個取樣點。

1 倍速執行另以 **實際完成時刻**（source end＋量到的 completion lag）挑選當時已輸出的 estimate，沒有預先使用尚未算完的 frame；此批每秒小節統計與上表相同。見 [wall-clock-emission-comparison.json](wall-clock-emission-comparison.json)。既有 baseline 沒有對稱量測 runtime completion，因此不將它宣稱為兩套端到端延遲比較。

## 處理時間、queue 與失敗片段

| 測試／每段 1799 frame | 第 2 樂章 | 第 6 樂章 |
| --- | --- | --- |
| 快速 replay：feature＋step p50／p95／max | 0.076／0.273／3.471 ms | 0.065／0.277／0.777 ms |
| 1 倍速：feature＋step p50／p95／max | 0.408／0.861／**37.893 ms** | 0.413／1.059／7.054 ms |
| 1 倍速：來源可用→實際 dispatch p95／max | 10.015／12.482 ms | 10.017／27.403 ms |
| 1 倍速：來源可用→計算完成 p95／max | 10.438／**45.604 ms** | 10.468／29.321 ms |
| 完成超過下一 hop 的 33.333 ms 預算 | **1/1799** | 0/1799 |

1 倍速每段實際 loop 約 60.002／60.007 秒，dispatch／completion 使用同一 Python perf_counter 域與該次 source-clock 起點。這是 **單程序同步讀檔／sleep 模擬**，每次只讀一個新 chunk；尚無 Electron／Python IPC／AudioWorklet 非同步 queue，故只報 dispatch lag，不能當完整 queue 或真實收音端到端延遲。raw trace 保存所有尖峰，沒有移除 outlier。此輪沒有 profiling 證據可斷言尖峰責任在 OS、Python 或 native kernel。

可重現的失敗／不足：

1. **起始一 frame 偏移**：`test_adapter.py` 的 identity feature case；0.3.0 第一個 step 回傳 `1/30` quarter 而非 0。`tests-initial.log` 保存原本失敗期待，`tests.log` 保留最終明確邊界斷言。
2. **局部先跑／落後**：第 6 樂章約 3.009 秒參考 m1，候選 m2；4.009–5.009 秒參考 m2，候選 m3，既有版在這幾點正確。第 2 樂章 12.009 秒兩者都 m3，估計參考 m4。保留 trace；沒有人工錨點，無法把小節差直接換成精確毫秒延遲。
3. **複雜結尾必須擋住**：第 6 樂章 15.009 秒估計參考已回到 m1，兩者仍在 m8；候選 15–20 秒差 6–7 小節。直接用單次 fallback 啟動伴奏不可接受。套件的單調 frame 追蹤本身不會補出漏編的反覆 occurrence。
4. **排程尖峰**：第 2 樂章來源時間 6.8 秒、feature sequence 202，處理 37.893 ms，dispatch lag 7.712 ms，完成晚 45.604 ms；本輪唯一 deadline miss。後續需要獨立有界 queue、暖身、重跑不同系統負載，不能用快速離線 p95 推算現場表現。
5. **未有可靠信心與安全控制**：adapter 回傳 `confidence: null` 與 shadow 標記；沒有發聲 controller、tempo／phase 濾波、hold／重捕獲或 active-note ledger。12 維 chroma 缺少音域辨識，還沒驗證錯音、雙音、顫音、休止、fermata 的完整行為。

## 驗證分母與未測

- **14/14 合成契約／API 測試通過**：FFT 等價、靜音／A4／振幅縮放、尾端時間戳、未來污染、變長 chunk、gap、重送／亂序／epoch、非法 PCM、巨大 index、缺映射、identity／reset、無效 feature／reference／frame rate。合成結果不算真譜準確率。
- **2/2 真錄音快速 replay、2/2 1 倍速 replay 完成**，各 1799 frame、0 個來源 gap；完成不代表跟譜可靠性全部通過。第 6 樂章不支援反覆屬已知失敗案例，deadline miss 亦明列。
- 真錄音前綴污染反例：**899×2 個前綴 estimate 完全相同**；最後契約防護修正後，完整 **1799×2 個有效 estimate** 仍與已保存 fast 結果一致。
- `pip check` 通過；**52/52 wheel hash** 相符、每個 wheel 的授權檔都已保存。前輪 **16/16 來源檔 SHA-256 未變**；16 個已有產品變更檔與本輪中途唯讀 checkpoint 相符，未覆蓋其他未提交修改。
- 本輪只新增實驗／報告，沒有產品 UI 或 engine integration 變更，因此未重跑完整產品 build／UI suite；前輪的 154 TS／227 Python 結果屬[先前修正驗證](../real-classical-fixes-20261023/README.md)，不列為這次新測試。
- **未測／未實作**：AudioWorklet→IPC 真正非同步串流、真 mic／聲卡／輸出延遲、Mozart K423、人工起音／拍點答案、使用者小提琴弦間平衡、自動發聲、完整 15 組架構驗收、音源／NoteOff／stop 清理、產品預設切換與安裝包。

本輪執行無需要使用者處理的安裝／權限阻擋。K423 合法對應短段與人工錨點仍缺；在取得前不宣稱 K423 驗證。下一階段可繼續本機 shadow compiler／信心與 queue 工程，**先維持既有 follower 為產品預設，不直接進真 mic 或閉迴路**。

## 檔案與重現

新增程式均在 `experiments/matchmaker-20261023/`：`prepare.py`、`baseline.cjs`、`adapter.py`、`runtime.py`、`test_adapter.py`、`smoke.py`、`replay.py`、`verify.py`、`score_emission.py`；依賴為 `requirements.in`／`requirements.lock`，忽略規則為 `.gitignore`。本報告目錄保存環境／版本／授權、實測 JSON、CSV 與 log。無產品檔修改。

```sh
cd /Users/kevinlin/樂譜改編

# 環境已存在；以下為全新環境重建方式，不需 activate 或改 PATH。
python3.12 -m venv experiments/matchmaker-20261023/.venv
experiments/matchmaker-20261023/.venv/bin/python -m pip --isolated install \
  --index-url https://pypi.org/simple --only-binary=:all: --require-hashes \
  -r experiments/matchmaker-20261023/requirements.lock
# 已有 wheelhouse 時可替換 registry 參數為：
# --no-index --find-links experiments/matchmaker-20261023/wheelhouse

engine/.venv/bin/python experiments/matchmaker-20261023/prepare.py
# baseline 需要已在 127.0.0.1:5173 執行的 Vite；另一終端：
# npm run dev:renderer -- --host 127.0.0.1
node_modules/.bin/electron experiments/matchmaker-20261023/baseline.cjs

experiments/matchmaker-20261023/.venv/bin/python experiments/matchmaker-20261023/smoke.py
experiments/matchmaker-20261023/.venv/bin/python experiments/matchmaker-20261023/test_adapter.py
experiments/matchmaker-20261023/.venv/bin/python experiments/matchmaker-20261023/replay.py
experiments/matchmaker-20261023/.venv/bin/python experiments/matchmaker-20261023/replay.py --wall-clock
experiments/matchmaker-20261023/.venv/bin/python experiments/matchmaker-20261023/score_emission.py
experiments/matchmaker-20261023/.venv/bin/python experiments/matchmaker-20261023/verify.py
```

需保留既有合法測試素材與凍結資料；不會由上述命令自行下載錄音。重播會重建本實驗目錄的結果，若要保存新的前後比較請先複製報告到另一個隔離 run 目錄。前輪 baseline／原始來源目錄不會被修改。實驗程式均不呼叫實體裝置；Python runtime 有網路 guard，Electron profile 隔離且禁止 media permission。
