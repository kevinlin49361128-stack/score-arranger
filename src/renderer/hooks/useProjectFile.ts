import { ensembleFromPlayers } from "../utils/ensembleChoice";
import {
  type ArrangementVariant,
  useSessionStore,
} from "../stores/sessionStore";
import { t as tr } from "../utils/i18n";
import {
  loadPracticeSession,
  type PracticeSessionSettings,
} from "../utils/practiceSession";
import { updatePracticeSettings } from "../stores/practiceSettingsStore";
import {
  getRehearsalNotes,
  importRehearsalNotes,
  type RehearsalNote,
} from "../stores/rehearsalNotesStore";

export function useProjectFile() {
  const {
    sourcePath,
    setSourcePath,
    setSourceMusicXML,
    setTargetMusicXML,
    setArrangement,
    setArrangementIssues,
    setLoading,
    setError,
    setMode,
    setHistoryFlags,
  } = useSessionStore();
  const handleSaveProject = async () => {
    if (!sourcePath) {
      setError(tr("toolbar.error.nothingToSave"));
      return;
    }
    const path = await window.scoreArranger.saveProjectDialog();
    if (!path) return;
    setLoading(true, tr("toolbar.loading.saveProject"));
    try {
      // Track①: 把這首曲的練習設定 (loop/速度/節拍器) 一起存進 .sarr,
      // 讓專案自帶練習設定, 不再只活在本機 localStorage。
      // 存檔讀「完整」設定要走 localStorage 權威值 (store 快取只保證
      // 經 store 寫入的 loop/速度欄位; countIn/節拍器音色由 App 級 C3 hook
      // 直寫, 不一定在快取裡)。
      const practice = loadPracticeSession(sourcePath) ?? undefined;
      // slice 4a: 把這首曲的排練筆記也收進 .sarr (換機器開專案也保留)。
      const rehearsalNotes = getRehearsalNotes(sourcePath);
      // slice 4b: 把 active tab 的 A/B 版本一併收進 .sarr。
      const sess = useSessionStore.getState();
      const variants =
        sess.tabs.find((t) => t.id === sess.activeTabId)?.variants ?? [];
      const res = await window.scoreArranger.engine.saveProject(
        path,
        sourcePath,
        practice as Record<string, unknown> | undefined,
        rehearsalNotes.length ? rehearsalNotes : undefined,
        variants.length ? variants : undefined,
      );
      if (!res.ok) {
        setError(res.error ?? tr("toolbar.error.saveFailed"));
      } else {
        setError(null);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleOpenProject = async () => {
    const path = await window.scoreArranger.openProjectDialog();
    if (!path) return;
    setLoading(true, tr("toolbar.loading.loadProject"));
    try {
      const res = await window.scoreArranger.engine.loadProject(path);
      if (res.ok && res.data) {
        setError(null);
        // Track①: 專案帶的練習設定先寫回 localStorage, 待 setSourcePath
        // 觸發 PlaybackControls 的還原 effect (依 sourcePath) 時就讀得到。
        if (res.data.practice && res.data.source_path) {
          updatePracticeSettings(
            res.data.source_path,
            res.data.practice as PracticeSessionSettings,
          );
        }
        // slice 4a: 專案帶的排練筆記寫回 store (依 mark 合併, 不刪既有)。
        if (res.data.rehearsal_notes && res.data.source_path) {
          importRehearsalNotes(
            res.data.source_path,
            res.data.rehearsal_notes as RehearsalNote[],
          );
        }
        // slice 4b: 專案帶的 A/B 版本掛回 active tab。
        if (res.data.variants?.length) {
          useSessionStore
            .getState()
            .setActiveTabVariants(res.data.variants as ArrangementVariant[]);
        }
        setSourcePath(res.data.source_path);
        if (res.data.source_path) {
          const xmlRes = await window.scoreArranger.engine.toMusicXML(
            res.data.source_path,
          );
          if (xmlRes.ok && xmlRes.data) {
            setSourceMusicXML(xmlRes.data);
          }
        }
        setTargetMusicXML(res.data.target_musicxml);
        setArrangementIssues(res.data.issues);
        useSessionStore.getState().setEnsembleChoice(ensembleFromPlayers(res.data.arrangement.players));
        setArrangement({
          arrangement_id: res.data.arrangement.arrangement_id,
          name: res.data.arrangement.name,
          source_id: res.data.arrangement.source_id,
          players: res.data.arrangement.players,
          assignments: res.data.arrangement.assignments,
          target_musicxml: res.data.target_musicxml,
          tempo: res.data.tempo,
        });
        setHistoryFlags(false, false);
        setMode("arrange");
        useSessionStore.getState().snapshotToTab();
      } else {
        setError(res.error ?? tr("toolbar.error.loadProjectFailed"));
      }
    } finally {
      setLoading(false);
    }
  };

  return { handleSaveProject, handleOpenProject };
}
