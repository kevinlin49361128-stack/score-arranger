import { useSessionStore } from "../stores/sessionStore";
import { t, useLocale } from "../utils/i18n";

function requestAction(name: string) {
  window.dispatchEvent(new CustomEvent(name));
}

export function SetupHint() {
  useLocale();
  const sourcePath = useSessionStore((s) => s.sourcePath);
  const isLoading = useSessionStore((s) => s.isLoading);
  const refining = useSessionStore((s) => s.refining);

  if (sourcePath) {
    const name = sourcePath.startsWith("corpus:")
      ? sourcePath.slice(7)
      : sourcePath.split(/[\\/]/).pop();
    return (
      <section className="setup-next" aria-labelledby="setup-next-title">
        <span className="workspace-eyebrow">{t("workspace.loaded")}</span>
        <h2 id="setup-next-title" title={sourcePath}>{name}</h2>
        <p>{t("workspace.next.description")}</p>
        <div className="workspace-actions">
          <button type="button" className="workspace-button workspace-button-primary"
            disabled={isLoading || refining} onClick={() => requestAction("sa:request-arrange")}>
            {t("workspace.arrange")}
          </button>
          <button type="button" className="workspace-button"
            disabled={isLoading} onClick={() => requestAction("sa:request-analyze")}>
            {t("workspace.analyze")}
          </button>
        </div>
        <p className="workspace-note">{t("workspace.next.hint")}</p>
      </section>
    );
  }

  return (
    <main className="workspace-welcome" aria-labelledby="workspace-title">
      <div className="workspace-welcome-content">
        <span className="workspace-eyebrow">Score Arranger</span>
        <h1 id="workspace-title">{t("workspace.welcome.title")}</h1>
        <p className="workspace-intro">{t("workspace.welcome.description")}</p>
        <div className="workspace-import">
          <h2>{t("workspace.import.title")}</h2>
          <p>{t("workspace.import.description")}</p>
          <div className="workspace-actions">
            <button type="button" className="workspace-button workspace-button-primary"
              disabled={isLoading} onClick={() => requestAction("sa:request-open-score")}>
              {t("workspace.import.action")}
            </button>
            <button type="button" className="workspace-button"
              disabled={isLoading} onClick={() => requestAction("sa:request-open-repertoire")}>
              {t("workspace.sample.action")}
            </button>
          </div>
          <p className="workspace-note">{t("workspace.import.formats")}</p>
        </div>
        <ol className="workspace-steps">
          {(["import", "arrange", "review"] as const).map((step, index) => (
            <li key={step}>
              <span className="workspace-step-number" aria-hidden="true">0{index + 1}</span>
              <div>
                <h2>{t(`workspace.step.${step}`)}</h2>
                <p>{t(`workspace.step.${step}.description`)}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </main>
  );
}
