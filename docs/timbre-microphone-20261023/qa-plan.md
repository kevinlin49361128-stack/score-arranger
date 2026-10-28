# 即時音色收音 QA 計畫

隔離 Electron 暫存 profile，所有真權限拒絕，視窗靜音；getUserMedia 僅回傳 WebAudio 740 Hz 合成 oscillator → MediaStreamDestination，不連接揚聲器、不要求實體裝置。產品使用真 AudioWorklet、Pitchy、MediaRecorder、分析 Worker、IndexedDB。所有結果與原始合成 Blob 雜湊只寫本輪目錄，不碰使用者歷史。

1. 初始畫面與新增測量不要求收音；主動開啟後即時音高／RMS／峰值更新，開關不自動錄製或保存。
2. 合成 740 Hz、peak 0.25 的純音：live 頻率接近 740、RMS 約 0.1768（−15.05 dBFS）。切換靜音、近削波訊號，讀值與提示應更新；不宣稱 dB SPL 或真琴音色測量。
3. 明確錄製、停止後留在監看、手動確認區段並分析保存。確認錄音不包含錄製前的監看，原 Blob 與 MediaRecorder 輸出位元一致且保留，重載後雜湊不變。
4. 授權拒絕後重試；pending 取消、重開、舊 stream 晚到不得覆蓋新 stream；停用、返回比較、返回樂譜、active=false、Escape、卸載與 track ended 都清理收音。錄製中離開須取消未完成結果，不暗中保存。
5. 匯入無效檔、有效 WAV；分析取消與重試、離開時取消；用可標示的 test-only worker 延遲使取消時機可重現，正常分析仍用真正 worker。
6. 兩個合成振幅條件的保存與 A/B RMS 匹配回歸；既有紀錄不可被後續開關或錄製覆蓋。JSON 匯出不含原音訊，但獨立原始下載與 IndexedDB 保留 Blob。

已知原碼風險：舊 captureAllowed boolean 不足以隔離取消後的新授權世代；解碼與分析的晚到結果可能覆蓋新狀態；active=false/關閉需取消所有非同步工作。MediaRecorder 預設 WebM/MP4 通常有編碼誤差，錄製檔數值容許誤差須與未編碼的 live 純音分開。請求關閉音訊處理並不保證裝置遵守，需顯示實際 settings 或未知。

未測：真正 macOS 麥克風授權、實體 ADC／麥克風增益、房間與演奏者變因、端到端聲學延遲。隔離測試不替代這些驗證。
