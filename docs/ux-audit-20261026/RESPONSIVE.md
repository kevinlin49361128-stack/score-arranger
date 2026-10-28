# 窄視窗響應式改善

## 當次證據與修法

1. 修前33-narrow-before.png：原版K423待開始、442，Window→Move & Resize→Left後截圖376×1790實體像素（Retina約188點寬）。導航強制單行置中，樂譜工作區/練習工具裁切。不是模擬viewport。
2. workbench.css：600px以下導覽改兩欄grid、品牌可換行、標題獨立列；側欄限制於視窗內、保留原收合控制。
3. accompaniment.css：窄版去掉父容器寬度外溢；設定欄/標題/下拉/控制列換行，兩欄操作按鈕與橫跨返回按鈕。RevisionScore.tsx：外框minWidth改0、maxWidth100%，內層畫布最小520px，保留可讀音符並僅在譜區水平捲動，overscroll contain；左右方向鍵也暫停自動捲譜。
4. 同一系統選單產生同尺寸隔離版（34）：四入口可見、標題與控制列無左右裁切。實際開始→停止→重試→停止成功，模式保持固定速度/靜音。35譜面音符未被強制縮小；36實際五次Right後譜內橫向位置變化。極窄寬度仍只顯示局部譜，sticky列占比大，不宣稱舒服可練。
5. 最終加入左右鍵暫停後重載K423，Right使自動捲譜0。窄版AX點返回目前位置後仍0，未取得可靠啟用證據；不將該項標通過。恢復正常寬度並先回到排練譜後，點返回目前位置=1、綠色游標首小節可見（38）。無物理滾輪重試。
6. Return to Previous Size恢復2800實體像素（約1400點），正常寬度實際重走開始/停止/重試、設定展開/收合、返回譜面，通過。譜面仍是連續排版，並非分頁功能。

## 修改／檢查／限制

- 三檔：workbench/workbench.css、accompaniment/accompaniment.css、accompaniment/RevisionScore.tsx；原稿narrow-before-*。不修改IndexedDB、設定或樂譜來源。
- 最終480/480、53/53；typecheck/lint/build exit0，narrow-final-*.log。未改Python、不跑mic/喇叭、不新增依賴。
- 實測尺寸約188與1400點，未取得600–900點中間寬度。因此不能宣稱已確定「最小可用練習寬度」。188點改善導覽可達性，但閱讀及返回游標尚不足以完整驗收；1400點正常可練。CSS breakpoint600是實作條件，不是測得可用門檻。
- 原版K458、6筆測量、A/B、442保留；隔離測試用415原profile設定，沒有套回使用者。最後恢復原版正常視窗，K423短段待開始，不自動播放或收音。
