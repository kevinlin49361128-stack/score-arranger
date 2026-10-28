# 同一事件重複起音修正、隔離收音觀察

在 MBP `/Users/kevinlin/樂譜改編` 完成。本輪修確定的事件身分bug，沒有改聲學起音估計、信心門檻或timeout；沒有安裝、上傳、推送、打包、開實體麥克風或出實體聲音。

## 修正與不變的驗收界線

根因有兩處：恢復流程刪掉 `played`，使已發聲事件可再起音；而 `played` 原本在 recovering 分支之後才更新，兩次tick之間已經開始的音可能先被清除而未留紀錄。

現在先以音訊時鐘標記已到起音的事件，再處理取消。此transport epoch內的同一note occurrence一旦開始就不能再觸發。只有取消時尚未開始的事件，才可於確認後接入剩餘長度。判斷用譜音ID/occurrence/transport epoch，不用音高或短時間去重；真正同音重奏、反覆再訪、人工seek、循環新一輪與停止重試可用新事件或新epoch播放。

取捨：若已預測開始的音因不確定而中止，恢復時不再補拉該音；會留下空白。這排除重複起音，不代表預測時機或音樂連續性已完美。

## 修正前後

| 資料/檢查 | 修前 | 修後 |
|---|---:|---:|
| 自然Bach同一事件發聲超過一次的occurrence數 |8|0|
| 自然Bach正時長片段/唯一事件 |153/145|145/145|
| 特定D5（原約206ms重接）離線PCM起音區段 |2|1|
| D5舊重接時窗RMS |0.050915|0|
| 受控16小節正時長片段/唯一事件 |64/63|63/63|

自然30秒檔從2.1秒開始，1391幀、130主奏事件確認，完整測試範圍結束；145個伴奏事件不等於145音都對齊正確。受控16小節包含速度改變、停頓、漏音與重進，1504幀、63/63主奏確認，實際離線WAV RMS0.045960；正時長總和26.832秒，比可重接版27.269秒少，反映上述空白取捨。本輪這些是回歸集，不稱新holdout。

`render-duplicate.json` 使用真實 OfflineAudioContext 產生修前/修後PCM，僅隔離同一D5事件，10ms RMS窗檢查區段；不是自然演奏的聲學起音標註。WAV在 `experiments/sequence-recovery-20261025/artifacts/`。自然與受控全時間線分別在 `natural-initial-tempo-ui.json` / `known-render-ui-reattack.json`。

## 新候選的麥克風資料路徑

已實作 `SequenceCaptureAdapter`：既有AudioWorklet的2048重疊窗 → 去重後連續PCM → 裁掉預備段 → 4096窗/960hop，保留AudioContext絕對時鐘與候選相對sample index的精確對應。完整4096樣本才輸出，不讀未來、不填補缺段；丟幀、時鐘或rate不符要求停止與新epoch。請求48kHz AudioContext；若實際rate不是48k則在請求麥克風前拒絕。瀏覽器裝置重取樣品質未在真硬體驗證。

工作區新增預設關閉的「實驗：現場定位觀察（不發聲、不錄製）」：使用者啟用後再按開始才請求麥克風，可指定開始音、停止與重試。UI→getUserMedia→既有AudioWorklet→adapter→多候選→session影子排程已接通。沒有MediaRecorder、檔案寫入或歷史保存；不呼叫合成器schedule，不把尚未驗收的自然定位拿來驅動現場聲音。收音觀察、檔案驗證與原排練控制互斥，避免同時開始。

**現場有聲閉迴路仍未開放**，不是說整個第6項已完成：自然起音/譜拍相位仍有可變延遲，取消後留白仍需音樂品質驗收；實體麥克風與輸出硬體也未測。觀察入口是可用的隔離資料整合，不是正式可靠伴奏。

## 測試

- 49檔456/456單元測試；typecheck、伴奏Biome lint、build通過（保留既有bundle大小提示）。
- 事件回歸含206ms案例、發聲跨tick後取消、取消尚未開始的音、真正同音重奏/反覆occurrence、新epoch seek/停止重試；既有循環設定、漏音恢復與長靜音測試也通過。受控16小節實際UI回放/離線渲染另驗證組合情境；未把舊六情境的數字冒稱此次逐一新跑的六段UI。
- adapter測試核對每個重組PCM值、count-in裁切、無未來樣本、時間戳、重複幀/缺段/rate/clock拒絕與新epoch。
- `mic-ui.json` 四項真正UI流程通過：fake-stream真AudioWorklet/定位/停止；重試；等待請求時取消後關閉延遲抵達的假stream；模擬權限拒絕不fallback。
- fake-stream首輪133個原生capture frame、104個跟譜frame，UI進到拍3.09、信心0.97。這是流程證據，不是自然準確率。三個fake stream均停止、所有contexts關閉、合成器schedule=0、原始麥克風方法呼叫=0。fake getUserMedia替身被呼叫3次後另測一次模擬拒絕，沒有呼叫真實API。
- Electron process/window雙重靜音；fake音源只連MediaStreamDestination，不連硬體destination。模擬拒絕是測試，不是本輪實際權限阻擋。

修改：`session.ts/.test.ts`、`SequenceShadowPanel.tsx`、`AccompanimentWorkspace.tsx`；新增 `sequenceCapture.ts/.test.ts`、`SequenceMicPanel.tsx`。保留其他未提交改動及原資料。

## 1–6 最新狀態與剩餘事項

1. 聲部/分段：已實作的兩角色混音、循環/預備/休息/逐輪加速/保存範圍維持；K423仍僅核對3小節。
2. 校對/路線：原譜副本、受限逐音/part校對、人工反覆路線可用；非完整自動DC/DS/Coda或任意多voice編輯。
3. 預設速度圖：可用，非即時AI。
4. 分軌錄音/A-B：隔離合成stream驗證保留；實體編碼同步/硬體延遲未驗收。
5. 指弓法/排練工具：既有受限可用範圍維持，非完整刻譜器。
6. 同事件重複起音bug已修；檔案實驗及不發聲mic觀察整合完成、fake-stream通過；自然精度仍未通過，有聲mic閉迴路未開放、真琴硬體未測。沒有用新介面掩蓋此缺口。

## 最小人工覆核與真琴步驟

人工先覆核既有Bach原檔2.08–3.70秒，不需新找素材：六個過渡D5/F♯5/G5/E5/D5/C♯5的區間、B4首音是否被裁切、末兩音A5/G5；指定「新音高可聽起點」與「弓起音」的區別，不可強行給連奏精確時點。表格與六個偏晚大小見 `../sequence-timing-20261025/README.md`；填寫既有 `../final-accompaniment-20261025/human-review-16bars.json` 的onsetMin/Max、played、reviewer/comment即可先完成九音。此輪未改動這些標註。

使用者主動真琴觀察：
1. 根目錄 `npm start` 開本輪build，進伴奏工作區，匯入 `../final-accompaniment-20261025/16-bar-check.musicxml`，選TestViolin/TestViola，72 BPM。這是自製16小節，不是K423。
2. 啟用「現場定位觀察」，選開始音，按「開始麥克風觀察」才授權收音；此路徑不錄製、不播放。先慢長音確認UI有幀/信心；起點預備半秒，錯過可停止重試。
3. 先穩定速度，再分次試漸慢回速、第四小節後停2秒重進、第九小節漏第一拍；檢查位置是否誤跳及停止後收音指示熄滅。可手動指定音重新開始。記錄操作現象即可，不必保存私人音訊。
4. 若要提供可重現錄音，需使用者另行主動錄製；不會自動保存。此觀察不能驗收實體有聲閉迴路，也不能替代139事件自然起音標註。

重現：`npm test` / `npm run typecheck` / `npm run build`；Vite已開時執行 `node_modules/.bin/electron experiments/sequence-recovery-20261025/mic-ui.cjs` 或 `render-duplicate.cjs`。前者完全替換getUserMedia為fake stream，請勿刪掉其mock保護後自動執行。
