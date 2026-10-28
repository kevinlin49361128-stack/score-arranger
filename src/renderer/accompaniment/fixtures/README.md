# K423 排練片段來源

`k423-m1-opening-3bars.musicxml` 是 Mozart K.423 第一樂章第 1–3 小節的雙聲部逐音轉錄，供固定速度排練與工程測試。不是完整演奏版，也不是錄音對齊答案。

- 來源：University of Rochester / Eastman Sibley Music Library，[官方館藏](https://hdl.handle.net/1802/11562)，J. André，館藏年代 1870、版號 3044。
- 館藏明示 `This item is in the public domain.`；原始兩份 PDF 皆包含 K423 / K424。
- 小提琴取 PDF 第 3 頁第一個譜表系統，中提琴取 PDF 第 2 頁第一個譜表系統的前 3 小節。
- 依原掃描逐音轉錄並由不同 agent 目視交叉檢查；不是專業校勘。第 4 小節因中提琴臨時記號不清楚而排除，未猜測填入。
- 保留和弦、休止、顫音記號及 3 顆裝飾小音符。產品必須明確選擇「裝飾音採主音練習」才使用此片段；不播放裝飾音或猜測其借時，顫音也不展開。
- 兩部各 12 個四分音符拍。原版只標 Allegro，沒有數字 BPM 或固定力度；90 BPM、預設 velocity 是排練參數。
- 樂譜 SHA-256：`e33c4f1b678d3530cb83ab24f55b8891b270a723fdf602123f0d1f5a15988eb4`。

完整本機來源、PDF 雜湊、逐事件核對清單保留於 `test-data/k423-20261023/sources.json` 及 `transcription-notes.json`，原始 PDF 未修改。產品只包含這份小型轉錄，未包含原始 PDF、音訊或其他曲庫。

## K458 fp 38–41 小節工程短段
`k458-fp-38-41.musicxml` 從既有本機 `test-data/k423-20261023/k458-corpus.musicxml` 擷取，保留四個聲部及該四小節的全部音符／指示，補入從前文繼承的attributes與起始力度。未下載新素材，沿用來源檔之來源／授權限制；此工程fixture不是完整作品或獨立校勘版。P4主奏／P1伴奏用於fp排程測試；P2第40小節有負offset力度，仍不支援，不得刪除該指示以通過。P3含跨小節延音線，不能以逐note相加誤認多次起音。
