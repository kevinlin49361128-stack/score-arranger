# Round33：授權清理、乾淨簽章與逐音桌面複驗

## 清理
依使用者「可以」授權，先核對非symlink、無目前launcher引用/運行程序、無專案資料庫標記、無盤點後新增資料，再永久刪除 /Users/kevinlin/build/score-arranger 下 local-20261027-round25、round26、round27、round29-audible 四個精確目錄。後續確認四個均不存在，磁碟由134MiB回到約2.9GiB。沒有清Trash/cache/profile/source/備份或其他build。round27-delivery、所有final與round31仍保留。

## 乾淨建置
既有electron-builder、已裝Electron runtime、原凍結Python engine，明確identity='-'、publish='never'、notarize=false。覆寫afterPack為不操作xattr的本機hook，未清quarantine、未改安全設定、未存取/生成憑證。重現腳本 round33/build-local.cjs。
round33-integrity完整fresh build成功；codesign --verify --deep --strict通過，adhoc/runtime、SealedResources=1931。29/29 dist檔hash一致。這是本機ad-hoc完整性，不是Developer ID或Apple公證。舊internal error在空間充足+乾淨建置後未重現，不能單獨斷定唯一根因。

## 本輪桌面實測（隔離Acceptance、強制靜音）
- 真實.app啟動，標題QA驗收；原正常round31繼續運行未被重開。
- 24小節雙聲部fixture：分析頁播放第6小節見藍線，播放中切移植第11小節藍線正確；微調第15小節暫停藍線隱藏，續播重新出現，停止再切伴奏。
- 載完整原譜，選Vln/Vla，180BPM、0預備拍、起點28四分拍、100%縮放兩頁。第8小節藍線→展開50.41拍對應來源第9小節→第17小節自動到第2頁藍線，終點112拍/來源24小節，共84事件（從28拍開始）。不是完整作品或自然跟奏驗收。
- 手動上一頁關閉自動翻頁；重試仍維持手動頁，符合不搶頁。按回目前頁到來源第11小節時頁正確但藍線不見：新增可重現缺陷，未當作通過。
- 原生setValue對React數字輸入曾產生0並使舊element失效；重新讀確認未開始，以鍵盤全選輸入180/28後成功。此為操作工具差異，沒有隱藏失敗。

## 根因與修正待複驗
OSMD Cursor.updateCurrentPage使用全域document.getElementById('osmdCanvasPageN')，當主工作區和伴奏兩份OSMD同時掛載，跨頁回跳可能把cursor移入別的隱藏譜。新增bindCursorPages局部適配，僅從本display.Drawer.Backends取得頁容器，維持OSMD內部container以支援reset/dispose；不改node_modules或全域DOM查詢。純模型覆蓋兩renderer獨立、前後頁和容器一致；仍須修後真實桌面複驗。

## 修後結果與目前交付
最終產物：/Users/kevinlin/build/score-arranger/local-20261027-round34-cursor/mac-arm64/Score Arranger.app。
616/616、67檔測試通過；typecheck、lint（1既有info）、build通過；Python未改、本輪未重跑。再次官方fresh build+ad-hoc簽章，deep/strict exit0；final-package-hashes.json 29/29相符。沒有新安裝、下載或對外發布。

真正桌面修後複驗：同一24小節fixture、主奏Vln/伴奏Vla、60BPM、0預備拍、起點28、100%兩頁。開始後手動下一頁，autoPage=0；經過第8→第5反覆後，回目前頁顯示第6小節/展開36.95拍，藍線正確可見（當次CUA像素已檢視）。停止於48.64拍/來源第9小節，藍線清除。這修正了修前返回正確頁卻無游標的現象，並未恢復自動搶頁。QA正常Quit，沒有動正常使用版進程。

桌面與repo的正常伴奏command已從round31改指round34，仍unset ACCEPTANCE、REHEARSAL=1、不含mute-audio；兩份舊command保留round33/launcher-*.before。正常userData未修改，100%既有設定未改、沒有自動播放。**目前已開啟的round31視窗沒有強制重開；使用者保存並正常退出後再雙擊正常入口才會載入round34。** 舊包及資料仍在；回復入口可依before還原，原始碼修前PagedRehearsalScore存round33-backup（需先比對後續變更）。

## 驗收分界
本輪補齊分析/移植/微調切頁播放與暫停續播的桌面證據、固定伴奏跨頁/反覆來源映射/手動返回/停止，修了真實UI缺陷。Round30原譜/改編雙譜、Round31檔案跟奏桌面證據仍可參考；Round32 fake-native-frame到follower到cursor是資料串接，不是實體收音。
完整所有入口×所有和弦/tie/休止/seek/循環/多頁組合尚未逐格桌面覆蓋，校對雙譜與fake-device整面板UI仍有未驗；不可將616工程測試數稱為M1全面驗收或MyPianist品質追平。普通播放尚無印刷反覆自動展開；實驗多候選仍顯式限定單音且不支援休止/延長記號等。沒有新增聽音準確率結論、真琴或有聲閉環驗收。
