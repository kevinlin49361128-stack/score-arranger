# 第25輪：完整桌面與本機打包驗收

## 產物

本機未簽章 arm64 app：`/Users/kevinlin/build/score-arranger/local-20261027-round25/mac-arm64/Score Arranger.app`，736 MB，版本0.1.119。未覆蓋 /Applications、未發布、未取用簽章憑證，沒有新增安裝。用已裝 PyInstaller 6.20.0 凍結引擎、electron-builder 的 --dir/--publish never/identity=null 和已裝 Electron distribution 打包；不是 DMG/ZIP 安裝包。這台 MBP 已實際啟動成功，不代表其他機器 Gatekeeper/公證驗收。

`packaged-verification.json` 對照 app.asar 與本次 dist/main、dist/renderer，共29檔 hash 全相符。首次驗證腳本錯把被設定排除的舊 dist/installers 納入，已改為核對實際 main/renderer，不曾更動打包內容來掩蓋差異。

## 本輪確定修改

src/main/index.ts 增加明確 `SCORE_ARRANGER_ACCEPTANCE=1` 本機驗收模式：獨立 userData `~/Library/Application Support/Score Arranger Acceptance`、整窗靜音、拒絕裝置權限、停用自動更新、保留可見測試標題。未設定此變數的產品行為不變。套前內容已與整合副本核對，差異只有此模式；保存在 round25-backup/main-index.ts。這是前輪28檔之外的新增修改，不冒稱原manifest涵蓋。

## 真正原生桌面操作

- 完整開發版：匯入對話框取消→再選24小節 MusicXML→匯入成功；分析→音色→樂譜返回保留分析結果→自動伴奏載入完整原譜成功。
- 分析完成太快，切頁前已結束，故未驗『分析未完成時切頁』競態。
- 新打包版：標題明示本機驗收/隔離/靜音，URL 為 app.asar 的 file URL，非localhost。內建 Bach BWV66.6→弦樂四重奏引導→真正凍結Python引擎完成改編→原譜/四重奏雙譜顯示。
- 原生檔案選單保存獨立 `~/Downloads/score-qa-round25-bach-20261027.sarr`，正常 Quit→同隔離模式重開→原生選檔讀取該 .sarr，原譜與四重奏、8個問題恢復。沒有按播放或收音。
- 重開自動恢復僅原譜；明確開啟 .sarr 才恢復改編。不可把自動恢復原譜宣稱完整專案恢復。
- 實際截圖已在本次 CUA 工具輸出親自檢視，未製造本機圖片附件。

## 新發現尚未修復

引導選弦樂四重奏，生成和保存的結果確實為四重奏，但工具列編制仍為小提琴+鋼琴，重新開 .sarr 後同樣如此。根因初查：Onboarding 的 ensemble 傳給引擎，Toolbar 卻用獨立 useState，沒有同步。初次結果原速也顯示120而原譜標96，重開顯示96；尚未判定播放時值是否受影響，不以標籤直接推論音訊錯誤。這兩項需要下一輪針對狀態接線修正與重新打包，不能說全部UX已完成。

未測：本輪完整桌面版音訊解碼未完切頁、錯誤注入、完整四弦保存重開（前輪元件已測）、真實mic/喇叭/真琴有聲跟奏。未操作使用者舊安裝版資料。

## 工程檢查

592/592、typecheck、lint、build 全通過；lint1既有info。日誌 /tmp/score-round25-{tests,typecheck,lint,build,freeze,package,packaged-runtime,packaged-reopen}.log。

安全重開本機產物：
```sh
SCORE_ARRANGER_ACCEPTANCE=1 '/Users/kevinlin/build/score-arranger/local-20261027-round25/mac-arm64/Score Arranger.app/Contents/MacOS/Score Arranger'
```
目前該隔離靜音包已開在已保存 Bach 雙譜；舊開發測試視窗仍在，均未播放。舊安裝版未被覆蓋。未帶環境變數直接雙擊會走一般使用者profile，驗收請使用以上命令。
