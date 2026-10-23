# 本輪固定依賴與授權索引

52 個 wheel 均來自 PyPI／files.pythonhosted.org，全部 SHA-256 與 PyPI resolver 相符；離線 hash-locked 安裝成功。完整 URL／hash／原 metadata 在 `dependencies.json`，wheel 內 license／notice 文字及路徑 hash 在 `wheels.json`、`licenses/`。以下保留 metadata 用語與額外核對，不將模糊的 BSD classifier 當成所有附帶二進位的完整 SPDX 審查。未將套件散布或封裝進產品。

| 套件 | 鎖定版本 | 授權本文／metadata |
| --- | --- | --- |
| audioread | 3.1.0 | MIT |
| certifi | 2026.10.19 | MPL-2.0 |
| cffi | 2.1.1 | MIT-0 |
| charset-normalizer | 3.5.2 | MIT |
| cloudpickle | 3.1.2 | BSD-3-Clause |
| contourpy | 1.3.3 | BSD 3-Clause License |
| cycler | 0.12.1 | BSD-3-Clause |
| Cython | 3.0.8 | Apache-2.0 |
| decorator | 5.3.1 | BSD-2-Clause |
| elementpath | 5.1.4 | MIT |
| fonttools | 4.67.0 | MIT + bundled notices (LICENSE.external) |
| idna | 3.20 | BSD-3-Clause |
| joblib | 1.6.0 | BSD-3-Clause |
| kiwisolver | 1.5.1 | BSD-3-Clause |
| lark-parser | 0.12.0 | MIT |
| lazy-loader | 0.6 | BSD-3-Clause |
| librosa | 0.11.0 | ISC |
| llvmlite | 0.50.0 | BSD-2-Clause AND Apache-2.0 WITH LLVM-exception |
| lxml | 6.1.3 | BSD-3-Clause + bundled libxml2/libxslt/zlib notices |
| matplotlib | 3.9.4 | Matplotlib License Agreement (PSF-derived), plus bundled notices |
| mido | 1.3.3 | MIT |
| msgpack | 1.2.3 | Apache-2.0 |
| narwhals | 2.27.1 | MIT |
| numba | 0.68.0 | BSD-2-Clause + LICENSES.third-party |
| numpy | 1.26.4 | BSD-3-Clause; bundled OpenBLAS/LAPACK and compiler-runtime notices retained |
| packaging | 26.3 | Apache-2.0 OR BSD-2-Clause |
| pandas | 2.2.3 | BSD 3-Clause License |
| parangonar | 3.4.0 | Apache-2.0 |
| partitura | 1.9.0 | Apache 2.0 |
| pillow | 13.0.0 | MIT-CMU |
| platformdirs | 4.13.5 | MIT |
| pooch | 1.9.0 | BSD-3-Clause |
| progressbar2 | 4.5.0 | BSD-3-Clause |
| pycparser | 3.12 | BSD-3-Clause |
| pyfluidsynth | 1.3.4 | LGPL-2.1 text; retain exact license; native library not installed |
| pymatchmaker | 0.3.0 | Apache 2.0 |
| pyparsing | 3.3.3 | MIT |
| python-dateutil | 3.0.0 | Apache-2.0 and legacy BSD-3-Clause; see exact combined LICENSE |
| python-hiddenmarkov | 0.1.4 | MIT |
| python-utils | 4.1.4 | BSD-3-Clause |
| pytz | 2026.5 | MIT |
| requests | 2.34.2 | Apache-2.0 |
| scikit-learn | 1.9.1 | BSD-3-Clause |
| scipy | 1.13.1 | BSD-3-Clause; bundled OpenBLAS/LAPACK and compiler-runtime notices retained |
| six | 1.17.0 | MIT |
| soundfile | 0.14.0 | BSD-3-Clause wrapper + bundled libsndfile LGPL notices |
| soxr | 1.1.0 | LGPL-2.1-or-later |
| threadpoolctl | 3.7.0 | BSD-3-Clause |
| typing_extensions | 4.16.0 | PSF-2.0 |
| tzdata | 2026.5 | Apache-2.0 + IANA timezone public-domain notices |
| urllib3 | 2.8.0 | MIT |
| xmlschema | 4.3.2 | MIT |

Matchmaker 0.3.0 wheel 的低階 Arzt 源碼與先前固定 Git tag 逐位元組相同；wheel 未夾帶其範例 assets。本輪沒有下載資料集／模型／soundfont。

pyfluidsynth 1.3.4 wheel 內為 LGPL v2.1 本文；原生 FluidSynth 未安裝且不可用，Partitura 將其標成 optional。低階 API 不需載入它。若日後裝原生 FluidSynth，Partitura 1.9 的 import 路徑可能自動取用外部 soundfont；本輪 runtime 網路 guard 防止這件事，下一階段必須先處理而不能直接沿用官方高階音訊入口。

NumPy／SciPy／llvmlite／soundfile／soxr／lxml 等 wheel 含附帶元件，不能只引用頂層套件授權。已保存實際 wheel 內附帶 notices；未宣稱完成將所有動態原生元件封裝到 Electron 的散布／可替換性驗收。
