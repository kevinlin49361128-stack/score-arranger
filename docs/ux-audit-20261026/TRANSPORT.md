# 看譜控制列操作改善

本輪修改：AccompanimentWorkspace.tsx、accompaniment.css。原稿before-transport.tsx/css保留；原K458與測量/設定不改。以既有product-design audit的當次截圖原則驗證。

1. 修前實際載入K423、勾選主音、收起設定、聚焦譜面按End：整頁到歷史區，開始/停止/目前小節完全離開畫面（27-controls-before.png）。此操作也顯示短譜不需要捲動時鍵盤事件會傳到外層，不可稱為內層捲譜測試。
2. 新增sticky控制列，使用同一begin/stop與snapshot狀態，不另建播放邏輯。持續顯示小節、預備/暫停狀態、模式、靜音/發聲。停止後按鈕明示從設定起點重試，避免誤以為接續。按回到排練譜會捲回並轉移焦點到譜面區塊。補focus-visible與窄寬換行。
3. 在隔離5188、強制mute/no mic profile重走相同步驟，底部仍看到控制列（28）。直接點開始：預備4；停止：已暫停；重試再次預備；停止；回到排練譜，譜面與控制列同時可見（29）。未開實體mic或播放聲音。最終semantic section修正後重新載入K423並看譜（31）。
4. 系統Window→Move & Resize→Left可操作，不需拖邊緣。結果截圖僅376實體像素寬，極窄邊界：控制列可換行，但全域導覽/樂譜被裁切，不能判為整體窄視窗合格（30）。已用Return to Previous Size回復。未新增系統設定或權限。一般800–900寬尚未精確取得。
5. 原生scroll在正常尺寸仍報windowNotFoundAtPosition((749.5,725.5))。鍵盤可操作，但不能替代滾輪驗收。譜面是連續OSMD排版，未新增/宣稱實體分頁模式；長譜跨行的前輪證據保留於FOLLOWUP。

檢查：首輪478/480，兩個既有音訊sequence測試超過5秒timeout（無斷言差異）；首輪lint指出div role=region，改為semantic section。保留transport-*.log。最終完整重跑480/480、53/53，typecheck/lint/build全部exit0（transport-final-*.log），未提高timeout或修改音訊測試。lint既有main/index.ts info仍在。未更動Python。

限制：真琴/麥克風/有聲閉環未驗；極窄全域導航仍不合格；未聲稱完整鍵盤/無障礙認證。這輪是控制可達性與回到譜面改善，不是新定位演算法。
