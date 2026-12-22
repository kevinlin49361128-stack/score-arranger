# Score Arranger — CLAUDE.md

## 專案概述

Score Arranger 是一款桌面應用程式，目的是協助音樂人將管弦樂總譜智慧改編為較小編制（如弦樂四重奏、小提琴+鋼琴、鋼琴獨奏等）。核心定位是「智慧輔助改編工具」——人機協作，非全自動替代。

## 技術棧

- **前端**: Electron + React + TypeScript
- **譜面渲染**: OpenSheetMusicDisplay (OSMD) — 基於 MusicXML 的開源渲染引擎
- **核心引擎**: Python (music21 生態系做初始解析，自訂輕量 IR 做後續運算)
- **前後端通訊**: 本地 HTTP API 或 Electron IPC → Python child process
- **播放引擎**: Tone.js 或 SoundFont
- **交換格式**: MusicXML 為主要格式，MIDI 為次要格式
- **效能備案**: 核心演算法如有效能瓶頸，改用 Rust + WASM/FFI

## 架構核心模組

1. **Score Parser** — MusicXML/MIDI → Internal Representation (IR)
2. **Analysis Engine** — 主旋律偵測、和聲分析、聲部功能標記
3. **Arrangement Engine** — 帶約束的聲部分配 + 定向修復迴圈
4. **Instrument Knowledge Base** — 樂器音域、多音能力、技術約束資料庫
5. **Playability Validator** — 靜態規則驗證 + 動態序列模擬
6. **UI Layer** — 雙面板 (原始總譜 / 目標譜) + 問題面板 + 播放

## 關鍵設計約束

- 主旋律在同一樂句內必須維持在同一聲部，僅允許在樂句邊界換聲部
- 小提琴和弦最多四音且必須在相鄰弦上，弓法約束不可違反
- 修復迴圈採用定向修復 (Directed Repair)，非隨機蒙地卡羅
- 每次修復必須嚴格減少全局問題數，否則回滾
- 最大迭代次數 10 次，超過交由使用者手動處理
- 修復策略優先序: 移八度 > 省略次要音 > 重分配聲部 > 改寫演奏法 > 整段重分配

## 現況 (v0.1.120, 2026-12)

Phase 0–2 已超額完成, 目前處於「品質鞏固 + 入口(OMR)與音色打磨」階段。已落地:
多編制 (弦樂四重奏/小提琴+鋼琴/鋼琴/大鍵琴/木管·銅管五重奏/吉他·魯特·豎琴等)、
難度控制與多人格、巴洛克處理、弓法/呼吸記號/銅管耐力、修復迴圈、互動式 UI + undo/redo、
播放與音色 (VSCO 取樣 bundle 進 app, 表現力 NotePerformer-lite)、練習收音與串流跟譜、
OMR 多引擎工作區 (Audiveris 5.11 預設 + homr/SMT 可選)、AMT (Basic Pitch/Transkun)、
原譜/改編譜 MIDI 匯出、MCP server、LLM 改譜 (回應一律經本機 schema 驗證)。

進行中 / 待決: OMR 人工核對評估集 (`docs/technology-20261022/omr-benchmark.template.json`
的 20 頁槽位尚無 ground truth)、`phrase_solver.py` (CP-SAT 實驗, 未接入修復迴圈)、
Verovio timemap 尚未接 OSMD 游標、複雜結尾/跳躍尚未進目標 IR。
2026-10-23 (Codex): OMR 疑似拆分聲部警告、跟譜恢復/弱起/單純反覆政策、長音候選穩定性已落地;
Matchmaker 為 shadow follower 候選 (未接發聲), 小提琴+中提琴自動伴奏僅有架構設計。
10/23–10/28: 自動伴奏已有固定譜架、段落/速度/A4 設定與暫停恢復; 實驗跟奏預設關閉,
實體麥克風與有聲閉環未驗收 (`docs/final-20261028/README.md`)。音色工作區有四弦測量與比較。
文件索引見 `docs/README.md`。
延後清單見 memory `project_score_arranger_deferred`; 方向決策見 `docs/decision-*.html`。

## 驗證與回歸

- 前端: `npm run typecheck && npm run lint && npm test && npm run build`
- 型別 (CI 閘門, 基準 0): `bash engine/scripts/check_mypy_baseline.sh`
- CI 用 Ubuntu + Python 3.12 + Node 22 (npm 10); 本機是 3.14 / npm 11, 本機全綠不代表 CI 綠。
  改過依賴後用 `npx npm@10 ci --dry-run` 確認 lock 同步; `mcp` 鎖在 <2 (2.x API 不相容)。
- `docs/` 帶日期資料夾只有 `.md` 進版控 (公開 repo); 證據檔留本機, 文件內用純文字路徑引用。
- 引擎: `cd engine && .venv/bin/python -m pytest` (完整約 4 分鐘; 日常可加 `-m "not slow"`)
- 改編品質基準: `engine/tests/test_arrangement_baseline.py` 對 7 曲 × 3 編制比對
  `tests/data/arrangement_baseline.json`; 有意調整演算法後確認品質未退再
  `engine/.venv/bin/python engine/scripts/arrangement_baseline.py --update`
- OMR 合成評估 (乾淨印刷上限, 非人工核對集): `engine/.venv/bin/python engine/scripts/omr_synth_eval.py`
- 跟譜/真實素材: `scripts/real-classical-qa/`、`scripts/real-classical-fixes/` (錄音在 `test-data/`, 不進版控)
- 發版 (codesign/notarize) 需關閉 Bash sandbox, 見 `release-mac.sh`

## 程式碼慣例

- Python: 使用 dataclass 定義資料模型，型別標注必須完整
- TypeScript: strict mode，React 使用 functional components + hooks
- 所有音樂術語變數名用英文 (e.g. `melody`, `bass_line`, `harmony_fill`)
- 使用者面向的文字一律使用繁體中文
- 完整設計規格書位於 `docs/architecture.md`
- Toolbar 的業務邏輯放 `src/renderer/hooks/` (useScoreImport/useArrangeActions/useProjectFile/useScoreHistory); 樂器組生命週期在 `audio/useInstrumentEngine.ts`; 元件檔避免再長出新的巨型 handler
