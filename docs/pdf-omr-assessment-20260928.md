# PDF 讀譜：開源資源可行性評估

查核日期：2026-09-28。檢視目前工作區（HEAD `76477ea`），本輪只分析，不修改讀譜程式或安裝工具。

後續更新：Audiveris 已在下一輪升級；SMT 模型入口也完成更深入查核。最新安裝、實測與 SMT／LEGATO 多引擎選項見 [更新與決策文件](omr-multi-engine-decision-20260928.md)。以下環境與驗證範圍保留為初次評估時的狀態。

## 判斷

現有開源資源足以支援「PDF → 可核對、可修正的樂譜 → 改編」。整本匯入、進度、取消、頁數完整性等工程問題可以改善；複雜管弦樂總譜的準確率則必須用實際譜例量測，不能承諾換一個引擎就全自動讀對。

目前最值得投入的是完整性與校對流程，再以同一批問題譜比較辨識引擎。單純增加第三個引擎，仍會留下漏頁、聲部對齊和人工核對的問題。

## 已查證的本地狀態

| 項目 | 證據 | 影響 |
| --- | --- | --- |
| homr 最多處理前 8 頁 | `src/renderer/utils/homrImport.ts:15,60`，使用 `Math.min(pdf.numPages, MAX_PAGES)` | 超出頁面未送進辨識；此路徑沒有回報被截掉的頁數。這是程式限制，不能歸因於模型漏讀。 |
| 多頁被拼成一張長圖 | 同檔 `:65–92`，同時保留每頁 canvas，再建立整張 canvas | 增加記憶體占用；頁面邊界也沒有成為可重試、可校對的獨立單位。 |
| 選 homr 仍先檢查 Audiveris | `src/renderer/components/Toolbar.tsx:553–568`；真正引擎分支在 `:470` | 僅安裝 homr 的使用者仍可能被 Audiveris 安裝檢查擋住。 |
| 背景工作與拼接尚未接線 | `engine/core/omr_jobs.py`、`omr_stitch.py` 有模組與測試，但生產路徑未引用；`server.py:583` 仍同步呼叫辨識 | GUI 的進度目前只是經過秒數，未提供真正的頁面進度與取消。 |
| 既有拼接不能直接當正式方案 | `engine/core/omr_stitch.py:21–27` 依聲部位置串接，後段超出首段聲部數的部分直接略過 | 遇到隱藏休止聲部、聲部順序改變或辨識缺漏，可能錯接或丟資料。 |
| Audiveris 只取找到的第一份輸出 | `engine/core/omr/audiveris.py:187–197,319–327` | 多樂章／多輸出時，必須先清點結果，不能把單一檔案存在等同全譜成功。這是條件性風險，未用實譜重現。 |
| 校對目前偏向摘要 | `src/renderer/components/OMRReviewDialog.tsx` 提供小節數、聲部數及前 8 個可疑音 | 沒有原 PDF 與辨識譜逐頁對照，難以迅速確認錯誤位置。 |

環境查核：`/Applications/Audiveris.app/Contents/Info.plist` 顯示 **5.10.2**。專案偵測器回報 Audiveris available，但版本欄為 unknown；這不等同辨識實測通過。依目前偵測規則找不到 homr，專案 Python venv 也未安裝 homr。

既有 `engine/scripts/omr_poc_result.json` 的四首曲目記錄：和聲規則偵測 precision 約 27–46%。這是對乾淨 MusicXML 注入音高錯誤的歷史 PoC，並非真實 PDF 辨識評測，也不是本輪執行的結果。它不足以支持自動套用音高修正；目前只給建議的方向合理。

## 開源資源選擇

| 資源 | 適合角色 | 採用條件與限制 |
| --- | --- | --- |
| Audiveris | 主要引擎與人工 OMR 校正工具 | 官方最新 release 為 5.11.0，含多頁處理、掃描匯出等修正。既有整合可延用；保留 `.omr`，讓使用者開啟其編輯器校正後重新匯入，是較低成本的起點。官方本來就採「引擎＋編輯器」設計。 |
| homr | 掃描／拍照譜的候選替代引擎 | PyPI 穩定版為 0.7.0；官方 main 已有 PDF 逐頁轉圖及多圖合併，但穩定版 `v0.7.0` 程式未提供相同路徑。要固定經測試的版本／commit，不能只執行更新便假設功能齊備。官方限制段仍列出力度、演奏法及重升降等缺口。 |
| SMT／SMT++ | 鋼琴大譜表／整頁鋼琴譜的比較實驗 | SMT++ 已併入 SMT 主庫；grandstaff、camera-grandstaff 與整頁 grandstaff 有權重。更正：README 雖列 string-quartets，但後續查核該入口只有說明檔，沒有權重。輸出需做符號格式轉換與結構驗證；特定資料集成績不能直接換算成任意管弦樂總譜準確率。 |
| LEGATO | 較高成本的辨識 PoC | 第一代已提供程式及權重入口，輸出 ABC、再轉 MusicXML；官方測試環境為 CUDA 12.4，權重需要 Hugging Face 存取條件及 Llama 基礎模型授權。尚未驗證在這台 Mac 的執行成本。 |

來源：[Audiveris 5.11.0](https://github.com/Audiveris/audiveris/releases/tag/5.11.0)、[Audiveris 官方說明](https://github.com/Audiveris/audiveris)、[homr 穩定版](https://pypi.org/project/homr/0.7.0/)、[homr main PDF 路徑](https://github.com/liebharc/homr/blob/main/homr/main.py)、[homr v0.7.0 路徑](https://github.com/liebharc/homr/blob/v0.7.0/homr/main.py)、[SMT](https://github.com/antoniorv6/SMT)、[LEGATO 模型卡](https://huggingface.co/guangyangmusic/legato)。

另有 2026 年 7 月的 LEGATO 2，採逐組譜表辨識，研究方向符合長譜需求。但本輪查核未確認可取得的第二代程式／權重，論文仍寫發表後釋出，先列追蹤項目，不算立即可整合的資源。[論文](https://arxiv.org/html/2607.05769v1)

授權紀錄需以實際上游為準：Audiveris 與 homr 標示 AGPL-3.0；SMT 主庫標示 MIT；LEGATO 程式主體標示 MIT，但含不同授權的轉換工具與受條件限制的基礎模型。專案 Audiveris 檔頭目前僅寫 GPLv3，應更新資料，不能只依賴舊註解判斷散布方式。[Audiveris](https://github.com/Audiveris/audiveris)、[homr](https://pypi.org/project/homr/)、[LEGATO 授權](https://github.com/guang-yng/legato/blob/main/LICENSE.md)

## 建議順序與取捨

1. **先建小型真實評估集**：10–20 頁，包含乾淨印刷、舊掃描、密集總譜、跨頁聲部變化，以及目前失敗的檔案。保留人工校對的答案；合成譜只當補充。
2. **修匯入完整性**：依所選引擎檢查環境、明示處理頁數、取消 8 頁靜默截斷、逐頁或分段辨識、快取與失敗重試、真正取消子程序。跨頁聲部不確定時要求對照確認，不依陣列位置猜測。
3. **補人工校對**：保存原 PDF、辨識結果與 `.omr`；先接 Audiveris 編輯器，再逐步加入頁面／小節對照。節奏、音域、聲部同步等檢查用於標記，不把「樂理合理」視為原譜正確答案。
4. **比較後再增引擎**：Audiveris 新版作基準，homr 作互補；只有當它們仍無法降低人工修正量時，再投入 SMT／LEGATO。不同引擎的分歧可標為待核對，但多數決不保證正確。

建議的成功指標：頁面與樂章覆蓋完整、沒有未告知的資料省略、聲部對齊正確；分別量測音高、起音與時值錯誤、每頁辨識耗時／記憶體，以及人工修正分鐘數。不要只計算 MusicXML 是否能開啟或總音符數是否相近。

反方考量：若真正困難的是模糊掃描、交錯聲部、跨譜表記譜，修整合不會單獨提高辨識率；若真實評估顯示校對仍接近重新打譜的時間，就應提高模型實驗的優先序。反之，若同一作品可取得可信的 MusicXML 原檔，直接匯入更適合目前的改編核心。

## 證據範圍

已完成程式接線、環境偵測及官方上游文件／程式查核。本輪沒有取得具體失敗 PDF，也沒有執行引擎間的準確率 benchmark、更新 Audiveris、安裝 homr 或下載模型。因此無法承諾提升百分比、特定 PDF 的成功率，或 GPU／Mac 實際耗時。
