# 自動伴奏隔離驗證

測試直接載入產品 React 元件、WebAudio runtime 與因果檔案輸入；Electron 使用全新的暫存 userData、禁止所有裝置權限，並將 WebContents 靜音。檔案路徑以 AudioContext 時鐘釋出已可用 PCM，麥克風路徑仍使用 AudioWorklet。不得拿檔案結果當成實體麥克風、喇叭延遲或 K423 真琴驗證。

啟動既有 Vite 開發服務後，在專案根目錄執行：

```sh
node_modules/.bin/electron scripts/accompaniment-qa/ui.cjs
node_modules/.bin/electron scripts/accompaniment-qa/offline.cjs
node_modules/.bin/electron scripts/accompaniment-qa/replay.cjs
```

主控完成既有 `npm run build` 後，可另外驗證實際 build 的 renderer/CSP 及 preload：

```sh
node_modules/.bin/electron scripts/accompaniment-qa/production.cjs
node scripts/accompaniment-qa/summarize.cjs
```

`production.cjs` 不用 Vite，不啟動 Python 或現有主程序，使用 actual built preload 與隔離 main IPC 回應；測完整示範、匯出、摘要保存重載、mock 麥克風拒絕、發佈資產 worklet 模組載入及返回原工作區。這是 build 資產 smoke，不是重新打包或安裝版／Python 橋接驗收。`summarize.cjs` 只重建摘要，原始每次執行目錄不變。

測試輸出使用獨立執行目錄，已存在的結果不會覆蓋。可用 `SCORE_QA_BASE_URL` 指定本機 Vite URL，用 `SCORE_QA_OUTPUT` 指定新的結果目錄。測試不安裝套件、不連第三方、不讀使用者 profile、不使用真實麥克風。

只重驗相關 UI 流程可用逗號分隔的 `SCORE_QA_CASES`，例如：

```sh
SCORE_QA_CASES=complete_synthetic_demo,source_snapshot_invalidated_on_tab_change \
  node_modules/.bin/electron scripts/accompaniment-qa/ui.cjs
```

`offline.cjs` 用產品音訊類別的 context factory 注入真正 OfflineAudioContext 的節點／時鐘；僅省略錄音 worklet 載入，不複製合成算法。量測聲音、音高、結尾歸零、lease 到期與取消。`replay.cjs` 讀原有 48 kHz Bach PCM 與既有 reference-only 編譯結果，依序提供已可取得的 2048 sample frame；先完成重播才讀估計 alignment。另列的因果首音 arm 是測試 harness 的診斷輔助，不是產品目前的自動找起點功能。

完整 UI 有 16 個 case，包括中途長音起點、非法數值不得開始錄音、舊 Tone 播放器切換清理。完整示範保存所有 schedule/cancel 事件與音訊時鐘：只計算已到起音時刻、未事先取消版本的誤差；不把候選改排事件重複當成音符。保存 delivered frame 的可用時間與接收時間，檢查因果性與連續樣本索引。既有 Bach 資料若用於診斷，另記樣本數與時間範圍，估計 alignment 不當人工真值。

另有既有 MIDI 輸入生命週期的獨立回歸（加入後不指定篩選會執行共17項）：

```sh
SCORE_QA_CASES=midi_input_requires_explicit_action_and_cleans_up \
  node_modules/.bin/electron scripts/accompaniment-qa/ui.cjs
```

這項使用實際 MeasureEditor，但 `requestMIDIAccess` 完全替換為本機 Fake MIDIAccess／EventTarget；不呼叫原始 Web MIDI API、不允許裝置權限。
