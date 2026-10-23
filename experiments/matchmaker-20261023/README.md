# Matchmaker 0.3.0 隔離探針

完整環境、授權、重現命令與實測結果見 [本輪報告](../../docs/matchmaker-probe-20261023/README.md)。

這是獨立測試程式，沒有接入產品 follower／音訊擷取／伴奏播放。`.venv`、wheelhouse、cache 與音訊衍生物均只保留在本機並忽略。不要把這個環境加入 Electron 打包或核心 Python 的依賴。
