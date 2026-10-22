import { useSessionStore } from "../stores/sessionStore";
import { t as tr } from "../utils/i18n";
import { recordUndoIfRecent } from "../utils/preferences";

export function useScoreHistory() {
  const {
    setLoading,
    setError,
    setTargetMusicXML,
    setArrangementIssues,
    setHistoryFlags,
  } = useSessionStore();
  const doUndo = async () => {
    setLoading(true, tr("toolbar.loading.undo"));
    recordUndoIfRecent();
    try {
      const res = await window.scoreArranger.engine.undo();
      if (res.ok && res.data) {
        if (res.data.target_musicxml) {
          setTargetMusicXML(res.data.target_musicxml);
        }
        setArrangementIssues(res.data.issues);
        setHistoryFlags(res.data.can_undo, res.data.can_redo);
        setError(null);
      } else {
        setError(res.error ?? tr("toolbar.error.undo"));
      }
    } finally {
      setLoading(false);
    }
  };

  const doRedo = async () => {
    setLoading(true, tr("toolbar.loading.redo"));
    try {
      const res = await window.scoreArranger.engine.redo();
      if (res.ok && res.data) {
        if (res.data.target_musicxml) {
          setTargetMusicXML(res.data.target_musicxml);
        }
        setArrangementIssues(res.data.issues);
        setHistoryFlags(res.data.can_undo, res.data.can_redo);
        setError(null);
      } else {
        setError(res.error ?? tr("toolbar.error.redo"));
      }
    } finally {
      setLoading(false);
    }
  };

  return { doUndo, doRedo };
}
