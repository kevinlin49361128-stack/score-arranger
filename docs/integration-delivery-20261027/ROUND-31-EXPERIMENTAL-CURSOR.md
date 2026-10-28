# Round31：實驗譜位接線與正式目標

## 交付
正常入口 `/Users/kevinlin/Desktop/Score Arranger 正常伴奏.command` 已指向 `local-20261027-round31-notes/mac-arm64/Score Arranger.app`。原正常視窗在閒置、設定已保存後正常退出，新版已啟動；實際載入原保存K423三小節、90 BPM、4拍、440 Hz、伴奏gain1（100%），發聲已勾選但未開始播放。QA與正常profile分開，沒有把合成採樣/測試譜寫入使用者歷史。舊Applications包與round30包保留。

- `SequenceShadowPanel`（多候選檔案驗證）：用本機錄音解碼後的因果定位snapshot接入固定譜架與校對游標。
- `SequenceMicPanel`（現場定位觀察）：相同snapshot契約接入；不新增麥克風授權或自動啟動。
- 只有busy、tracking、有限譜位且confidence>=0.75才顯示逐音游標；其他狀態保留最後位置、清除活動游標，標示等待/已停止。confidence是候選指標而非正確率。
- 未啟動面板不覆蓋活動面板，換譜清除實驗位置，正常排練重新取得譜架所有權。
- 固定工具列顯示實驗估測狀態，可直接停止對應實驗。仍保留旁邊原固定模式設定文字，該設定不是實驗所用的跟譜模式。

## 當次桌面證據
原生選檔載入 `round31/sequence-16bars.musicxml`：兩個聲部，16個4/4小節，每小節四個四分音符；主奏音高與既有 `docs/tempo-fix-20261026/development/fixed.wav` 完全相同。WAV是32.15秒合成音訊，不是真人錄音。

實際流程：選Violin/Vln、Viola/Vla，120 BPM；選fixed.wav；未開實驗發聲，QA還有強制靜音。
- 看到同小節逐音藍線，第1小節至第12小節；完成到第16小節、64拍、1597幀、64個影子排程。
- 等待證據時游標隱藏；tracking時顯示估測位置與信心。
- 重試後手動停止於16.93拍（初版停止鍵），保留位置且游標消失。
- 修正頂部狀態及停止鍵後重新打包、重新原生載入同fixture；頂部停止鍵實際停止於30.45拍，游標隱藏，開始可再次操作。
- 這是牆鐘檔案重播/桌面UI驗證，不是實體mic或有聲閉環延遲量測。沒有新宣稱音高/起音準確率。

## 頁面完成矩陣
| 入口 | 接線 | 實測及未驗 |
|---|---|---|
| 原譜預覽/共用播放 | 已完成 | Round30桌面逐音、暫停、停止；本輪未重跑全組 |
| 改編結果/雙譜 | 已完成 | Round30實際改編、雙譜游標、停止；本輪未重跑全組 |
| 分析/微調/移植與compact播放 | 共用同元件 | 靜態接線核對；未逐頁完整桌面驗收 |
| 固定速度伴奏 | 已完成 | Round30 K423同小節多音；本輪正常版資料還原確認 |
| 原有單音跟奏 | 已完成估測映射 | 工程回歸；實體收音未測 |
| 多候選檔案跟奏 | 本輪完成 | 本輪原生選檔→解碼→定位→譜架、完成/重試/停止通過 |
| 多候選現場觀察 | 本輪完成同契約 | 來源所有權/低信心/停止模型測試；沒有呼叫mic，尚未做fake-stream整個面板UI測試 |
| 校對雙譜 | 已完成共用游標 | 尚未逐一展開桌面驗收 |
| 音色/錄音A/B | 無可靠譜時序 | 不畫虛構逐音游標 |

模型回歸含同小節重複音、休止/和弦/延音欄位、反覆source index/occurrence、回跳、跨頁索引、低信心、暫停與加速循環時間映射。**不是所有入口×所有邊界的桌面矩陣皆通過**。多候選演算法原本不支援休止/延長音/和弦，保留顯式限制，未為游標需求擅自繞過。普通播放器直奏時間線未新增自動反覆展開。這些仍是M1驗收缺口，而非假稱只剩硬體。

## 檢查與封裝
最後 `npm test -- --maxWorkers=1`：613/613、65/65通過。typecheck、lint、build通過。先前並行回歸44檔因ENOSPC失敗，保留tests.log；清理僅本輪新建round31-stage打包暫存，重跑保留tests-retry.log。
封裝使用APFS clone舊完整runtime，替換本次asar與對應ElectronAsarIntegrity，不需新工具或下載。29個dist檔hash均相符（round31/package.json）；新版QA及正常模式均實際啟動。ad-hoc deep codesign失敗：Electron Framework「code has no resources but signature indicates they must be present」；原round30整包verify同樣失敗。**本機可運行，不是通過簽章/公證的發布產物**；未繞過系統警告或改安全設定。
Python未改、本輪未重跑。測試工具一次app-server中斷，先讀確認Open面板未執行才重試；一次焦點變更先重讀，未強制搶回未知視窗。

## 正式目標與下一里程碑
目標保存於既有 `docs/accompaniment-spec.md` 開頭：追平My Pianist伴奏體驗，之後多樂器與通用匯入擴展。官方宣稱與實測分開。下一步閉合M1剩餘fake-stream面板/跨頁反覆等桌面矩陣，再進M2近拍錯音false attack、休止重入和持續速度趨勢；不以游標視覺成功宣稱跟奏品質追平。

本輪改動：AccompanimentWorkspace.tsx、SequenceShadowPanel.tsx、SequenceMicPanel.tsx、新experimentalPosition.ts/.test.ts、既有伴奏規格、兩份正常啟動command。修改前原檔存round31-backup；啟動command舊內容存round31/*.before。恢復需逐檔比對後續使用者修改，不能整目錄reset。
