# 第27輪：打包版原生桌面巡檢（進行中）

開始台灣11:36:56，原目標至少30分鐘有目的互動；發現確定缺陷後修正、重新打包，不能把舊包結果當新包驗收。

## 確定缺陷與修復

原生選檔匯入 invalid.musicxml（刻意損壞測試檔）後，Round26包顯示 ParseError，同時出現「樂譜已就緒」「開始改編」與載入成功提示。修前當次截圖在本任務 CUA 工具結果，非舊截圖。

原因是 useScoreImport 在解析前發布 sourcePath。修正為 toMusicXML 成功後才發布新來源，成功時清除舊來源衍生分析/改編；失敗保留現有譜。備份 round27-backup/useScoreImport.ts；新增 useScoreImport.test.ts 四項回歸（已有譜失敗、空專案失敗、成功重試、throw）。

Round27新包原生UI複驗：新空分頁匯入同錯檔，保留空白提示、顯示錯誤，不出現假就緒/改編按鈕；接著原生選檔匯入 ux-24bars-repeat.musicxml 成功。舊包留下的失敗分頁仍保留，沒有刪資料。

## 本輪檢查

前端601通過、typecheck成功；首次lint因測試以mock hook呼叫觸發規則，加入限該行理由註解後lint成功（原有1 info仍在）；build成功。Python完整1363通過3跳過、81.67%coverage、109.19秒。
三跳過已另以 -rs 核實：test_omr_audiveris.py:255 缺sample.pdf；test_phrase_solver.py:16 核心環境未裝可選OR-Tools；test_server.py:957 無octave shift適用issue。未安裝依賴/未修改判準。

新包 /Users/kevinlin/build/score-arranger/local-20261027-round27/mac-arm64/Score Arranger.app。29個main/renderer檔與目前dist hash吻合，見round27/package-verification.json；Python無改動沿用上輪凍結引擎。

## 新包原生互動（持續補記）

- 有效24小節fixture匯入→改編小提琴+鋼琴，工具列/兩個演奏聲部一致；既有95個和聲提醒保留，不宣稱改編音樂品質通過。
- 原生Save保存 Downloads/score-qa-round27/round27-24bars-violin-piano.sarr。
- 自動伴奏載入完整原譜→主奏小提琴/伴奏中提琴→160BPM、0預備、2輪、靜音。100%顯示3頁。
- 演奏第10小節實際第2頁；手動上一頁後關閉auto，演奏前進仍留手動頁。回目前頁到第22小節第3頁，不自動替用戶重新打開auto；另行勾選auto後第2輪第1小節回第1頁。
- 工具一次回報外部變更，重新取state確認未變後才操作；另一次多個setValue因重新渲染舊ID失效，改單步鍵盤輸入並逐步核對。這是工具操作限制，不算App穩定性失敗。

## 啟動方式

`啟動隔離靜音驗收版.command` 固定新包路徑並設定 SCORE_ARRANGER_ACCEPTANCE=1，使用獨立 Acceptance profile、靜音、拒絕實體收音權限且不更新檢查。直接雙擊.app不帶此旗標，走一般使用者資料與音訊設定，不能當隔離驗收入口。舊 /Applications 安裝版未覆蓋。版本仍0.1.119，以產物路徑辨識，不宣稱發布。

仍未實體收音/喇叭/真琴閉環；原生巡檢並非自然演奏驗收。完整session新匯入流程及退出重開仍待本輪完成，不能以之前headless代替。

### 音色實際桌面補記

8次原生檔案選擇，逐筆標記E5/A4/D4/G3，建議1秒區段並保存；不是seed DB。每檔2秒共16秒合成音訊。錯誤WAV先顯示EncodingError且沒有保存，重選成功。E5建議0.1–1.1秒、659.3Hz、有效音高100%、寬度0cents；此為合成音不是真琴。重按保存同一來源未增筆。

手動建立 QA27 complete A / B，每組4/4，逐弦來源清單包含檔名和時間，未自動按日期分組。A/B各弦RMS -21.4→-19.5dBFS，centroid E659/A440/D294/G196Hz；未知設備/位置/增益未填，所以不給完整平衡結論、仍可看逐弦數值，不偽裝條件一致或給統計信心。理論振幅比0.15/0.12差1.9382dB，UI約1.9dB一致。未知條件下「請選兩次完整...」泛用提示雖有更具體原因相鄰，仍可更精簡；本輪不擴張文案重構。

重開驗證：正常Quit後經交付.command啟動，8筆採樣、QA27 complete A/B選擇、全域442Hz均保留；各採樣仍440Hz，mic關閉。透過「檔案→開啟.sarr專案」恢復本輪兩聲部結果與120 BPM，A4仍442。Cmd+O是樂譜匯入，.sarr在該選檔器會disabled；取消後使用專案入口成功（不同入口，非資料遺失）。

已有改編時錯檔試驗保住原譜/兩聲部，但模式退回準備；因此把setMode(setup)也移到成功commit，加強同一回歸驗證mode保留。這是同一匯入交易修復，重打包到round27-final，舊round27包不可當最終結果。

## 最終修正版與桌面複驗

最終包 **/Users/kevinlin/build/score-arranger/local-20261027-round27-final/mac-arm64/Score Arranger.app**。啟動.command已更新並實際執行過；`round27/final-package-verification.json`核對29個dist檔全部一致。模式修正後重新完整前端601/601、typecheck/lint/build成功；Python未改，沿用同輪完整1363/3skip結果，沒有重複無意義測試。

最終包再次原生開.sarr→已改編狀態→錯檔匯入：原譜、改編、2聲部、目前改編模式皆保留。再次開.sarr清掉故意測試錯誤。跨專案Bach保留Piano/96，回24小節Violin+Piano/120與改編結果；全域A4恢復隔離profile的原440。原使用者profile完全未操作。

最終包四弦資料載入、A/B選擇、442→415→440跨頁一致；舊8筆仍440。修訂A移除G顯示3/4、保存未完成，取消後原組未改。原生JSON匯出含schemaVersion2、2個session、8筆、8個唯一來源ID，見export-audit.json與measurement-comparison.json。四弦RMS差 E1.938482/A1.938485/D1.934577/G1.938486dB；理論1.938200dB。D弦不同一秒窗口有小幅波形截斷差，不是精密校準結果。重複按保存沒有重複計錄製。

本輪對照截圖在CUA工具輸出：錯檔修前/修後、三頁譜架第10小節、完整session比較、PNAS展開。未生成本機PNG附件，不能假稱有本機截圖檔。

## 本輪通過與限制

| 流程 | 本輪證據 |
|---|---|
| 原生選檔取消/錯檔/重試 | 已操作；XML缺陷修前復現，兩次修後重驗 |
| 有效譜改編/保存/退出重開 | 已操作，sarr恢復兩聲部120BPM |
| 24小節反覆/三頁/兩輪靜音 | round27包已操作，手動頁不搶回；最終包僅修改匯入commit，不宣稱又重跑兩輪 |
| 8次WAV匯入/兩組四弦 | 原生完整操作；非seed；2秒x8純合成 |
| 保存/重開/同來源拒絕/修訂取消 | 已操作；來源ID與匯出資料核對 |
| A4 415/440/442跨頁 | 已操作；歷史仍440 |
| 試聽切換/停止 | 系統強制靜音，僅控制流程，沒有聽感評估 |
| 真mic/實體聲音/真琴閉環 | 未做，沒有越權啟用 |
| 完整K458/自然跟奏可靠性 | 既有未支援/失敗邊界不變，不以本輪UX通過冒充 |

桌面巡檢中因確定bug兩次重新打包，這是分段使用與修正的巡檢，不是同一binary連續30分鐘soak。真正長跑穩定性沿用前16輪明確記錄，不混用數字。最終App留在隔離資料、靜音、440、已保存24小節改編畫面，無正在播放或收音。

## 巡檢末端新發現：分頁漏掉檢查結果

12:06當次原生截圖顯示：開.sarr時95個問題，切Bach再返回，譜與編制保留但問題面板變0。並非問題自動改善。根因TabSnapshot只存XML，switchTab清掉analysis/arrangement/issues。補上三者與mode的分頁記憶體快照，涵蓋new/switch/snapshot/close；localStorage仍compact只存原本欄位，不變更持久化格式。不把undo/redo後端歷史冒充已重建。新有效匯入會清除舊issues與歷史旗標，失敗則保留。

新增sessionTabState.test.ts兩項完整切換/關閉/更新回歸；加強既有import測試。完整603/603、typecheck/lint/build通過（1既有lint info，bundle size warning保留）。Python本輪無更動，1363通過3skip沿用，不假稱再次執行。

最後再打包到 `local-20261027-round27-delivery`，此路徑才是待最終複驗的最新產物；前面的round27與round27-final均保留作修前對照。分頁store備份於round27-backup/sessionStore.ts。

## 最新交付包複驗完成（12:14 CST）

目前唯一最新產物是 `local-20261027-round27-delivery/mac-arm64/Score Arranger.app`，啟動腳本已指向它。`delivery-package-verification.json` 逐檔核對本次 dist/main + dist/renderer 共29檔全部與app.asar一致；第一次沿用舊build雜湊檔名的核對腳本因檔名已變而ENOENT，改為列舉本次dist後完成，沒有將失敗核對當通過。

真正桌面複驗：原生選檔開 round27-24bars-violin-piano.sarr，待載入完成顯示95問題/2聲部/120 BPM；切到Bach顯示鋼琴獨奏/96，再返回24小節，95問題、Violin/Piano雙譜、改編模式、120 BPM全保留。當次截圖在CUA輸出。切音色分析仍有8筆440Hz採樣、QA27 complete A/B完整選擇，再回樂譜仍95問題。最後停在樂譜改編畫面，沒有播放或收音，A4=440。這95項是fixture的音樂檢查警告，本輪修的是狀態遺失，不是消除了音樂問題。

完整前端603/603、typecheck/lint/build通過；同輪Python1363 passed / 3 skipped，跳過原因依-rs：缺 sample.pdf fixture、可選OR-Tools未安裝、測試資料沒有可套用octave shift的issue。未安裝新依賴來湊通過。git diff --check通過。

本輪11:36:56到12:14約37分鐘，含原生使用、缺陷修復、建置及三次打包，是有目的的分段桌面巡檢，不是單一binary連續30分鐘soak。最新包已重驗本次受影響的切頁/專案還原路徑；早先雙循環屬round27包證據，不冒稱最新包再次跑過全部長循環。

安全啟動：使用上一層「啟動隔離靜音驗收版.command」。直接雙擊.app不會自動設定SCORE_ARRANGER_ACCEPTANCE=1，不能當作隔離靜音啟動。/Applications舊安裝版未覆蓋；原使用者profile未動。這是本機unsigned arm64 app，不是已公證的安裝發行。真琴/實體mic/有聲閉環、完整K458支援及自然跟奏精度仍未驗收。
