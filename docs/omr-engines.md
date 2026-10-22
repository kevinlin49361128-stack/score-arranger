# 可選 OMR 引擎

PDF 匯入的「引擎狀態」會列出各引擎是否就緒。未通過實譜驗證的模型維持停用，不能只把 `verified` 改為 `true` 就當作驗收。

## Audiveris 與 homr

安裝 [Audiveris](https://github.com/Audiveris/audiveris/releases) 後按「重新偵測」。macOS 會偵測 `/Applications/Audiveris.app`；亦可設定 `AUDIVERIS_PATH`。目前已驗證 5.11.0。

[homr](https://github.com/liebharc/homr) 沿用外部安裝，可設定 `HOMR_PATH`。選用 homr 不再要求同時安裝 Audiveris。新流程以 PDFium 逐頁轉圖，處理全部頁面。

## SMT 實驗環境

需 Python 3.12 與 uv。在專案根目錄執行：

```sh
python3.12 scripts/setup-smt.py --uv /path/to/uv
```

安裝腳本下載固定版官方程式與公開整頁鋼琴權重，在 `~/.score-arranger/omr-engines/smt/` 建立獨立 venv。下載內容附檔案 SHA256；`installation.json` 記錄 revision。預設 `verified=false`，不自動啟用。本輪實測的品質失敗詳見 [驗證報告](omr-workspace-20260928/README.md)。

獨立測試命令：

```sh
~/.score-arranger/omr-engines/smt/venv/bin/python engine/omr_workers/recognize.py \
  --engine smt \
  --config ~/.score-arranger/omr-engines/smt/installation.json \
  --image /absolute/path/page.png --output /absolute/path/experiment
```

`device` 可明確設定為 `cpu`、`mps` 或 `cuda`；硬體可用性及資源占用需另驗證。本輪 MPS 在權限受限的 shell 內回報不可用，正常桌面程序可偵測。不要降低模型安全記憶體限制來掩蓋失敗。

## LEGATO 預留介面

使用者目前選擇保留介面，尚未取得模型，沒有安裝大型 encoder。未來取得授權後，在 `~/.score-arranger/omr-engines/legato/installation.json` 設定：

```json
{
  "python": "/absolute/path/to/legato-venv/bin/python",
  "repository": "/absolute/path/to/legato",
  "code_revision": "179c228d3d5f67113cf739b44891b3abe046f1dc",
  "model": "guangyangmusic/legato",
  "model_revision": "取得權重時記錄的完整 revision",
  "model_dir": "/absolute/path/to/legato-model",
  "encoder_dir": "/absolute/path/to/authorized-llama-vision-encoder",
  "device": "cuda",
  "verified": false
}
```

使用 Python 3.12；上游測試依賴為 torch 2.6.0、transformers 4.54.0，另需影像處理相依套件及 `abc2xml.py` 的 pyparsing。主程式 MIT；`abc2xml.py` 為 LGPL-3.0，Llama encoder 另有其條件，不能將整條依賴鏈視為 MIT。worker 僅從本機載入模型，未設定 encoder 時明確失敗。

以與 SMT 相同命令形式執行 `--engine legato`。先驗證原始 ABC、轉檔、聲部、連音、時值、漏頁、截斷與修正成本，再決定是否啟用；本輪未做 LEGATO 的實跑驗收。
