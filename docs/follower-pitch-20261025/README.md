# 第6項：G3根因、雙聲道與因果pYIN獨立驗證

主機仍為 MBP `KevindeMacBook-Pro.local`。本輪僅處理跟奏輸入與定位驗證，不擴充1–5。未開實體mic、未下載模型、未安裝套件、未上傳、push、部署、打包或修改使用者歷史。保留所有先前失敗。

## 結論

- 找到可修復的測試前處理問題：先前G3探針以左右聲道平均，並不等於產品的左聲道輸入；平均改變泛音比例，使週期偵測更容易選到第三泛音。
- 原生雙聲道獨立證據候選改善G3，並在保留時間段與16小節已知時序重建音訊取得小幅定位／起音改善，但**自然Bach獨立第六樂章退步，因此沒有連接產品UI，也不改預設**。
- 現有Python3.12環境的librosa pYIN已做因果探針，沒有新增依賴。長音通過，但兩個Bach關鍵片段仍有八度誤判和缺失證據，不採用。
- 未宣稱已找到可靠自然跟奏演算法，也未把缺少人工標註當成停止所有工作的理由。下一個有界選項是新增CREPE模型的隔離比較，需要主對話取得安裝／權重授權，詳見下文。

## G3根因拆解

來源是既有VSCO CC0 `LLVln_ArcoVib_G3_p.wav`，44,100Hz、16bit、雙聲道；沒有標錯採樣率。2048窗=46.44ms，G3約9個週期。產品檔案adapter讀左聲道，原探針先做(L+R)/2。

原始2–7秒，251幀，固定Pitchy k=.9、clarity≥.85：

| 輸入 | 接近標稱G3（±60cent） |
|---|---:|
| 左聲道（產品基準） | 232/251 |
| 右聲道 | 251/251 |
| 平均聲道（舊探針） | 121/251 |
| 新獨立聲道證據候選 | 251/251 |

平均後125幀落在MIDI74（接近G3第三泛音），另5幀MIDI62。不是單純八度錯誤。來源波形未修改。單聲道／平均／候選均用相同窗長、時間及接受門檻。

4.0秒結尾8192樣本的窄頻複數投影：基頻195.5Hz兩聲道相位差約7.6度，**基頻本身沒有被相消**；第二泛音391Hz相位差約147度且左右振幅不同。右聲道第二泛音power約213，平均後34；第三泛音右聲道約676、平均後1795。因此平均後第三/第二泛音比約52，右聲道約3.17。是頻率相關的相位／振幅組合與泛音優勢，不是整段左右反相，也不是取樣率錯誤。這些power為未校準同窗相對量，非SPL。

證據與重現：`stereo-diagnosis.log`、`node scripts/accompaniment-qa/stereo-diagnosis.mjs`。第三泛音占優時MPM選最早高NSDF峰，是可解釋的基頻候選失誤；時間追蹤不能把高clarity當音高正確率。

## 修正探針與安全邊界

新增`stereoPitch.ts`：每個聲道獨立Pitchy，不混合PCM，不參照樂譜選音、不做八度折疊。相同音高可選較高週期清晰度；若音高是2/3/4倍頻關係，須獨立聲道clarity優勢至少.05；不相關音高或同信心八度衝突拒絕，交由既有coast/hold。

`AudioFrame.secondarySamples`與file adapter提供同步第二聲道，保持firstSample/availableTime，不讀未到達樣本。`FileInputOptions.stereoEvidence`、follower/session同名選項均預設false；**沒有產品UI啟用它**，原「靜音重入」仍只控制原功能。自然holdout失敗後撤掉暫時連接，而不是讓使用者測不合格候選。多於兩聲道仍沿用原左聲道路徑；mic Worklet未變。

新增反例：不同音高、等信心八度、低信心、相反相位、不同取樣率與未來NaN污染。未來PCM不得提前讀入，預設路徑不產生secondarySamples。

## 獨立檢查與定位指標

新候選在G3開發段固定後，檢查既有未用於這次規則設計的7–12秒時間段，以及A4/E5。這不是新的琴或錄音鏈，也不是盲測資料集；它是同來源的保留時間段與其他音高檢查。

- G3 7–12秒：左251/251、右251/251、平均219/251、新候選251/251。
- A4、E5各自2–7與7–12秒：每個區段新候選皆251/251接近標稱音。
- 分母是每段251個重疊窗口，不能視為251次獨立演奏；參考為來源檔名標稱音，非逐幀調音真值。原音總共3檔×10秒=30秒。

額外以G3原音8秒處的雙聲道片段重取樣生成16小節64音，含加速、停1秒與漏1音，31.0686秒/1559幀；確切pitch/onset由生成程序定義。這是重建音訊，不是自然演奏。

| 指標 | 原左聲道+既有重入 | 雙聲道候選+相同重入 |
|---|---:|---:|
| tracking幀 | 1317 | 1320 |
| 已確認起音 | 61/64 | 61/64 |
| tracking位置誤差p95（四分音符拍） | 0.06281 | 0.05888 |
| 已確認起音平均絕對誤差 | 16.16ms | 15.18ms |
| 結尾 | ended | ended |

改善很小，沒有統計顯著或跨演奏泛化宣稱。兩者皆有靜音恢復區段；誤差只計tracking幀／已確認起音，不把未追到的音藏入準確率。原始結果在`initial/rendered-holdout.json`，可用`SCORE_STEREO_OUTPUT=<新目錄> npm test -- src/renderer/accompaniment/stereoPitch.test.ts`重現。

## 自然Bach：候選不採用

從既有合法MP3以已安裝ffmpeg轉為保留雙聲道的48k float測試副本，原檔不變。原MP3為44.1k stereo，原有單聲道.f32仍保存。新對照全部使用相同解碼的左/右訊號、相同參考、同一起點偵測、同一定位規則，僅切換stereoEvidence。仍是離線因果逐幀，不是硬體延遲。

| 範圍 | 原左聲道重入 tracking/coast/recovering/hold | 雙聲道候選 | 結果 |
|---|---|---|---|
| mov2 60秒/2998幀（arm後2963） | 347/231/60/2325 | 299/239/101/2324 | tracking減少，不採用 |
| mov6 20秒/998幀（arm後894） | 187/141/37/529 | 110/81/52/651 | 獨立樂章明顯退步，不採用 |

mov2首次hold13.5027→13.5227秒，不能算改善；mov6首次hold9.4227→6.9827秒。estimated alignment的小節差診斷也沒有變好（mov2同2.6471、mov6同1.25），它不是人工真值，不能稱位置精準度。`bach-stereo/`與`bach-mov6-stereo/`保留全部trace和來源雜湊。

這證明G3前處理問題和Bach快速換音問題不同，不能把單音樣本成功推廣到自然跟奏。原MXL單voice、無記載chord/grace/ornaments及參考pitch順序一致的證據沿用上輪；仍不把失敗推給「其實是雙音曲」。

重現PCM（只產生新副本）：`ffmpeg -nostdin -n -i <既有mp3> -t <60或20> -ar 48000 -ac 2 -f f32le <新檔>`。本輪PCM在`pcm/`，已加ignore。

重播：`SCORE_QA_STEREO=1 SCORE_QA_OUTPUT=<新目錄> node_modules/.bin/electron scripts/accompaniment-qa/replay.cjs`；mov6再加`SCORE_QA_MOVEMENT=6`。

## 現有替代方法：因果pYIN

重用 `experiments/matchmaker-20261023/.venv/bin/python`：Python3.12.13、librosa0.11.0、numpy1.26.4、scipy1.13.1。沒有安裝新套件。

`causal-pyin.py`用2048窗、960hop、9728樣本（約203ms）過去資料，center=False，只取最後Viterbi狀態。先前狀態的事後修訂丟棄，沒有使用未來音訊。長音轉48k採因果sample-and-hold，原檔不變。初次`pyin/`用了預先resample整檔，不作嚴格因果證據；修正後以`pyin-causal/`為準，未刪除初次結果。

- G3/E5各7–8秒：各51/51輸出接近標稱音，但這些只是長音，不是樂句驗收。
- mov2 7.8–9.0秒、mov6 4.3–5.5秒，各61個尾窗輸出。C♯5仍常輸出C♯4；D5仍會輸出D4；mov6仍出現無voiced結果及錯八度。機率值是pYIN內部voiced evidence，不可與Pitchy clarity直接等同。
- 修正後暖機p50約14.7–14.8ms、p95約15.0–16.0ms；首個呼叫含初始化約1.45秒。僅此機離線計算，不含IPC/排程/設備延遲。不能把之前併行負載下較慢的初測當固定性能上限，也不能把暖機數字當真mic端到端延遲。
- 因關鍵錯誤仍存在，沒有接入產品、也沒有重跑全曲並挑存活時間。

重現：`SCORE_PYIN_OUTPUT=<新目錄> experiments/matchmaker-20261023/.venv/bin/python scripts/accompaniment-qa/causal-pyin.py`。

## 下一個具體選項：需要批准的模型對照

**建議而非保證必需／有效**：另建`experiments/pitch-model-20261025/.venv`，重用既有Python3.12，測試`torchcrepe==0.0.24`的tiny/full，不更動Matchmaker環境或產品預設。

- 官方來源：[torchcrepe作者庫](https://github.com/maxrmorrison/torchcrepe)、[PyPI固定0.0.24](https://pypi.org/project/torchcrepe/0.0.24/)。作者說明附帶權重由原CREPE tiny/full轉換；套件與[原CREPE授權](https://github.com/marl/crepe/blob/master/LICENSE)為MIT。依賴含torch、torchaudio、resampy、tqdm、librosa、scipy，前四及torchcrepe目前未安裝。
- PyPI wheel含模型共72.3MB，SHA256 `ec054c23c9d45328f213f93a0131570a3f0e5903e9382792bed95f17a8c36d5a`。PyTorch等相依尚未解析，**總安裝大小不能宣稱已知**。建議授權上限下載1GB／隔離磁碟2GB，解析若超過則停止回報；不使用GPU付費、帳號或第三方上傳。軟體本身開源，無API使用費。
- 授權後先核對相容的macOS arm64/Python3.12 wheel版本、相依授權與雜湊，再鎖定安裝；不猜PyTorch/torchaudio搭配版本。這一輪沒有安裝或下載權重。
- 驗收目標：保留本輪所有失敗素材；先過原音G3/A4/E5與錯音/靜音/和聲反例，再過既有16小節六情境；自然Bach相同來源、相同範圍比較候選pitch及定位。只使用已到達窗口，不能直接用套件預設整檔Viterbi冒充即時跟隨。起音/位置精確誤差仍須已知時序音訊或可信人工對照，不拿自動alignment當真值。
- 若模型仍失敗，次選是取得「已核對16–32小節譜＋對應單音演奏＋可信起音標註」，來源可為使用者自願錄音或另行核實的公開素材；不要求現在開mic，也不以使用者未錄音否定已完成測試。

查詢限制：Python3.14 urllib讀`https://pypi.org/pypi/torchcrepe/json`失敗，原因`SSL CERTIFICATE_VERIFY_FAILED: unable to get local issuer certificate`；未關閉TLS驗證。Web讀`https://github.com/maxrmorrison/torchcrepe/tree/master/torchcrepe/assets`被工具拒絕，原因`Failed to fetch restricted URL`；未繞路重試該資產頁。包版與wheel資料由已成功讀取的PyPI頁核對。這不是已嘗試安裝失敗，未動系統憑證設定。

## 1–6 最終狀態與最小操作

| 項目 | 狀態／支援範圍 | 未通過或未做 |
|---|---|---|
| 1 聲部與分段 | 兩角色混音、循環、預備拍、休息、加速、保存通過 | K423完整短樂句未核對，現有僅3小節 |
| 2 校對／路線 | 逐音音高時值、等時值part互換、明確人工路線、預覽/復原/匯出通過 | 自動DC/DS/Coda語意、多voice/staff任意移音仍不支援，明示拒絕 |
| 3 預設速度 | 圖譜與實際排程通過 | 非即時AI速度追隨 |
| 4 分軌錄音 | 隔離合成stream保存/重載/AB通過 | 實體收音與軌間延遲未校準 |
| 5 室內樂 | 逐音指法/上下弓、圖層、筆記、排練字母、休止提示/匯出通過 | 不自動推導指弓法或完整專業刻譜 |
| 6 即時跟隨 | 已知真值16小節驗證與新G3根因探針完成 | 自然Bach不通過，雙聲道/pYIN候選不採用，實驗仍關閉；真mic/回灌未做 |

目前最小使用者操作是決定是否授權上述隔離模型比較；不需先錄音。日後真琴驗收由本人使用耳機、選已核對短譜與起點，主動開mic，分別穩速/變速/停頓/漏音/重入，核對失鎖靜音；只有本人明確選錄音與保存才保留音訊。

## 最終回歸與修改檔案

- `tests.log`：45檔、436/436通過；含單／雙聲道前處理、負例與已知時序定位比較。
- `ui/ui-results.json`：23/23通過，執行期間codeUnchanged=true、所有AudioContext關閉、history重載一致、實體權限請求0。
- `production/production-results.json`：編譯版13音/480幀完成、contexts關閉與history一致；IPC為測試stub，不是安裝版驗收。
- Typecheck、build通過；既有bundle警告保留。初次lint一個import-type警告，改成type-only import後`lint-final.log`無警告；`typecheck-final.log`與`build-final.log`為最後檢查。UI／production之後僅此等義型別import修改，無執行邏輯變更。
- Python核心未改，未重跑並冒稱前輪1349/3結果。
- 新增`stereoPitch.ts`、`stereoPitch.test.ts`；修改`audio.ts`/`audio.test.ts`、`follower.ts`、`session.ts`以提供預設關閉的探針入口。`AccompanimentWorkspace`暫接選項已撤回，沒有啟用新候選。
- 新增`scripts/accompaniment-qa/stereo-diagnosis.mjs`、`causal-pyin.py`；擴充`replay.cjs`可選雙聲道測試。報告與隔離產物在本目錄，PCM已ignore。
- 一般啟動為專案根目錄`npm start`；本輪沒有重新打包。
