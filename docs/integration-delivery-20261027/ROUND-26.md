# 第26輪：編制單一狀態與速度真實值

## 已修

1. 引導的 ensemble 原本只傳進引擎；Toolbar 用自己固定初始 violin_piano 的 React state。因此產出確實是四重奏，但下一次按改編會意外使用不同編制。現在專案 store 統一保存下一次改編選擇（含自訂聲部），新分頁/切換/關閉/快照/重開都使用同一份狀態。引導寫入同一來源，Toolbar 不再另存一份。補齊引導已有而工具列缺少的中提琴+鋼琴、大提琴、弦五選項。
2. 舊 .sarr 不含 preset ID，讀檔按實際 instrument+staff 數完全相符的編制還原，無法唯一對應就保留實際自訂聲部，不靠檔名猜測，不改寫原檔。選取新編制只是下一次改編設定，按改編之前不擅改現有樂譜。
3. Bach BWV66.6 原XML的 sound@tempo=96 被 music21 漏入IR，先前產出與tempo欄退回120。新增只針對時間零、有限正值、無聲部/既有metronome衝突的補讀。正確考慮 sound offset 優先於 direction offset；跳過repeat-specific time-only與非起點變速。不是完整速度圖重寫。快取版本4避免沿用舊IR，未刪舊快取。
4. .sarr 讀檔原本漏回傳已存的target tempo，畫面錯借source 96而實際target仍120。現在回傳target的tempo，舊檔如實顯示120，不偷偷更正保存內容；新生成檔與MIDI為96。

MusicXML官方依據：https://www.w3.org/2021/06/musicxml40/musicxml-reference/elements/sound/ 。sound tempo為四分音符/分鐘；sound自身offset優先於direction offset。

## 原生桌面已走流程

使用本機打包app、CUA滑鼠/選單，不以DOM注入替代：
- 新隔離profile→Bach引導→四重奏：工具列/按鈕提示/實際4聲部一致，96 BPM。
- 工具列改選鋼琴→按改編：Piano雙譜表、一位演奏者、96 BPM。選取未執行時原四重奏不變。
- 開自訂編制→取消：仍為鋼琴，沒有改成單小提琴。一次連續操作第二個AX id過期，重新讀樹後操作，未當成產品錯誤。
- 保存新 piano .sarr。再開前輪舊 quartet .sarr：選項恢復四重奏；最新包實測回報其保存tempo120。
- 再開新 piano .sarr：選項鋼琴、96。截圖像素確認96；AX選項子節點短暫殘留120字樣，popup本身和畫面為96，未將工具cache當成產品速度錯誤。
- A4 440→415→音色頁415且mic關閉；正常退出/重開仍415及正確編制。結束恢復本隔離profile的440；未碰使用者profile。
- 最新包重開：鋼琴選擇/440保留，原譜重新載入，idle；既有設計不自動恢復未讀回的改編，開.sarr才讀完整結果。

圖像證據為本輪CUA輸出的當次截圖，已檢視；沒有假造本機截圖附件。

## 真實產出核對

`round26-output-audit.json` 讀本輪自己保存的專案：
- 舊四重奏：violin1 37音/MIDI64–76，violin2 42音/56–69，viola45音/53–66，cello41音/42–62；均在各自音域，4個player實際存在。
- 新鋼琴：1個player、2譜表，上譜124音/53–76、下譜41音/42–62，165音，tempo96。不是只改label。
- 原四重奏165音、新鋼琴165音，不用總數相同宣稱逐音改編品質等價；既有和聲問題仍顯示。
- Python回歸實際export MIDI再由music21讀回96 BPM；額外87.5、offset、NaN/0/負值/衝突負例，與保存113 BPM的讀檔測試。

## 檢查及產物

前端597/597，typecheck/lint/build成功，lint1既有info。第一輪Python從repo根目錄跑，5項依賴engine cwd的檔案/子程序測試失敗；改為engine cwd後完整1360通過3跳過，coverage81.66%。新增offset邊界後最終全庫 **1363通過、3跳過、coverage81.67%、101.46秒**（/tmp/score-round26-python-verified.log）；沒有忽略或改寬門檻。局部回歸69通過1跳過。

最終本機app：`/Users/kevinlin/build/score-arranger/local-20261027-round26-final/mac-arm64/Score Arranger.app`。
`round26-package-verification.json` 核對main/renderer29檔及凍結engine執行檔，共30個hash吻合。沒有外部安裝/簽章憑證/公證/發布，也未覆蓋舊安裝版。包版本仍0.1.119，以此目錄與hash區分，不宣稱已發布新版本。

```sh
SCORE_ARRANGER_ACCEPTANCE=1 '/Users/kevinlin/build/score-arranger/local-20261027-round26-final/mac-arm64/Score Arranger.app/Contents/MacOS/Score Arranger'
```

本輪11檔前後hash在round26-manifest.json；8個既有修改檔備份於round26-backup，3個新增檔不要用全目錄reset。原28檔交付manifest不冒稱涵蓋本輪新增修正。舊隔離profile完整保留在 `~/Library/Application Support/Score Arranger Acceptance-round25-retained`。

## 未宣稱完成

未開mic/speaker、未驗真琴閉環。完整K458與先前近拍誤觸等限制不變。此次實際驗證A4跨工作區，沒有重做主奏part/伴奏mute/四弦session全部桌面組合，也沒有同步所有技術程度/風格設定（仍是下一次改編參數）；不以編制修復宣稱所有設定已驗收。
