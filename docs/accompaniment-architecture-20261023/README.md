# 小提琴＋中提琴自動伴奏：架構準備

2026-10-23。本文件承接已選定的 Matchmaker／Arzt OLTW 方向，只做唯讀程式映射、介面與可重現驗證計畫。**未新增伴奏功能、未安裝 Matchmaker、未跑新 follower、未使用實體麥克風。** [本輪既有問題修正與實測結果](../real-classical-fixes-20261023/README.md) 另列，不能由本設計推導現場伴奏已可用。

第一個產品場景：演奏者戴耳機拉 Mozart K423 小提琴聲部，App 只播中提琴；已知且人工核對的短段、指定起點與 count-in。第一版固定譜面力度，不把麥克風 RMS 直接映射為 velocity，不做外放 AEC、不在即時迴圈呼叫 LLM。

## 技術選擇與可用版本

首個可替換 `FollowerAdapter` 候選固定為 **pymatchmaker 0.3.0**，Git tag `v0.3.0` 指向 `0d106d07d96f9def77de116b29690c262b51b9ee`；先使用 `OnlineTimeWarpingArztFrame` 作基準。發布源碼的 frame variant 接受 `reference_features`、`score_positions` 及必要的 `ref_frame_to_beat`，逐 frame `step`／取得位置；adapter 必須顯式把映射統一為四分音符單位，不能將套件 frame 索引或含糊的 beat 欄位直接當小節。[固定版本源碼](https://github.com/pymatchmaker/matchmaker/blob/v0.3.0/matchmaker/dp/oltw_arzt.py)

**相容性缺口已確認**：發布套件的 `Requires-Python` 是 `>=3.10,<3.13`，有 cp312 macOS arm64 wheel；目前核心 venv 是 Python 3.14.3，不能直接加進現有 engine。ReadTheDocs latest 列出 Python 3.13，與發布版 metadata 不同，採發布版為準。下一階段應另建 Python 3.12 sidecar，不改現有核心 Python。該 wheel SHA-256 為 `8bfc3ea43d609f415f3ccab36469251697d8c282b44a6b8170ae18edbf0cdd7b`，僅記錄，未下載／安裝 wheel。[PyPI 0.3.0](https://pypi.org/project/pymatchmaker/0.3.0/)、[套件 metadata](sources/pymatchmaker-pypi.json)

官方一般音訊流程要求 FluidSynth；低階 Arzt class 也經 package eager imports 載入多個模組。**尚未驗證是否能在不載入原生 FluidSynth 的情況下只使用自備特徵**，不能先宣稱可省略該依賴。先查 import smoke／native loader，再選擇獨立 reference renderer 或合法已備妥 soundfont。參考音訊只由小提琴分譜產生，不能使用總譜或中提琴伴奏當跟譜 reference。[官方 setup](https://pymatchmaker.readthedocs.io/en/latest/)

Partitura 1.9.0 作原始 MusicXML／音符 ID／音符陣列轉接候選；Parangonar 3.4.0 僅作離線輔助分析，不當即時控制器。須注意 Parangonar 已是 Matchmaker 的直接依賴，即使我們不主動使用其離線功能，也不能在依賴清單刪掉它。完整候選依賴與授權見 [dependencies.md](dependencies.md)。

## 現有程式映射

| 層 | 已有、可沿用 | 缺口與下一階段改動 |
| --- | --- | --- |
| 樂譜 IR | `engine/core/ir.py`：Part.part_id／instrument_id、Voice.voice_id；onset／duration 用 Fraction，四分音符=1；Pitch 分實音／記譜音；Measure.is_pickup、單純反覆條線與次數 | Event 沒有持久 note ID／原始 staff ID；小節 number 可能重複，不能作唯一鍵。RepeatStructure 雖有資料型別，不代表 parser 已完整填入 volta／跳躍；現有 complex_repeats 標記必須阻擋不完整編譯。 |
| 原譜交換／畫面 | MusicXML 主要格式、OSMD 顯示；`ir_to_musicxml.py` 依群組重建 P1 等 part ID，grand staff 可重組；Verovio timemap 已有實驗匯出 | 新輸出 ID、原 MusicXML ID、IR event、OSMD／Verovio ID 尚無可持久對應。Compiler 需保留來源側索引，不能拿新 P1 或顯示小節號當全域 identity。 |
| 現有跟譜 | `onlineFollower.ts`＋`scoreFollower.ts` 提供有界單音序列與單純反覆，供練習 UI | 只抽第一 part／voice 1、和弦頂音，沒有細緻 traversal quarter position、相位／tempo uncertainty、複音特徵或閉迴路控制。不可直接升格為自動伴奏控制器。 |
| PCM 擷取 | `audio/pitch-capture.worklet.js` 在音訊時鐘上建立 ring frame，附 `currentTime+i/sampleRate`、RMS、起音；明確使用者啟動 | 沒有絕對 sample index、context epoch、window 起點／中心／終點與 dropped-frame 記錄。`PitchMonitor` 建新 AudioContext，再用 Date.now 對齊時間，Pitchy 在 renderer 收訊後執行。這個 wall-clock timestamp 不能拿來排程另一 AudioContext。 |
| IPC／Python | Electron child process 與 JSON-lines EngineClient，可重用程序生命週期概念 | 核心請求與 OMR／改編共用循序 server，逾時尺度是秒到分鐘。音訊專用 sidecar 與有界 queue 必須獨立；不把 PCM 排在耗時改編請求後面。 |
| 播放路由 | Tone 15.1.22、Sampler／PolySynth、`useInstrumentEngine`、樂器路由與中提琴音色；count-in、mute／solo 可參考 | `scheduleTracks.ts` 一次排完整曲目，以 MIDI 的秒數與固定 stretch 建事件，callback 直接 triggerAttackRelease。它適合固定播放，不是可修訂預測排程。中提琴目前共用部分小提琴音訊鏈，音色需另驗收。 |
| stop／seek | `PlaybackControls.stopAllScheduled` 呼叫 Transport.stop／cancel(0)，清 ID | 沒有每事件 revision、active-note ledger，也無一律可用的單音 NoteOff／cancel(handle)。Transport.cancel 不能假設撤回已進 AudioParam／source 的未來 attack；也不能保證已響音立即結束。 |
| 合成器 | `PolyBowedString` 有 triggerAttackRelease、round-robin voice、dispose | 缺公開 cancel、noteOff、panic；自由時間與包絡已排進底層音訊節點。同 MIDI 音高重疊需 voice handle，不能只按 pitch 取消。既有 pluck 類亦非統一 note lifecycle。 |

本輪僅讀取以上程式；沒有重構播放或擷取介面。

## 資料流與 score compiler

```mermaid
flowchart LR
  S[核對原譜與分譜選擇] --> C[ScoreCompiler：來源ID／反覆 occurrence]
  C --> R[僅小提琴 reference＋frame到quarter映射]
  A[使用者主動啟動PCM／sample index] --> F[因果多特徵]
  R --> M[可替換 FollowerAdapter]
  F --> M
  M --> G[信心管理與重捕獲]
  G --> T[分離 tempo／phase]
  C --> V[中提琴事件]
  T --> P[預測式控制器]
  V --> P
  P --> Q[具epoch／revision的可撤回佇列]
  Q --> Y[SynthAdapter／active-note ledger]
```

Compiler 輸入原始 MusicXML＋IR snapshot＋人工指定的 violin part／voice／staff 與 viola part，輸出不可變 `CompiledScore`。不以「最高音就是小提琴」或 track 0 自動決定，避免伴奏驅動自己的跟譜。

- `SourceEventId`：優先保留來源 XML note ID；缺少時用 source hash、part/staff/voice、measure **ordinal**、event ordinal、chord member 產生確定性 ID。此合成鍵在該來源 revision 內穩定；編輯譜後需重新編譯，不能宣稱跨任意編輯仍是同一 ID。
- `OccurrenceId = SourceEventId + traversalVisitPath`：重複小節號、同音與反覆訪次各自可識別。用整數索引＋Fraction quarter 保留原譜映射，顯示 label 只供使用者辨認。
- `notatedQ` 可在第一完整小節前為負值，表示弱起；`traversalQ` 依所選起點與反覆路線單調增加。控制器以 traversalQ 運算；count-in 清楚對應選定起點，不能把 3/8 的「拍」誤作四分音符或依 MIDI 秒數猜弱起。
- 綁音只產生一次 attack、尾端 release，仍保留每個來源 note link；雙音使用整個 violin pitch set；顫音／裝飾音為容許狀態或特徵，不把每次揉弦當新樂譜音。rest 與 fermata 必須有獨立語意。
- 第一版只接人工核對的短段路線。複雜 volta／D.C.／D.S.／coda 未可編譯時拒絕啟用自動伴奏，不能用目前的單次 fallback 悄悄代替。

候選音訊特徵為因果 log-spectrum／chroma、onset novelty、可用時的 F0 salience／voicing；音量僅供品質／靜音判斷。先實作發布版 Arzt baseline，再以相同資料比較多特徵組合。performance feature 不可讀未來 frame；reference 可預先讀整份已知譜。窗函數／FFT／正規化與輸入／reference 採同一 config hash，延遲記在 feature window metadata，不把套件內 processing time 當物理延遲。

## 時鐘與介面草案（尚未實作）

初版應以同一個原生 AudioContext 作權威音訊時鐘；Tone synth 與 capture 若共享，需明確注入 context，不能沿用 PitchMonitor 的另一個 new AudioContext 卻直接比較其 currentTime。若不得不分離，需另做 clock bridge、drift／uncertainty 測試。

```ts
type Quarter = { numerator: string; denominator: string };
interface AudioFrame {
  epoch: number; sequence: number;
  firstSampleIndex: string; sampleCount: number; sampleRate: number;
  contextId: string; pcm: Float32Array;
  droppedBefore: number;
}
interface FeatureFrame {
  epoch: number; sequence: number;
  startSample: string; endSampleExclusive: string;
  centerAudioSeconds: number; availableAudioSeconds: number;
  configHash: string; vector: Float32Array;
}
interface FollowerEstimate {
  epoch: number; inputSequence: number; sourceEndSample: string;
  occurrenceId: string; traversalQuarter: number;
  pathCost: number; alternativeMargin: number;
  validity: "observed" | "ambiguous" | "unsupported";
}
interface FollowerAdapter {
  prepare(score: CompiledScore, reference: ReferenceFeatures): Promise<void>;
  reset(epoch: number, startOccurrence: string): void;
  push(frame: FeatureFrame): FollowerEstimate | null;
  dispose(): Promise<void>;
}
interface TempoPhaseEstimate {
  epoch: number; anchorAudioSeconds: number; anchorTraversalQuarter: number;
  quartersPerSecond: number; tempoVariance: number; phaseVariance: number;
}
interface RevisionedEvent {
  epoch: number; revision: number; eventId: string; occurrenceId: string;
  audioOnSeconds: number; audioOffSeconds: number;
  midi: number; velocity: number;
}
interface SynthAdapter {
  noteOn(event: RevisionedEvent): VoiceHandle;
  noteOff(handle: VoiceHandle, audioSeconds: number): void;
  cancelUncommitted(eventId: string, epoch: number): boolean;
  panic(epoch: number, audioSeconds: number): void;
}
```

`CompiledScore`／`ReferenceFeatures`／`VoiceHandle` 是待實作型別，不是現有 API。adapter 的輸出與樣本必須帶同一 epoch／sequence，遲到與重送可丟棄。frame 時間從 sample index 推導；JS Date.now、Python time.time／perf_counter、performance.now 均不能不經換算就相減。收送時刻另外記錄以測 IPC queue lag；輸出 clock 可用 getOutputTimestamp／performance domain 建立映射並估 uncertainty，但仍需實測輸入與輸出硬體延遲。

Dedicated sidecar 控制訊息可用既有 JSON-lines 概念；PCM／特徵採獨立長度前綴資料通道與有界背壓，保留 sample index 缺口，避免 base64 大物件或無限 queue。這是新增模組的設計，不要求本輪更動核心 RPC。

## 信心、tempo／phase 與排程

- 信心管理綜合 path cost、替代路徑差、F0／voicing、預測 innovation 與連續證據；不直接使用一個未校準的 0–1 數值作成功機率。
- Tempo／phase 分開：以 anchor quarter／audio time 與 quarters-per-second 預測，不讓單次位置跳動直接拉扯全曲 BPM；速度與加速度有界。錯音／雙音不立即 seek，必要時提高 uncertainty。
- 狀態：`idle → prepared → armed → countin → tracking → coast → hold → reacquiring`，另有 `stopped/fault`。低信心先有界 coast，超時 hold；重捕獲要求連續、路徑一致證據。人工 seek／重起點先遞增 epoch、撤銷未提交事件、釋放發聲，再 reset follower／tempo。rest 不等於丟失；fermata 不可只靠維持舊速度跨過。
- Controller 只預測中提琴事件；建立短 horizon 的可修訂佇列，維持不早於安全提交邊界。已提交給音訊節點的事件視為不可任意撤回，另以 voice handle 釋放；不承諾 Transport.clear 能回收既已派發 callback。
- Ledger 以 epoch＋eventId＋voice handle 為鍵，管理 planned／committed／sounding／released／cancelled。相同 pitch 重疊不可互相 NoteOff。stop／seek／error／裝置失效均經同一 cleanup，包含 pending queue、note releases、mic tracks、worker／sidecar 與 clock state。
- epoch 切換時清理的是**先前 epoch** 的 ledger；新 epoch 暫不排程，待 cleanup 確認。panic 先硬靜音該 epoch 的獨立輸出 bus，再取消／釋放／dispose，避免舊 callback 或已提交的未來 attack 復活。不能只送一個當下 NoteOff 卻留下未來 attack。第一版只選通過逐音生命週期測試的 synth adapter；既有物理弓弦介面未達此條件，先不直接接入。
- 初版沿用固定譜面力度與合法既有音色；humanize／隨機微離調先停用，保留可重現時間。耳機且 violin reference-only；外放串音會形成自我跟隨，未做 AEC 不開放該模式。

## 下一階段改動清單與測試門檻

| 順序 | 可獨立實作的產物 | 驗證 |
| --- | --- | --- |
| 1 | SourceMap／ScoreCompiler、明確 parts、quarter／occurrence ID、tie／rest／fermata | 小型固定 MusicXML；弱起、同號分割小節、拍號改變、反覆／ending、不支援跳躍應拒絕；原稿 hash 不變。 |
| 2 | ClockBridge／FrameEnvelope、AudioWorklet sample index 與 context injection | 不開 mic 的 causal file／AudioBuffer 注入；丟 frame、重送、亂序、context reset、clock drift，不接受舊 epoch。 |
| 3 | 獨立 Python 3.12 adapter prototype，固定 0.3.0、import smoke 與依賴 lock | 先解決原生 loader／參考特徵；Arzt baseline 與現有 follower 同 frame 比較，保存 config／revision，不把自動 alignment 當 ground truth。 |
| 4 | ConfidenceManager、TempoPhaseEstimator 的純函式／狀態測試 | 錯音、漏音、顫音、雙音、長休止、fermata、速度漸變／突變、人工 seek；不因孤立 frame 重捕獲。 |
| 5 | 可修訂 scheduler＋SynthAdapter＋ledger | fake audio clock；快／慢改速、取消、epoch切換、同音重疊、noteOff失敗、stop後沒有新 NoteOn；先不發聲。 |
| 6 | Shadow causal file replay 與圖表／CSV | 先保存預測事件、不實際播放伴奏；另跑 1× wall-clock file stream 檢查 deadline／queue。兩者皆不是實體 mic 延遲。 |
| 7 | 使用者另行同意後，真 mic shadow，再耳機閉迴路短段 | 手動啟動與 stop；先測硬體 latency，再測人工核對錨點的 score position／中提琴 onset。保持一鍵停止，失敗 hold。 |

初始實驗可把 frame hop 10–20 ms、horizon 250–400 ms、提交邊界 50–100 ms、coast 300–600 ms、重捕獲連續 3–5 個觀測當**待測設計範圍**；必須按實測處理耗時／Tone lookAhead／聲卡 jitter 選值，不能視為達標。計畫記錄 p50／p95／最大處理耗時、deadline miss 分母、可評估錨點數、位置誤差、伴奏 onset 誤差、hold／錯誤重捕獲次數。安全不變量（舊 epoch 事件不得發聲、cancel 不多發 NoteOn）與效能目標分開。

可重現的 fixture 路徑／SHA-256、候選版本、固定 seed、15 組待測案例與必要 log 欄位另列於 [test-plan.json](test-plan.json)，全部明確標示未執行。

## 素材與目前阻擋

- **K423 尚未有本專案核對的短段、對應合法 violin-only 真錄音及人工時間錨點**。不能稱 K423 已驗證，也不能用鋼琴論文數值推算小提琴現場延遲。
- 另一任務的 `data/classical-midi-20261023/` 僅唯讀參考 README／manifest。BWV 1087 Canon 3 的 violin／viola 分軌有抽樣核對，可當編譯／scheduler 工程替代案例；它是合成 MIDI，不是 K423 或人類演奏 benchmark。未改其檔案、索引或進行曲庫整合。
- 該曲庫其他四重奏尚有疑似解析聲部混合，不能當 gold standard。本輪 Bach 真錄音的自動 alignment 同樣只作診斷；需另外人工核對少量起音／拍點錨點。
- 安裝新 sidecar／依賴與真 mic 都不在本次範圍，故尚無 Matchmaker 執行、閉迴路或硬體測試結果。設計與來源核對已完成，以上是後續實作前置條件。
