# 跟譜起跑與拍點診斷（2026-10-23）

本目錄是研究探針，不是產品預設 follower，也沒有輸出聲音、開啟麥克風或新增依賴。執行於 `KevindeMacBook-Pro.local`，沿用 Python 3.12 隔離環境與既有 `pitchy`。既有 `worker.py`、`shadow/control.py`、基準報告及原始錄音均未修改。

## 已確認的原因

1. **長音內 raw frame 位置不等於可靠拍點。** 相同音高／音色的許多 reference frames 很相似，OLTW 可先往音符尾端走再停止；舊控制器逐幀把它當作 phase／tempo 證據。合成例出現穩定的超前排程。
2. **Bach 的起跑已在第一音之前偷跑。** 原版 0.133 s 已到 quarter 0.2667，0.333 s 到 quarter 0.5；當時 RMS 僅約 0.0001。已有 pitchy 的第一個可信 F♯5 窗口中心約 0.700 s，第二個為 0.733 s。原版先把背景／起奏前雜訊消耗成 score 進度，後續 plateau 保護有其必要。
3. **小節指標掩蓋音符位置錯誤。** 同一小節可有多個 quarter 的差異，先前的 51／51「差一小節以內」不是可靠節拍／音符準確率。
4. **高 clarity 不足以排除次諧波。** Bach 窗口中心 1.000–1.067 s，pitchy 可回 MIDI 59（預期 B4=71）且 clarity 0.965–0.997；另有 3 倍週期的情況。不可無條件以八度折返修正；持續跟隨仍需要候選音高、頻譜證據與序列約束。

## 測量與界線

`onset_probe.py` 逐幀讀取**先前已經獨立驗證因果性的 trace**，只取 raw 路徑的音符切換當錨點，長音內有限插值；沒有讀音訊的未來或演奏時間標籤。使用相同 Controller、SilentCoordinator、commit fence：

| 同一 12 s 合成素材 | 原始 | 音符邊界 ablation |
| --- | ---: | ---: |
| frames | 359 | 359 |
| 無聲音符提交 | 20／20 | 20／20 |
| quarter MAE | 0.158589 | 0.004887 |
| 已提交起音 MAE | 118.864 ms | 2.231 ms |
| 已提交起音 max | 167.180 ms | 35.452 ms |

這個 ablation **沒有獨立驗證每次 raw 事件切換是否真為聲學起音**，不能將改善直接當成真演奏成果。Bach 原 trace 遇到跳過第一個音，反而於 0.533 s 安全 hold；這是正確拒絕而非音樂功能通過。

`start_gate_probe.py` 重新計算同一 Bach 60 s 的因果特徵，維持原 OLTW。唯一干預是：已知譜首音 F♯5，pitchy clarity ≥ 0.85、RMS ≥ 0.001、音高 ±0.5 semitone，連續兩個窗口才啟動。兩個已確認窗口從 bounded past buffer 送入，不平移來源 sample index，首音 anchor=0.700 s，確認時刻=0.766667 s。這是針對訊號的**未校準工程起始值**。

- 原版：1799 frames，約 2.6 s 進入需人工復歸狀態。
- 起跑 gate：1779 frames（起奏前 20 幀不消耗跟譜），3 countin／1776 tracking，60 s 內沒有 hold。
- 起跑 gate 加音符邊界插值：3 countin／1768 tracking／8 coast，沒有 hold。
- 這只是保留安全門檻後的控制可用性改善，不是 live readiness 或真琴準確率。

`evaluate_start_gate.py` **在兩個推論 pass 都完成後**才讀既有 dataset 估計標籤。60 s 內 246 個原譜音符的音高與小節順序均可逐一對應。與舊報告相同 51 個取樣時間、相同 latest-causally-available 規則：

| 診斷（估計標籤，不是人工真值） | 原 raw | 起跑 gate raw | 再加音符邊界 |
| --- | ---: | ---: | ---: |
| note index 完全一致 | 33／51 | 34／51 | 34／51 |
| 絕對 note-index 差的平均 | 0.607843 | 0.333333 | 0.333333 |
| 到估計 quarter 區間的平均距離 | 0.087582 | 0.021569 | 0.016914 |

錄音仍是唯一一份 John Garner Bach BWV 1002 mov2／60 s；重跑不算新樣本。來源／授權沿用原報告（錄音 CC BY 3.0、譜 dataset 宣告 Public Domain）。PCM SHA-256：`857ce3d3143074ae9822fd2a082d9225c08a101d18dd60b9b8b209141bc292ab`。

## 重現與測試

從 `experiments/accompaniment-shadow-20261023` 執行（output 必須是新目錄／檔案）：

```sh
../matchmaker-20261023/.venv/bin/python analysis-next/onset_probe.py --output artifacts/my-onset-probe
node analysis-next/pitch-frames.mjs ../matchmaker-20261023/artifacts/mov2-48k.f32 artifacts/my-pitch-frames.json
../matchmaker-20261023/.venv/bin/python analysis-next/start_gate_probe.py --output artifacts/my-start-gate
../matchmaker-20261023/.venv/bin/python -m unittest discover -s analysis-next -p 'test_*.py' -v
```

`start_gate_probe.py` 預設讀取本輪 `artifacts/pitch-bach-mov2-next.json`；評估程式預設讀取本輪 `artifacts/start-gate-probe-v1/` 且拒絕覆寫結果。兩者都是研究腳本，不是通用 CLI。完整 trace 位於被 ignore 的 artifacts。可檢入的摘要保存為本目錄 `results.json`。

7／7 ablation 單元測試通過：長音內插、不可穿越未觀察起音、首音跳過、靜音、倒退、時間順序與未來替換前綴。最初 `onset_probe.py` 有一個未使用的 Coordinator import 名稱錯誤，修正後重跑；不把該載入失敗當成通過。第一版僅算候選預測的診斷結果保留在 `artifacts/onset-probe-v1/`，最終表格使用真正 commit 的 `onset-probe-v2/`。

本輪沒有 UI、IPC 壓力、1× 實時重播或硬體測試，不能推論延遲目標通過。產品建議是明確指定起點、等待已知首音、只在已辨識的音符邊界校正 phase／tempo、保留低信心停止與人工重定位；原 Matchmaker 仍作可替換研究 adapter，不自動成為產品預設。
