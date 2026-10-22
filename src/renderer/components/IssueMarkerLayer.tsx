import type { IssueFix, IssueMarker } from "./ScoreViewer";

interface MeasureBox {
  measure: number;
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Props {
  issueMarkers: IssueMarker[] | undefined;
  overlayBoxes: MeasureBox[];
  openIssueMeasure: number | null;
  setOpenIssueMeasure: (measure: number | null) => void;
  onApplyFix?: (fix: IssueFix) => void;
}

export function IssueMarkerLayer({
  issueMarkers, overlayBoxes, openIssueMeasure, setOpenIssueMeasure, onApplyFix,
}: Props) {
  return (
    <>
    {/* 0.1.90: 行內 issue 標記 + 玻璃 Quick Fix 氣泡 —
        重用 overlayBoxes 座標 (隨譜面捲動), 點 ⚠ 開氣泡就地修。 */}
    {(issueMarkers ?? []).map((mk) => {
      const box = overlayBoxes.find((b) => b.measure === mk.measure);
      if (!box) return null;
      const pinColor =
        mk.severity === "error"
          ? "var(--error-fg)"
          : mk.severity === "warning"
            ? "var(--warning-fg)"
            : "var(--info-fg)";
      const open = openIssueMeasure === mk.measure;
      return (
        <div key={`issue-${mk.measure}`}>
          <button
            type="button"
            onClick={() =>
              setOpenIssueMeasure(open ? null : mk.measure)
            }
            title={mk.label}
            style={{
              position: "absolute",
              left: box.left + box.width - 11,
              top: box.top - 11,
              width: 22,
              height: 22,
              borderRadius: "50%",
              border: "none",
              background: pinColor,
              color: "#1a1510",
              fontSize: 12,
              lineHeight: "22px",
              textAlign: "center",
              cursor: "pointer",
              pointerEvents: "auto",
              boxShadow: "var(--elev-1)",
              zIndex: 6,
            }}
          >
            {mk.severity === "info" ? "i" : "!"}
          </button>
          {open && (
            <div
              className="sa-glass"
              style={{
                position: "absolute",
                // 錨在 ⚠ pin 旁 (pin 在小節右上 box.top-11): 氣泡右緣對齊 pin、
                // 開在 pin 正下方。不再用 box.top+box.height (高小節如鋼琴/吉他
                // 大譜表會把氣泡推到面板外被裁掉)。left 夾住不溢出左邊。
                left: Math.max(4, box.left + box.width - 230),
                top: box.top + 14,
                width: 244,
                borderRadius: "var(--r-m)",
                padding: 13,
                pointerEvents: "auto",
                zIndex: 7,
                animation: "popin .2s var(--ease-spring)",
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  gap: 7,
                  marginBottom: 9,
                }}
              >
                <span
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: "50%",
                    background: pinColor,
                    flexShrink: 0,
                  }}
                />
                <span
                  style={{
                    fontWeight: 600,
                    fontSize: 13,
                    color: "var(--fg-primary)",
                    flex: 1,
                  }}
                >
                  {mk.label}
                </span>
                <button
                  type="button"
                  onClick={() => setOpenIssueMeasure(null)}
                  style={{
                    border: "none",
                    background: "transparent",
                    color: "var(--fg-muted)",
                    cursor: "pointer",
                    fontSize: 14,
                    lineHeight: 1,
                  }}
                >
                  ✕
                </button>
              </div>
              {mk.fixes.length > 0 && (
                <div
                  style={{ display: "flex", flexWrap: "wrap", gap: 6 }}
                >
                  {mk.fixes.map((fix, fi) => (
                    <button
                      type="button"
                      key={`${mk.measure}-fix-${fi}`}
                      onClick={() => {
                        onApplyFix?.(fix);
                        setOpenIssueMeasure(null);
                      }}
                      className="sa-lift"
                      style={{
                        fontSize: 12,
                        padding: "5px 11px",
                        borderRadius: "var(--r-s)",
                        border: "1px solid var(--glass-border)",
                        background: "var(--bg-hover)",
                        color: "var(--accent)",
                        fontWeight: 600,
                        cursor: "pointer",
                      }}
                    >
                      {fix.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      );
    })}
    </>
  );
}
