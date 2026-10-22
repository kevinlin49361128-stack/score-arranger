import { useEffect, useRef } from "react";
import type { CustomPlayer } from "../components/CustomEnsembleDialog";
import type { MelodyRoutingEntry } from "../components/MelodyRoutingPanel";
import { useSessionStore } from "../stores/sessionStore";
import { t as tr } from "../utils/i18n";
import { getStrategyPreference } from "../utils/preferences";

export function useArrangeActions(opts: {
  skillLevel: "amateur" | "intermediate" | "professional";
  stylePreset: string;
  targetEnsemble: string;
  customPlayers: CustomPlayer[] | null;
  enableRepair: boolean;
}) {
  const {
    sourcePath,
    arrangement,
    setAnalysis,
    setArrangement,
    setTargetMusicXML,
    setArrangementIssues,
    setHistoryFlags,
    setLoading,
    setError,
    setMode,
    setRefining,
    snapshotToTab,
    activeTabId,
    isLoading,
    refining,
  } = useSessionStore();
  const { skillLevel, stylePreset, targetEnsemble, customPlayers, enableRepair } = opts;
  // 漸進式改編的世代計數 — 使用者重新改編時 ++, 用來丟棄過期的背景精修結果
  const arrangeGenRef = useRef(0);
  const handleAnalyze = async () => {
    if (!sourcePath) return;
    setLoading(true, tr("toolbar.loading.analyzing"));
    setError(null);
    try {
      const res = await window.scoreArranger.engine.analyze(sourcePath);
      if (res.ok && res.data) {
        setAnalysis(res.data);
        setMode("analyze");
      } else {
        setError(res.error ?? tr("toolbar.error.analyzeFailed"));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  // 漸進式改編: 兩階段
  //   Stage 1 (draft) — 一律 repair=false, 快速產生草稿並立即渲染, 解除阻塞遮罩
  //   Stage 2 (refine) — 若開啟修復, 背景跑 repair_loop, 完成後就地更新譜面
  // 世代計數 + 分頁 id 防競態: 使用者重新改編或切換分頁時, 過期的精修結果直接丟棄
  // M-UI: 用目前 arrangement 的聲部 + 主旋律路線重新改編。
  // PlayerInfo 沒帶 staves → 鍵盤類推 2 staff, 其餘 1 (重改編常見情境足夠)。
  const handleArrangeWithRouting = async (routing: MelodyRoutingEntry[]) => {
    if (!sourcePath || !arrangement) return;
    const KEYBOARDS = new Set([
      "piano", "harpsichord", "organ", "celesta", "accordion",
    ]);
    const players = arrangement.players.map((p) => ({
      player_id: p.player_id,
      display_name: p.display_name,
      instrument_id: p.primary_instrument,
      staves: KEYBOARDS.has(p.primary_instrument) ? 2 : 1,
      skill_level: skillLevel,
    }));
    const gen = ++arrangeGenRef.current;
    setRefining(false);
    setLoading(true, tr("toolbar.loading.arranging"));
    setError(null);
    try {
      const res = await window.scoreArranger.engine.arrangeCustom(
        sourcePath, players, false, skillLevel, stylePreset,
        routing.length ? routing : undefined,
      );
      if (gen !== arrangeGenRef.current) return;
      if (!res.ok || !res.data) {
        setError(res.error ?? tr("toolbar.error.arrangeFailed"));
        return;
      }
      setArrangement(res.data);
      setTargetMusicXML(res.data.target_musicxml ?? null);
      setArrangementIssues(res.data.issues ?? []);
      setHistoryFlags(false, false);
      setMode("arrange");
      snapshotToTab();
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };

  const handleArrange = async () => {
    if (!sourcePath) return;
    const gen = ++arrangeGenRef.current;
    const originTabId = activeTabId;
    setRefining(false);
    setLoading(true, tr("toolbar.loading.arranging"));
    setError(null);
    try {
      const draft = targetEnsemble === "__custom__" && customPlayers
        ? await window.scoreArranger.engine.arrangeCustom(
          sourcePath,
          customPlayers,
          false,
          skillLevel,
          stylePreset,
        )
        : await window.scoreArranger.engine.arrange(
          sourcePath,
          targetEnsemble,
          false,
          skillLevel,
          stylePreset,
          getStrategyPreference(),
        );
      if (gen !== arrangeGenRef.current) return; // 已被新一次改編取代
      if (!draft.ok || !draft.data) {
        setError(draft.error ?? tr("toolbar.error.arrangeFailed"));
        return;
      }
      const draftData = draft.data;
      setArrangement(draftData);
      setTargetMusicXML(draftData.target_musicxml ?? null);
      setArrangementIssues(draftData.issues ?? []);
      setHistoryFlags(false, false);
      setMode("arrange");
      snapshotToTab();

      if (!enableRepair) return; // 草稿即最終結果

      // Stage 2: 背景精修 — 不阻塞 UI, 草稿已可操作
      setLoading(false);
      setRefining(true);
      try {
        const ref = await window.scoreArranger.engine.refine(
          skillLevel,
          getStrategyPreference(),
        );
        if (gen !== arrangeGenRef.current) return; // 過期
        if (useSessionStore.getState().activeTabId !== originTabId) return;
        // 0.1.65 P0-refine: 編輯安全 — 若使用者在精修中已改動 arrangement
        // (套用建議 / NL 改譜 / 編輯小節 / 換 variant, 都會 setArrangement 換物件),
        // 此次 refine 的輸出是「改動前」的, 已過時 → 丟棄, 保留使用者的編輯。
        // (引擎 serial 處理, 編輯會排在 refine 後執行, 不會 race; 這裡只是讓
        //  過時的 refine 結果不要蓋掉前端已更新的狀態。)
        if (useSessionStore.getState().arrangement !== draftData) return;
        if (ref.ok && ref.data) {
          setArrangement({ ...draftData, ...ref.data });
          setTargetMusicXML(
            ref.data.target_musicxml ?? draftData.target_musicxml ?? null,
          );
          setArrangementIssues(ref.data.issues ?? draftData.issues ?? []);
          snapshotToTab();
        }
        // refine 失敗不覆寫草稿 — 草稿仍是有效改編
      } finally {
        if (gen === arrangeGenRef.current) setRefining(false);
      }
    } catch (e) {
      if (gen === arrangeGenRef.current) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (gen === arrangeGenRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    const arrange = () => {
      if (sourcePath && !isLoading && !refining) void handleArrange();
    };
    const analyze = () => {
      if (sourcePath && !isLoading) void handleAnalyze();
    };
    window.addEventListener("sa:request-arrange", arrange);
    window.addEventListener("sa:request-analyze", analyze);
    return () => {
      window.removeEventListener("sa:request-arrange", arrange);
      window.removeEventListener("sa:request-analyze", analyze);
    };
  }, [sourcePath, isLoading, refining, handleArrange, handleAnalyze]);

  return { handleAnalyze, handleArrange, handleArrangeWithRouting };
}
