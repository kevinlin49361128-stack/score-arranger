# PDF 讀譜工作區：實作與驗證

2026-09-28。接續 [多引擎決策](../omr-multi-engine-decision-20260928.md)。使用者已指示執行，並於本輪決定「LEGATO 尚未取得授權，先保留實驗介面」。

## 現在可以使用

- 匯入 PDF 後，原始頁面與 MusicXML 結果並排。所有頁面均列入清單，沒有原本 homr 的 8 頁上限。
- Audiveris／homr 各自檢查安裝狀態。SMT、LEGATO 顯示實驗狀態及未就緒原因，不會因為選單出現就假稱可用。
- 背景工作有頁數進度、停止、單頁重讀、版本快取。停止會終止這次建立的辨識程序；完成頁面及既有選取結果保留。
- 每次重讀都保存為新候選；比較僅標示音高、時值、聲部與小節差異，不做多數決或自動選勝者。
- 保存 Audiveris `.omr`、原始 MusicXML、引擎日誌、原稿雜湊。人工編輯使用獨立副本，匯入修正版後仍須明確選取。
- 原始 XML 檢查會指出聲部間缺少小節、重複編號、超長時值、空白／無效輸出及引擎例外。這些規則不能偵測所有錯音或所有聲部同時漏掉的內容。
- 多份輸出須明確選取；排除頁面須填原因，匯入疑點或排除範圍須確認。其他輸出仍保存。
- 跨頁依聲部身分接譜，可手動指定名稱對應。無法對齊、聲部數不同或樂章不同時拒絕直接合併，要求校正或分段匯入；不任意丟聲部、補休止符。
- 單頁預覽在可唯一對齊聲部時沿用前頁未重複記載的拍號等設定；不修改保存的候選。最終接譜保留原始 MusicXML 記譜資料，另寫 `.omr.json` 追溯來源。
- 原工作區已有樂譜時，PDF 校對結果另開分頁匯入，保留原來的編輯內容。

資料預設保存於 `~/.score-arranger/omr/<PDF SHA256>/`，同一 PDF 再開啟可續做。測試使用 `/private/tmp/score-arranger-workflow-qa`，沒有把測試候選塞進使用者正式資料目錄。儲存尚無自動清理；不會擅自刪除校對與人工修正版。

## 實際證據

| 驗證 | 結果與界線 |
| --- | --- |
| Audiveris 5.11.0 | 已更新並完成 CLI／實譜測試；舊版備份與證據見 [更新報告](../omr-multi-engine-decision-20260928.md)。 |
| Ave Maria 原始 XML | 新檢查器抓到 Piano 缺第 1、5 小節。不是以能開啟 XML 當成完整。 |
| Dichterliebe，真實 2 頁 PDF | 逐頁辨識、接譜完成；Voice／Piano 各 27 小節，原始 XML 分別 91／381 個 note 元素，與整本辨識相同。此為結構比較，非逐音正確率。第一頁第 10 小節仍有時值疑點。 |
| 9 頁 PDF 回歸 | 真實 PDFium 頁面讀取，辨識輸出使用 fixture；9 頁全部執行、快取命中、只重讀第 9 頁、保留原候選與明確排除均通過。不是 9 頁真實 OMR 準確率測試。 |
| 原生 Electron 操作 | 開啟 PDF、原稿／OSMD 預覽、單頁重讀、停止 Audiveris、回到原候選、候選比較、聲部對應、未確認疑點時阻止匯入、確認後匯入主工作區並渲染。 |
| Python 與前端 | 相關 OMR／server／schema 測試 116 通過、2 跳過；前端 98 項測試、TypeScript 檢查及 production build 通過。這是針對性驗證，非全專案驗收。詳見 [verification.json](verification.json)。 |
| 打包後端 | PyInstaller 建置成功；frozen server 能列引擎、讀 2 頁 PDF、產生第 2 頁預覽並完成匯入。未產生／散布新版 DMG。 |

原生畫面：[重新開啟與逐頁校對](resumed-review.png)、[候選比較與跨頁對應](compare-and-mapping.png)、[第二頁沿用拍號](page-two-context.png)、[另開分頁匯入](imported-score.png)。打包紀錄：[frozen-smoke.json](frozen-smoke.json)。

## SMT 實跑結果：保留實驗狀態，暫不開放

固定官方程式 `antoniorv6/SMT@20d8240c47b4a1851e9a5aa5a0ca3d0ddbc16da8`，模型 `PRAIG/smt-fp-grandstaff@6f8d5c093d218a71117ef51492efc2952adcc217`。環境為 Python 3.12、torch 2.6.0、transformers 4.54.0，與核心 Python 隔離；約占 627 MB 磁碟。模型來源：[官方權重](https://huggingface.co/PRAIG/smt-fp-grandstaff)。

1. 300 DPI 聲樂＋鋼琴原稿：CPU 隨序列加長明顯變慢，主動停止；同張 MPS 推論在 201 token 後以 exit 137 結束。未取得終止原因證據，不能斷言是 OOM。此樣本也超出純鋼琴模型的預期譜型。
2. 專案內蕭邦 Op.28 No.4 MusicXML 經 Verovio 產生整頁 1050×1300 鋼琴影像（合成樣本，非實際掃描）：MPS 模型階段 **57.38 秒**，整個 worker **64.59 秒**；309 token 後正常 EOS。
3. 原圖有 6 組大譜表，模型結果卻只轉出兩個譜表、各 3 小節，並把原圖 2/2 讀成 6/8；MusicXML 又出現重複的 0 號小節及超長時值。**轉檔成功和正常 EOS 都不是內容完整的證據。**
4. `/usr/bin/time -l` 回報 maximum RSS 938,754,048 bytes、peak memory footprint 13,843,763,952 bytes。兩項統計意義不同，不能將 RSS 當成 MPS 總用量。

保存原始 token、beKern、還原的 kern 及 MusicXML 於 `smt-piano-proof/`。本次只證明推論和轉檔路徑可執行，品質門檻未通過，不推論所有 SMT 模型皆無效。SMT、SMT++ 共用一個 adapter，不算兩張獨立的正確性票。

## LEGATO 的交付範圍

已加入隔離 worker 與不可用狀態。worker 按明確頁面清單處理、保留原始 ABC 和 token、記錄 EOS／截斷；直接呼叫 `abc2xml.py`，不走會裁切／補齊／改名的 `cleanup_abc`。**未執行 LEGATO 模型，也未宣稱 ABC 轉檔的音樂保真度已驗證。**

使用者選擇暫不取得模型授權；沒有代為接受條款或提交聯絡資料。第一代仍需要 [LEGATO 存取權](https://huggingface.co/guangyangmusic/legato) 和 Llama 3.2 Vision encoder；未使用 LEGATO 2。安裝與手動設定見 [omr-engines.md](../omr-engines.md)。

## 後續升格門檻

SMT／LEGATO 暫不作預設、自動備援或自動覆寫。下一階段需要約 20 頁具人工核對答案的實譜，涵蓋掃描、鋼琴、聲樂、密集總譜及跨頁隱藏聲部，量測每頁人工修正分鐘數。此輪沒有這套人工答案與修正時間，不能宣稱多引擎已提高準確率。現已提供同一原稿的手動重讀和候選比較基礎。

仍有限制：跨頁隱藏／新增聲部要人工校正或分段；沒有自動補休止、版面裁切或模型融合；homr 僅有原有 adapter 與回歸測試，本輪未另做本機模型實跑。建置仍有既有大型 bundle、Verovio browser externalization 與 MIDI 靜態／動態 import 警告。

本次新 GUI 使用 `omr_workflow` API；舊 CLI 的 `pdf_to_musicxml` 相容入口仍存在，不具有此工作區的逐頁確認流程。
