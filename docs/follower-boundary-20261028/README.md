# 2026-10-28 第一輪：已確認定位的過期邊界

## 確認與修改
工作目錄為 /Users/kevinlin/樂譜改編，開始時 git 工作樹乾淨，HEAD 6f0d8b5，package 0.1.119。磁碟約26 GiB可用；本輪未刪除任何檔案。已讀 AGENTS.md、Round36 及 latency-budget 報告；repo 沒有 .agents 目錄。

現有程式已把早到的定位候選與出音確認分離。本輪沒有重做它，也沒有改80/20速度估計、三幀確認、信心門檻或120ms邊界寬限。

發現 SequenceShadowFollower.tick 用 pending 音符的時值與末音資格檢查 current.anchorTime。pending 可指向尚未確認的下一音，而 anchor 仍屬前一音。特別是下一音是最後一音時，前一音會錯獲「末音不需等下一起音」豁免。

最小修正：tick 改用已確認 cursor 所指音符，且確認其 quarter 與目前 anchorQuarter 一致。仍保留原有寬限；到期進 recovering，下一音正常確認後可恢復。沒有更改辨識事件或把過期譜位當可靠追蹤。

## 前後證據及保留案例
使用48kHz、4096窗、960 hop的確定性合成PCM，直接經正式 sequenceEvidence→SequenceShadowFollower.update→tick。答案只用於產生波形和事後斷言，不傳給追蹤器。加速因果重播，不是硬體即時或自然演奏。

120 BPM案例：第一音一拍；第二音於0.55秒進入、時值0.25拍。原程式在0.625333及0.645333秒仍以第一音anchor=0顯示coast，已超過0.5+0.12秒的既有截止。修後這兩個過期可追蹤狀態消失。before.log保留失敗，after-targeted.log保留修後相關16項通過。

新保留參數在最小修正後、執行前固定，未依結果再調參：
- 90 BPM、首音1拍、晚73ms、下一音3拍、D4起、時鐘原點11秒。
- 156 BPM、首音1.5拍、晚90ms、下一音0.5拍、D5起、原點0。
- 104 BPM、首音0.75拍、晚61ms、下一音2拍、G4起、原點3.7秒。

三組皆確認事件恰為[0,1]、第二音確認不早於輸入換音、過期舊anchor沒有tracking/coast、第二音可恢復tracking。這不是對所有變速/停頓/錯音的泛化宣稱。尚未重新量測完整tempo-stress的起音P50/P95或自然錄音，不能宣稱其改善。

## 正式UI資料路徑回歸
沿用Round36已授權的隔離headless工具，結果寫入本輪ui目錄，不覆蓋Round36。localhost:5199載入正式AccompanimentWorkspace，UI選擇16小節fixture與主奏/伴奏，getUserMedia完全由記憶體stream替身提供；實際AudioWorklet、capture adapter、follower與譜面游標仍為產品程式。Chrome mute-audio、無實體mic/揚聲器，不動使用者profile。

10個命名情境加快速雙擊斷言通過：拒絕、待命、取消後遲到stream、音符輸入、停止、靜音/失位、裝置結束、切頁及返回。25次取樣中15次可見游標、10次等待隱藏，皆符合當時UI狀態；這是顯示契約，不是60%準確率。最終7次替身請求、0存活track、14個context全closed、0 pending、0 errors；雙擊只請求一次，停止後650ms無殘留更新。親自查看tracking.png與final-stopped.png，正常譜面與游標/隱藏符合狀態。

這是瀏覽器整合回歸，沒有把新邊界的兩個時間點在UI中逐幀量測，也不是打包Electron/真琴驗收。測試頁缺完整桌面殼樣式，不作視覺設計評分。自己的Chrome與Vite已正常關閉。

## 工程檢查
- 初次 npm test：606通過/14失敗，14項均為5秒timeout；原log保留。
- npm test -- --maxWorkers=2：68檔620/620通過，33.04秒；沒有提高timeout或降低音樂斷言。
- typecheck通過；lint通過、1項既有info；build通過，保留既有大chunk及verovio node:module外部化警告。
- Python未改，本輪未重跑Python。

產品只改 src/renderer/accompaniment/sequenceShadow.ts；新增sequenceBoundary.test.ts與本目錄證據。修改已留原工作樹，沒有commit/push、重打包或更新正常桌面入口；正常版100%音量與資料未動。若要讓已打包App採用此修正仍需後續受控更新，不能說舊包已含新程式。

## 下一輪與剩餘限制
下一輪應對完整既有tempo-stress/shadow scheduler重播比較：確認較早撤銷過期定位不增加漏事件或不必要取消，並量化近拍干擾與變速的取捨。本輪只證明一個可重現狀態機bug及回歸，不代表追上MyPianist。真琴、實體mic、回授、有聲閉環仍未驗。自主任務窗口持續至2026-10-28 14:00 UTC（台灣22:00），本報告是階段結果。
