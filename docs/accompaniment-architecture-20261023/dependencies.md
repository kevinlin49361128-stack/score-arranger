# 候選依賴與授權核對

僅讀取官方 source／PyPI metadata；**未安裝或封裝**。以下版本是下一階段候選，不是已成功解析／測試的 lockfile。現有專案是 GPL-3.0-only；音色、錄音、譜、資料集的授權獨立保留，不因 Python 程式授權而轉成同一授權。

| 項目／候選版本 | 查得授權 | 本階段判斷 |
| --- | --- | --- |
| pymatchmaker 0.3.0，tag v0.3.0 | Apache-2.0；另有 OPEN_SOURCE_LICENSES.md | 首個 adapter 候選；Python >=3.10,<3.13，核心 3.14 不相容，需獨立 3.12。 |
| partitura 1.9.0 | Apache-2.0，v1.9.0 LICENSE | 樂譜適配候選。 |
| parangonar 3.4.0 | Apache-2.0，發布 metadata license_expression | 計畫只用離線輔助，但 Matchmaker 也直接依賴此套件。 |
| ACCompanion code／data／models | 程式 Apache-2.0；資料／模型 CC BY-NC-SA 4.0 | 參考架構，不直接打包其資料或模型；不可把程式授權推廣到所有 assets。 |
| Antescofo listening engine | 本計畫未取得可再散布的開源 engine 授權 | 不選；未新增該依賴，不把其產品當開源替代品。 |
| 現有 Tone 15.1.22／Pitchy 4.1.0 | 本機 LICENSE 均為 MIT | 既有工具；未因此認定舊合成器已支援取消、NoteOff 或即時伴奏。 |

來源：[Matchmaker tag LICENSE](https://github.com/pymatchmaker/matchmaker/blob/v0.3.0/LICENSE)、[Partitura tag LICENSE](https://github.com/CPJKU/partitura/blob/v1.9.0/LICENSE)、[Parangonar 發布](https://pypi.org/project/parangonar/3.4.0/)、[ACCompanion 授權分界](https://github.com/CPJKU/accompanion#license)。授權文字與 metadata 快照保存在 `sources/`；本文件不代替未來散布前的完整依賴／assets 核對。

Matchmaker 0.3.0 的**全部直接 runtime 要求**如下。候選 pin 的官方 metadata 已另存 [candidate-pins-license.json](sources/candidate-pins-license.json)，numpy 不能誤用 latest 2.x。

| 直接要求 | 候選 pin | 發布 metadata／授權本文 |
| --- | --- | --- |
| cython>=3.0.8 | 3.0.8 | Apache-2.0；build-system 亦指定此版本。 |
| numpy>=1.26.3,<2.0 | 1.26.4 | BSD-3-Clause 主體；binary bundled licenses 必須另保留。 |
| scipy>=1.11.4 | 1.13.1 | BSD-3-Clause 主體；binary 的 OpenBLAS 等附帶授權另列。 |
| librosa>=0.10.1 | 0.11.0 | ISC。 |
| pandas>=2.0.0 | 2.2.3 | BSD-3-Clause。 |
| partitura>=1.9.0 | 1.9.0 | Apache-2.0。 |
| progressbar2>=4.2.0 | 4.5.0 | BSD-3-Clause。 |
| python-hiddenmarkov>=0.1.4 | 0.1.4 | MIT。 |
| matplotlib>=3.9.4 | 3.9.4 | Matplotlib License Agreement（PSF 類型 metadata），不是一概 BSD。 |
| parangonar>=3.3.2 | 3.4.0 | Apache-2.0。 |
| mido>=1.3.2 | 1.3.3 | MIT。 |
| pyfluidsynth>=1.3.3 | 1.3.4 | 該版 PyPI 授權欄空白；已另取 v1.3.4 LICENSE，為 **LGPL v2.1 本文**，不能誤標 MIT。 |

pyfluidsynth 的原生 FluidSynth 也是獨立授權／打包項目，本輪只讀取官方 LICENSE（LGPL v2.1 本文），未固定原生版本或檢查 wheel／dylib 內完整 notices，不宣稱原生依賴已可散布。wrapper 的固定 tag 來源：[pyfluidsynth v1.3.4 LICENSE](https://github.com/amberwhitehead/pyfluidsynth/blob/v1.3.4/LICENSE)。

`devices` extra 另要求 PyAudio>=0.2.14、python-rtmidi>=1.5.8，可能需要 PortAudio／MIDI 系統依賴。初版由現有 WebAudio 擷取與本地 synth 管理，不計畫直接用其 devices extra；尚未測 import 邊界，不能先保證所有額外原生依賴都可省略。

**尚未完成**：上述候選的 dependency solver／完整 transitive lock、hash-locked 安裝、原生 loader smoke、Cython wheel 相容測試、所有二進位 bundled licenses、soundfont 與參考音檔的逐檔授權。這些是未來安裝／打包前檢查，不影響本輪唯讀設計文件交付；本輪沒有新增套件或接受法律條款。
