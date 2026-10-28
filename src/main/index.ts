import type { MidiExportOptions } from "../shared/midi";
/**
 * Electron main process — 視窗管理 + IPC 對外接口
 */

import { app, BrowserWindow, dialog, ipcMain, net, protocol, session, shell } from "electron";
import { existsSync, mkdirSync, readFileSync, realpathSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { clearCache, listRemote, resolveRemote } from "./corpus-fetch";
import {
  analyzeScore,
  applyEditOps,
  applySuggestion,
  arrangeScore,
  refineArrangement,
  closeSession,
  analyzeHarmony,
  detectPhrases,
  editEvent,
  enrichRange,
  computeDifficulty,
  computeQuality,
  auditPlayability,
  tessitura,
  timelineLanes,
  setTitle,
  applyBowing,
  applyFiguration,
  exportTargetMidi,
  levelRange,
  listNavigation,
  getMeasureFingering,
  getChordFingering,
  exportTargetMusicXML,
  targetPartMusicXML,
  historyStatus,
  listMeasureEvents,
  listSourceParts,
  loadProject,
  parseScore,
  previewSuggestion,
  reassignPart,
  redoEdit,
  getContinuoStatus,
  saveProject,
  simplifyRange,
  setActiveSession,
  suggestTransposition,
  tagFunctions,
  toMidi,
  scoreClock,
  toMusicXML,
  toSourceMidi,
  transcribe,
  undoEdit,
  validateScore,
  omrStatus,
  omrWorkflow,
  omrReview,
  homrStatus,
  homrImageToMusicXML,
  pdfToMusicXML,
  amtStatus,
  audioToMusicXML,
  setMeasureArticulation,
  listStylePresets,
  scoreInfo,
  listAvailableInstruments,
  arrangeCustom,
  type CustomPlayerInput,
  type MelodyRoutingEntry,
} from "./python-bridge";
import {
  callLLMEditPlan,
  callLLMIssueExplain,
  callLLMSuggestion,
  getLLMConfigForUI,
  getLLMInfo,
  isLLMAvailable,
  type LLMSettings,
  saveLLMSettings,
} from "./llm";

const isDev = !app.isPackaged;
// Explicit local acceptance mode: never shares the installed application's data.
const isolatedAcceptance = process.env.SCORE_ARRANGER_ACCEPTANCE === "1";
const isolatedRehearsal = process.env.SCORE_ARRANGER_REHEARSAL === "1" && !isolatedAcceptance;
const isolatedLocal = isolatedAcceptance || isolatedRehearsal;
const acceptanceTitle = isolatedAcceptance
  ? "Score Arranger — QA 驗收（強制靜音）"
  : "Score Arranger — 正常伴奏版（獨立資料／可出聲）";
if (isolatedAcceptance) {
  app.setPath("userData", join(app.getPath("appData"), "Score Arranger Acceptance"));
  app.commandLine.appendSwitch("mute-audio");
} else if (isolatedRehearsal) {
  app.setPath("userData", join(app.getPath("appData"), "Score Arranger Rehearsal"));
}

// ── 隨 app 散布的核心取樣 (sa-samples:// scheme) ──
// 為何自訂 scheme 而非 file://: Chromium 的 fetch() 不支援 file: scheme,
// Tone.js 載 buffer 走 fetch → 必須用註冊過 supportFetchAPI 的特權 scheme。
// 取樣目錄: packaged → Resources/samples; dev → repo build/samples
// (跑過 scripts/fetch-bundled-samples.mjs 才存在; 不存在就回 null → CDN fallback)。
const SAMPLES_DIR = app.isPackaged
  ? join(process.resourcesPath, "samples")
  : join(app.getAppPath(), "build", "samples");

// 必須在 app ready 前註冊; corsEnabled 讓 dev (http://localhost) 也能 fetch
protocol.registerSchemesAsPrivileged([
  {
    scheme: "sa-samples",
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);

function registerSamplesProtocol(): void {
  protocol.handle("sa-samples", (req) => {
    // URL 形如 sa-samples://local/piano/A0.mp3 → 相對路徑 piano/A0.mp3
    const rel = decodeURIComponent(new URL(req.url).pathname).replace(/^\/+/, "");
    const abs = resolve(SAMPLES_DIR, rel);
    // 路徑穿越防護: 解析後必須仍在取樣目錄內
    if (!abs.startsWith(resolve(SAMPLES_DIR) + "/")) {
      return new Response("forbidden", { status: 403 });
    }
    return net.fetch(pathToFileURL(abs).toString(), {
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
}

async function createWindow(): Promise<BrowserWindow> {
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: isolatedLocal ? acceptanceTitle : "Score Arranger",
    webPreferences: {
      // 編譯後 preload.js 與 index.js 在同一目錄 (dist/main/main/)
      preload: resolve(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      // Defense-in-depth: 即使 renderer 被攻破, sandbox 也擋掉非 IPC 的 Node
      // API. preload 已全走 contextBridge, 開 sandbox 不需改 code.
      sandbox: true,
    },
  });

  if (isolatedLocal) {
    win.webContents.setAudioMuted(isolatedAcceptance);
    win.on("page-title-updated", (event) => {
      event.preventDefault();
      win.setTitle(acceptanceTitle);
    });
    win.webContents.on("did-finish-load", () => win.setTitle(acceptanceTitle));
  }

  if (isolatedRehearsal) {
    // Local signal-chain diagnostics only; no audio samples or user data.
    win.webContents.on("audio-state-changed", (event) => {
      console.info("[rehearsal-audio]", JSON.stringify({
        audible: event.audible,
        muted: win.webContents.isAudioMuted(),
      }));
    });
  }

  // 安全: window.open / target=_blank → 一律阻止繼承 webPreferences, 改用
  // shell.openExternal 把連結交給系統瀏覽器 (跳脫 app sandbox).
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: "deny" };
  });

  // 安全: 拒絕 in-app 導航到非預期 URL (dev 是 vite, 打包後是 file://).
  // 沒有這層防護, 惡意樂譜內嵌 link 點到可在 app 視窗內導去 phishing.
  win.webContents.on("will-navigate", (e, url) => {
    const allowed = isDev
      ? url.startsWith("http://localhost:5173")
      : url.startsWith("file://");
    if (!allowed) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });

  if (isDev) {
    await win.loadURL("http://localhost:5173");
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    // 打包後: __dirname = <asar>/dist/main/main → renderer 在 dist/renderer
    await win.loadFile(resolve(__dirname, "../../renderer/index.html"));
  }

  // Production mode 也允許 cmd+option+i 開 DevTools — 沒有它使用者回報 bug
  // 時沒辦法看 console error. 不會影響 sandbox / IPC 安全層 (DevTools 只能
  // 看到 contextBridge 暴露的 window.scoreArranger, 看不到 main process).
  win.webContents.on("before-input-event", (_e, input) => {
    if (input.type === "keyDown" && input.key === "i"
        && input.alt && (input.meta || input.control)) {
      win.webContents.toggleDevTools();
    }
  });

  return win;
}

// ============================================================================
// IPC handlers — 暴露給 renderer
// ============================================================================

/**
 * 安全: dialog 通過 → 把核可的寫入路徑記下, 之後寫檔 handler 必須驗證
 * 路徑已被 dialog 核可. 沒這層守護, renderer 被 XSS / LLM-prompt-injection
 * 攻破時可以直接呼 engine:saveProject("/Users/X/.ssh/authorized_keys", ...)
 * 把任意檔案覆寫.
 *
 * 設計: session 內任何被 dialog 核可的路徑都加進 Set; 不過期 (使用者明確
 * 同意過, 沒理由要他再同意一次). app 關掉就清空.
 */
const approvedWritePaths = new Set<string>();

function rememberApprovedPath(path: string | null | undefined): string | null {
  if (!path) return null;
  approvedWritePaths.add(path);
  return path;
}

function requireApprovedPath(path: string): void {
  if (!approvedWritePaths.has(path)) {
    throw new Error(
      "Refused write to non-dialog-approved path. "
      + "Renderer must obtain path via dialog:saveProject / dialog:exportFile first.",
    );
  }
}

function registerIpcHandlers(): void {
  // 隨 app 散布的核心取樣根 URL — 目錄不存在 (dev 未跑 fetch 腳本) 回 null,
  // renderer 自動退回 CDN。
  ipcMain.handle("samples:localRoot", () =>
    existsSync(join(SAMPLES_DIR, "piano")) ? "sa-samples://local/" : null,
  );
  ipcMain.handle("dialog:openScore", async () => {
    // 第一個 filter 是 macOS 對話框的預設選項 — 必須涵蓋所有支援格式,
    // 否則 PDF / MIDI / ABC / krn 會被 grey-out 而無法選取。
    const audioExt = ["wav", "mp3", "m4a", "flac", "ogg", "aac"];
    const result = await dialog.showOpenDialog({
      title: "選擇樂譜檔案",
      properties: ["openFile"],
      filters: [
        {
          name: "所有支援的格式",
          extensions: [
            "musicxml", "xml", "mxl", "mid", "midi", "abc", "krn",
            "pdf", ...audioExt,
          ],
        },
        { name: "MusicXML", extensions: ["musicxml", "xml", "mxl"] },
        { name: "MIDI", extensions: ["mid", "midi"] },
        { name: "ABC Notation", extensions: ["abc"] },
        { name: "Humdrum (**kern)", extensions: ["krn"] },
        { name: "PDF (需安裝 Audiveris)", extensions: ["pdf"] },
        { name: "音訊 (需安裝 basic-pitch)", extensions: audioExt },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle("dialog:saveProject", async () => {
    const result = await dialog.showSaveDialog({
      title: "儲存專案",
      defaultPath: "untitled.sarr",
      filters: [
        { name: "Score Arranger Project", extensions: ["sarr"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (result.canceled || !result.filePath) return null;
    return rememberApprovedPath(result.filePath);
  });

  ipcMain.handle("dialog:openProject", async () => {
    const result = await dialog.showOpenDialog({
      title: "開啟專案",
      properties: ["openFile"],
      filters: [
        { name: "Score Arranger Project", extensions: ["sarr"] },
        { name: "All Files", extensions: ["*"] },
      ],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    return result.filePaths[0];
  });

  ipcMain.handle(
    "dialog:exportFile",
    async (_evt, kind: "musicxml" | "midi") => {
      const filters = kind === "midi"
        ? [{ name: "MIDI", extensions: ["mid"] }]
        : [{ name: "MusicXML", extensions: ["musicxml", "xml"] }];
      const defaultPath =
        kind === "midi" ? "arrangement.mid" : "arrangement.musicxml";
      const result = await dialog.showSaveDialog({
        title: kind === "midi" ? "匯出 MIDI" : "匯出 MusicXML",
        defaultPath,
        filters,
      });
      if (result.canceled || !result.filePath) return null;
      return rememberApprovedPath(result.filePath);
    },
  );

  ipcMain.handle("engine:parse", async (_evt, path: string) =>
    safeCall(() => parseScore(path)));
  ipcMain.handle("engine:validate", async (_evt, path: string) =>
    safeCall(() => validateScore(path)));
  ipcMain.handle("engine:phrases", async (_evt, path: string) =>
    safeCall(() => detectPhrases(path)));
  ipcMain.handle("engine:analyzeHarmony", async (_evt, path: string) =>
    safeCall(() => analyzeHarmony(path)));
  ipcMain.handle("engine:tagFunctions", async (_evt, path: string) =>
    safeCall(() => tagFunctions(path)));
  ipcMain.handle("engine:analyze", async (_evt, path: string) =>
    safeCall(() => analyzeScore(path)));
  ipcMain.handle("engine:arrange", async (
    _evt,
    path: string,
    target: string,
    repair: boolean,
    skillLevel?: "amateur" | "intermediate" | "professional",
    stylePreset?: string,
    strategyOrder?: string[],
  ) => safeCall(() =>
    arrangeScore(
      path, target, repair, skillLevel, stylePreset, strategyOrder,
    )));
  ipcMain.handle("engine:refine", async (
    _evt,
    skillLevel?: "amateur" | "intermediate" | "professional",
    strategyOrder?: string[],
  ) => safeCall(() => refineArrangement(skillLevel, strategyOrder)));
  ipcMain.handle("engine:listStylePresets", async () =>
    safeCall(() => listStylePresets()));
  ipcMain.handle("engine:listAvailableInstruments", async () =>
    safeCall(() => listAvailableInstruments()));
  ipcMain.handle("engine:arrangeCustom", async (
    _evt,
    path: string,
    players: CustomPlayerInput[],
    repair: boolean,
    skillLevel?: "amateur" | "intermediate" | "professional",
    stylePreset?: string,
    melodyRouting?: MelodyRoutingEntry[],
  ) => safeCall(() =>
    arrangeCustom(
      path, players, repair, skillLevel, stylePreset, melodyRouting,
    )));
  ipcMain.handle(
    "engine:toMusicXML",
    async (
      _evt, path: string, maxMeasures?: number, startMeasure?: number,
    ) => safeCall(() => toMusicXML(path, maxMeasures, startMeasure)),
  );
  ipcMain.handle("engine:scoreInfo", async (_evt, path: string) =>
    safeCall(() => scoreInfo(path)));
  ipcMain.handle("engine:omrStatus", async () =>
    safeCall(() => omrStatus()));
  ipcMain.handle("engine:omrWorkflow", async (_evt, operation: string, args: Record<string, unknown>) =>
    safeCall(() => omrWorkflow(operation, args)));
  ipcMain.handle("engine:omrOpenEditor", async (_evt, args: Record<string, unknown>) =>
    safeCall(async () => {
      const result = await omrWorkflow("editable", args) as { path: string };
      const error = await shell.openPath(result.path);
      if (error) throw new Error(error);
      return result;
    }));
  ipcMain.handle("engine:omrReview", async (_evt, path: string) =>
    safeCall(() => omrReview(path)));
  ipcMain.handle("engine:homrStatus", async () =>
    safeCall(() => homrStatus()));
  ipcMain.handle("engine:homrImageToMusicXML", async (_evt, path: string) =>
    safeCall(() => homrImageToMusicXML(path)));
  // homr 流程用: 讀 PDF bytes (給 renderer 的 pdf.js rasterize) + 把 rasterize
  // 出來的 PNG 寫到 tmpdir (homr 吃檔案路徑)。皆做 tmpdir realpath 防劫持。
  ipcMain.handle("omr:readPdfBase64", async (_evt, path: string) =>
    safeCall(async () => {
      const p = realpathSync(path);
      if (!p.toLowerCase().endsWith(".pdf")) {
        throw new Error("僅允許讀取 .pdf");
      }
      return readFileSync(p).toString("base64");
    }));
  ipcMain.handle("omr:writeTempImage", async (_evt, base64: string) =>
    safeCall(async () => {
      const dir = join(tmpdir(), "score-arranger");
      mkdirSync(dir, { recursive: true });
      const realDir = realpathSync(dir);
      if (!realDir.startsWith(realpathSync(tmpdir()))) {
        throw new Error("Refused: tmpdir 解析到預期之外");
      }
      const filePath = join(realDir, `omr-page-${Date.now()}.png`);
      writeFileSync(filePath, Buffer.from(base64, "base64"));
      return filePath;
    }));
  ipcMain.handle("engine:pdfToMusicXML", async (_evt, path: string) =>
    safeCall(() => pdfToMusicXML(path)));
  ipcMain.handle("engine:amtStatus", async (_evt, engine?: string) =>
    safeCall(() => amtStatus(engine)));
  ipcMain.handle("engine:audioToMusicXML", async (_evt, path: string, engine?: string) =>
    safeCall(() => audioToMusicXML(path, engine)));
  ipcMain.handle(
    "engine:setMeasureArticulation",
    async (
      _evt,
      partId: string,
      measure: number,
      voiceId: number,
      articulation: string,
      mode: "set" | "add" | "clear",
    ) => safeCall(() =>
      setMeasureArticulation(partId, measure, voiceId, articulation, mode)),
  );
  // 注意: 此 handler 必須「同步」設定 activeSessionId — 不可有任何 await。
  // python-bridge 已在檔案頂端靜態 import; 改用動態 `await import()` 會讓
  // handler 在設定 session 前先 yield 一個 microtask, 期間後續的 arrange /
  // to_midi handler 會搶先以「舊」session_id 送進引擎 → 播放到上一首的 MIDI。
  ipcMain.handle("engine:setActiveSession", (_evt, id: string | null) => {
    setActiveSession(id);
    return { ok: true };
  });
  ipcMain.handle("engine:closeSession", async (_evt, id: string) =>
    safeCall(() => closeSession(id)));
  ipcMain.handle(
    "engine:applySuggestion",
    async (
      _evt,
      partId: string,
      measure: number,
      voiceId: number,
      eventIndex: number,
      suggestionCode: string,
    ) =>
      safeCall(() =>
        applySuggestion(
          partId,
          measure,
          voiceId,
          eventIndex,
          suggestionCode,
        )
      ),
  );
  ipcMain.handle(
    "engine:previewSuggestion",
    async (
      _evt,
      partId: string,
      measure: number,
      voiceId: number,
      eventIndex: number,
      suggestionCode: string,
    ) =>
      safeCall(() =>
        previewSuggestion(
          partId,
          measure,
          voiceId,
          eventIndex,
          suggestionCode,
        )
      ),
  );
  ipcMain.handle(
    "engine:reassign",
    async (_evt, sourcePartId: string, targetPlayerId: string, targetStaff: string) =>
      safeCall(() => reassignPart(sourcePartId, targetPlayerId, targetStaff)),
  );
  ipcMain.handle(
    "engine:listMeasureEvents",
    async (_evt, measure: number, partId?: string) =>
      safeCall(() => listMeasureEvents(measure, partId)),
  );
  ipcMain.handle(
    "engine:editEvent",
    async (
      _evt,
      partId: string,
      measure: number,
      voiceId: number,
      eventIndex: number,
      action: string,
      extra: Record<string, unknown>,
    ) =>
      safeCall(() =>
        editEvent(partId, measure, voiceId, eventIndex, action, extra)
      ),
  );
  ipcMain.handle(
    "engine:applyEditOps",
    async (_evt, ops: Record<string, unknown>[]) =>
      safeCall(() => applyEditOps(ops)),
  );
  // 0.1.47 B1: enrich / simplify / level first-class
  ipcMain.handle(
    "engine:enrich",
    async (
      _evt, partId: string, mStart: number, mEnd: number,
      density: "light" | "medium" | "full",
      texture: "block" | "arpeggio" | "strum" | "octave",
    ) =>
      safeCall(() =>
        enrichRange(partId, mStart, mEnd, density, texture)
      ),
  );
  ipcMain.handle(
    "engine:simplify",
    async (
      _evt, partId: string, mStart: number, mEnd: number,
      level: "light" | "medium" | "full",
    ) => safeCall(() => simplifyRange(partId, mStart, mEnd, level)),
  );
  ipcMain.handle(
    "engine:level",
    async (
      _evt, partId: string, mStart: number, mEnd: number,
      targetDifficulty: number,
    ) =>
      safeCall(() => levelRange(partId, mStart, mEnd, targetDifficulty)),
  );
  // 0.1.48 B3: 巴洛克 continuo 狀態
  ipcMain.handle(
    "engine:getContinuoStatus",
    async () => safeCall(() => getContinuoStatus()),
  );

  // 在系統預設 App 開啟 MusicXML (e.g. MuseScore / Dorico)
  // 開啟後啟動 fs.watchFile 監看, 使用者存檔 → 自動推送新內容回 renderer
  ipcMain.handle(
    "shell:openInExternalEditor",
    async (evt, musicxml: string, baseName: string = "arrangement") => {
      try {
        const dir = join(tmpdir(), "score-arranger");
        mkdirSync(dir, { recursive: true });
        // 安全: realpath 確認 tmpdir 沒被符號連結劫持 (罕見但 macOS 多用戶
        // shared tmp 攻擊存在). 落點必須仍在 tmpdir 樹下.
        const realDir = realpathSync(dir);
        const expectedRoot = realpathSync(tmpdir());
        if (!realDir.startsWith(expectedRoot)) {
          throw new Error(
            `Refused: tmpdir resolves outside expected root (${realDir})`,
          );
        }
        const safeName = baseName.replace(/[^\w.-]/g, "_");
        const filePath = join(
          realDir,
          `${safeName}-${Date.now()}.musicxml`,
        );
        writeFileSync(filePath, musicxml, "utf-8");
        const err = await shell.openPath(filePath);
        if (err) {
          return { ok: false, error: err };
        }

        // 監看檔案變化 (poll 每 1.5s, MuseScore/Dorico 存檔後會觸發)
        const sender = evt.sender;
        watchFile(filePath, { interval: 1500 }, (curr, prev) => {
          if (curr.mtimeMs <= prev.mtimeMs) return;
          try {
            const updated = readFileSync(filePath, "utf-8");
            sender.send("shell:externalEditorChanged", {
              path: filePath,
              musicxml: updated,
            });
          } catch {
            /* 讀檔失敗忽略, 下次 mtime 變動再試 */
          }
        });
        // 視窗關閉時清掉 watcher
        const win = BrowserWindow.fromWebContents(sender);
        win?.on("closed", () => unwatchFile(filePath));

        return { ok: true, data: { path: filePath } };
      } catch (e) {
        return {
          ok: false,
          error: e instanceof Error ? e.message : String(e),
        };
      }
    },
  );
  ipcMain.handle("engine:undo", async () => safeCall(() => undoEdit()));
  ipcMain.handle("engine:redo", async () => safeCall(() => redoEdit()));
  ipcMain.handle("engine:historyStatus", async () =>
    safeCall(() => historyStatus()));
  ipcMain.handle("engine:toMidi", async () => safeCall(() => toMidi()));
  ipcMain.handle("engine:scoreClock", async (_evt, path?: string) =>
    safeCall(() => scoreClock(path)));
  // B1 線上曲庫層 — 主程序下載/快取, 引擎不碰網路
  ipcMain.handle("corpus:listRemote", async (_evt, force?: boolean) =>
    safeCall(() => listRemote(!!force)));
  ipcMain.handle("corpus:resolve", async (_evt, corpusPath: string) =>
    safeCall(() => resolveRemote(corpusPath)));
  ipcMain.handle("corpus:clearCache", async () =>
    safeCall(async () => clearCache()));
  ipcMain.handle(
    "engine:toSourceMidi",
    async (_evt, path?: string) => safeCall(() => toSourceMidi(path)),
  );
  ipcMain.handle(
    "engine:saveProject",
    async (
      _evt,
      path: string,
      sourcePath: string,
      practice?: Record<string, unknown>,
      rehearsalNotes?: unknown[],
      variants?: unknown[],
    ) => {
      requireApprovedPath(path);
      return safeCall(() =>
        saveProject(path, sourcePath, practice, rehearsalNotes, variants),
      );
    },
  );
  ipcMain.handle("engine:loadProject", async (_evt, path: string) =>
    safeCall(() => loadProject(path)));
  ipcMain.handle(
    "engine:exportTargetMusicXML",
    async (_evt, path: string) => {
      requireApprovedPath(path);
      return safeCall(() => exportTargetMusicXML(path));
    },
  );
  ipcMain.handle(
    "engine:exportTargetMidi",
    async (_evt, path: string, options?: MidiExportOptions) => {
      requireApprovedPath(path);
      return safeCall(() => exportTargetMidi(path, options));
    },
  );
  ipcMain.handle(
    "engine:targetPartMusicXML",
    async (_evt, playerId: string) =>
      safeCall(() => targetPartMusicXML(playerId)),
  );
  ipcMain.handle(
    "engine:computeDifficulty",
    async () => safeCall(() => computeDifficulty()),
  );
  ipcMain.handle(
    "engine:computeQuality",
    async () => safeCall(() => computeQuality()),
  );
  ipcMain.handle(
    "engine:auditPlayability",
    async () => safeCall(() => auditPlayability()),
  );
  ipcMain.handle("engine:tessitura", async () => safeCall(() => tessitura()));
  ipcMain.handle("engine:timelineLanes", async () =>
    safeCall(() => timelineLanes()),
  );
  ipcMain.handle("engine:setTitle", async (_evt, title: string) =>
    safeCall(() => setTitle(title)),
  );
  ipcMain.handle(
    "engine:applyBowing",
    async () => safeCall(() => applyBowing()),
  );
  ipcMain.handle(
    "engine:applyFiguration",
    async () => safeCall(() => applyFiguration()),
  );
  ipcMain.handle(
    "engine:listNavigation",
    async () => safeCall(() => listNavigation()),
  );
  ipcMain.handle(
    "engine:getMeasureFingering",
    async (_evt, measure: number) =>
      safeCall(() => getMeasureFingering(measure)),
  );
  ipcMain.handle(
    "engine:getChordFingering",
    async (_evt, instrument: string, pitches: number[]) =>
      safeCall(() => getChordFingering(instrument, pitches)),
  );
  ipcMain.handle(
    "engine:listSourceParts",
    async (_evt, path: string) => safeCall(() => listSourceParts(path)),
  );
  ipcMain.handle(
    "engine:suggestTransposition",
    async (_evt, source: string, target: string) =>
      safeCall(() => suggestTransposition(source, target)),
  );
  ipcMain.handle(
    "engine:transcribe",
    async (_evt, path: string, mapping: Record<string, unknown>) =>
      safeCall(() => transcribe(path, mapping)),
  );

  // LLM 建議 (Provider-agnostic — anthropic / openai_compat / ollama)
  ipcMain.handle("llm:isAvailable", async () => isLLMAvailable());
  ipcMain.handle("llm:info", async () => getLLMInfo());
  ipcMain.handle(
    "llm:suggest",
    async (_evt, ctx) => safeCall(() => callLLMSuggestion(ctx)),
  );
  // LLM 設定 — 讀 / 寫 provider/baseUrl/model (API key 不落地, 走環境變數)
  ipcMain.handle("llm:getConfig", async () => getLLMConfigForUI());
  ipcMain.handle(
    "llm:setConfig",
    async (_evt, partial: LLMSettings) => {
      saveLLMSettings(partial);
      return getLLMConfigForUI();
    },
  );
  // 自然語言改譜 — LLM 產生可套用的結構化操作
  ipcMain.handle(
    "llm:editPlan",
    async (_evt, ctx) => safeCall(() => callLLMEditPlan(ctx)),
  );
  // 可演奏性問題 LLM 解讀 — 解釋問題 + 推薦既有建議
  ipcMain.handle(
    "llm:explainIssue",
    async (_evt, ctx) => safeCall(() => callLLMIssueExplain(ctx)),
  );
}

async function safeCall<T>(
  fn: () => Promise<T>,
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const data = await fn();
    return { ok: true, data };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    return { ok: false, error: message };
  }
}

// ============================================================================
// App lifecycle
// ============================================================================

app.whenReady().then(async () => {
  // 0.1.35: Performance-Following 需要麥克風 — 准許 renderer 的
  // navigator.mediaDevices.getUserMedia({audio:true}) 通過 Electron 的
  // permission gate. macOS 系統的麥克風授權 (NSMicrophoneUsageDescription
  // 提示框) 仍會出現, 由作業系統把關.
  session.defaultSession.setPermissionRequestHandler(
    (_wc, permission, callback) => {
      // 只准 media (mic + camera, 我們其實只用 mic). 其他一律拒.
      callback(!isolatedLocal && permission === "media");
    },
  );
  if (isolatedLocal) {
    session.defaultSession.setPermissionCheckHandler(() => false);
  }
  registerSamplesProtocol();
  registerIpcHandlers();
  const win = await createWindow();
  setupAutoUpdater(win);

  app.on("activate", async () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      await createWindow();
    }
  });
});

/**
 * 0.1.36 auto-update — 啟動後 5 秒去 GitHub Releases 看 latest-mac.yml,
 * 有新版自動背景下載. 下載完成 IPC 通知 renderer 顯示「v0.1.x 可用」banner.
 * 純 GET 一份 yaml + 一個 zip — 沒送任何使用者資料, 不算 telemetry.
 *
 * dev mode (npm run dev) 跳過 — 沒打包不會有正確 channel.
 */
function setupAutoUpdater(win: BrowserWindow): void {
  if (isDev || isolatedLocal) return;
  // 延後 import 避免 dev mode 也載入 (electron-updater 會抓 app.isPackaged)
  let autoUpdater: any;
  try {
    autoUpdater = require("electron-updater").autoUpdater;
  } catch {
    return;
  }
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on("update-available", (info: { version: string }) => {
    win.webContents.send("update:available", { version: info.version });
  });
  autoUpdater.on("update-downloaded", (info: { version: string }) => {
    win.webContents.send("update:downloaded", { version: info.version });
  });
  autoUpdater.on("error", (err: Error) => {
    // 不要打擾 user — 網路問題 / GitHub 503 都是預期可能, 安靜失敗
    console.warn("[auto-update] error:", err.message);
  });
  // IPC: renderer 點「重啟安裝」
  ipcMain.handle("update:install", () => {
    autoUpdater.quitAndInstall();
  });
  // 啟動 5 秒後查更新 (避免影響 cold start)
  setTimeout(() => {
    autoUpdater.checkForUpdates().catch(() => {});
  }, 5000);
}

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});
