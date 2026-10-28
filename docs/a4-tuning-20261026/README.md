# 已合併並重開：A4 標準音一致性

2026-10-26 使用者同意重開後，30 個 src 檔案經基準雜湊核對無衝突精確合併，未覆蓋其他檔案。原檔備份於 /Users/kevinlin/score-a4-at8bi8qf/merge-backup。

原專案重新驗證：473/473、51 測試檔全通過；typecheck、lint、build 通過（lint 原有 1 info、build 原有 bundle 大小警告）。本目錄日誌為合併後原專案結果。

重開前使用者的即時監看仍開啟，已透過「關閉麥克風」正常停止；沒有錄製或未保存提示，正常退出。從原專案 npm start 重開開發版，非舊安裝包。實際 UI 核對「音色分析」→「麥克風即時監看」上方的「標準音 A4」有 415/440/442 Hz；保留還原的 440 Hz，未切換使用者設定。兩筆原測量仍在，A/B 原選擇亦已還原，麥克風關閉、播放未啟動。沒有啟用實體麥克風或喇叭。

以下為隔離準備階段的原始驗證紀錄，其中「尚未切換」已由上述交付取代。

---

# A4 標準音一致性 — 隔離候選，尚未切換正在使用的版本

2026-10-26。來源 /Users/kevinlin/樂譜改編，副本 /Users/kevinlin/score-a4-at8bi8qf。未修改來源程式，change-manifest.json 保存快照雜湊與 30 個修改／新增檔案；核對來源無快照後變更。來源 App/5173 維持運行，沒有重啟或操作收音／播放。候選使用獨立 5187 Vite、獨立 cache、獨立 Electron userData，既有 node_modules 只共用依賴，沒有安裝。

## 已接線

- 現有 sa.tuningHz 共用保存設定，加入音色／麥克風練習／伴奏的明確 415/440/442 選項。非法非數值/非有限設定回 440，沿用既有 380–470 範圍夾限；讀取不再容許 415garbage。
- PitchMonitor、TimbreMicrophone 的實際頻率→MIDI/cents；四空弦自動辨識與長音目標；調音方向、音色泛音分析與手動標記基準。
- AdaptiveFollower 與 SequenceShadowFollower 頻率／諧波候選；固定／demo／檔案伴奏的 AccompanimentAudio；實驗檔案有聲輸出、mic 靜音觀察、離線預聽。每次執行凍結基準，重新開啟同一 TimbreMicrophone 會重新取值。
- 原本 Tone 主播放器已使用精確 detune ratio，保留路徑並補 442 測試；合成、取樣及物理弦樂路由沿用數值頻率輸入。譜面/MIDI note identity 不變；415 不是固定降一半音。
- 執行中的播放、收音請求／收音、分析及實驗路徑會否決切換；UI 提示先停止。停止後選擇再啟動，不自動錄音/重播。
- 新測量保存 tuningHz，舊資料缺欄位視為440；已匯入的音訊分析保留當時基準，畫面明示重新匯入才能改其基準。比較分組按實際參考頻率，415/440同名音不視為同音高。原始檔、既有歷史不改。
- 自備參考按選定基準分析；內建既有取樣保持440來源設定，不對原始音訊移調。排練摘要與take設定記錄基準，實驗報告/離線預聽保留該次值。

## 驗證

- 51個測試檔，473/473通過，無跳過。typecheck通過；完整lint無error（原有src/main/index.ts一項info）；build通過（原有bundle大小警告）。日誌 qa/tests.log/typecheck.log/lint.log/build.log。
- 415/440/442，G3/D4/A4/E5調音名稱、cents與任意順序四弦辨識；C3到C7頻率比值；實際因果PCM輸入序列定位且MIDI69/71不改。
- fake microphone stream使用同一收音物件三次停止/重開：三基準A4辨識MIDI69，音準誤差<0.5cents，capture記錄相應基準。不是實體麥克風測試。
- Electron隔離測試真實OfflineAudioContext PCM：production AccompanimentAudio.schedule與renderShadowOutput各9組（三基準×G3/A4/A5）。只替換離線不支援的裝置生命週期介面，實際oscillator/envelope/scheduler產生波形。以穩態正向零交越線性內插量測，最大誤差約0.000147Hz；A4為414.999999/439.999966/442.000014Hz。無實體音訊輸出。
- 實際TuningControl雙實例同步、選415保存、執行中禁止改442及提示、重載保持415、非法儲存值回440。
- 真IndexedDB（隔離profile）新/舊兩筆資料讀回：舊預設440、新415、分組不同、原始Blob內容一致。
- qa/results.json 為可核對數值；qa/probe.tsx/run.cjs為重現腳本。初始測試曾遇IPv4/localhost連線、React測試preamble與OfflineContext proxy生命週期問題，修正測試腳本後重跑；不列為產品功能通過前的有效量測。

## 限制與切換

未切換使用者正在測的版本；沒有自動熱更新原專案。須先讓使用者停止排練／收音、保存未完成工作，才可關閉App、按manifest重新核對來源雜湊並整合30個src檔、建置／重新開啟。不要覆蓋來源後來的變更，也不要複製隔離用cacheDir設定或node_modules。

MIDI檔保留標準音符編號，沒有加入MTS或外部音源調律協議；UI明示外部音源需另設A4。原始錄音／take回聽不變調。Tone各音色庫的實體輸出未逐一錄測；既有路由與數值頻率排程回歸通過。沒有實體mic、喇叭、真琴或有聲跟奏閉環驗收，本修正也不解決之前的跟奏精度限制。

重現：副本中 npm test / npm run typecheck / npm run lint / npm run build；另啟 npm run dev:renderer -- --port 5187 後 node_modules/.bin/electron qa/run.cjs。不要用副本 npm start，該入口仍指向既有5173。
