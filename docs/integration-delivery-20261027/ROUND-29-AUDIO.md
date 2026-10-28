# 正常有聲入口修正

根因是交付錯誤：提供給使用者的QA腳本設SCORE_ARRANGER_ACCEPTANCE=1，同時啟用mute-audio及webContents.setAudioMuted(true)。實際舊視窗已勾「發出伴奏聲音」且完成112拍，但Electron仍強制靜音，不能歸咎系統設備。

新增SCORE_ARRANGER_REHEARSAL=1模式，獨立資料目錄 `~/Library/Application Support/Score Arranger Rehearsal`，不帶mute-audio、setAudioMuted(false)，保留mic權限拒絕及停用自動更新。只適用目前固定速度有聲試用，不能使用收音跟奏/音色mic。QA入口仍保留專供靜音驗收。原使用者profile、舊QA資料、正在使用的舊視窗都未清理或強退。

桌面可直接雙擊 `/Users/kevinlin/Desktop/Score Arranger 正常伴奏.command`。repo同內容入口 `啟動正常伴奏版.command`。腳本可執行並清除ACCEPTANCE環境變數，指向 `/Users/kevinlin/build/score-arranger/local-20261027-round29-audible-final/mac-arm64/Score Arranger.app`。標題明示「正常伴奏版（獨立資料／可出聲）」。不需要dev server；不覆蓋Applications舊版。macOS若另要求權限由使用者處理，未代接受。

實際原生UI：乾淨profile→跳過引導→自動伴奏→K423第1–3小節→明確勾主音練習→Vln主奏/Vla伴奏→伴奏15%/主奏0%→勾發出伴奏聲音→90BPM/4拍預備→播放完成12拍11個伴奏事件。再重試並手動停止至11.206拍，顯示已暫停/你已停止排練，按鈕解除鎖定。mic/錄音/實驗勾選均關閉。沒有改系統音量或輸出裝置。

訊號鏈實證：Electron audio-state-changed多次audible=true且muted=false，停止/結束後false；round29/audio-signal.log。runtime所有本包程序無mute-audio參數，helper顯示Rehearsal獨立資料目錄（process.json）。這是非零媒體輸出訊號，不是我聽到實體喇叭；AudioContext running由持續音訊時鐘/實際輸出間接支持，未直接採集state或RMS數字，不虛報數值。短段固定速度不代表現場自適應驗收。

變更僅main模式/診斷與啟動腳本。603前端測試、typecheck、lint/build通過；lint1既有info。最後加入main音訊事件log後再build/typecheck/lint；無renderer/Python變動，Python沿用1363/3skip，不冒稱本輪重跑。29/29打包檔hash相符，git diff --check通過。備份round29-backup/index.ts。回復只在核對後還原該檔，其他改動/資料不碰。

目前正常版停在可按「從設定起點重試」的K423畫面，音量15%。若太小，使用App內伴奏音量滑桿自行增加；不要再以強制靜音QA入口試聽。
