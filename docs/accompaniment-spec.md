# 自動伴奏實作規格

## 2026-10-27 產品目標更新：追平 My Pianist 的伴奏體驗

使用者正式目標是功能與伴奏體驗追平 My Pianist，再以多樂器／室內樂伴奏與通用樂譜匯入擴展。**目前未達標**；下方2026-10-23內容保留為歷史設計，不代表目前全部未實作。官方研究證據與逐項對照待主控補入，不複製專有程式或素材。

| 里程碑 | 已實作 | 已測 | 須真人對照／未知 |
|---|---|---|---|
| M1 全譜播放位置可見 | 原譜、改編、伴奏逐音游標；兩個實驗面板接線 | Round30主要頁桌面；Round31檔案解碼跟奏桌面、停止/重試 | 麥克風端實際操作與全部映射組合尚未驗收 |
| M2 自然合演節奏與安全恢復 | 候選定位/發聲資格分離、信心停住、事件去重、速度慣性 | 既有合成變速/負例報告 | 近拍錯音false attack、突停預測限制、自然錄音起音誤差未解；不得稱品質追平 |
| M3 可練習譜與流程 | 多聲部選擇、固定譜架、段落/速度/A4設定 | 既有桌面及隔離流程報告 | 複雜多聲部時間線/部分反覆仍有限制 |
| M4 同條件真人對照 | 尚未進行 | 無 | 16–32小節、穩速/漸變/停頓/漏音重進；記錄位置與起音誤差、錯發/漏發、失鎖/恢復及主觀合演感；須另行實體收音授權 |

驗收狀態固定分為「已實作」「已測」「須真人對照」「未知／不支援」。逐音游標是可用性，不是每個音都辨識正確；tempo不應追逐單次噪聲。下一個可驗收里程碑先閉合M1各入口與狀態，再用固定開發/留出材料改善M2，並保留失敗；不以單元測試數或播放到曲末宣稱達成競品水準。不新增安裝、訂閱或實體收音授權。

官方研究基準（主控提供，屬官方宣稱，非本專案對照實測）：[FAQ](https://mypianist.app/faq.php)、[App Store版本紀錄](https://apps.apple.com/us/app/mypianist-a-i-accompanist/id1460393665)、[曲庫](https://mypianist.app/repertoire.php)。宣稱考慮樂句/力度/風格，容許少量漏音與裝飾音；功能含count-in、準備時間、模式、漸快loop、音準節奏回饋、翻頁時機、伴奏稍早/稍晚、調音移調。公開來源不證實其內部演算法、逐音游標、任意突停重入保證或量化延遲。

後續驗收優先：P0近拍錯音false attack、回授與突停取消邊界；P1起奏/譜定休止/重入及可控tempo慣性，分離位置與發聲授權；P2完整真譜同輸入A/B，之後真人對照。離線契約涵蓋共同/獨奏先/伴奏先起奏、弱起、2/4/8小節休止、單音交替早晚對比持續漸變、重複樂句與前後跳段。量測錯發/錯跳/殘音/恢復拍數、起音絕對誤差、tempo jitter/overshoot、游標音訊偏差與完成率；門檻須預先定義，不引用為競品實測數字。

---


狀態：**設計完成，產品功能尚未實作**。2026-10-23，承接 [架構準備](accompaniment-architecture-20261023/README.md) 與 [Matchmaker 實測](matchmaker-probe-20261023/README.md)。本文件把兩者整理為下一階段的實作契約，不改寫帶日期的歷史報告。逐案例驗收規則在 [accompaniment-acceptance.json](accompaniment-acceptance.json)，其中目標測試大多仍待執行。

目標場景：指定 Mozart K423 短段，使用者拉小提琴，App 依演奏進度與速度播放中提琴。首版採耳機、已核對的譜與起點、count-in、固定譜面力度。先完成不發聲的 shadow 系統；真麥克風與發聲階段沿用另行授權與實測門檻。既有改譜、播放及音色歷史維持獨立。

## 固定技術決策與證據

| 決策 | 現有證據 | 實作限制 |
| --- | --- | --- |
| 可替換 `FollowerAdapter`；首個候選 Matchmaker 0.3.0 Arzt frame | 固定 wheel／來源 hash，獨立 Python 3.12.13，API smoke 與 14 項契約測試通過 | 保持於專用 sidecar；核心 3.14.3 不改依賴；現有產品 follower 保留預設。 |
| 初始 baseline 沿用 48 kHz、30 Hz、尾端 3200 samples chroma | 兩段 Bach 真錄音各 60 秒，fast 與 1× 均已完成 | 10–20 ms hop 仍為另案待測方向，不先承諾達標。此 12 維 chroma 缺乏音域與可靠信心。 |
| reference 僅來自已知小提琴聲部 | 第 2 樂章 760 音與現有反覆 plan 一致 | 中提琴／混合總譜不得作跟譜 reference。合成 reference 與真錄音的身分分開記錄。 |
| 反覆路線由譜與明確選擇決定 | 第 6 樂章複雜結尾於首次反覆後失配 | 沒有完整 route 則禁止啟用伴奏；單次 fallback 可供診斷，不可偷渡為可用路線。 |
| 自有信心、tempo／phase、可修訂排程 | 尚無可執行產品模組 | 不把小節差、native path cost 或 Pitchy clarity 當校準成功機率；不在即時迴圈使用 LLM。 |

實測範圍必須保持精確：第 2 樂章平均小節差 0.0588→0.0196；第 6 樂章第一次反覆前 0.2→0.4，候選較差。這些使用估計 alignment，不能當人工真值準確率。1× 有 1/3598 次完成超過 33.333 ms 預算；不能用 fast 計算耗時推導現場延遲。目前沒有 K423 核對短段、人工錨點或硬體量測。

## 模組邊界與資料流

```mermaid
flowchart LR
  XML[原譜與分譜選擇] --> COMP[ScoreCompiler／來源與反覆路線]
  COMP --> REF[Violin-only reference]
  COMP --> EVENTS[Viola quarter events]
  PCM[PCM／epoch／整數 sample index] --> FEAT[因果特徵與輸入品質]
  REF --> FOLLOW[FollowerAdapter]
  FEAT --> FOLLOW
  FOLLOW --> CONF[ConfidenceManager]
  CONF --> TP[TempoPhaseEstimator]
  CONF --> STATE[SafetyStateMachine]
  TP --> CTRL[PredictiveController]
  STATE --> CTRL
  EVENTS --> CTRL
  CTRL --> SCHED[RevisionedScheduler]
  SCHED --> LEDGER[ActiveNoteLedger／SynthAdapter]
  LEDGER --> SHADOW[第一階段只記錄，不發聲]
```

模組輸出均帶 source revision、transport epoch、input sequence 與 config hash。任何一項不符就丟棄並記原因；原譜修改、手動 seek、重開裝置或重啟 AudioContext 都不得沿用舊 transport epoch 的 estimate／排程。

### ScoreCompiler：音樂時間與身分

輸入為不可變原始 MusicXML／IR、`sourceSha256`、使用者指定 violin／viola part，以及可核對的 traversal route。不得以第一個 part／最高音自動推定兩者。若兩個角色指向同一 part，或聲部仍混合未核對，編譯失敗並回傳具來源位置的問題。

- 四分音符=1，儲存為約分有理數。拍號只影響顯示／小節分組；6/8 的一個八分音符為 1/2 quarter。進入即時估計時才轉有限浮點數；IR 的 Fraction 不因這個模組而改寫。
- `SourceNoteId` 優先沿用原 XML note ID，但其唯一鍵必須包含 source revision／part／staff／voice；原 ID 缺漏或重複時，以原始小節 ordinal／event ordinal／chord member 形成可重現的 fallback。顯示小節號可以重複，不能用作唯一身分。
- `OccurrenceId` 加上明確 route visit path；同一音符第二次演奏有不同 occurrence、相同 source link。`notatedQuarter` 保存記譜位置，可含負值弱起；`traversalQuarter` 在選定路線中單調增加。起點是 occurrence，而不只是小節號。
- 反覆／第一第二結尾／跳躍必須先展成有界 route，逐次保存來源。首版可只接受單純反覆或人工核對的顯式 route；未支援語法、無窮跳躍或不完整 ending 回傳 `unsupported_route`。不自動猜路線，也不默默移除反覆。
- tie chain 形成一次 attack／最終 release，保留所有來源 note link；跨反覆 tie 需在該 route 下有效。chord 保留完整 pitch set，不能只取頂音。裝飾音／顫音保存標記，容許策略由 follower feature config 明定；其邊界不可直接等同每次音高變化。
- rest、fermata、聲部長休止是明確事件。fermata 是人工或充分證據才能解除的等待點，不能讓固定 tempo 穿越。compiler 不修譜、不合併 OMR 聲部，不改使用者原始檔。

輸出包含 `sourceMap`、violin events、viola events、route、問題清單與 `routeVerified`。這是完整 compiler 的設計；現有 probe `prepare.py` 只覆蓋兩段單聲部素材，不能直接提升為此 compiler。

### PCM、時鐘與有界 queue

- 權威時間域是實際擷取／播放的 AudioContext。優先共用原生 context；如果 capture 與 Tone 必須分開，須先有經測試的 clock bridge，附 offset、drift、uncertainty 與有效期限。JS wall clock／Python perf_counter 只用各自域的處理耗時，不直接成為 synth 排程時間。
- worklet 對每個 chunk 回傳 context ID、epoch、sequence、首樣本整數 index、sample count、sample rate；JS 以 BigInt 或十進位字串、Python 以 int 傳遞，避免浮點數或 32-bit 截斷。frame 附起點、中心、末端可用時刻，不能只叫一個含糊的 timestamp。
- PCM 先進 ring buffer，再到獨立 sidecar；控制訊息用 JSON-lines，PCM／feature 用有界二進位通道。實作先採單一 consumer，payload 長度、rate、sequence 及有限值須驗證，不能排在現有 OMR／改編 RPC 後面。
- queue 同時有最大 item 數與來源時間長度；初始 shadow profile 的上限是 3 個 feature hop（30 Hz 時 100 ms），屬待驗證政策而非效能成果。滿載時丟棄最舊未處理 chunk、保留最新來源 index 並回報 gap；不壓縮來源時間、不補造靜音、不回放整個 backlog。
- 發生 gap／context reset／超期 estimate 後，更新安全狀態，清特徵重疊區。是否重建 follower 由明確 resync 流程處理；不能一面標 gap，一面把位置當連續可信而繼續發聲。
- 每次記 source available、dispatch、feature done、follower done、IPC receive、scheduler commit，各帶 clock domain。CPU、queue、feature 窗延遲、硬體 input／output 延遲分別量測。

### FollowerAdapter 與信心資料

adapter 對外只承諾 quarter／occurrence 候選及可追溯 diagnostics。Matchmaker 0.3.0 使用已實測的 `step`／`get_current_position`；`ref_frame_to_beat` 在此明確代表 traversal quarter。第一個 native frame 的偏移保留在診斷，不私自倒扣一格當通用修正。

首版 start／manual seek 只接受已核對的 occurrence 起點。重設時由 compiler 為該起點建立 reference excerpt，frame→quarter 映射保留完整 route 的絕對 traversal quarter，再建新的 native follower。不得以修改未固定 private index 實現 seek，也不讓前一次 native 單調路徑限制新起點。hold 後首版要求使用者確認起點並重 count-in；盲目全譜重捕獲與無縫回入列為後續功能。

`FollowerDiagnostics` 至少有 input coverage、gap／stale reason、音量與 voicing、有效的 F0 資料（可缺）、目前 quarter／route occurrence、局部特徵距離、相對於前次安全預測的 innovation。可取得 native path cost 時還必須提供其正規化定義與參考窗；取不到替代路徑 margin 就標 `null`。不能靠存取未固定 private field 造出一個「信心百分比」。

ConfidenceManager 輸出 `supported | ambiguous | lost | expected_silence | unsupported`，並附 reason codes。它是規則與證據狀態，沒有校準機率含義。

| 證據／事件 | 輸出與限制 |
| --- | --- |
| route／epoch／config 錯誤或 compiler 未核對 | `unsupported`；不可進 tracking。 |
| PCM gap、過期、有效觀測不足、單一異常音高／位置跳動 | `ambiguous`；不觸發 seek，不以單 frame 重捕獲。 |
| 持續無足夠證據，超出 coast 時限 | `lost`→hold。 |
| 已知 violin rest 且安全位置的不確定範圍仍在該休止內 | `expected_silence`；由先前 tempo 有界預測，仍受休止／路線邊界與 uncertainty 約束。 |
| fermata 或休止預測已不可確定 | hold；不能只因沒有聲音就繼續穿越邊界。 |
| 重捕獲所需的連續、同路線且合理速度觀測 | 候選支持集達門檻後才可重建 anchor。 |

門檻放在具版本與 hash 的 `ConfidencePolicy`：coverage、feature distance、innovation、觀測數、coast 時間與最大 uncertainty。未取得驗證資料前，closed-loop profile 必須是 disabled；shadow 可以帶「未校準」標記運行。3–5 個連續觀測、300–600 ms coast 是初始實驗範圍，不能當已驗證的參數。

### SafetyStateMachine：暫停、重捕獲與人工操作

| 現態／事件 | 次態 | 必須動作 |
| --- | --- | --- |
| idle／prepare 成功 | prepared | 鎖定來源 revision／route／config，預處理 reference。 |
| prepared／明確 start | armed→countin | 指定 occurrence／起始 tempo；尚無實體 mic 授權時僅允許檔案 shadow。 |
| countin 完成＋連續 supported | tracking | 建立 anchor，才准 controller 產生候選排程。 |
| countin 完成但無支持 | hold | 不因 count-in 自動視為跟上。 |
| tracking／暫時 ambiguous | coast | 保留最後可信 anchor；限制 horizon、時間與 uncertainty。 |
| coast／持續 supported 且同路線 | tracking | 平滑更新，不允許單 frame seek。 |
| coast 超時／超 uncertainty／gap／不確定休止／fermata | hold | 停止新 NoteOn，撤銷未提交事件並安全 release 舊 ledger。 |
| hold／候選 supported | reacquiring | 收集連續證據；維持不排新 NoteOn。 |
| reacquiring／足夠一致證據 | prepared 或 tracking | 新 epoch；cleanup 舊 epoch 完成後建立新 anchor；是否重 count-in 由明確復歸政策決定。 |
| reacquiring／支持破裂 | hold | 清候選連續證據。 |
| 任意態／manual seek | prepared | 新 epoch；先靜音與 cleanup，指定新 occurrence，再 count-in。 |
| 任意態／stop | stopped | 冪等 panic／queue 清理／停止擷取；所有舊 callback 失效。 |
| 任意態／child crash、時鐘失效、synth 失敗 | fault | 硬靜音 epoch bus、release／dispose，記 fault，不自動重播。 |

復歸首版採 **確認起點並重新 count-in**；未經個別驗證，不提供自動無縫回入。狀態和實際音訊生命週期由同一 transport coordinator 管理，不讓 UI 的「正在跟譜」字樣繞過 hold。

### TempoPhaseEstimator 與預測式 controller

可信 anchor 為 `(audioSeconds, traversalQuarter)`；速度為 quarters/second，正值且有上下界。從多個可信觀測的局部 slope 估速度，phase 是相對已知 anchor 的位置偏差，兩者分開更新。連續相同 quarter 的 plateau 不形成零速度樣本；異常 slope／單點大 innovation 不直接重設 tempo。

維持位置／速度 uncertainty 和最後更新時間；缺訊時 uncertainty 增長，超界轉 hold。短暫音高錯誤不能讓速度瞬間翻倍／減半；目前沒有達成該驗收的程式。用合成可控 tempo／phase 變化先測 estimator，真錄音只有人工錨點可用時才報實際誤差。

controller 預測事件時間：`targetAudioTime = anchorAudioTime + (eventQuarter - anchorQuarter) / quartersPerSecond`。事件必須屬同 route／epoch，且在安全的未來 horizon 內；只准修訂未提交事件。已經錯過的 attack 不在同一 tick 補放成一團，而是停止該事件並請 coordinator hold／重新 anchor。力度取譜；RMS 僅供錄音品質，不轉成 velocity。

### RevisionedScheduler、ledger 與 SynthAdapter

事件鍵為 `(sourceRevision, epoch, occurrenceId, eventId)`；revision 只可遞增。狀態為 planned→committed→sounding→released，另有 cancelled／fault。重送相同鍵與 revision 冪等；舊 revision／epoch 永不復活。

- scheduler 以 audio clock tick；horizon、commit fence、最小 lead time 都是具版本參數。初始 250–400 ms horizon／50–100 ms fence 僅作 shadow 探索。先量 Tone lookAhead／backend dispatch；不能把可撤回的產品承諾建在 `Transport.cancel` 上。
- planned 尚未交給 synth，可換時間或取消。committed 已進 AudioParam／source，當作不可一般撤回；後續 tempo 更新不得偷偷重送。sounding 依 handle 做 noteOff，不能只按 MIDI pitch 找音。
- ledger 以獨立 voice handle 管同音重疊、tie、release；相同 pitch 的兩個 event 不可互相 NoteOff。noteOn／noteOff／panic 失敗均有明確 fault 路徑。
- stop／seek／hold cleanup：先禁止舊 epoch 新 dispatch，硬靜音該 epoch 專用 bus，清 planned，release 或 dispose committed／sounding handles，等待 cleanup acknowledgement，再開新 epoch。舊 callback 即使被呼叫，也必須先比對 epoch 並丟棄。
- **沒有 epoch bus／逐音 handle／可靠 cleanup 能力的 synth 不得選入首版發聲 backend**。既有 `PolyBowedString` 的 `triggerAttackRelease` 不滿足此契約，須先實作／驗收 adapter；不能僅包同名介面就宣稱通過。

shadow backend 只寫預測與 ledger log，不建立音訊輸出節點。fake clock 驗收排程安全後，才有條件考慮實際 synth。

## 最小介面草案

以下為設計型別，尚未加入產品 TypeScript；不宣稱已 typecheck。

```ts
type SampleIndex = string; // non-negative decimal integer on the wire
type Quarter = { numerator: string; denominator: string };
type EvidenceState = "supported" | "ambiguous" | "lost" | "expected_silence" | "unsupported";
interface RevisionContext {
  sourceSha256: string;
  routeHash: string;
  configHash: string;
  transportEpoch: number;
}
interface CompiledEvent {
  sourceNoteIds: string[];
  occurrenceId: string;
  partId: string;
  staffId: string;
  voiceId: string;
  measureOrdinal: number;
  measureLabel: string;
  notatedQuarter: Quarter;
  traversalQuarter: Quarter;
  durationQuarter: Quarter;
  pitches: number[];
  kind: "attack" | "rest" | "fermata";
}
interface ObservedPosition extends RevisionContext {
  inputSequence: number;
  sourceEndSample: SampleIndex;
  occurrenceId: string | null;
  traversalQuarter: number | null;
  featureCenterAudioTime: number;
  availableAudioTime: number;
  evidence: EvidenceState;
  reasonCodes: string[];
  pathCost: number | null;
  alternativeMargin: number | null;
}
interface TempoPhaseState {
  anchorAudioTime: number;
  anchorQuarter: number;
  quartersPerSecond: number;
  positionUncertaintyQuarter: number;
  tempoUncertaintyQps: number;
  validUntilAudioTime: number;
}
interface PlannedEvent extends RevisionContext {
  eventId: string;
  occurrenceId: string;
  revision: number;
  audioOnTime: number;
  audioOffTime: number;
  midi: number;
  velocity: number;
}
```

wire schema 必須另有版本、大小限制與 runtime validation；TS 型別不是輸入驗證。source map／full diagnostics／handle／clock bridge 的完整實作型別隨對應模組落地，不能由以上草案推導現有 IPC 已支援。

## 實作批次與完成門檻

| 批次 | 交付與退出條件 | 狀態 |
| --- | --- | --- |
| A：compiler／來源 | C01–C04；指定分譜、quarter、pickup、repeat occurrence、tie／chord／rest／fermata；不支援 route 明確失敗 | 設計完成；現有 probe 只部分涵蓋。 |
| B：資料與時鐘 | T01–T02；sample index／epoch／gap／bounded queue，drop／reset／drift 的可重現 log | PCM 契約已部分測；IPC／AudioContext bridge 未做。 |
| C：可信位置與速度 | F01–F03；信心狀態、coast／hold、重捕獲、tempo／phase；人工 seek 安全 | 設計完成，未實作。 |
| D：不發聲排程 | S01–S03；fake clock＋shadow synth，所有舊 epoch／重複操作安全不變量通過 | 設計完成，未實作。 |
| E：檔案 shadow 系統 | P01–P02；因果 full pipeline／1×、完成時刻評分、負載與故障報告；同一來源基準不覆蓋 | 單程序候選 probe 已完成；完整 pipeline 未做。 |
| F：K423 與硬體 | P03＋已授權的後續硬體階段；合法相對應素材、人工錨點、mic shadow，再耳機閉迴路 | 缺核對素材／錨點；真 mic／發聲不屬目前範圍。 |

每批先在獨立實驗／測試目錄交付，產品 integration 與預設切換另設明確 gate。不得以 A–E 合成／網路錄音結果替代 F。不得因 K423 尚缺而阻擋可獨立完成的 compiler、fake clock、shadow 測試。

## 驗收資料與記錄

每次 run 保存 source／audio／config／reference／code hash、模型與套件版本、route／epoch、來源 sample index、處理與排程時刻、狀態轉移原因、預測事件與 ledger。通過／失敗／跳過分別列出，分母與 truth 來源必須明示。

合成測例使用明確音符／時鐘真值；真錄音如只有資料集估計 alignment，只報診斷，不報人工準確率。音高／起音／節奏／漏音指標分開，沒有人工或可靠對應真值的指標標未測。K423 不得用 Bach 或 Canon 3 取代驗收。當前 15 案的執行狀態仍以 probe 執行表（僅留本機：`matchmaker-probe-20261023/test-plan-execution.json`） 為準，本設計的完成不改變那些 pending 狀態。

設計收斂條件已具備：固定候選、輸入與輸出契約、quarter／source／occurrence、時鐘與背壓、信心與安全狀態、tempo／phase、可撤回邊界、cleanup 與分階段驗收。剩餘項目是實作與資料／硬體驗證，不能列為本輪已可使用的產品功能。
