/**
 * App — Score Arranger 頂層元件
 *
 * 結構:
 * ┌──────────────────────────────────┐
 * │ Toolbar (匯入/分析/改編/暗色切換) │
 * ├──────────────────────────────────┤
 * │ ModeBar (Setup/Analyze/...)      │
 * ├─────────────────┬────────────────┤
 * │ SourcePanel    │ TargetPanel    │
 * ├─────────────────┴────────────────┤
 * │ Issue Panel / Mode footer        │
 * └──────────────────────────────────┘
 *
 * 0.1.28 拆分 (C1): 原 753 行的 App.tsx 拆出四個獨立元件:
 *   - PanelResizer        — 拖曳分隔列
 *   - SourcePanel         — 原始樂譜面板 + 大譜切片翻頁
 *   - TargetPanel         — 改編樂譜面板
 *   - usePersistentSize   — localStorage 持久 size hook
 * App.tsx 現在只負責: 全局 layout / mode-based 路由 / 跨面板互動
 * (onMeasureClick → MeasureEditor, onNoteDrag → transpose IPC).
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { Workbench, useWorkbench } from "./workbench/Workbench";
import { ContextInspector } from "./workbench/ContextInspector";
import "./types.d";
import { AnalyzePanel } from "./components/AnalyzePanel";
import { ExportPanel } from "./components/ExportPanel";
import { MetronomePanel } from "./components/MetronomePanel";
import { usePracticeSessionPersistence } from "./hooks/usePracticeSessionPersistence";
import { LoadingOverlay } from "./components/LoadingOverlay";
import { MeasureEditor } from "./components/MeasureEditor";
import { ModeBar } from "./components/ModeBar";
import { OnboardingWizard } from "./components/OnboardingWizard";
import { PanelResizer } from "./components/PanelResizer";
import { PlaybackScoreStrip, useStripVisible } from "./components/PlaybackScoreStrip";
import { SetupHint } from "./components/SetupHint";
import { SourcePanel } from "./components/SourcePanel";
import { CommandPalette } from "./components/CommandPalette";
import { StatusBar } from "./components/StatusBar";
import { TargetPanel } from "./components/TargetPanel";
import { Toolbar } from "./components/Toolbar";
import { UpdateBanner } from "./components/UpdateBanner";
import { TranscribePanel } from "./components/TranscribePanel";
import { usePersistentSize } from "./hooks/usePersistentSize";
import { useSessionStore } from "./stores/sessionStore";
import { t as tr, useLocale } from "./utils/i18n";
import { diffMeasures } from "./utils/measureDiff";

export default function App() { return <Workbench><ScoreWorkspace /></Workbench>; }

function ScoreWorkspace() {
  const { view, setView, syncScroll, setSyncScroll, playbackSide } = useWorkbench();
  const [stripVisible, setStripVisible] = useStripVisible();
  useLocale();
  usePracticeSessionPersistence(); // 0.1.66 C3: 每曲保存/恢復練習設定
  const [compactWorkspace, setCompactWorkspace] = useState(
    () => window.matchMedia("(max-width: 1100px)").matches,
  );
  useEffect(() => {
    const media = window.matchMedia("(max-width: 1100px)");
    const update = () => setCompactWorkspace(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const {
    error,
    sourcePath,
    targetMusicXML,
    mode,
    panelLayout,
    showHeatmap,
  } = useSessionStore();

  // 載入 per-measure difficulty (僅在 showHeatmap 開啟時)
  const [difficultyData, setDifficultyData] = useState<
    Record<string, DifficultyEntry>
  >({});
  useEffect(() => {
    if (!showHeatmap || !targetMusicXML) {
      setDifficultyData({});
      return;
    }
    const t = window.setTimeout(async () => {
      try {
        const res = await window.scoreArranger.engine.computeDifficulty();
        if (res.ok && res.data) setDifficultyData(res.data);
      } catch {
        /* ignore */
      }
    }, 250);
    return () => window.clearTimeout(t);
  }, [showHeatmap, targetMusicXML]);

  // B5: 全域拖放匯入 — 拖樂譜檔到視窗任一處即可匯入 (走 Toolbar 統一 router)
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const onOver = (e: DragEvent) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
      setDragging(true);
    };
    const onLeave = (e: DragEvent) => {
      if (!e.relatedTarget) setDragging(false); // 離開視窗才收掉提示
    };
    const onDrop = (e: DragEvent) => {
      e.preventDefault();
      setDragging(false);
      const file = e.dataTransfer?.files?.[0];
      if (!file) return;
      try {
        const path = window.scoreArranger.getDroppedPath(file);
        if (path) {
          window.dispatchEvent(
            new CustomEvent("sa:import-path", { detail: { path } }),
          );
        }
      } catch {
        /* 取不到路徑 → 忽略 */
      }
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("dragleave", onLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("dragleave", onLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  // 合併所有 parts: 同一 measure 的最大值, 作為熱圖整體分數
  const measureDifficulty = useMemo(() => {
    if (!showHeatmap) return undefined;
    const map = new Map<number, number>();
    for (const part of Object.values(difficultyData)) {
      for (const m of part.measures ?? []) {
        const prev = map.get(m.measure) ?? 0;
        if (m.score > prev) map.set(m.measure, m.score);
      }
    }
    return map.size > 0 ? map : undefined;
  }, [showHeatmap, difficultyData]);

  // === Onboarding wizard 觸發 ===
  const [showWizard, setShowWizard] = useState(() => {
    if (typeof localStorage === "undefined") return false;
    return !localStorage.getItem("score-arranger.onboarded");
  });
  const setSourcePath = useSessionStore((s) => s.setSourcePath);
  const setSourceMusicXML = useSessionStore((s) => s.setSourceMusicXML);
  const setArrangement = useSessionStore((s) => s.setArrangement);
  const setArrangementIssues = useSessionStore((s) => s.setArrangementIssues);
  const setLoading = useSessionStore((s) => s.setLoading);
  const setError = useSessionStore((s) => s.setError);
  const setMode = useSessionStore((s) => s.setMode);
  const setHistoryFlags = useSessionStore((s) => s.setHistoryFlags);
  const newTab = useSessionStore((s) => s.newTab);
  const snapshotToTab = useSessionStore((s) => s.snapshotToTab);

  const runOnboarding = async (config: {
    corpusPath: string;
    ensemble: string;
    skillLevel: "amateur" | "intermediate" | "professional";
  }) => {
    try {
      if (!useSessionStore.getState().activeTabId) newTab();
      useSessionStore.getState().setEnsembleChoice({ target: config.ensemble, players: null });
      setSourcePath(config.corpusPath);
      setError(null);
      setMode("setup");
      setLoading(true, tr("app.loading.loadSampleScore"));
      const xmlRes = await window.scoreArranger.engine.toMusicXML(
        config.corpusPath,
      );
      if (!xmlRes.ok || !xmlRes.data) {
        setError(xmlRes.error ?? tr("app.error.loadSampleFailed"));
        return;
      }
      setSourceMusicXML(xmlRes.data);
      snapshotToTab();
      setLoading(true, tr("app.loading.arranging"));
      const arrRes = await window.scoreArranger.engine.arrange(
        config.corpusPath, config.ensemble, false, config.skillLevel, "none",
      );
      if (arrRes.ok && arrRes.data) {
        setArrangement(arrRes.data);
        useSessionStore.getState().setTargetMusicXML(
          arrRes.data.target_musicxml ?? null,
        );
        setArrangementIssues(arrRes.data.issues ?? []);
        setHistoryFlags(false, false);
        setMode("arrange");
        snapshotToTab();
        setShowWizard(false);
      } else {
        setError(arrRes.error ?? tr("app.error.arrangeFailed"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  // 監聽外部編輯器存檔 → 自動更新 target 譜面
  const setTargetMusicXML = useSessionStore((s) => s.setTargetMusicXML);
  useEffect(() => {
    const subscribe = window.scoreArranger?.onExternalEditorChanged;
    if (typeof subscribe !== "function") return;
    const unsubscribe = subscribe(({ musicxml }) => {
      setTargetMusicXML(musicxml);
    });
    return () => unsubscribe?.();
  }, [setTargetMusicXML]);

  // A/B Diff: 找出 compareVariant 跟目前 target 不同的小節
  const compareVariantIndex = useSessionStore((s) => s.compareVariantIndex);
  const tabs = useSessionStore((s) => s.tabs);
  const activeTabId = useSessionStore((s) => s.activeTabId);
  const diffSet = useMemo(() => {
    if (compareVariantIndex == null || !targetMusicXML) return undefined;
    const tab = tabs.find((t) => t.id === activeTabId);
    const variant = tab?.variants?.[compareVariantIndex];
    if (!variant) return undefined;
    return diffMeasures(targetMusicXML, variant.targetMusicXML);
  }, [compareVariantIndex, targetMusicXML, tabs, activeTabId]);
  const setHighlightedMeasure = useSessionStore(
    (s) => s.setHighlightedMeasure,
  );

  // target 譜面點選 → 同時打開 MeasureEditor
  const [editorMeasure, setEditorMeasure] = useState<number | null>(null);
  const [pitchHint, setPitchHint] = useState<number | null>(null);
  const handleTargetClick = (m: number, hint?: { approxPitch?: number }) => {
    setHighlightedMeasure(m);
    setEditorMeasure(m);
    setPitchHint(hint?.approxPitch ?? null);
  };

  /** 譜面拖音符 → 找最接近的事件並 transpose */
  const handleNoteDrag = async (
    measure: number,
    approxPitch: number,
    semitones: number,
  ) => {
    setLoading(true, tr("app.loading.transpose", {
      semitones: `${semitones > 0 ? "+" : ""}${semitones}`,
    }));
    try {
      const evRes = await window.scoreArranger.engine.listMeasureEvents(
        measure,
      );
      if (!evRes.ok || !evRes.data) return;
      // 找最接近 approxPitch 的事件
      let best: typeof evRes.data.events[0] | null = null;
      let bestDist = Infinity;
      for (const e of evRes.data.events) {
        let pitch: number | null = null;
        if (e.kind === "note" && e.midi != null) pitch = e.midi;
        else if (e.kind === "chord" && e.midis && e.midis.length > 0) {
          pitch = e.midis.reduce(
            (b, x) =>
              Math.abs(x - approxPitch) < Math.abs(b - approxPitch) ? x : b,
          );
        }
        if (pitch == null) continue;
        const d = Math.abs(pitch - approxPitch);
        if (d < bestDist) {
          bestDist = d;
          best = e;
        }
      }
      if (!best) return;
      const res = await window.scoreArranger.engine.editEvent(
        best.part_id, measure, best.voice_id, best.event_index,
        "transpose", { semitones },
      );
      if (res.ok && res.data) {
        if (res.data.target_musicxml) {
          setTargetMusicXML(res.data.target_musicxml);
        }
        setArrangementIssues(res.data.issues);
        setHistoryFlags(res.data.can_undo, res.data.can_redo);
        setError(null);
      } else {
        setError(res.error ?? tr("app.error.dragTransposeFailed"));
      }
    } finally {
      setLoading(false);
    }
  };

  // 各 mode 對應的下方面板
  const renderFooterPanel = () => {
    switch (mode) {
      case "setup":
        return <SetupHint />;
      case "analyze":
        return <AnalyzePanel />;
      case "transcribe":
        return <TranscribePanel />;
      case "export":
        return <ExportPanel />;
      default:
        return <ContextInspector onEditMeasure={handleTargetClick} />;
    }
  };

  // refine mode 把問題面板拉大;export mode 不顯示樂譜面板 (聚焦匯出)
  const modeDefaultFooter =
    mode === "refine" ? 400 :
    mode === "transcribe" ? 360 :
    mode === "analyze" ? 320 :
    mode === "setup" && !sourcePath ? 0 :
    240;
  // 使用者拖曳設定的尺寸 — 兩個都走泛用 hook
  const footerSize = usePersistentSize("score-arranger.footer-h");
  const sideSize = usePersistentSize("score-arranger.side-w");
  const footerHeight = mode === "setup" && !sourcePath
    ? 0
    : (footerSize.value ?? modeDefaultFooter);
  const sideWidth = sideSize.value ?? 360;
  // footer DOM 參照 — 拖曳時直接改 height, 避免每次 mousemove 都 re-render
  const footerRef = useRef<HTMLElement>(null);

  const showScorePanels = !!sourcePath && mode !== "export";
  const showTargetPanel = !!targetMusicXML
    || mode === "arrange" || mode === "transcribe" || mode === "refine";
  // export mode 用全螢幕 footer 顯示 ExportPanel; 其他 mode 依 footerHeight
  const showFooter = !!sourcePath && (mode === "export" || footerHeight > 0);
  // 資訊欄放右側 (side) vs 下方 (bottom)
  const useSideLayout = !compactWorkspace && showScorePanels
    && showFooter;

  const sourceLabel = sourcePath
    ? sourcePath.startsWith("corpus:")
      ? tr("app.panel.sourceLabel.corpus", {
        name: sourcePath.slice("corpus:".length),
      })
      : tr("app.panel.sourceLabel.file", {
        name: sourcePath.split("/").pop(),
      })
    : tr("app.panel.sourceLabel.default");

  return (
    <div className="score-workspace"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        background: "var(--bg-base)",
        color: "var(--fg-primary)",
      }}
    >
      <Toolbar workbench />
      <UpdateBanner />
      {showWizard && !sourcePath && (
        <OnboardingWizard
          onSkip={() => {
            localStorage.setItem("score-arranger.onboarded", "1");
            setShowWizard(false);
          }}
          onComplete={runOnboarding}
        />
      )}
      <div className="workbench-context-row"><ModeBar />{sourcePath && <div className="workbench-view-controls" role="toolbar" aria-label="樂譜檢視"><button aria-pressed={view==='compare'} disabled={!targetMusicXML} onClick={()=>setView('compare')}>雙譜比較</button><button aria-pressed={view==='target'} disabled={!targetMusicXML} onClick={()=>setView('target')}>只看改編譜</button><button aria-pressed={view==='source'} onClick={()=>setView('source')}>原譜</button><label><input type="checkbox" checked={syncScroll} onChange={e=>setSyncScroll(e.target.checked)}/>同步捲動</label><button aria-pressed={stripVisible} onClick={()=>setStripVisible(!stripVisible)}>{tr("progressStrip.toggle")}</button></div>}</div>

      {error && (
        <div
          role="alert"
          style={{
            padding: "8px 12px",
            background: "var(--error-bg)",
            color: "var(--error-fg)",
            fontSize: 13,
            borderBottom: "1px solid var(--error-border)",
          }}
        >
          ⚠ {error}
        </div>
      )}

      <LoadingOverlay />

      {dragging && (
        <div
          style={{
            position: "fixed", inset: 0, zIndex: 9999,
            background: "rgba(58,110,99,0.16)",
            border: "3px dashed var(--accent, #3a6e63)",
            display: "flex", alignItems: "center", justifyContent: "center",
            pointerEvents: "none",
            fontSize: 22, fontWeight: 700, color: "var(--fg-primary)",
          }}
        >
          {tr("app.drop.hint")}
        </div>
      )}

      {showScorePanels && stripVisible && <PlaybackScoreStrip side={playbackSide} />}

      {/* 譜面區 + 資訊欄 — flexDirection 依 infoPanelPos 在欄/列間切換 */}
      <div
        style={{
          display: "flex",
          flexDirection: useSideLayout ? "row" : "column",
          flex: 1,
          minHeight: 0,
          minWidth: 0,
        }}
      >
        {!sourcePath && <SetupHint />}
        {showScorePanels && (
          <main
            style={{
              flex: 1,
              display: "grid",
              gridTemplateColumns: showTargetPanel && view === "compare" && panelLayout === "horizontal"
                ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)",
              gridTemplateRows: showTargetPanel && view === "compare" && panelLayout === "vertical"
                ? "minmax(0, 1fr) minmax(0, 1fr)" : "minmax(0, 1fr)",
              gap: 1,
              background: "var(--bg-divider)",
              minHeight: 0,
              minWidth: 0,
            }}
          >
            <div className="workbench-score-pane" hidden={!!targetMusicXML && view==='target'}><SourcePanel sourceLabel={sourceLabel} showPlayback={false} paper syncScroll={syncScroll && view==='compare'} /></div>
            {showTargetPanel && <div className="workbench-score-pane" hidden={view==='source'}><TargetPanel showPlayback={false} paper syncScroll={syncScroll && view==='compare'}
              onMeasureClick={(m)=>useSessionStore.getState().setHighlightedMeasure(m)}
              onNoteDrag={handleNoteDrag}
              measureDifficulty={measureDifficulty}
              diffMeasures={diffSet}
            /></div>}
          </main>
        )}

        {showFooter && showScorePanels && (
          <PanelResizer
            orientation={useSideLayout ? "vertical" : "horizontal"}
            currentSize={useSideLayout ? sideWidth : footerHeight}
            panelRef={footerRef}
            onCommit={(size) => {
              if (useSideLayout) sideSize.set(size);
              else footerSize.set(size);
            }}
            onReset={() => {
              if (useSideLayout) sideSize.reset();
              else footerSize.reset();
            }}
          />
        )}
        {showFooter && (
          <footer
            ref={footerRef}
            style={useSideLayout
              ? {
                // 側邊欄: 固定寬度, 不縮放
                width: Math.min(sideWidth, 300),
                flexGrow: 0,
                flexShrink: 0,
                background: "var(--bg-panel)",
                overflow: "hidden",
              }
              : {
                // 下方欄: 一般 mode 固定高度; export mode 撐滿
                // 一律用 flexGrow/Shrink/Basis longhand, 不混 flex 簡寫
                // (避免 React「mixing shorthand」rerender 警告)
                height: showScorePanels ? footerHeight : undefined,
                maxHeight: showScorePanels && compactWorkspace ? "35%" : undefined,
                flexGrow: showScorePanels ? 0 : 1,
                flexShrink: showScorePanels ? 0 : 1,
                flexBasis: showScorePanels ? "auto" : 0,
                background: "var(--bg-panel)",
                overflow: "hidden",
              }}
          >
            {renderFooterPanel()}
          </footer>
        )}
      </div>

      <StatusBar />

      <MeasureEditor
        measure={editorMeasure}
        pitchHint={pitchHint ?? undefined}
        onClose={() => {
          setEditorMeasure(null);
          setPitchHint(null);
        }}
      />

      {/* 0.1.61: 獨立節拍器浮動面板 */}
      <MetronomePanel />

      {/* Dorico Jump bar 靈感 B1: ⌘K 命令面板 */}
      <CommandPalette />
    </div>
  );
}
