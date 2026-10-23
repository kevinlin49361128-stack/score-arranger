# 真實素材問題修正與回歸

2026-10-23；在 `4559b82` 基礎上修改本機開發版。原始 [測試報告](../real-classical-20261023/README.md)、來源檔與結果未覆蓋；基準程式副本與 SHA-256 記在 [baseline.json](baseline.json)。本輪沒有安裝依賴／模型、開麥克風、改使用者歷史、套用改譜、推送、部署或重新打包。

## 修正內容

1. **可靠長音候選**：在 Worker 中檢查一秒內多個 Pitchy frame，要求有效音高覆蓋至少 80%、各有效 frame clarity 至少 0.9、相對音高 10–90 百分位寬度不超過 75 cents，且沒有偏離中位數超過 70 cents 的有效 frame。再加持續電平與變異門檻。這些是保守的相對穩定性條件，沒有用樂譜答案調整錄音，也不是音準、琴或音色評分。中位基頻供提示，弦別與標記音高仍由使用者決定。無可靠候選則報原因，保留手動區段。不能由這些條件證明一般混合音中只有一把琴。
2. **取消與重試**：分析 Worker 支援 AbortSignal，取消會終止該次 Worker；遲到回應不影響重試。建議／分析失敗不改選區，取消分析或尚未完成的保存分析不新增歷史。本機儲存交易開始後不再提供分析取消。關閉錄音面板或卸載會中止分析。另修正一秒浮點誤差的短音提示。
3. **OMR 分裂警告**：檢查未編號 Violin／Vln. 等別名、各至少兩個發聲小節、聲部小節結構一致、沒有同時發聲且只發生一次互補交接的情況。回傳 `possible_split_part`、相關聲部 ID、實際小節與 `automatic_merge: false`；候選轉為「有疑點」。這只是疑似線索，也可能是真正交替聲部，沒有合併／修復原譜。編號不同、同時發聲、多次交替或其他樂器不因這項檢查而合併。舊候選在讀取時重新檢查並只更新回傳值，不改寫舊 manifest；匯入仍需確認問題。新辨識使用新版品質檢查快取鍵，保留舊候選。
4. **跟譜恢復**：不再因一次不匹配就丟棄整列 DTW 狀態，保留後續恢復路徑；啟動前雜訊可停留在起點。預設 hint=1 時保留第 0 小節弱起。沒有明確起音的換音需連續兩個 frame 支持，減少瞬間揉弦／次諧波跳動；明確起音仍可立即處理短音。插入／略過代價維持原本 0.9，沒有針對 Bach 調整樂譜音高。
5. **明確反覆政策**：練習面板可選「依單純反覆記號跟譜」，按 IR 的前後反覆與次數建立順序，不從演奏相似度猜反覆。分割小節可以同號，按來源索引保留不同片段。巢狀、複雜第一／第二結尾與超界結構退回單次並顯示限制；尚無完整任意跳躍／手動 seek 重捕獲模型。

## 相同錄音的前後比較

來源仍是前輪的 John Garner BWV 1002 第 2／6 樂章。先凍結相同 48 kHz 第一聲道偵測結果，各 **1799 個 frame（前 60 秒）**，再把完全相同的 frame 送入前／後 follower，沒有重算成更有利的音高答案。frame 視窗 2048 samples、步進 1/30 秒，起音沿用前輪 harness 的 RMS 上升規則。參考仍是同一資料集的**估計 alignment**，第 6 樂章已加回原檔 1 秒偏移。

評分規則前後相同：保留每秒取樣點中 alignment 有標記的位置，算小節號差絕對值的平均，以及相差不超過一小節的點數。這些是**位置診斷，不是人工真值準確率，也不是即時聲音延遲**。所有 frame 在離線迴圈快速處理，未經實體麥克風；沒有量到聲卡、AudioWorklet 或實際伴奏延遲。

| 條件 | 第 2 樂章：平均小節差；±1 小節點數 | 第 6 樂章：平均小節差；±1 小節點數 |
| --- | --- | --- |
| 前輪產品策略：未展開反覆 | 3.353；12/51 | 5.925；7/40 |
| 新 follower，仍用相同未展開序列（隔離演算法變化） | 2.333；41/51 | 2.900；16/40 |
| 新 follower＋目前產品反覆政策 | **0.059；51/51** | **2.900；16/40**，複雜結尾明示不支援，仍用單次 |
| 只看第一次反覆前，同一序列／同一參考 | 3.488 → 0.049；11/41 → 41/41 | 2.500 → 0.200；3/10 → 10/10 |

第 2 樂章的新單純反覆順序為 760 音，音高與小節順序和參考展開序列逐項一致。另把同一展開序列同時提供給舊／新 follower，完整 60 秒仍是 3.353 → 0.059（51 個取樣點），不是單靠更換參考答案得到的改善。

診斷責任分開如下：

- 以估計標籤生成理想音高／起音的控制輸入，反覆前舊／新皆為平均差 0（41／10 點），顯示這兩段的主要落後與真錄音中的偵測／起音及錯誤恢復有關，不是只要啟動成功就能跟譜。
- 第 6 樂章有第一／第二結尾，IR 未完整表達。即使使用理想標籤，完整 60 秒在未展開序列上的平均差舊版 1.250、新版 2.775；這個控制條件有退步，不能宣稱已解決複雜反覆。停滯有時會碰巧靠近重複小節號，不能當成正確跟譜。
- 真錄音仍有低信心、八度與非八度次諧波。這輪沒有更換 Pitchy 或將估計 alignment 當標準修正 frame；上述不足仍存在。
- 初次嘗試降低插入／略過代價時，第 2 樂章完整 60 秒平均差曾從 3.353 惡化至 4.882。已保留該次結果，最後回到原代價並加入連續 frame 支持。最終結果未隱藏未展開策略與複雜結尾的限制。

證據：[comparison-initial.json](comparison-initial.json)（凍結 frame 與初次實驗）、[follower-comparison-first-attempt.json](follower-comparison-first-attempt.json)、[follower-comparison.json](follower-comparison.json)（最終，含 trace、控制條件、分母）。

## 長音與 OMR 前後

| 測例 | 原行為 | 新行為 |
| --- | --- | --- |
| 第 2 樂章 90 秒節錄 | 選 61.4–62.4 秒，跨音 | 原壞區段被拒絕；全檔改建議 46.2–47.2 秒，約 748.4 Hz、有效覆蓋 8/9、音高寬度 12.2 cents。仍須人工確認，可能包含同音再起音。 |
| 第 6 樂章 | 選 15.4–16.4 秒，跨音且基頻不明 | 原壞區段被拒絕；改建議 26.6–27.6 秒，約 374.4 Hz、覆蓋 9/9、音高寬度 7.2 cents。 |
| 兩個前輪跨音區段 | 2/2 被接受為候選 | **2/2 拒絕**，保留人工區段。這不是通用音高辨識準確率。 |
| Violin／Vln. 四小節 PDF | ready、issues 空白、兩聲部 | **partial、有明確警告與 evidence**；64 音及兩個聲部維持，原 XML 不變。 |
| 正常多聲部反例 | — | 7 組反例保持各自聲部，不產生這項分裂警告；沒有提供自動合併。未證明所有交替雙小提琴都能正確區分。 |

## 測試與 UI

- 最終前端 Vitest **154 項、26 個測試檔通過**，TypeScript、build、相關 14 個檔案 lint、diff whitespace 檢查通過。保留既有大型 chunk／Verovio externalization 建置警告。
- 相關 Python **227 項通過、2 項跳過**。跳過為既有 Audiveris smoke 測例缺 `fixtures/sample.pdf`、server octave-shift 測例沒有適用 issue；本輪真 PDF 另有實際 UI 引擎測試，不用該 smoke 的跳過假稱沒裝 Audiveris。
- 長音反例涵蓋等電平交替音、半音、八度、滑音、寬頻雜訊與稀疏有效片段；正例涵蓋揉弦、振幅變化、恰好一秒及 8／16／44.1／48／96 kHz。不是只對兩個 Bach 片段測試。
- OMR 回歸涵蓋分裂證據、7 組正常結構，以及舊候選唯讀重新檢查與未確認匯入被擋；9 個新增 Python 測例。既有工作流程測例含程序取消與回收。
- 跟譜回歸含弱起、錯音／漏音恢復、啟動前雜訊、低信心、重送、瞬間跳音、短音、同音掉訊；反覆測試含次數、同號分割小節、巢狀／複雜／超界退回。
- **實際 React UI**：建議取消 → 重試 → 保存；跨音拒絕後原選區不變，仍可手動選區保存；無效檔案後重試；保存分析取消不寫歷史；2 筆歷史重載成功，micCalls=0。
- **OMR UI → 測試 IPC → 真 Python RPC／Audiveris**：載入舊候選即顯示警告；未確認匯入被擋；等待實際開始處理後取消、再重試成功，保留舊候選／取消候選／新候選三份。此為測試用 IPC bridge，未冒稱完整 production preload 的 OMR UI 驗收。
- **production file://** Worker／AudioWorklet 通過；另真 built preload → IPC → Python 的 MIDI 匯出 smoke 通過（1640 bytes、MThd）；舊音色流程 5 筆合成測量、A/B、拒絕授權、重載等回歸通過。這些合成流程不是真琴／實體收音測試。
- UI 初試在排隊階段立即取消，原本錯誤期待一定有取消候選而失敗；改成等實際處理階段再取消後重跑通過。另一次 Python 從錯誤 cwd 執行導致子 server 無法匯入；改於 engine 目錄重跑通過。這些工具問題與產品缺陷分開記錄。

UI 結果：[ui-results.json](ui-results.json)、[omr-ui.png](omr-ui.png)；其餘 `.log` 保留測試與建置輸出。沒有重新計算前輪整頁 OMR 準確率，鋼琴仍只核對前兩小節 9 音。

## 修改與重現

產品修改在 `timbre/{segment,backgroundAnalysis,analysis.worker,analysis,TimbreWorkspace}`、`utils/{onlineFollower,scoreFollower}`、`MicPracticePanel.tsx`、`shared/omr.ts`、`engine/core/omr/{quality,workflow,rpc}.py`；新增／擴充相應測試。QA 腳本在 `scripts/real-classical-fixes/`，只使用原本合法素材與隔離暫存 profile／OMR store。

```sh
npm run dev                 # 開發版完整 Electron；舊視窗需重啟 preload
npm run typecheck
npm test
npm run build

# 以下需 Vite 在 127.0.0.1:5173；原素材與凍結副本在 test-data 目錄
node_modules/.bin/electron scripts/real-classical-fixes/compare.cjs
node_modules/.bin/electron scripts/real-classical-fixes/replay.cjs
node_modules/.bin/electron scripts/real-classical-fixes/ui.cjs

cd engine
.venv/bin/python -m pytest tests/test_omr_split_parts.py tests/test_omr_workflow.py --no-cov -q
```

Basic Pitch／Transkun 仍缺可用安裝／權重，未做錄音轉譜；真麥克風、個人琴弦平衡、完整複音／任意反覆跟譜、現場延遲與安裝版均未驗證。後續自動伴奏架構準備另存設計文件，不能拿本輪離線結果當閉迴路伴奏已可用。
