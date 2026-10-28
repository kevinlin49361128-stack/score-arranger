import { useEffect } from "react";
import { useSessionStore } from "../stores/sessionStore";
import { t as tr } from "../utils/i18n";

export function useScoreImport({ amtEngine, setOmrPdfPath }: {
  amtEngine: string;
  setOmrPdfPath: (path: string | null) => void;
}) {
  const {
    setSourcePath,
    setSourceMusicXML,
    setTargetMusicXML,
    setAnalysis,
    setArrangement,
    setLoading,
    setError,
    setMode,
    snapshotToTab,
    tabs,
    activeTabId,
    newTab,
  } = useSessionStore();
  /**
   * 已拿到最終 MusicXML 路徑 — setSourcePath + 抓 scoreInfo + 載 MusicXML.
   * 從一般匯入與 PDF 校對流程共用。
   */
  const finishImportFromScorePath = async (scorePath: string) => {
    try {
      setLoading(true, tr("toolbar.loading.scoreSize"));
      // 大譜偵測: >800 measures 自動切前 200 小節預覽 (改編仍走完整譜).
      let maxMeasures: number | undefined;
      let totalMeasures = 0;
      try {
        const info = await window.scoreArranger.engine.scoreInfo(scorePath);
        if (info.ok && info.data) {
          totalMeasures = info.data.measure_count;
          if (info.data.measure_count > 800) {
            maxMeasures = 200;
            setLoading(
              true,
              tr("toolbar.loading.largeScore", {
                count: info.data.measure_count,
                preview: maxMeasures,
              }),
            );
          } else {
            setLoading(true, tr("toolbar.loading.loadingScore"));
          }
        }
      } catch {
        setLoading(true, tr("toolbar.loading.loadingScore"));
      }
      const xmlRes = await window.scoreArranger.engine.toMusicXML(
        scorePath, maxMeasures, 1,
      );
      if (xmlRes.ok && xmlRes.data) {
        // Only publish a new source after successful conversion. A failed
        // import must not advertise readiness or replace the current score.
        setSourcePath(scorePath);
        setSourceMusicXML(xmlRes.data);
        setAnalysis(null);
        setArrangement(null);
        setTargetMusicXML(null);
        useSessionStore.getState().setArrangementIssues([]);
        useSessionStore.getState().setHistoryFlags(false, false);
        setError(null);
        setMode("setup");
        if (maxMeasures && totalMeasures > maxMeasures) {
          useSessionStore.getState().setSourceSlice({
            startMeasure: 1,
            pageSize: maxMeasures,
            totalMeasures,
          });
        } else {
          useSessionStore.getState().setSourceSlice(null);
        }
        snapshotToTab();
      } else {
        setError(xmlRes.error ?? tr("toolbar.error.loadScoreFailed"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  /** 實際執行匯入 — path 已確定 (PDF 已先過預防針提醒)。 */
  const runImport = async (path: string) => {
    try {
      setError(null);
      if (!activeTabId && tabs.length === 0) {
        newTab();
      }

      let scorePath: string = path;
      const lower = path.toLowerCase();
      if (lower.endsWith(".pdf")) {
        setOmrPdfPath(path);
        setLoading(false);
        return;
      } else if (/\.(wav|mp3|m4a|flac|ogg|aac)$/.test(lower)) {
        // 音訊: 跑 basic-pitch AMT
        setLoading(true, tr("toolbar.loading.amtCheck"));
        const amtRes = await window.scoreArranger.engine.amtStatus(amtEngine);
        if (!amtRes.ok || !amtRes.data?.available) {
          setLoading(false);
          const hints = amtRes.data?.install_hints ?? {};
          const missing = amtRes.data?.missing ?? ["basic-pitch"];
          setError(
            tr("toolbar.error.amtMissing", {
              missing: missing.join(", "),
              hints: Object.values(hints).join("\n"),
            }),
          );
          return;
        }
        setLoading(true, tr("toolbar.loading.amtRunning"));
        const amtConv = await window.scoreArranger.engine.audioToMusicXML(path, amtEngine);
        if (!amtConv.ok || !amtConv.data) {
          setError(amtConv.error ?? tr("toolbar.error.amtFailed"));
          return;
        }
        scorePath = amtConv.data.musicxml_path;
      }

      // 把後續流程委交給 helper (OMR 路徑也走同一個函式, 確認後才呼叫)
      await finishImportFromScorePath(scorePath);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setLoading(false);
    }
  };

  const importPath = async (path: string) => {
    await runImport(path);
  };

  const handleImport = async () => {
    const path = await window.scoreArranger.openScoreDialog();
    if (!path) return;
    await importPath(path);
  };

  // 空狀態功能按鈕 — ScoreViewer 用 CustomEvent 呼叫, 避免雙向耦合
  useEffect(() => {
    const handler = () => { void handleImport(); };
    window.addEventListener("sa:request-open-score", handler);
    return () => {
      window.removeEventListener("sa:request-open-score", handler);
    };
  }, [handleImport]);

  // B5: 拖放匯入 — App.tsx 取得拖放檔案路徑後派此事件 (PDF 仍走預防針)
  useEffect(() => {
    const handler = (e: Event) => {
      const path = (e as CustomEvent<{ path: string }>).detail?.path;
      if (path) void importPath(path);
    };
    window.addEventListener("sa:import-path", handler);
    return () => window.removeEventListener("sa:import-path", handler);
  }, [importPath]);

  // 0.1.47 C3: 「今日推薦」卡片點擊 → 直接載入 corpus, 不開 RepertoireDialog
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ corpus_path: string }>).detail;
      if (!detail?.corpus_path) return;
      void (async () => {
        const virtualPath = `corpus:${detail.corpus_path}`;
        if (!activeTabId && tabs.length === 0) newTab();
        setLoading(true, tr("preset.loading", { name: detail.corpus_path }));
        setError(null);
        setAnalysis(null);
        setArrangement(null);
        setTargetMusicXML(null);
        try {
          const res = await window.scoreArranger.engine.toMusicXML(virtualPath);
          if (res.ok && res.data) {
            setSourcePath(virtualPath);
            setSourceMusicXML(res.data);
            setMode("setup");
            snapshotToTab();
          } else {
            setError(res.error ?? tr("preset.error.loadFailed"));
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err));
        } finally {
          setLoading(false);
        }
      })();
    };
    window.addEventListener("sa:request-load-corpus", handler);
    return () => {
      window.removeEventListener("sa:request-load-corpus", handler);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTabId, tabs.length]);

  return { handleImport, importPath, finishImportFromScorePath };
}
