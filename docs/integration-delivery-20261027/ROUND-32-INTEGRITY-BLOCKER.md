# Round32 — 補充串接回歸與封裝阻擋

## 已完成的獨立工作
新增 positionPipeline.test.ts：模擬2048-sample原生收音幀經實際SequenceCaptureAdapter重組為4096窗，再經SequenceShadowFollower、實驗信心規則與共用NotationCursor。四個音高A4/C5/B4/E5依序命中4個欄位，停止隱藏。沒有呼叫getUserMedia、硬體收音或揚聲器。
另一手工欄位/路線oracle覆蓋m1,m2,m1,m2,m3的反覆再訪、同小節音符、休止/和弦欄位、延音續接、跨頁來源索引、反向seek、暫停續播與重試。不將合成欄位當OSMD桌面渲染驗收。
完整回歸615/615、66檔通過；typecheck/lint通過（原有1info）。本輪僅加測試及報告，產品編譯沿用Round31，沒有新產品碼需要重build。

## 簽章診斷
Round31 Electron Framework 可執行檔顯示 Signature=adhoc、flags=adhoc/linker-signed、Sealed Resources=none、Info.plist=not bound；bundle同時有_CodeSignature/CodeResources。codesign verify報「code has no resources but signature indicates they must be present」。Round30原包也同樣verify失敗，不能將問題只歸於Round31改asar。
在新建Round32隔離副本使用已安裝官方@electron/osx-sign的signAsync，identity='-'、identityValidation=false（明確ad-hoc，不查用戶憑證）、既有entitlements.mac.plist、hardenedRuntime=true、timestamp=none，仍於Electron Framework二進位報Code Signing internal error。完整命令及錯誤保留round32/sign-failure.log。沒有授權拒絕、沒有使用Apple憑證/新建密鑰、沒有關Gatekeeper或清quarantine。
這表示本機簽章尚未修復；沒有證據把internal error單一歸因為磁碟，也沒有證據說必須付費憑證才能做ad-hoc。正式Developer ID/公證另需憑證授權，與本機完整性問題不同。

## 具體阻擋與安全狀態
磁碟剩約334–340MB；Electron Framework本體174MB，App完整約800MB。原始完整重build加簽章暫存無法在現有空間安全執行。已清除僅本輪新建、簽章失敗的Round32副本，保留log；未刪任何既有可用包或使用者資料。已請使用者釋出至少2GB供乾淨封裝與簽章驗證。
正常入口仍指Round31，本輪未覆寫或再重開使用者App，未自動100%播放。**Round31可啟動不等於簽章完整性通過，不是完整交付驗收完成。**

## 未完成項目（不隱藏）
- 乾淨完整封裝→官方ad-hoc重簽→deep/strict驗證→包內hash→隔離啟動，須先有足夠磁碟空間。
- 所有入口×反覆/跨頁/seek/切頁等桌面矩陣尚未全覆蓋；已有Round30/31的原譜、雙譜、K423、實驗檔案實際畫面證據，不能概括其他組合皆通過。
- mic資料路徑fake-stream串接本輪通過；真正面板fake-device UI與實體麥克風未驗。真mic仍未授權，不能用合成資料冒充。
- 實驗跟譜器原有限定單音、無休止/延長記號；沒有為了游標驗收放寬成假支援。

釋出空間後先修完整性，再繼續同一矩陣；不得以615測試數宣稱M1或MyPianist品質目標完成。
