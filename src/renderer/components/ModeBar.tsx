import type { AppMode } from "../stores/sessionStore";
import { useSessionStore } from "../stores/sessionStore";
import { t, useLocale } from "../utils/i18n";

const MODES: AppMode[] = ["setup", "analyze", "arrange", "transcribe", "refine", "export"];

export function ModeBar() {
  useLocale();
  const mode = useSessionStore((s) => s.mode);
  const setMode = useSessionStore((s) => s.setMode);
  const issues = useSessionStore((s) => s.arrangementIssues);
  const issueCount = issues.filter(
    (issue) => issue.severity === "error" || issue.severity === "warning",
  ).length;

  return (
    <nav className="workspace-modebar" aria-label={t("workspace.workflow")}>
      <div className="workspace-modes">
        {MODES.map((id, index) => (
          <button type="button" key={id} className="workspace-mode"
            onClick={() => setMode(id)}
            aria-current={mode === id ? "page" : undefined}
            aria-label={id === "refine" && issueCount > 0
              ? `${t("modebar.refine")} · ${t("modebar.refine.issueBadge", { count: issueCount })}`
              : t(`modebar.${id}`)}
            title={t(`modebar.${id}.desc`)}>
            <span className="workspace-mode-number" aria-hidden="true">{index + 1}</span>
            {t(`modebar.${id}`)}
            {id === "refine" && issueCount > 0 && (
              <span className="workspace-mode-badge" aria-hidden="true">{issueCount}</span>
            )}
          </button>
        ))}
      </div>
      <button type="button" className="workspace-command"
        onClick={() => window.dispatchEvent(new CustomEvent("sa:request-command-palette"))}>
        {t("workspace.commands")}
        <kbd>{navigator.platform.includes("Mac") ? "⌘ K" : "Ctrl K"}</kbd>
      </button>
    </nav>
  );
}
