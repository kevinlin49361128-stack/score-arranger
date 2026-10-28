/** 工具列分成主要操作與播放 / 檢視兩列，群組在窄視窗自然換行。 */

import {
  useEffect,
  useRef,
  useState,
} from "react";
import { AboutDialog } from "./AboutDialog";
import { Coachmark } from "./Coachmark";
import { CustomEnsembleDialog } from "./CustomEnsembleDialog";
import { ExportMenu } from "./ExportMenu";
import { HarmonyReadout } from "./HarmonyReadout";
import { LLMSettingsDialog } from "./LLMSettingsDialog";
import { LLMSetupWizard } from "./LLMSetupWizard";
import { TeacherHub } from "./TeacherHub";
import { NLEditDialog } from "./NLEditDialog";
import { OMRWorkspace } from "./OMRWorkspace";
import { PlaybackControls } from "./PlaybackControls";
import {
  setHumanizeStrings,
  setPhysicalStrings,
  setUseSamples,
  usePlaybackPrefs,
} from "../stores/playbackPrefsStore";
import { MelodyRoutingPanel } from "./MelodyRoutingPanel";
import { RepertoireDialog } from "./RepertoireDialog";
import { ZoomControls } from "./ZoomControls";
import { useSessionStore } from "../stores/sessionStore";
import { useArrangeActions } from "../hooks/useArrangeActions";
import { useProjectFile } from "../hooks/useProjectFile";
import { useScoreHistory } from "../hooks/useScoreHistory";
import { useScoreImport } from "../hooks/useScoreImport";
import {
  getLocale,
  type Locale,
  onLocaleChange,
  setLocale,
  t as tr,
} from "../utils/i18n";

// 編制 → i18n key (label 於 render 時用 tr() 查, locale 切換才會更新)
const ENSEMBLE_LABEL_KEYS: Record<string, string> = {
  violin_piano: "toolbar.ensemble.violinPiano",
  string_quartet: "toolbar.ensemble.stringQuartet",
  piano_solo: "toolbar.ensemble.pianoSolo",
  harpsichord_solo: "toolbar.ensemble.harpsichordSolo",
  violin_harpsichord: "toolbar.ensemble.violinHarpsichord",
  baroque_trio_sonata: "toolbar.ensemble.baroqueTrioSonata",
  woodwind_quintet: "toolbar.ensemble.woodwindQuintet",
  brass_quintet: "toolbar.ensemble.brassQuintet",
  guitar_solo: "toolbar.ensemble.guitarSolo",
  lute_solo: "toolbar.ensemble.luteSolo",
  harp_solo: "toolbar.ensemble.harpSolo",
  flute_guitar: "toolbar.ensemble.fluteGuitar",
};

function Sep() {
  return (
    <div
      aria-hidden="true"
      style={{
        width: 1,
        alignSelf: "stretch",
        background: "var(--border-light)",
        margin: "2px 4px",
      }}
    />
  );
}

export function Toolbar({ workbench = false }: { workbench?: boolean } = {}) {
  const {
    sourcePath,
    arrangement,
    refining,
    metronomeOpen,
    setMetronomeOpen,
    setStyleAddendum,
    isLoading,
    theme,
    toggleTheme,
    guidanceMode,
    setGuidanceMode,
    resetSeenCoachmarks,
    canUndo,
    canRedo,
    newTab,
    panelLayout,
    togglePanelLayout,
    infoPanelPos,
    toggleInfoPanelPos,
    showHeatmap,
    toggleHeatmap,
    fillView,
    toggleFillView,
  } = useSessionStore();
  const [enableRepair, setEnableRepair] = useState(true);
  const [locale, setLocaleState] = useState(getLocale());
  useEffect(() => onLocaleChange(setLocaleState), []);
  const ensembleChoice = useSessionStore((s) => s.ensembleChoice);
  const setEnsembleChoice = useSessionStore((s) => s.setEnsembleChoice);
  const targetEnsemble = ensembleChoice.target;
  const customPlayers = ensembleChoice.players;
  const setTargetEnsemble = (target: string) => setEnsembleChoice({ target, players: null });
  const [customEnsembleOpen, setCustomEnsembleOpen] = useState(false);
  const [skillLevel, setSkillLevel] = useState<
    "amateur" | "intermediate" | "professional"
  >("professional");
  const [stylePreset, setStylePreset] = useState<string>("none");
  const [stylePresets, setStylePresets] = useState<
    { id: string; display_name: string; description: string;
      llm_addendum: string }[]
  >([]);
  useEffect(() => {
    let alive = true;
    const api = window.scoreArranger?.engine?.listStylePresets;
    if (typeof api !== "function") return;
    api()
      .then((res) => {
        if (alive && res.ok && res.data) setStylePresets(res.data);
      })
      .catch(() => {});
    return () => { alive = false; };
  }, []);
  // 當前風格的 LLM 提示 → 推進 store, 供 AI 建議 / 自然語言改譜帶風格脈絡
  useEffect(() => {
    const active = stylePresets.find((p) => p.id === stylePreset);
    setStyleAddendum(active?.llm_addendum ?? "");
  }, [stylePreset, stylePresets, setStyleAddendum]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const playbackPrefs = usePlaybackPrefs();
  const settingsRef = useRef<HTMLDivElement>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [llmSettingsOpen, setLlmSettingsOpen] = useState(false);
  const [nlEditOpen, setNlEditOpen] = useState(false);
  // 0.1.44: 教師中心 (TeacherHub) 統一 4 個散落入口
  const [teacherHubOpen, setTeacherHubOpen] = useState(false);
  useEffect(()=>{const open=()=>setTeacherHubOpen(true);window.addEventListener('sa:request-teacher-hub',open);return()=>window.removeEventListener('sa:request-teacher-hub',open);},[]);
  const [repertoireOpen, setRepertoireOpen] = useState(false);
  // 0.1.41: 空狀態畫面的「試用範例」按鈕 / 老 CustomEvent 都打開新 Dialog
  useEffect(() => {
    const handler = () => setRepertoireOpen(true);
    window.addEventListener("sa:request-open-preset-library", handler);
    window.addEventListener("sa:request-open-repertoire", handler);
    return () => {
      window.removeEventListener("sa:request-open-preset-library", handler);
      window.removeEventListener("sa:request-open-repertoire", handler);
    };
  }, []);
  // LLM 入門精靈: 點需要 AI 的功能且 LLM 未設定時, 自動跳出
  // 設完後 pendingLLMAction 決定要打開哪個對話框
  const [setupWizardOpen, setSetupWizardOpen] = useState(false);
  const [pendingLLMAction, setPendingLLMAction] = useState<
    "nlEdit" | "boost" | null
  >(null);

  // 0.1.46 D1: ⌘/ 快捷鍵打開 NL 面板. (⌘E 由 ExportMenu 自己接.)
  useEffect(() => {
    const openNl = () => {
      if (!sourcePath) return;
      setNlEditOpen(true);
    };
    window.addEventListener("sa:request-open-nl-edit", openNl);
    return () => {
      window.removeEventListener("sa:request-open-nl-edit", openNl);
    };
  }, [sourcePath]);
  // 引導模式 — 4 個主要動作按鈕的 anchor ref, 給 Coachmark 用
  const arrangeBtnRef = useRef<HTMLButtonElement>(null);
  const nlEditBtnRef = useRef<HTMLButtonElement>(null);
  const boostBtnRef = useRef<HTMLButtonElement>(null);
  const practiceBtnRef = useRef<HTMLButtonElement>(null);
  // 改編選項 popover (自動修復 / 技術水平 / 風格)
  const [arrangeOptsOpen, setArrangeOptsOpen] = useState(false);
  const [melodyOpen, setMelodyOpen] = useState(false);
  const arrangeOptsRef = useRef<HTMLDivElement>(null);
  const [amtEngine, setAmtEngine] = useState("basic-pitch");
  const [omrPdfPath, setOmrPdfPath] = useState<string | null>(null);

  // 點 popover 外部 → 關閉
  useEffect(() => {
    if (!settingsOpen && !arrangeOptsOpen) return;
    const onDocClick = (e: MouseEvent) => {
      const t = e.target as Node;
      if (
        settingsOpen && settingsRef.current
        && !settingsRef.current.contains(t)
      ) setSettingsOpen(false);
      if (
        arrangeOptsOpen && arrangeOptsRef.current
        && !arrangeOptsRef.current.contains(t)
      ) setArrangeOptsOpen(false);
    };
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (settingsOpen) settingsRef.current?.querySelector("button")?.focus();
      else arrangeBtnRef.current?.focus();
      setSettingsOpen(false);
      setArrangeOptsOpen(false);
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onEscape);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onEscape);
    };
  }, [settingsOpen, arrangeOptsOpen]);

  // 鍵盤快捷鍵 — 0.1.46 D1 補完:
  //   ⌘Z undo / ⌘⇧Z redo / ⌘S save / ⌘\ 切版面方向
  //   ⌘O 開譜 / ⌘E 匯出 / ⌘L 曲庫 / ⌘/ NL 改譜面板
  //   除錯/輸入欄位內的鍵盤事件不攔截.
  useEffect(() => {
    const onKey = async (e: KeyboardEvent) => {
      const isMod = e.metaKey || e.ctrlKey;
      if (!isMod) return;
      // 別跟輸入框搶 ⌘Z (例如 LLM 對話框打字)
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "z" && !e.shiftKey && canUndo) {
        e.preventDefault();
        await doUndo();
      } else if ((e.key === "z" && e.shiftKey) || e.key === "y") {
        if (canRedo) {
          e.preventDefault();
          await doRedo();
        }
      } else if (e.key === "s" && !e.shiftKey && sourcePath) {
        e.preventDefault();
        await handleSaveProject();
      } else if (e.key === "\\") {
        e.preventDefault();
        togglePanelLayout();
      } else if (e.key === "o" && !e.shiftKey) {
        e.preventDefault();
        await handleImport();
      } else if (e.key === "e" && !e.shiftKey) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("sa:request-open-export-menu"));
      } else if (e.key === "l" && !e.shiftKey) {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("sa:request-open-repertoire"));
      } else if (e.key === "/") {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent("sa:request-open-nl-edit"));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canUndo, canRedo, sourcePath]);

  const { doUndo, doRedo } = useScoreHistory();

  const { handleSaveProject, handleOpenProject } = useProjectFile();

  const { handleImport, finishImportFromScorePath } = useScoreImport({ amtEngine, setOmrPdfPath });

  const { handleAnalyze, handleArrange, handleArrangeWithRouting } =
    useArrangeActions({
      skillLevel, stylePreset, targetEnsemble, customPlayers, enableRepair,
    });

  // === styles ===
  const btnBase: React.CSSProperties = {
    padding: "6px 10px",
    border: "1px solid var(--button-border)",
    borderRadius: 6,
    background: "var(--button-bg)",
    color: "var(--button-fg)",
    cursor: "pointer",
    fontSize: 12,
    lineHeight: 1.4,
    whiteSpace: "nowrap",
  };
  const btnIcon: React.CSSProperties = { ...btnBase, padding: "5px 8px" };
  const btnPrimary: React.CSSProperties = {
    ...btnBase,
    background: "var(--accent)",
    color: "var(--accent-fg)",
    borderColor: "var(--accent)",
    fontWeight: 600,
  };
  // 譜面檢視操作
  const renderViewButtons = () => (
    <>
      <button
        onClick={toggleHeatmap}
        aria-pressed={showHeatmap}
        style={{
          ...btnIcon,
          background: showHeatmap ? "var(--accent)" : btnIcon.background,
          color: showHeatmap ? "var(--accent-fg)" : btnIcon.color,
        }}
        title={showHeatmap
          ? tr("toolbar.heatmap.hide")
          : tr("toolbar.heatmap.show")}
      >
        🔥
      </button>
      <button
        onClick={togglePanelLayout}
        style={btnIcon}
        title={panelLayout === "vertical"
          ? tr("toolbar.layout.toHorizontal")
          : tr("toolbar.layout.toVertical")}
      >
        {panelLayout === "vertical" ? "▤" : "▥"}
      </button>
      <button
        onClick={toggleInfoPanelPos}
        style={btnIcon}
        title={infoPanelPos === "side"
          ? tr("toolbar.infoPanel.toBottom")
          : tr("toolbar.infoPanel.toSide")}
      >
        {infoPanelPos === "side" ? "◧" : "▭"}
      </button>
      {/* B4 Fill View: 強制 page 模式塞滿最多小節 (Dorico 靈感) */}
      <button
        onClick={toggleFillView}
        aria-pressed={fillView}
        style={{
          ...btnIcon,
          background: fillView ? "var(--accent)" : btnIcon.background,
          color: fillView ? "var(--accent-fg)" : btnIcon.color,
        }}
        title={fillView
          ? tr("toolbar.fillView.off")
          : tr("toolbar.fillView.on")}
      >
        ▦
      </button>
    </>
  );

  return (
    <header className="workspace-toolbar">
      <div className="toolbar-primary-row">
      <details className={workbench ? "workbench-file-menu" : "legacy-file-menu"} open={workbench ? undefined : true}><summary hidden={!workbench}>檔案</summary>
      <div className="toolbar-group">
      {/* === Group 1: 檔案 === */}
      <label style={{fontSize:12}}>錄音轉譜 <select aria-label="錄音轉譜引擎" value={amtEngine} onChange={e=>setAmtEngine(e.target.value)}><option value="basic-pitch">Basic Pitch（單樂器）</option><option value="transkun">Transkun（鋼琴實驗／需本機權重）</option></select></label>
      <button onClick={handleImport} style={btnBase} disabled={isLoading}>
        {tr("toolbar.import")}
      </button>
      <button
        onClick={() => setRepertoireOpen(true)}
        style={btnBase}
        disabled={isLoading}
        title={tr("repertoire.title")}
      >
        {tr("repertoire.button")}
      </button>
      <button
        onClick={handleOpenProject}
        style={btnIcon}
        disabled={isLoading}
        title={tr("toolbar.openProject")}
        aria-label={tr("toolbar.openProject")}
      >
        📂
      </button>
      {sourcePath && <button
        onClick={handleSaveProject}
        style={btnIcon}
        disabled={!sourcePath || isLoading}
        title={tr("toolbar.saveProject")}
        aria-label={tr("toolbar.saveProject")}
      >
        💾
      </button>}

      </div></details>
      {sourcePath && <div className="toolbar-group">
      {/* === Group 2: 動作 === */}
      <button
        onClick={handleAnalyze}
        style={btnBase}
        disabled={!sourcePath || isLoading}
      >
        {tr("toolbar.analyze")}
      </button>
      <div
        ref={arrangeOptsRef}
        style={{
          display: "flex",
          alignItems: "stretch",
          gap: 0,
          position: "relative",
        }}
      >
        <button
          ref={arrangeBtnRef}
          onClick={handleArrange}
          style={{
            ...btnPrimary,
            borderTopRightRadius: 0,
            borderBottomRightRadius: 0,
            borderRight: "1px solid rgba(0,0,0,0.15)",
          }}
          disabled={!sourcePath || isLoading}
          title={tr("toolbar.arrange.to", {
            ensemble: ({ viola_piano: "中提琴＋鋼琴", cello_solo: "大提琴獨奏", cello_piano: "大提琴＋鋼琴", string_quintet: "弦樂五重奏", __custom__: "自訂編制" } as Record<string, string>)[targetEnsemble] ?? tr(ENSEMBLE_LABEL_KEYS[targetEnsemble] ?? ""),
          })}
        >
          {tr("toolbar.arrange")}
        </button>
        <select
          value={targetEnsemble}
          onChange={(e) => {
            const v = e.target.value as typeof targetEnsemble;
            if (v === "__custom__") {
              setCustomEnsembleOpen(true);
            } else {
              setTargetEnsemble(v);
            }
          }}
          disabled={isLoading}
          style={{ ...btnBase, borderRadius: 0, paddingRight: 20 }}
          title={tr("toolbar.ensembleSelect")}
        >
          <option value="violin_piano">
            {tr("toolbar.ensembleOpt.violinPiano")}
          </option>
          <option value="viola_piano">中提琴＋鋼琴</option>
          <option value="cello_solo">大提琴獨奏</option>
          <option value="cello_piano">大提琴＋鋼琴</option>
          <option value="string_quintet">弦樂五重奏</option>
          <option value="string_quartet">
            {tr("toolbar.ensembleOpt.stringQuartet")}
          </option>
          <option value="piano_solo">
            {tr("toolbar.ensembleOpt.pianoSolo")}
          </option>
          <option value="harpsichord_solo">
            {tr("toolbar.ensembleOpt.harpsichordSolo")}
          </option>
          <option value="violin_harpsichord">
            {tr("toolbar.ensembleOpt.violinHarpsichord")}
          </option>
          <option value="baroque_trio_sonata">
            {tr("toolbar.ensembleOpt.baroqueTrioSonata")}
          </option>
          <option value="woodwind_quintet">
            {tr("toolbar.ensembleOpt.woodwindQuintet")}
          </option>
          <option value="brass_quintet">
            {tr("toolbar.ensembleOpt.brassQuintet")}
          </option>
          <option value="guitar_solo">
            {tr("toolbar.ensembleOpt.guitarSolo")}
          </option>
          <option value="lute_solo">
            {tr("toolbar.ensembleOpt.luteSolo")}
          </option>
          <option value="harp_solo">
            {tr("toolbar.ensembleOpt.harpSolo")}
          </option>
          <option value="flute_guitar">
            {tr("toolbar.ensembleOpt.fluteGuitar")}
          </option>
          <option value="__custom__">
            {customPlayers
              ? tr("toolbar.ensembleOpt.customWithCount", {
                count: customPlayers.length,
              })
              : tr("toolbar.ensembleOpt.custom")}
          </option>
        </select>
        <button
          onClick={() => setArrangeOptsOpen((v) => !v)}
          style={{
            ...btnBase,
            borderTopLeftRadius: 0,
            borderBottomLeftRadius: 0,
            borderLeft: "1px solid var(--border-light)",
            padding: "5px 7px",
            background: arrangeOptsOpen
              ? "var(--bg-hover)"
              : btnBase.background,
          }}
          title={tr("toolbar.arrangeOpts")}
          aria-label={tr("toolbar.arrangeOpts")}
          aria-expanded={arrangeOptsOpen}
        >
          ⚙
        </button>
        {arrangeOptsOpen && (
          <div
            style={{
              position: "absolute",
              top: "100%",
              left: 0,
              marginTop: 4,
              minWidth: 210,
              background: "var(--bg-panel)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              boxShadow: "0 4px 16px rgba(0,0,0,0.18)",
              padding: 10,
              zIndex: 100,
              display: "flex",
              flexDirection: "column",
              gap: 10,
            }}
          >
            {arrangement && (
              <button
                type="button"
                onClick={() => {
                  setMelodyOpen(true);
                  setArrangeOptsOpen(false);
                }}
                style={{
                  background: "var(--bg-hover, #2a3140)",
                  color: "var(--fg)",
                  border: "1px solid var(--border)",
                  borderRadius: 6,
                  padding: "7px 10px",
                  fontSize: 12.5,
                  cursor: "pointer",
                  textAlign: "left",
                  width: "100%",
                }}
              >
                🎼 {tr("melodyRouting.openButton")}
              </button>
            )}
            <div
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: "var(--fg-muted)",
              }}
            >
              {tr("toolbar.arrangeOpts.heading")}
            </div>
            <label
              style={{
                display: "flex",
                alignItems: "center",
                gap: 6,
                fontSize: 12,
                cursor: "pointer",
              }}
              title={tr("toolbar.arrangeOpts.autoRepair.title")}
            >
              <input
                type="checkbox"
                checked={enableRepair}
                onChange={(e) => setEnableRepair(e.target.checked)}
                style={{ margin: 0 }}
              />
              {tr("toolbar.arrangeOpts.autoRepair")}
            </label>
            <div>
              <div
                style={{
                  fontSize: 11,
                  color: "var(--fg-muted)",
                  marginBottom: 3,
                }}
              >
                {tr("toolbar.arrangeOpts.skillLevel")}
              </div>
              <select
                value={skillLevel}
                onChange={(e) =>
                  setSkillLevel(e.target.value as typeof skillLevel)}
                disabled={isLoading}
                style={{ ...btnBase, width: "100%", fontSize: 12 }}
                title={tr("toolbar.arrangeOpts.skillLevel.title")}
              >
                <option value="amateur">{tr("toolbar.skill.amateur")}</option>
                <option value="intermediate">
                  {tr("toolbar.skill.intermediate")}
                </option>
                <option value="professional">
                  {tr("toolbar.skill.professional")}
                </option>
              </select>
            </div>
            {stylePresets.length > 0 && (
              <div>
                <div
                  style={{
                    fontSize: 11,
                    color: "var(--fg-muted)",
                    marginBottom: 3,
                  }}
                >
                  {tr("toolbar.arrangeOpts.style")}
                </div>
                <select
                  value={stylePreset}
                  onChange={(e) => setStylePreset(e.target.value)}
                  disabled={isLoading}
                  style={{ ...btnBase, width: "100%", fontSize: 12 }}
                  title={tr("toolbar.arrangeOpts.style.title")}
                >
                  {stylePresets.map((p) => (
                    <option key={p.id} value={p.id} title={p.description}>
                      {p.display_name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        )}
      </div>
      {refining && (
        <span
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: 6,
            padding: "3px 9px",
            borderRadius: 999,
            fontSize: 11,
            fontWeight: 600,
            color: "var(--accent)",
            background: "var(--accent-soft, rgba(120,90,200,0.12))",
            border: "1px solid var(--accent)",
            whiteSpace: "nowrap",
          }}
          title={tr("toolbar.refining.title")}
        >
          <span className="sa-refining-dot" aria-hidden>
            ◍
          </span>
          {tr("toolbar.refining")}
        </span>
      )}
      <button
        ref={nlEditBtnRef}
        onClick={async () => {
          // 改譜 需要 LLM — 沒設定就跳入門精靈, 設完後自動開改譜
          try {
            const ok = await window.scoreArranger.llmIsAvailable();
            if (ok) {
              setNlEditOpen(true);
            } else {
              setPendingLLMAction("nlEdit");
              setSetupWizardOpen(true);
            }
          } catch {
            setPendingLLMAction("nlEdit");
            setSetupWizardOpen(true);
          }
        }}
        style={btnBase}
        disabled={!arrangement || isLoading}
        title={tr("toolbar.nlEdit.title")}
      >
        {tr("toolbar.nlEdit")}
      </button>
      </div>}
      <div className="toolbar-group toolbar-utilities">
      {/* 0.1.44: 教師中心 — 取代散落的「學生 / 加難度 / 練習 / 麥克風」4 按鈕,
          歸 1 hub. boostBtnRef / practiceBtnRef 暫保留指向此鈕, 引導模式
          的 coachmark 仍能對到位置 (使用者點開 hub 找到對應 tab). */}
      <button
        ref={boostBtnRef}
        onClick={() => setTeacherHubOpen(true)}
        style={btnBase}
        disabled={isLoading}
        title={tr("toolbar.teacherHub.title")}
      >
        {tr("toolbar.teacherHub")}
      </button>
      {/* 0.1.61: 獨立節拍器面板開關 */}
      <button
        onClick={() => setMetronomeOpen(!metronomeOpen)}
        style={{
          ...btnBase,
          background: metronomeOpen ? "var(--accent)" : btnBase.background,
          color: metronomeOpen ? "var(--accent-fg)" : btnBase.color,
        }}
        title={tr("metronome.open.title")}
      >
        {tr("metronome.open")}
      </button>

      {/* === Group 9: 設定 overflow menu === */}
      <div ref={settingsRef} style={{ position: "relative" }}>
        <button
          onClick={() => setSettingsOpen((v) => !v)}
          style={btnIcon}
          title={tr("toolbar.settings")}
          aria-label={tr("toolbar.settings")}
          aria-expanded={settingsOpen}
        >
          ⚙
        </button>
        {settingsOpen && (
          <div
            style={{
              position: "absolute",
              top: "100%",
              right: 0,
              marginTop: 4,
              minWidth: 180,
              background: "var(--bg-panel)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              boxShadow: "0 4px 16px rgba(0,0,0,0.18)",
              padding: 4,
              zIndex: 100,
              display: "flex",
              flexDirection: "column",
              gap: 2,
            }}
          >
            <MenuRow
              label={theme === "dark"
                ? tr("toolbar.settings.toLight")
                : tr("toolbar.settings.toDark")}
              icon={theme === "dark" ? "☀" : "☾"}
              onClick={() => {
                toggleTheme();
                setSettingsOpen(false);
              }}
            />
            <label className="toolbar-language">
              {tr("workspace.language")}
              <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
                <option value="zh-TW">繁體中文（台灣）</option>
                <option value="en">English</option>
                <option value="ja">日本語</option>
              </select>
            </label>
            <MenuRow
              label={tr("playback.samples.label")}
              icon={playbackPrefs.useSamples ? "☑" : "☐"}
              onClick={() => setUseSamples(!playbackPrefs.useSamples)}
            />
            <MenuRow
              label={tr("playback.humanize.label")}
              icon={playbackPrefs.humanizeStrings ? "☑" : "☐"}
              onClick={() => setHumanizeStrings(!playbackPrefs.humanizeStrings)}
            />
            <MenuRow
              label={tr("playback.physicalStrings.label")}
              icon={playbackPrefs.physicalStrings ? "☑" : "☐"}
              onClick={() =>
                setPhysicalStrings(!playbackPrefs.physicalStrings)}
            />
            <div
              style={{
                height: 1,
                background: "var(--border-light)",
                margin: "2px 0",
              }}
            />
            <MenuRow
              label={tr("toolbar.settings.llm")}
              icon="🤖"
              onClick={() => {
                setLlmSettingsOpen(true);
                setSettingsOpen(false);
              }}
            />
            <MenuRow
              label={guidanceMode
                ? tr("toolbar.settings.guidanceOff")
                : tr("toolbar.settings.guidanceOn")}
              icon="💡"
              onClick={() => {
                setGuidanceMode(!guidanceMode);
                setSettingsOpen(false);
              }}
            />
            {guidanceMode && (
              <MenuRow
                label={tr("toolbar.settings.guidanceReset")}
                icon="↺"
                onClick={() => {
                  resetSeenCoachmarks();
                  setSettingsOpen(false);
                }}
              />
            )}
            <MenuRow
              label={tr("toolbar.settings.about")}
              icon="ⓘ"
              onClick={() => {
                setAboutOpen(true);
                setSettingsOpen(false);
              }}
            />
          </div>
        )}
      </div>
      </div>
      </div>
      {sourcePath && <details className={workbench ? "workbench-view-menu" : "legacy-view-menu"} open={workbench ? undefined : true}><summary hidden={!workbench}>檢視與歷史</summary><div className="toolbar-context-row">
        <div className="toolbar-group">
      {/* === Group 3: 歷史 === */}
      <button
        onClick={doUndo}
        disabled={!canUndo || isLoading}
        style={{ ...btnIcon, opacity: canUndo ? 1 : 0.4 }}
        title={tr("toolbar.undo")}
      >
        ↶
      </button>
      <button
        onClick={doRedo}
        disabled={!canRedo || isLoading}
        style={{ ...btnIcon, opacity: canRedo ? 1 : 0.4 }}
        title={tr("toolbar.redo")}
      >
        ↷
      </button>

        </div>
        {arrangement && !workbench && <div className="toolbar-group">
          <span className="toolbar-context-label">{tr("workspace.compare")}</span>
          <PlaybackControls compact syncBoth />
          <HarmonyReadout />
        </div>}
        <div className="toolbar-group" style={{ marginLeft: "auto" }}>
          <span className="toolbar-context-label">{tr("workspace.view")}</span>
          <ZoomControls />
          <Sep />
          {renderViewButtons()}
          <Sep />
          {!workbench && <ExportMenu buttonStyle={btnBase} disabled={isLoading} />}
        </div>
      </div></details>}
      {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} />}
      {llmSettingsOpen && (
        <LLMSettingsDialog onClose={() => setLlmSettingsOpen(false)} />
      )}
      {setupWizardOpen && (
        <LLMSetupWizard
          onClose={() => {
            setSetupWizardOpen(false);
            setPendingLLMAction(null);
          }}
          onConfigured={() => {
            // 設完後接續使用者本來想做的事
            if (pendingLLMAction === "nlEdit") setNlEditOpen(true);
            setPendingLLMAction(null);
          }}
        />
      )}
      {nlEditOpen && <NLEditDialog onClose={() => setNlEditOpen(false)} />}
      {teacherHubOpen && (
        <TeacherHub onClose={() => setTeacherHubOpen(false)} />
      )}
      {repertoireOpen && (
        <RepertoireDialog onClose={() => setRepertoireOpen(false)} />
      )}
      {melodyOpen && (
        <MelodyRoutingPanel
          open
          onClose={() => setMelodyOpen(false)}
          onApply={(routing) => handleArrangeWithRouting(routing)}
        />
      )}
      {customEnsembleOpen && (
        <CustomEnsembleDialog
          initial={customPlayers ?? undefined}
          onCancel={() => setCustomEnsembleOpen(false)}
          onApply={(players) => {
            setEnsembleChoice({ target: "__custom__", players });
            setCustomEnsembleOpen(false);
          }}
        />
      )}
      {omrPdfPath && <OMRWorkspace
        pdfPath={omrPdfPath}
        onCancel={() => setOmrPdfPath(null)}
        onConfirm={(path) => {
          setOmrPdfPath(null);
          if (useSessionStore.getState().sourcePath) newTab();
          void finishImportFromScorePath(path);
        }}
      />}
      {/*
       * 引導模式 coachmarks (顯示一次, 之後在設定裡可重置).
       * Phase 3: 每個按鈕的功能介紹 (是否需要 AI / 在做什麼).
       * Phase 4: 觸發時機 = 按鈕剛變得能用 → 等於「下一步」hint.
       *   - 改編: sourcePath 載入後 & 還沒改編 → 提示「下一步」
       *   - 改譜/難度/練習: 改編完成後 → 解鎖時介紹
       * Note: arrangement loading 過程 isLoading=true, coachmark 不顯示.
       */}
      {!!sourcePath && !arrangement && !isLoading && (
        <Coachmark
          id="arrange-intro"
          anchorRef={arrangeBtnRef}
          title={tr("coachmark.nextStep.afterLoad.title")}
          body={tr("coachmark.nextStep.afterLoad.body")}
          placement="bottom"
        />
      )}
      {!!arrangement && !isLoading && (
        <Coachmark
          id="nl-edit-intro"
          anchorRef={nlEditBtnRef}
          title={tr("coachmark.nlEdit.title")}
          body={tr("coachmark.nlEdit.body")}
          placement="bottom"
        />
      )}
      {!!arrangement && !isLoading && (
        <Coachmark
          id="boost-intro"
          anchorRef={boostBtnRef}
          title={tr("coachmark.boost.title")}
          body={tr("coachmark.boost.body")}
          placement="bottom"
          delayMs={800}
        />
      )}
      {!!arrangement && !isLoading && (
        <Coachmark
          id="practice-intro"
          anchorRef={practiceBtnRef}
          title={tr("coachmark.practice.title")}
          body={tr("coachmark.practice.body")}
          placement="bottom"
          delayMs={1200}
        />
      )}
    </header>
  );
}

function MenuRow(
  { label, icon, onClick }: {
    label: string;
    icon: string;
    onClick: () => void;
  },
) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 10px",
        background: "transparent",
        border: "none",
        color: "var(--fg-primary)",
        cursor: "pointer",
        fontSize: 12,
        textAlign: "left",
        borderRadius: 4,
      }}
      onMouseEnter={(e) =>
        (e.currentTarget.style.background = "var(--bg-hover)")}
      onMouseLeave={(e) =>
        (e.currentTarget.style.background = "transparent")}
    >
      <span style={{ width: 20, textAlign: "center" }}>{icon}</span>
      <span>{label}</span>
    </button>
  );
}
