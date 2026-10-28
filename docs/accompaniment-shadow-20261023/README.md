# 自動伴奏：無聲原型實作與驗證

2026-10-23，`KevindeMacBook-Pro.local`，專案 `/Users/kevinlin/樂譜改編`。

**可執行的獨立無聲原型已完成；實際伴奏仍是 no-go。** 樂譜編譯、因果檔案重播、Matchmaker 子程序、控制狀態與無聲排程已串接。78 項單元測試及 14 項整批工程行為斷言通過；這不代表現場跟譜準確度或完整 15 案產品驗收通過。合成排程仍有約 119 ms 平均起音誤差，真錄音會保守暫停，1× 實測也仍有超時與丟包。

啟動、測試命令及輸入限制見 [實驗 README](../../experiments/accompaniment-shadow-20261023/README.md)。程式只新增於獨立實驗目錄；產品預設、原譜、原錄音、使用者歷史與安裝包沒有變更。沿用既有 Python 3.12.13 隔離環境及 pymatchmaker 0.3.0，沒有新依賴、下載、麥克風或發聲操作。

## 實作內容

| 模組 | 已完成 | 實際界線 |
| --- | --- | --- |
| ScoreCompiler | 明確 part 選擇、Fraction quarter、弱起、來源鍵、repeat occurrence、tie／和弦／休止／fermata、XML/MXL 邊界 | 僅單一 staff／voice；volta／跳躍、變速、移調等未支援語法明確拒絕。 |
| 本機資料傳輸 | 有界二進位 PCM＋JSON header、整數 sample index 字串、獨立 Python child、3 包等待＋1 包處理中、gap／fault | 已是真正不同程序的 pipe；尚非 Electron／AudioWorklet／聲卡串流。 |
| 控制核心 | 連續支持、coast／hold、手動新 epoch 復歸契約、休止與 fermata、分離 tempo／phase | 未校準規則；局部 selected-path chroma 距離不是機率；無可靠音域／次諧波特徵。 |
| 無聲 scheduler | revision／commit fence、過期不補奏、逐音 handle、同音重疊、epoch mute／cleanup ack、watchdog | 完全是模擬 backend；不聲稱真音源可撤回或硬體延遲。固定 shadow velocity=80。 |
| CLI 整合 | 檔案 fast／1×、實際完成時間、取消、故障、重試、JSON 保存重讀 | 沒有 UI、互動 seek、主程式 history 或真正同步起奏 count-in。 |

起始取得支持證據需要時間。合成正例讓中提琴先休止 2 quarters；若中提琴從 q0 同步起奏，原型會以 `missed_attack` 暫停，不默默省略該音。此負例有單元測試，不能將正例擴稱為同步起奏已完成。

## 測試素材與方法

- **真錄音：1 個獨立樣本／60 秒**，John Garner 演奏 Bach BWV 1002 第 2 樂章；錄音 CC BY 3.0，對應 dataset 譜宣告 Public Domain。使用前輪保存、未正規化的 48 kHz 第一聲道 float32 PCM。fast、1×、重跑、未來替換控制均不算新樣本。
- **第二份真譜**：BWV 1002 第 6 樂章，volta 未支援，於編譯階段拒絕；本輪不將它計入已處理錄音數。
- **合成素材：12 秒**，本專案新建兩聲部短譜、單純反覆、20 個中提琴音符。performance 與 reference 使用相同簡單泛音 renderer，屬樂觀工程測例，不能當真琴準確率。
- 原始 URL、作品、各別授權及 hash 見 [sources.json](sources.json)，完整前輪來源鏈仍保留在 [原來源報告](../real-classical-20261023/sources.json)。沒有本輪新下載。
- 音訊每次只讀到來源時鐘當下已可用的一包；已知譜可以預處理。alignment 在所有重播 pass 完成後才讀。MP3 編碼、殘響與演奏／譜版本差異仍存在。

## 修正前後與最終量化

首次整合的失敗結果完整保存在 [validation-v1.json](validation-v1.json)：13／14 工程斷言通過。主迴圈等下一包音訊時也延後處理已完成結果，EOF 又先等 child 回收，造成額外等待。改為等待來源 deadline 期間即時消費結果、EOF 先排空結果並停止 coordinator 再回收 child。排程使用真正控制處理時刻，沒有把較早的 pipe 接收時間當成已完成決策。

| 相同 12 秒合成素材，1× | 首次整合 v1 | 最終 v2 |
| --- | ---: | ---: |
| 提交的無聲音符／預期數 | 4／20 | 20／20 |
| 來源可用→控制完成 p95 | 74.409 ms | 5.267 ms |
| 來源可用→控制完成 max | 2072.538 ms | 15.192 ms |
| 超過 33.333 ms 預算的包數 | 360／360 | 0／360 |

這是各一次本機檔案重播；系統負載未控制，不把全部差異都歸因於單一程式改動，也不是麥克風到喇叭延遲。

最終完整結果在 [validation-v2.json](validation-v2.json)：

| 項目 | 實測結果 | 解讀 |
| --- | --- | --- |
| 合成 fast／1× | 各 359 feature frames、360 packets；各提交 20／20 音 | 音符數正確不代表節奏精準。 |
| 合成 raw quarter 誤差 | MAE 0.158589 quarter、max 0.533333，359 frames | 真值為合成時間／譜；不得套用到真演奏。 |
| 合成預測起音誤差 | MAE **118.864 ms**、max **167.180 ms**，20 個已提交音 | 尚未達可用伴奏品質；不是聲卡延遲。 |
| Bach 第 2 樂章 fast | 1799 frames；tracking 58、coast 10、待人工復歸 1723、countin 8 | 約 2.267 s 位置停滯進 coast；約 2.6 s 要求人工重新定位。 |
| Bach 第 2 樂章 1× | 1795 received packets、1790 frames；丟 5 包；queue 最多 3 包／4800 samples | 丟包會沖掉特徵重疊區，因此少掉的 frame 數不等於包數。 |
| 真錄音 1× 控制完成延遲 | p50 5.609、p95 **41.857**、max **217.901 ms**；超時 **127／1795 包** | 33.333 ms 工程預算未達；不能宣稱即時性能過關。 |
| 真錄音 1× queue／pipe | queue p95 22.808 ms；pipe roundtrip p95 14.872 ms | child 只回自己的計算耗時；沒有跨 clock domain 直接相減。 |
| 原始跟譜位置診斷 | fast、1× 各 51 點，平均絕對小節差 0.019608，≤1 小節 51／51 | 與前輪 Matchmaker 相同；估計 alignment 非人工真值，也不表示控制層願意排程。 |
| 因果前綴控制 | 替換 30–60 s 未來音訊後，前 30 s **899／899** 位置、RMS、距離、控制決策相同 | 可重現因果性檢查，不是新增真錄音或準確率。 |

真錄音為 `reference_only`，沒有中提琴事件，預期提交音符數就是零。原始跟譜仍可輸出位置，但安全控制已要求停住；不能以看似接近的小節號掩蓋缺乏可信拍點與速度。

## 故障、取消與回歸

12 個批次情境（包括重跑與故障注入）全部得到預期退出狀態；14 個工程斷言全部通過。明確區分「故障被正確攔截」與「音樂跟譜通過」：

- 250 ms child 停頓：丟最舊 4 包，最多 3 包等待，立即 hold；保留真實來源 index，沒有補造音訊或追趕補奏。
- 丟最後一包：producer 直接記錄 gap 並暫停，不依賴不存在的下一包來通知。
- child crash、NaN PCM：結果為預期 `fault`，ledger 清空；不自動重播。
- 1.4 秒取消：結果為 `cancelled`，沒有誤列為 fault；另開新 run 重試可完整提交 20 音。
- 單元測試另覆蓋準備期間取消、同音獨立 handle、mute／noteOff／dispose 失敗、cleanup ack 後才換 epoch、拒絕舊 callback、可信期限縮短、無 frame 時 watchdog、q0 同步起奏拒絕。
- **78／78 unittest** 通過，見 [unit-tests.log](unit-tests.log)。首次從專案根目錄執行未設 Python import path 曾得到 4 個載入錯誤；使用 README 指定工作目錄後執行，並以最終程式重新通過，沒有將載入失敗列為功能測試。
- **142 個既有報告／輸入檔 hash 保持不變**，見 [preserved-files.json](preserved-files.json)。各 run 保存來源／route／feature／policy／code hash，且執行期間程式未變。

本輪沒有修改 TS／產品 engine，所以沒有重跑既有前端 UI／build；本輪不引用前次的測試數當成新測試。主程式 history、真麥克風、真音源與 K423 皆未測，詳見 [checks.json](checks.json)。所有新音訊、完整 trace 與本機測試產物在 ignored `experiments/accompaniment-shadow-20261023/artifacts/`，未推送或打包。

## 15 案設計的執行狀態

| 設計案例 | 本輪狀態 |
| --- | --- |
| C01–C04 | 通過首版 compiler 支援範圍與拒絕反例；未支援語法仍拒絕。 |
| T01 | 通過本機 pipe／有界 queue／丟包與順序契約。 |
| T02 | 整數 index／epoch／clock bridge 合成契約通過；AudioContext／硬體 drift 未測。 |
| F01 | 支持狀態及位置離群反例通過；音高、雙音、顫音、次諧波特徵適配尚未完成。 |
| F02 | 合成 Observation 的速度／phase 測試通過；真錄音可信速度尚未建立。 |
| F03 | 控制層休止／fermata／gap 測例通過；真演奏長休止回入未驗證。 |
| S01–S03 | 無聲 fake-clock backend 的安全契約通過；真音源未測。 |
| P01 | 檔案因果性與前綴控制通過；不是硬體測試。 |
| P02 | 非同步 pipe 與故障行為通過；真錄音 1× deadline 目標未通過。 |
| P03 | **blocked**：沒有 K423 核對短段／人工錨點；實體收音與發聲階段未執行。 |

## 剩餘工作與判斷

可以繼續做 shadow 研究；**不應切換產品預設或接上發聲閉迴路**。優先處理：1）跟譜位置 plateau 與 tempo／phase 的誤差責任，建立更有辨識力的特徵與人工拍點；2）profile 真錄音下的 CPU／pipe／queue 尖峰，使用相同素材與完成時間重新比較；3）指定起點的同步 count-in 與可核對 K423 素材；4）上述通過後才安排經授權的真 mic／耳機測試。不能只放寬 hold 門檻來得到更多「tracking」。

新增實作檔為 `run.py`、`worker.py`、`validate.py`、`shadow/{compiler,control,coordinator,protocol,reference,scheduler,sidecar,transport}.py`、`shadow/__init__.py`、六個 `tests/test_*.py`、合成 MusicXML、README 與 ignore 規則；文件新增本報告並更新 docs 索引，既有帶日期報告未覆寫。
