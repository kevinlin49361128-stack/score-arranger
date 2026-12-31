/**
 * PlaybackScoreStrip — 播放進度譜
 *
 * 樂譜排成一行, 在固定的播放線下捲動: 線左邊 (播過) 變暗, 線右邊 (未播) 全亮。
 * 可拖動或點音符移動播放位置。
 *
 * 用自己的 OSMD 實例, 不碰 ScoreViewer 那份 — 單行排版會改掉整份譜的版面。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import { alignBars } from "../score-playhead/alignBars";
import { type DrawnStrip, drawStrip, type OsmdLike, stripOptions } from "../score-playhead/osmdStrip";
import { PlayedScoreStrip, type PlayedScoreStripHandle } from "../score-playhead/PlayedScoreStrip";
import { ScoreMap } from "../score-playhead/scoreMap";
import { usePlaybackClock } from "../stores/playbackClockStore";
import { useSessionStore } from "../stores/sessionStore";
import { toSoundingPitchXML } from "../utils/displayPitch";
import { t, useLocale } from "../utils/i18n";

const VISIBLE_KEY = "score-arranger.progress-strip";

/** 顯示與否記在本機; 預設顯示 */
export function useStripVisible(): [boolean, (visible: boolean) => void] {
  const [visible, setVisible] = useState(() => {
    try { return localStorage.getItem(VISIBLE_KEY) !== "0"; } catch { return true; }
  });
  const change = useCallback((next: boolean) => {
    setVisible(next);
    try { localStorage.setItem(VISIBLE_KEY, next ? "1" : "0"); } catch { /* 無痕模式 */ }
  }, []);
  return [visible, change];
}

/** 與 ScoreViewer 相同的大譜門檻: 排版會卡住畫面, 由使用者決定要不要 */
function isLarge(xml: string): boolean {
  return xml.length > 2_000_000 || (xml.match(/<measure\b/g)?.length ?? 0) > 600;
}

const zoomForStaves = (staves: number) => (staves <= 3 ? 0.85 : staves <= 6 ? 0.7 : 0.55);

export function PlaybackScoreStrip({ side }: { side: "source" | "target" }) {
  useLocale();
  const sourceXml = useSessionStore((s) => s.sourceMusicXML);
  const targetXml = useSessionStore((s) => s.targetMusicXML);
  const pitchMode = useSessionStore((s) => s.displayPitchMode);
  const sliced = useSessionStore((s) => s.sourceSlice !== null) && side === "source";
  const activeClock = usePlaybackClock((s) => s.clock);
  const running = usePlaybackClock((s) => s.running);
  const clock = activeClock?.side === side ? activeClock : null;

  const xml = useMemo(() => {
    if (side === "source") return sliced ? null : sourceXml;
    return pitchMode === "sounding" ? toSoundingPitchXML(targetXml) : targetXml;
  }, [side, sliced, sourceXml, targetXml, pitchMode]);

  const host = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<DrawnStrip | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [approvedXml, setApprovedXml] = useState<string | null>(null);
  const waiting = !!xml && isLarge(xml) && approvedXml !== xml;

  useEffect(() => {
    const element = host.current;
    setDrawn(null);
    setError(null);
    element?.replaceChildren();
    if (!element || !xml || waiting) return;
    let cancelled = false;
    // 讓主譜面先畫完, 連續編輯時也只排最後一次
    const timer = window.setTimeout(async () => {
      try {
        const osmd = new OpenSheetMusicDisplay(element, { ...stripOptions });
        await osmd.load(xml);
        if (cancelled) return;
        const staves = osmd.Sheet.Instruments.reduce((n, i) => n + i.Staves.length, 0);
        const strip = drawStrip(osmd as unknown as OsmdLike, { zoom: zoomForStaves(staves) });
        setDrawn(strip);
      } catch (e) {
        if (cancelled) return;
        console.error("[PlaybackScoreStrip] layout failed:", e);
        element.replaceChildren();
        setError(e instanceof Error ? e.message : String(e));
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [xml, waiting]);

  // 開始播放後, 用 MIDI 核對每小節的實際長度 (匯出的譜會把弱起、反覆切開的小節補滿休止符)
  const map = useMemo(() => {
    if (!drawn) return null;
    if (!clock) return drawn.map;
    const lengths = alignBars(drawn.geometry.measures, clock.onsets);
    return new ScoreMap({
      measures: drawn.geometry.measures.map((m, i) => ({ ...m, length: lengths[i] ?? m.length })),
    });
  }, [drawn, clock]);

  const getPosition = useCallback(() => clock?.position() ?? 0, [clock]);

  // 暫停時從別處移動 (進度條、回到開頭) 不會有畫面迴圈, 要主動重畫一次
  const strip = useRef<PlayedScoreStripHandle>(null);
  useEffect(() => {
    if (running || !clock) return;
    return useSessionStore.subscribe((now, before) => {
      if (now.playbackProgress !== before.playbackProgress) strip.current?.sync();
    });
  }, [running, clock]);

  const message = sliced
    ? t("progressStrip.sliced")
    : error
      ? t("progressStrip.failed", { message: error })
      : waiting
        ? t("progressStrip.large")
        : xml && !drawn
          ? t("progressStrip.drawing")
          : null;

  return (
    <section className="progress-strip" aria-label={t("progressStrip.toggle")}>
      <PlayedScoreStrip
        ref={strip}
        map={map}
        getPosition={getPosition}
        playing={running && clock !== null}
        surfaceRef={host}
        onSeek={clock?.seek}
        onScrubChange={clock?.scrub}
        staffLabels={drawn && drawn.staffLabels.length > 1 ? drawn.staffLabels : undefined}
        maxHeight="min(34vh, 320px)"
        ariaLabel={t("progressStrip.position")}
      />
      {message && (
        <p className="progress-strip-message" role="status">
          {message}
          {waiting && (
            <button type="button" onClick={() => setApprovedXml(xml)}>{t("progressStrip.draw")}</button>
          )}
        </p>
      )}
    </section>
  );
}
