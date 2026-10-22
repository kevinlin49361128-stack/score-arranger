import { t } from "../utils/i18n";
import { TodaysPicks } from "./TodaysPicks";

/** 尚未載入樂譜時的空狀態: 品牌、開啟/試用按鈕、今日推薦 (僅原譜面板)。 */
export function ScoreEmptyState({ label }: { label?: string }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        height: "100%",
        minHeight: 240,
        gap: 12,
        userSelect: "none",
      }}
    >
      <div
        className="fx-breathe"
        style={{
          fontSize: 88,
          lineHeight: 1,
          color: "var(--fg-tertiary)",
        }}
      >
        𝄞
      </div>
      <div
        style={{
          fontFamily: "Georgia, 'Songti TC', serif",
          fontSize: 17,
          color: "var(--fg-muted)",
          letterSpacing: "0.03em",
        }}
      >
        Score Arranger
      </div>
      <div style={{ fontSize: 13, color: "var(--fg-tertiary)" }}>
        {t("scoreViewer.empty")}
      </div>
      {/* 功能按鈕 — 直接走捷徑, 不必先找 toolbar.
          CustomEvent 解耦: Toolbar 自己 useEffect listen,
          避免 ScoreViewer 跟它們耦合。 */}
      <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
        <button
          type="button"
          onClick={() => {
            window.dispatchEvent(
              new CustomEvent("sa:request-open-score"),
            );
          }}
          style={{
            padding: "7px 16px",
            fontSize: 13,
            borderRadius: 6,
            border: "1px solid var(--border)",
            background: "var(--accent)",
            color: "var(--accent-fg)",
            cursor: "pointer",
            fontWeight: 500,
          }}
        >
          {t("scoreViewer.empty.openScore")}
        </button>
        <button
          type="button"
          onClick={() => {
            window.dispatchEvent(
              new CustomEvent("sa:request-open-preset-library"),
            );
          }}
          style={{
            padding: "7px 16px",
            fontSize: 13,
            borderRadius: 6,
            border: "1px solid var(--border)",
            background: "var(--button-bg)",
            color: "var(--button-fg)",
            cursor: "pointer",
          }}
        >
          {t("scoreViewer.empty.trySample")}
        </button>
      </div>
      {/* 0.1.47 C3: 今日推薦 — 只在 source panel 顯示 (label 判別),
          避免兩個 panel 同時出現 redundant 推薦. */}
      {label === "Source" && <TodaysPicks />}
    </div>
  );
}
