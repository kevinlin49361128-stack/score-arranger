# Round 30 — 音量與逐音游標

正常入口：`/Users/kevinlin/Desktop/Score Arranger 正常伴奏.command`，指向 `local-20261027-round30-notes-final/mac-arm64/Score Arranger.app`。正常 profile 是 Score Arranger Rehearsal；QA profile 是 Score Arranger Acceptance。舊 Applications 版未覆蓋。

## 已交付
- 使用者正常版伴奏音量透過 UI 設100%，保存段落；新版重開、載入已保存段落核實 gain=1。最後停在 K423 三小節、90 BPM、預備4拍、440 Hz、伴奏發聲已勾選，未自動播放100%音量。
- 共用 OSMD iterator 以來源小節與小節內四分音符時間選擇最後已到達的音符欄。藍色垂直游標涵蓋同時發聲的聲部，不以像素猜音符。休止/和弦依實際樂譜欄位；延音不虛構新起音。
- 一般播放器將實際 MIDI/Transport 時間映射回來源拍點，包含練習速度、倒數與加速循環反向映射；暫停/停止清除逐音游標。
- 伴奏頁原先 relativeQuarter=0 的問題已修正，使用展開後 occurrence 對應來源小節及實際小節內位置。固定播放與聽音估測使用不同說明，低信心不持續假走。

## 入口盤點與本輪驗收
| 入口 | 接線 | 本輪實際桌面證據 |
|---|---|---|
| 原譜準備/預覽、共用底部播放 | ScoreViewer + PlaybackControls | 24小節測試譜，藍線位於m3內音符欄；暫停至m6隱藏，停止清除 |
| 改編結果/雙譜比較 | 同一共用播放器及兩個ScoreViewer | 實際改編24小節測試譜；原譜及改編譜m6同步藍線；停止後清除 |
| 分析/微調/移植中的相同譜面與compact工具列 | 共用上述元件 | 接線審查；未逐個頁籤重跑桌面流程 |
| 自動伴奏固定譜架 | PagedRehearsalScore + occurrence映射 | K423三小節30BPM靜音，m1內0.22與3.64拍游標不同位置；完整結束；恢復90BPM |
| 校對原譜/修訂預覽 | RevisionScore共用iterator與可見性 | 工程接線完成；本輪未展開校對面板桌面複驗 |
| 實驗多候選檔案/麥克風觀察面板 | 獨立session snapshot | **仍有缺口：獨立snapshot尚未連到固定譜架；不能稱全App所有實驗入口完成** |
| OMR辨識預覽 | 沒有獨立樂譜播放入口 | 不宣稱有播放辨識 |
| 音色單筆/排練take音訊A/B及離線錄音預聽 | 音訊檔播放器，無可靠逐音對齊 | 不加假音符游標 |

所有本輪桌面播放測試以強制靜音QA或關閉伴奏發聲完成；未開實體麥克風，未以100%自動發聲。截圖是本輪CUA回傳畫面並已檢視，沒有宣稱另存PNG附件。

## 工程驗證
609 tests / 64 files passed；typecheck、lint、build通過。包內29個dist檔與本次編譯相符（round30/package.json）。Python本輪未修改/未重跑；上一輪1363 passed、3 skipped不能當本輪新結果。skip為缺sample.pdf、選配OR-Tools未裝、沒有適用octave-shift問題。
新增回歸涵蓋重複音欄位、休止/和弦/延音欄位、回跳、不同時間位置序列、低信心與停止隱藏、加速/慢速區段時間映射。這些模型測試不等於自然rubato或實體音訊延遲驗收。

## 限制與後續
- 普通原譜/改編MIDI試聽仍以既有直奏時間線為準；本輪沒有新增一般播放器的MusicXML反覆展開。伴奏頁使用原有展開映射。
- 本輪未重新桌面驗證所有跨頁、反覆、seek組合。不能用609測試概括這些UI皆通過。
- 多候選實驗兩入口需要把各自定位snapshot接入固定譜架，仍是未完成接線，不是硬體阻擋。
- 真琴逐音識別可靠性未因游標改善而提高，既有自然錄音/錯音干擾限制保留。
- 本次打包曾因磁碟不足失敗；僅移除本輪自建未交付/失敗產物後成功重建，沒有清理使用者資料。

修改與回復：round30-backup保存修改前對應檔案；回復須逐檔比對使用者後續改動，不可整目錄覆蓋。主要檔案：utils/scoreCursor(.test).ts、PlaybackControls.tsx、ScoreViewer.tsx、sessionStore.ts、accelLoop(.test).ts、PagedRehearsalScore.tsx、RevisionScore.tsx、RevisionsPanel.tsx、AccompanimentWorkspace.tsx。正常入口已更新，QA入口保持明確靜音用途。
