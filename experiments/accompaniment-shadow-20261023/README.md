# 無聲自動伴奏原型

這是 Score Arranger 的獨立實驗程式，已實作樂譜編譯、檔案因果重播、Matchmaker 子程序、有界傳輸佇列、可信狀態、速度／位置估計與無聲伴奏排程。它輸出可檢查的 JSON 記錄；尚未接入主程式 UI、麥克風、MIDI 裝置或實際音源。

沿用 `../matchmaker-20261023/.venv` 的 Python 3.12.13／pymatchmaker 0.3.0 與既有授權清單，沒有新增套件。Python 核心環境 3.14 不需更動。完整設計見 [accompaniment-spec.md](../../docs/accompaniment-spec.md)。

本輪結果與已知失敗見 [實作驗證報告](../../docs/accompaniment-shadow-20261023/README.md)：工程安全檢查通過，真錄音可靠性與即時預算尚未通過；不適合接實際發聲。

## 執行合成範例

在專案根目錄執行；`--output` 必須是尚未存在的目錄，避免覆蓋前次結果。

```sh
experiments/matchmaker-20261023/.venv/bin/python \
  experiments/accompaniment-shadow-20261023/run.py \
  --score experiments/accompaniment-shadow-20261023/fixtures/synthetic-demo.musicxml \
  --violin-part Vln --viola-part Vla --synthetic-demo \
  --duration 12 --wall-clock \
  --output experiments/accompaniment-shadow-20261023/artifacts/my-demo
```

範例是本專案建立的 12 秒雙聲部合成測例，含簡單反覆；中提琴先休止 2 quarters，供小提琴取得初始支持證據。它不是 Mozart K423 或真實演奏。聲部角色須明確指定，不以最高音／第一個 part 猜測。

結果包括：

- `compiled.json`：有理數時間、原譜來源鍵、反覆 occurrence、兩個聲部事件。
- `trace.json`：原始跟譜位置、音訊樣本位置、支持狀態及速度；沒有校準的信心機率。
- `transport.json`：子程序計算時間、父程序佇列、pipe、主迴圈控制完成時間；時鐘域分開記錄。
- `schedule.json`：無聲 NoteOn／NoteOff 承諾、修訂、逐音 handle、停止清理。
- `result.json`：狀態、分母、延遲統計、來源／設定／程式 hash、限制。

`completed` 表示檔案處理結束；必須另看 `state_counts`、排程記錄與驗證斷言，不能直接當跟譜準確或現場伴奏通過。

## 既有真錄音

```sh
experiments/matchmaker-20261023/.venv/bin/python \
  experiments/accompaniment-shadow-20261023/run.py \
  --score test-data/real-classical-20261023/scores-bwv1002_mov2.mxl \
  --violin-part P1 --reference-only \
  --pcm experiments/matchmaker-20261023/artifacts/mov2-48k.f32 \
  --duration 60 --wall-clock \
  --output experiments/accompaniment-shadow-20261023/artifacts/my-bach
```

`--pcm` 首版只接受 48 kHz、單聲道、little-endian float32 檔案，保存未正規化資料。上述 PCM 是前次合法 Bach 素材的已保存解碼結果，不會重新下載或修改原錄音。`--reference-only` 明確表示沒有中提琴聲部，因此不會產生伴奏音符。

首版 compiler 支援單一 staff／voice、完整和弦、tie、弱起、單純反覆、休止與延長記號。多聲部、volta／跳躍、變速、微分音、移調、grace 等未支援語法會拒絕，不能用單次播放路線偷渡驗收。

## 測試與故障注入

```sh
cd experiments/accompaniment-shadow-20261023
../matchmaker-20261023/.venv/bin/python -m unittest discover -s tests -v
../matchmaker-20261023/.venv/bin/python validate.py --output artifacts/my-validation
```

`validate.py` 會使用新結果目錄，執行合成與既有真錄音 fast／1× 重播、未支援譜、250 ms 停頓、丟最後一包、子程序中斷、取消後重試、NaN 音訊，以及未來音訊替換控制；全部執行完才讀估計 alignment 作診斷。會保存失敗紀錄，不調低標準來讓報告通過。

單次 `run.py` 也可帶 `--stop-after 1.4`、`--drop-sequence 59`、`--stall-sequence 30 --stall-ms 250` 或 `--crash-sequence 30`。序號從 0 開始，每包 1600 samples。取消與故障都會清理本次擁有的子程序及無聲 ledger，不影響其他程序。準備期間 Ctrl+C 也有清理測試。

## 目前界線

- 所有控制門檻都只是合成／shadow 政策；局部 chroma 距離不是辨識正確的機率，沒有音域、雙音或次諧波辨識保證。
- 初始取得證據需要時間。中提琴在 q0 同步起奏會因已錯過攻音而暫停；目前範例需要前置休止，尚未完成真正的指定起點同步 count-in。
- gap、過期、失去支持或 fermata 會鎖定暫停；不會自動無縫回入。模組支援新 epoch 的人工復歸契約，CLI 以重新執行建立新 session，尚無同一程序的互動 seek UI。
- 排程使用模擬音訊時鐘，固定 shadow velocity=80；譜面力度、真音源取消、聲卡延遲與 AudioWorklet clock bridge 尚未實測。
- 有界佇列最多 3 包等待＋1 包處理中。過載丟最舊等待資料，保留真實來源 index，立即暫停；不壓縮時間或補造靜音。
- 尚無 K423 核對素材及人工錨點，未開麥克風、未接發聲閉迴路，也未改產品預設或安裝包。
