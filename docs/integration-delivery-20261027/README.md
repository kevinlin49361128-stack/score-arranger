# 2026-10-27 整合交付與桌面驗收

## 使用者伴奏試聽入口（第29輪修正）

**正常有聲請雙擊桌面的「Score Arranger 正常伴奏.command」**，或本目錄「啟動正常伴奏版.command」。詳 [聲音修正與實測](ROUND-29-AUDIO.md)。下方第28輪的隔離靜音腳本僅供QA，不能用來聽伴奏。正常版有獨立乾淨資料目錄，不搬入合成測量；目前禁用麥克風。

## 最新可啟動版本（第 28 輪核對）

請先閱讀 [第 28 輪最終核對](ROUND-28.md)。最新包為 `/Users/kevinlin/build/score-arranger/local-20261027-round27-delivery/mac-arm64/Score Arranger.app`；請雙擊同目錄的 `啟動隔離靜音驗收版.command`，保留獨立資料與靜音旗標。前端603通過，Python1363通過/3跳過。以下是第24輪歷史記錄，舊的592測試數與「尚未打包」敘述不是目前交付狀態。

28 個已驗證檔案已套回 `/Users/kevinlin/樂譜改編`，不是只有隔離副本。套用前每個原檔 hash 均符合 manifest，無衝突；套用後 28/28 候選 hash 相符。既有無關未提交變更未覆蓋，錄音、IndexedDB、使用者 profile、樂譜、A/B 與設定未修改。

## 實際桌面驗收

使用 CUA 原生滑鼠/選單/設定值操作，非 DOM 注入。先前 headless 證據仍分開保留。當次畫面截圖已在本任務工具輸出檢視，沒有假造本機 screenshot 附件。

第一階段為整合副本的 Electron 元件驗收視窗，標示「整合驗收版（隔離資料／禁止實體音訊）」。獨立 profile、假伴奏音源、合成測量 fixture；原生 permission handler 拒絕裝置、整窗 mute。

- 原生選檔成功載入既有 `ux-24bars-repeat.musicxml`。Go to Folder 快捷鍵/貼上未造成可見變化，改以原生對話框中既有測試檔雙擊開啟；沒有注入檔案。
- 選小提琴主奏、中提琴伴奏，固定譜架出現。設定區向下捲動後，譜面區仍固定。
- 縮放 65%→100%，實際從 1 頁變 3 頁。逐頁到末頁第 24 小節，手動翻頁關閉自動翻頁，回目前頁成功。
- 靜音開始、預備拍、前進至第 2 小節、停止；控制解除鎖定，保留譜位並提示暫停。沒有勾選實體收音或出聲。
- A4 440→415，切換到音色工作區仍為 415；重新載入後保留。
- 以 12 筆合成 fixture 手動建立「桌面驗收 A」「桌面驗收 B」，各逐項選 E/A/D/G，進度 0→4/4，再保存兩組。
- 實際選兩組 A/B，呈現 E/E、A/A、D/D、G/G；各弦 B 相對 A +1 dBFS，扣除各次平均後四弦平衡差皆 0.0 dB，符合 fixture。保留「每弦一次沒有重測信心」提示。
- 重新載入後兩組 session 與 A/B 選擇保留。沒有把這些 fixture 當成新錄音驗收。
- 以原生 Quit 正常退出測試視窗。

觀察到一項非阻斷可用性限制：同檔名、同秒時間、同條件的不同採樣選項可能顯示相同文字；fixture 的 one/two 記錄就是例子。此輪按已知 fixture 順序及比較結果核對來源，不把這種操作便利性宣稱完善。後續可增加明確採樣識別，不影響目前資料正確性防護。

第二階段在套回原專案並 build 後，使用真正 main/preload/renderer 啟動完整桌面主程式，資料目錄為本文件旁 `isolated-profile`：

- 初次顯示新 profile 歡迎流程，跳過後主導覽正常。
- 主程式 → 自動伴奏 → 載入示範 → 固定譜架顯示 → 返回樂譜工作區，成功。
- 正常 Quit 後重新啟動成功；引導跳過狀態保存，沒有殘留播放/收音。
- 元件驗收用的合成資料未搬入完整主程式 profile。使用者既有 profile 亦未搬移或重設。

完整主程式未逐項重做元件階段所有操作；不宣稱使用者舊資料已在新 profile 完成 migration 驗收。原 `/Applications/Score Arranger.app` 仍是舊安裝版，未覆蓋、強退或重新打包。

## 工程結果

原專案：60 個測試檔、**592/592** 通過；typecheck、lint、build 全通過。lint 1 個既有 info、build 既有 chunk 大小警告。完整日誌本機 `/tmp/delivery24-{tests,typecheck,lint,build}.log`。套用資訊 `applied.json`、檔案清單與前後 hash `manifest.json`。

保留的能力限制：完整 K458 仍受未知 ending、多聲部支援範圍阻擋；fp 是近似包絡；近拍 180 ms 干擾及長音突停仍有跟奏失敗。實驗跟奏預設關閉。真琴、實體麥克風、喇叭、實際有聲閉環未驗收。

## 啟動與還原

目前新版開發伺服器在 localhost:5173，完整主程式的隔離靜音驗收視窗已開啟。安裝版與開發版不同，不能把點舊 App 圖示當成新版。

本機重現隔離靜音驗收（先確認 5173 未被其他程序占用）：

```sh
cd /Users/kevinlin/樂譜改編
npm run dev:renderer
# 另一個 terminal
node_modules/.bin/electron docs/integration-delivery-20261027/launch-muted.cjs
```

此啟動器使用真 main/preload/renderer，但固定獨立 userData、mute-audio 並拒絕裝置權限，適合桌面流程驗收，不能用來測真琴或有聲輸出。原生標題仍可能顯示 Score Arranger，辨識方式是此啟動命令與 localhost:5173，不依標題冒稱已安裝新版。

正式既有開發方式仍是 `npm run dev`。本輪沒有使用簽章憑證或跑 `dist:mac`；現成打包 workflow 需要 freeze-engine/build resources，不因本機改進而擅自發布。

還原前先停掉本次開發程序；只還原 manifest 中原本存在的檔案，來源在 `backup/<原相對路徑>`；本輪新增檔移至可回復暫存處。先比對目前候選 hash，若交付後有人改過，不直接覆蓋。不得 git reset/clean，不還原或刪除任何使用者資料庫/profile。備份保存的是套用前含未提交工作的版本，不是 Git HEAD。

隔離副本的完整歷輪證據仍位於 `/Users/kevinlin/score-integrated-1l7y0gu4/docs/integration-20261027/`。本輪是真正原專案原始碼交付與有限桌面驗收，不是完整第 6 項真琴有聲驗收完成。
