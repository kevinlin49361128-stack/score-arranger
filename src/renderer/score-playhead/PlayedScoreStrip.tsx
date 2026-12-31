import './strip.css';
import {
  forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState,
  type CSSProperties, type KeyboardEvent, type PointerEvent, type Ref,
} from 'react';
import type { ScoreMap } from './scoreMap';

export interface PlayedScoreStripProps {
  /** Built after the renderer has drawn. Null while the score is loading. */
  map: ScoreMap | null;
  /** Performed position in quarter notes, read once per frame. It must be cheap and must not set state. */
  getPosition: () => number;
  /** True while the clock runs. When false, no frame loop runs. */
  playing: boolean;
  /** Receives the element that the notation renderer draws into. React never touches its children. */
  surfaceRef: Ref<HTMLDivElement>;
  /** The user moved the playhead. Move the app's clock; the strip reads it back through getPosition. */
  onSeek?: (performed: number) => void;
  /** A drag began or ended. Pause the sound during a drag if the app wants that. */
  onScrubChange?: (scrubbing: boolean) => void;
  /** Called at most once per bar change, for a bar counter or a page follower. */
  onMeasureChange?: (measureIndex: number, pass: number) => void;
  /** Playhead position as a fraction of the width. */
  playheadRatio?: number;
  /** 0 = played notes keep full strength, 1 = they disappear. */
  veilStrength?: number;
  paper?: 'dark' | 'light';
  /** Draw the notation in the strip's ink colour. Turn off if the score uses colours that mean something. */
  recolor?: boolean;
  /** Instrument names that stay at the left edge; y is in surface pixels. */
  staffLabels?: ReadonlyArray<{ text: string; y: number }>;
  /** Taller scores scroll vertically inside the strip. */
  maxHeight?: number | string;
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
}

export interface PlayedScoreStripHandle {
  /** Redraw now. Call it after moving the clock from outside while paused. */
  sync(): void;
}

/** A jump further than this many pixels between two frames glides instead of cutting. */
const JUMP = 48;
const GLIDE_MS = 180;
const DRAG_THRESHOLD = 5;

export const PlayedScoreStrip = forwardRef<PlayedScoreStripHandle, PlayedScoreStripProps>(function PlayedScoreStrip(props, ref) {
  const {
    map, getPosition, playing, surfaceRef, onSeek, onScrubChange, onMeasureChange,
    playheadRatio = 0.38, veilStrength = 0.7, paper = 'dark', recolor = true, staffLabels, maxHeight,
    ariaLabel = 'Score position', className, style,
  } = props;

  const root = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement | null>(null);
  const width = useRef(0);
  const lastX = useRef<number | null>(null);
  const glide = useRef<{ from: number; at: number } | null>(null);
  const lastBar = useRef('');
  const drag = useRef<{ id: number; startX: number; unrolled: number; moved: boolean } | null>(null);
  const [scrubbing, setScrubbing] = useState(false);

  // Handlers read the newest props without restarting the frame loop.
  const live = useRef({ map, getPosition, onSeek, onScrubChange, onMeasureChange, playheadRatio });
  live.current = { map, getPosition, onSeek, onScrubChange, onMeasureChange, playheadRatio };

  const setSurface = useCallback((el: HTMLDivElement | null) => {
    surface.current = el;
    if (typeof surfaceRef === 'function') surfaceRef(el);
    else if (surfaceRef) (surfaceRef as { current: HTMLDivElement | null }).current = el;
  }, [surfaceRef]);

  /** Writes one frame straight to the DOM. Returns true while a glide is still running. */
  const draw = useCallback((now: number): boolean => {
    const { map, getPosition, onMeasureChange, playheadRatio } = live.current;
    const el = surface.current;
    if (!map || !el) return false;
    const performed = map.clamp(getPosition());
    const x = map.xAt(performed);

    const previous = lastX.current;
    if (previous !== null && !drag.current?.moved && Math.abs(x - previous) > JUMP && !reducedMotion())
      glide.current = { from: previous - x, at: now };
    lastX.current = x;

    let offset = 0;
    if (glide.current) {
      const t = (now - glide.current.at) / GLIDE_MS;
      if (t >= 1 || drag.current?.moved) glide.current = null;
      else offset = glide.current.from * (1 - Math.max(0, t)) ** 3;
    }
    el.style.transform = `translate3d(${(width.current * playheadRatio - x - offset).toFixed(2)}px,0,0)`;

    const bar = map.measureAt(performed);
    const key = `${bar.index}:${bar.pass}`;
    if (key !== lastBar.current) {
      lastBar.current = key;
      onMeasureChange?.(bar.index, bar.pass);
    }
    const slider = root.current;
    if (slider) {
      const whole = String(Math.floor(performed));
      if (slider.getAttribute('aria-valuenow') !== whole) {
        slider.setAttribute('aria-valuenow', whole);
        slider.setAttribute('aria-valuetext', `${bar.index + 1}`);
      }
    }
    return glide.current !== null;
  }, []);

  const idleFrame = useRef(0);
  /** Draws now, and keeps drawing only for as long as a glide lasts. */
  const sync = useCallback(() => {
    cancelAnimationFrame(idleFrame.current);
    const step = (now: number) => { if (draw(now)) idleFrame.current = requestAnimationFrame(step); };
    step(performance.now());
  }, [draw]);
  useImperativeHandle(ref, () => ({ sync }), [sync]);

  // A new map means new geometry: start from it without gliding across the old one.
  useLayoutEffect(() => {
    lastX.current = null;
    glide.current = null;
    lastBar.current = '';
    sync();
  }, [map, sync]);
  useLayoutEffect(sync, [playheadRatio, sync]);

  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const measure = () => { width.current = el.clientWidth; sync(); };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [sync]);

  useEffect(() => {
    if (!playing) { sync(); return; }
    cancelAnimationFrame(idleFrame.current);
    let frame = requestAnimationFrame(function loop(now) {
      draw(now);
      frame = requestAnimationFrame(loop);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing, draw, sync]);
  useEffect(() => () => cancelAnimationFrame(idleFrame.current), []);

  const seek = (performed: number) => {
    const { map, onSeek } = live.current;
    if (!map || !onSeek) return;
    onSeek(map.clamp(performed));
    sync();
  };

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!map || !onSeek || drag.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    drag.current = { id: e.pointerId, startX: e.clientX, unrolled: map.unrolledAt(getPosition()), moved: false };
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId || !map) return;
    const dx = e.clientX - d.startX;
    if (!d.moved) {
      if (Math.abs(dx) < DRAG_THRESHOLD) return;
      d.moved = true;
      // The clock may have run on since the press; continue from where the score is now.
      d.unrolled = map.unrolledAt(getPosition());
      d.startX = e.clientX;
      e.currentTarget.setPointerCapture?.(e.pointerId);
      setScrubbing(true);
      onScrubChange?.(true);
      return;
    }
    seek(map.performedAtUnrolled(d.unrolled - dx));
  };
  const endDrag = (e: PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (d.moved) {
      setScrubbing(false);
      onScrubChange?.(false);
    } else if (!cancelled && map) {
      // A tap: bring the tapped place to the playhead.
      const now = getPosition();
      const left = e.currentTarget.getBoundingClientRect().left;
      seek(map.performedAtX(map.xAt(now) + (e.clientX - left - width.current * playheadRatio), now));
    }
  };

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!map || !onSeek) return;
    const now = map.clamp(getPosition());
    const bar = map.measureAt(now);
    const target =
      e.key === 'ArrowRight' ? now + 1
      : e.key === 'ArrowLeft' ? now - 1
      : e.key === 'PageDown' ? map.startOfStep(bar.step + 1)
      : e.key === 'PageUp' ? map.startOfStep(bar.offset > 0.5 ? bar.step : bar.step - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? map.length
      : null;
    if (target === null) return;
    e.preventDefault();
    seek(target);
  };

  const at = `${playheadRatio * 100}%`;
  return (
    <div
      ref={root}
      className={className ? `sp-strip ${className}` : 'sp-strip'}
      style={{ maxHeight, ...style }}
      data-paper={paper}
      data-recolor={recolor || undefined}
      data-scrubbing={scrubbing || undefined}
      role="slider"
      tabIndex={0}
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={map ? Math.ceil(map.length) : 0}
      aria-valuenow={0}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={e => endDrag(e, false)}
      onPointerCancel={e => endDrag(e, true)}
      onKeyDown={onKeyDown}
    >
      <div className="sp-scroll" style={{ maxHeight }}>
        <div className="sp-body">
          <div className="sp-surface" ref={setSurface} />
          <div className="sp-veil" style={{ width: at, opacity: veilStrength }} />
          {staffLabels?.map(l => <span key={`${l.text}@${l.y}`} className="sp-label" style={{ top: l.y }}>{l.text}</span>)}
          <div className="sp-line" style={{ left: at }} />
        </div>
      </div>
    </div>
  );
});

function reducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}
