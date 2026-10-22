/**
 * ScoreViewer — OSMD 樂譜渲染元件
 *
 * Phase 1 已實作:
 * - 接受 MusicXML 字串渲染
 * - 透過 forwardRef 暴露捲動容器 (供 useScrollSync 使用)
 * - 接受 highlightedMeasure prop, 自動捲到該小節
 * - 整合主題: OSMD defaultColor* 隨 dark/light 改變
 */

import { scoreMeasureIndex, scoreMeasureNumber } from "../workbench/scoreMeasure";
import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { OpenSheetMusicDisplay } from "opensheetmusicdisplay";
import { useSessionStore } from "../stores/sessionStore";
import { t, useLocale } from "../utils/i18n";
import { TodaysPicks } from "./TodaysPicks";

interface ScoreViewerProps {
  paper?: boolean;
  syncScroll?: boolean;
  musicXmlContent: string | null;
  label?: string;
  /** 來自 IssuePanel 等的點選高亮 (平滑捲動) */
  highlightedMeasure?: number | null;
  /** Flash 觸發計數, 每次遞增就重新閃一次, 用於連點同一小節 */
  highlightFlashTick?: number;
  /** 播放中的當前小節 (即時捲動, 不平滑以避免延遲)。
   * source / target 兩個面板都會顯示播放游標 — 播改編譜時原譜游標亦同步
   * 移動, 方便逐小節對照。 */
  playbackMeasure?: number | null;
  /** 使用者點選譜面上的小節時觸發.
   *
   * hint.approxPitch: 依照點擊 y 位置估算的 MIDI 音高, 讓編輯器可預選最接近的音。
   * (僅是粗估, 由 staff 的高度線性對應 C2..C6)
   */
  onMeasureClick?: (
    measure: number,
    hint?: { approxPitch?: number },
  ) => void;
  /** 使用者在譜面上垂直拖曳音符 → 立即 transpose 該音符 */
  onNoteDrag?: (
    measure: number,
    approxPitch: number,
    semitones: number,
  ) => void;
  /** 自動縮放的主導面板 (避免雙面板互相覆蓋) */
  isAutoFitReference?: boolean;
  /** 尚無改編譜時，原譜依寬度分行，避免單一面板放大成長條譜。 */
  pageView?: boolean;
  previewZoom?: number;
  /** 每小節難度分數 1-5, 用於熱圖渲染 (target panel 用) */
  measureDifficulty?: Map<number, number>;
  /** A/B Diff 模式: 標記為「與另一版本不同」的小節 */
  diffMeasures?: Set<number>;
  /** 編輯套用後要閃光的小節範圍 — 變動小節閃光特效 (target panel 用) */
  editFlash?: { start: number; end: number; tick: number } | null;
  /** 0.1.90: 行內 issue 標記 — 在問題小節掛 ⚠, 點開玻璃氣泡帶 Quick Fix */
  issueMarkers?: IssueMarker[];
  /** Quick Fix 按下 — 帶齊 engine.applySuggestion 所需參數, 由父層套用 */
  onApplyFix?: (fix: IssueFix) => void;
  /** 0.1.90 S3: 套用方向性修復 (移八度) 後, 在該小節放一個 ↑/↓ ghost 提示 */
  fixGhost?: { measure: number; direction: "up" | "down"; tick: number } | null;
}

/** 一個就地可套的修復 — 已帶齊 engine.applySuggestion 參數 (無歧義) */
export interface IssueFix {
  label: string;
  partId: string;
  measure: number;
  voiceId: number | null;
  eventIndex: number | null;
  code: string;
}

/** 某小節的問題標記 (可含多個 fix) */
export interface IssueMarker {
  measure: number;
  severity: "error" | "warning" | "info";
  /** 問題的人類標籤 (父層用 i18n 解析好再傳, ScoreViewer 不碰 i18n) */
  label: string;
  fixes: IssueFix[];
}

interface FlashBox {
  left: number;
  top: number;
  width: number;
  height: number;
  /** key for React 重渲動畫重啟 */
  key: number;
}

const LIGHT_COLORS = {
  defaultColorMusic: "#000000",
  defaultColorStem: "#000000",
  defaultColorRest: "#000000",
  defaultColorLabel: "#000000",
  defaultColorTitle: "#000000",
  pageBackgroundColor: "#faf8f2",
};
const DARK_COLORS = {
  defaultColorMusic: "#e8e8ea",
  defaultColorStem: "#e8e8ea",
  defaultColorRest: "#e8e8ea",
  defaultColorLabel: "#e8e8ea",
  defaultColorTitle: "#f5f5f7",
  pageBackgroundColor: "#2e2c28",
};

export const ScoreViewer = forwardRef<HTMLDivElement, ScoreViewerProps>(
  function ScoreViewer(
    {
      musicXmlContent,
      paper = false, syncScroll = false,
      label,
      highlightedMeasure,
      highlightFlashTick,
      playbackMeasure,
      onMeasureClick,
      onNoteDrag,
      measureDifficulty,
      diffMeasures,
      editFlash,
      isAutoFitReference,
      pageView = false,
      previewZoom,
      issueMarkers,
      onApplyFix,
      fixGhost,
    },
    forwardedRef,
  ) {
    useLocale();
    /** 0.1.90: 哪個小節的 issue 氣泡開著 (null = 全關) */
    const [openIssueMeasure, setOpenIssueMeasure] = useState<number | null>(
      null,
    );
    /** 0.1.90 S3: 方向性修復 ghost (移八度後 ↑/↓ 光暈) */
    const [fixGhostBox, setFixGhostBox] = useState<
      (FlashBox & { direction: "up" | "down" }) | null
    >(null);
    const fixGhostTimerRef = useRef<number | null>(null);
    const containerRef = useRef<HTMLDivElement>(null);
    const osmdContainerRef = useRef<HTMLDivElement>(null);
    const osmdRef = useRef<OpenSheetMusicDisplay | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [flashBox, setFlashBox] = useState<FlashBox | null>(null);
    /** 變動小節閃光 — 編輯套用後閃一段範圍的小節 */
    const [editFlashBoxes, setEditFlashBoxes] = useState<FlashBox[]>([]);
    /** 改編完成揭示 — 譜面由無→有時播一次淡入上滑 */
    const [revealing, setRevealing] = useState(false);
    const [crossfading, setCrossfading] = useState(false);
    const prevContentRef = useRef<string | null>(null);
    /** 播放游標 — 自繪 measure 級 overlay (取代被深色背景蓋掉的 OSMD <img> cursor) */
    const [playbackBox, setPlaybackBox] = useState<FlashBox | null>(null);
    /** 持久「選取小節」高亮 — 點 issue / 點小節後留著, 直到下次點別處 */
    const [selectedBox, setSelectedBox] = useState<FlashBox | null>(null);
    // 拖曳狀態: 顯示中的 ghost tooltip (像素位置 + 語意 semitones)
    const [dragGhost, setDragGhost] = useState<
      { x: number; y: number; semitones: number } | null
    >(null);
    // 拖曳起點 ref (避免 closure)
    const dragStartRef = useRef<
      | { x: number; y: number; measure: number; approxPitch: number }
      | null
    >(null);
    const flashTimerRef = useRef<number | null>(null);
    const editFlashTimerRef = useRef<number | null>(null);
    const appTheme = useSessionStore((s) => s.theme);
    const theme = paper ? "light" : appTheme;
    const workspaceZoom = useSessionStore((s) => s.zoom);
    const zoom = previewZoom ?? workspaceZoom;
    const setZoom = useSessionStore((s) => s.setZoom);
    const autoFit = useSessionStore((s) => s.autoFit);
    const panelLayout = useSessionStore((s) => s.panelLayout);
    const fillView = useSessionStore((s) => s.fillView);
    // 上下排列時 → 改用 ribbon 模式 (單行水平卷軸);
    // B4 Fill View 開啟時強制 page 模式 (系統換行堆疊, 看最多小節)。
    const isRibbon = !pageView && !fillView && panelLayout === "vertical";
    // 防止 autoFit 在多面板間競爭: 只讓有 musicXml 的第一個 panel 主導
    // 簡化: 以 containerRef 寬度為基準
    const autoFitIterRef = useRef(0);
    const selectedMeasureRef = useRef(highlightedMeasure);
    selectedMeasureRef.current = highlightedMeasure;

    useImperativeHandle(forwardedRef, () => containerRef.current!, []);

    useEffect(() => {
      const node=containerRef.current; if(!node||!syncScroll)return;
      let receiving=false, frame=0;
      const send=()=>{if(receiving)return;window.dispatchEvent(new CustomEvent('sa:score-scroll',{detail:{sender:node,x:node.scrollLeft/Math.max(1,node.scrollWidth-node.clientWidth),y:node.scrollTop/Math.max(1,node.scrollHeight-node.clientHeight)}}));};
      const receive=(event:Event)=>{const data=(event as CustomEvent<{sender:HTMLElement;x:number;y:number}>).detail;if(data.sender===node||!node.clientWidth)return;receiving=true;node.scrollLeft=data.x*Math.max(0,node.scrollWidth-node.clientWidth);node.scrollTop=data.y*Math.max(0,node.scrollHeight-node.clientHeight);cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{receiving=false;});};
      node.addEventListener('scroll',send);window.addEventListener('sa:score-scroll',receive);
      return()=>{node.removeEventListener('scroll',send);window.removeEventListener('sa:score-scroll',receive);cancelAnimationFrame(frame);};
    },[syncScroll]);
    // The integrated workbench resizes panes without resizing the window.
    useEffect(()=>{
      const container=containerRef.current;if(!paper||!container)return;
      let previous=0,frame=0;
      const observer=new ResizeObserver(()=>{const width=container.clientWidth;if(width<20||Math.abs(width-previous)<1)return;previous=width;cancelAnimationFrame(frame);frame=requestAnimationFrame(()=>{try{if(loadedXmlRef.current){osmdRef.current?.render();setFlashBox(null);recomputeOverlayBoxes();const measure=selectedMeasureRef.current;if(measure!=null)setSelectedBox(getMeasureBox(measure));}}catch{/* render effect reports content errors */}});});
      observer.observe(container);return()=>{observer.disconnect();cancelAnimationFrame(frame);};
    },[paper,zoom]);
    // 初始化 OSMD
    useEffect(() => {
      if (!osmdContainerRef.current) return;
      if (osmdRef.current) return;
      const colors = theme === "dark" ? DARK_COLORS : LIGHT_COLORS;
      osmdRef.current = new OpenSheetMusicDisplay(osmdContainerRef.current, {
        autoResize: true,
        backend: "svg",
        drawTitle: !paper,
        drawComposer: !paper,
        drawPartNames: true,
        // 關鍵: 關掉 OSMD 自動 follow, 否則 cursor.next() 會呼叫 scrollIntoView
        // 把整個容器 (有時甚至 window) 一路滾到 cursor 位置, 跟我們的
        // scrollToMeasure 衝突 → 表現為 "一播放就滾到底".
        followCursor: false,
        ...colors,
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // 紀錄目前已 load 的 xml, 避免重複 load 引發 race
    const loadedXmlRef = useRef<string | null>(null);

    /**
     * 載入 + 渲染。分兩階段:
     *   1. 若 musicXmlContent 變了, 才呼叫 load(); 否則跳過 (load 慢)
     *   2. 永遠呼叫 setOptions + render() 套用最新 zoom / ribbon 設定
     *
     * 大譜保護:
     *   - MusicXML > 2MB 或預估 measure 數 > 600 → 強制 page mode (停用 ribbon)
     *   - 預估 measure 數 > 600 → 跳過 autoFit (避免兩次重渲染)
     */
    useEffect(() => {
      let cancelled = false;
      const run = async () => {
        const osmd = osmdRef.current;
        if (!osmd || !musicXmlContent) return;

        // 估算大小: 用字串長度 + measure 標籤次數
        const xmlSize = musicXmlContent.length;
        const measureMatches = musicXmlContent.match(/<measure\b/g);
        const measureCount = measureMatches?.length ?? 0;
        const isHuge = xmlSize > 2_000_000 || measureCount > 600;
        // 保留使用者選擇的 ribbon (上下排列時依然走 ribbon, 不再強制翻成 page)
        // 大譜的保護改為: 關 autoFit + 強制較低 zoom, 避免雙重 render 卡死
        const effectiveRibbon = isRibbon;
        const allowAutoFit = !isHuge && autoFit;
        try {
          setError(null);
          osmd.setOptions({
            renderSingleHorizontalStaffline: effectiveRibbon,
            followCursor: false,  // 強制再關一次, 避免舊 instance HMR 後殘留 true
          } as any);
          // 直接寫 property 雙保險
          (osmd as unknown as { FollowCursor?: boolean }).FollowCursor = false;
          if (loadedXmlRef.current !== musicXmlContent) {
            if (isHuge) {
              console.warn(
                `[ScoreViewer] huge score detected ` +
                `(xml=${(xmlSize / 1e6).toFixed(1)}MB, ` +
                `~${measureCount} measures) — ` +
                `forcing page mode + disabling autoFit`,
              );
            }
            await osmd.load(musicXmlContent);
            if (cancelled) return;
            loadedXmlRef.current = musicXmlContent;
          }
          // load() 會將縮放重設為 1，必須在載入後套用並通知排版引擎。
          osmd.Zoom = isHuge ? Math.min(zoom, 0.4) : zoom;
          osmd.render();
          if (cancelled) return;
          const cursor = (osmd as unknown as {
            cursor?: { hide: () => void; reset: () => void };
          }).cursor;
          cursor?.hide?.();
          if (allowAutoFit && isAutoFitReference) {
            scheduleAutoFit();
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error("[ScoreViewer] OSMD render failed:", e);
          setError(t("scoreViewer.error.renderFailed", { message: msg }));
        }
      };
      run();
      return () => {
        cancelled = true;
      };
    }, [musicXmlContent, zoom, isRibbon, autoFit, isAutoFitReference]);

    /**
     * 量測 SVG vs container, 計算 fit 縮放比例。
     *
     * - isRibbon=true (上下排列): 不應垂直卷軸 → 以「高度」為主
     * - isRibbon=false (左右排列): 不應水平卷軸 → 以「寬度」為主
     *
     * 用一次性 rAF 排程, 最多 3 次迭代收斂 (防止無限循環)。
     */
    const scheduleAutoFit = () => {
      if (autoFitIterRef.current > 3) {
        autoFitIterRef.current = 0;
        return;
      }
      autoFitIterRef.current++;
      // 延後 80ms 讓 OSMD 完成 SVG 內部的 layout (避免抓到 transient 0 高度)
      window.setTimeout(() => {
        const container = containerRef.current;
        const osmdEl = osmdContainerRef.current;
        if (!container || !osmdEl) return;
        const svg = osmdEl.querySelector("svg");
        if (!svg) return;
        const svgRect = svg.getBoundingClientRect();
        const containerRect = container.getBoundingClientRect();
        // Safety: 任一維度過小代表還沒 layout 完, 跳過此次
        if (
          svgRect.width < 20 || svgRect.height < 20
          || containerRect.width < 20 || containerRect.height < 20
        ) {
          autoFitIterRef.current = 0;
          return;
        }
        const PAD = 32;
        let factor: number;
        if (isRibbon) {
          const avail = containerRect.height - PAD;
          if (avail <= 0) return;
          factor = avail / svgRect.height;
        } else {
          const avail = containerRect.width - PAD;
          if (avail <= 0) return;
          factor = avail / svgRect.width;
        }
        // factor 異常 (NaN / inf / 過大) → 跳過
        if (!Number.isFinite(factor) || factor <= 0 || factor > 10) {
          autoFitIterRef.current = 0;
          return;
        }
        // 已經夠接近 → 不動
        if (factor > 0.95 && factor < 1.05) {
          autoFitIterRef.current = 0;
          return;
        }
        const newZoom = Math.max(
          0.3,
          Math.min(2.0, zoom * factor * 0.98),
        );
        // 若被 clamp 在邊界, 或變化太小, 停止
        if (newZoom === zoom || Math.abs(newZoom - zoom) < 0.02) {
          autoFitIterRef.current = 0;
          return;
        }
        setZoom(newZoom);
      }, 80);
    };

    // 視窗或 panel 尺寸變化 → 重新 autofit
    useEffect(() => {
      if (!autoFit || !isAutoFitReference) return;
      const container = containerRef.current;
      if (!container) return;
      const ro = new ResizeObserver(() => {
        autoFitIterRef.current = 0;
        scheduleAutoFit();
      });
      ro.observe(container);
      return () => ro.disconnect();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [autoFit, isAutoFitReference, isRibbon]);

    /**
     * 滾輪處理:
     *  - ⌘ / Ctrl + 滾輪 → 縮放 (Trackpad pinch 在 macOS 也以 ctrlKey 標記)
     *  - ribbon 模式: deltaY 無垂直可捲時 → 轉為水平捲動 (普通滾鼠也能跟著譜走)
     *  - MX Master 3S 等橫向滾輪的 deltaX → 原生即可水平捲動, 但確保 ribbon
     *    模式下 OSMD svg 不會吃掉事件
     *
     * 用 native addEventListener({ passive: false }) 才能在需要時 preventDefault。
     */
    useEffect(() => {
      const container = containerRef.current;
      if (!container) return;
      const onWheel = (e: WheelEvent) => {
        // ⌘ + 滾輪 / pinch zoom → 縮放
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          // 手動縮放 → 自動關 autoFit (否則一秒就被覆寫)
          const state = useSessionStore.getState();
          if (state.autoFit) state.toggleAutoFit();
          const step = e.deltaY < 0 ? 0.05 : -0.05;
          state.setZoom(state.zoom + step);
          return;
        }

        // ribbon: 把純垂直滾輪轉成水平 (滑鼠中鍵沒橫向輪的人也能跟譜)
        if (isRibbon) {
          const canScrollH = container.scrollWidth > container.clientWidth;
          const canScrollV = container.scrollHeight > container.clientHeight;
          // 純 deltaY (無 deltaX) 且容器水平可捲, 垂直不可捲 → 轉為水平
          // (若兩個都可捲, 保留原行為讓使用者選)
          if (canScrollH && !canScrollV
              && e.deltaY !== 0 && e.deltaX === 0) {
            e.preventDefault();
            container.scrollLeft += e.deltaY;
            return;
          }
        }
        // 其他情況 (含 MX Master 3S 的 deltaX) → 原生處理
      };
      container.addEventListener("wheel", onWheel, { passive: false });
      return () => container.removeEventListener("wheel", onWheel);
    }, [isRibbon]);

    // 主題切換 → 更新 OSMD 顏色並重渲染 (若已載入內容)
    useEffect(() => {
      const osmd = osmdRef.current;
      if (!osmd) return;
      const colors = theme === "dark" ? DARK_COLORS : LIGHT_COLORS;
      osmd.setOptions({ ...colors, drawTitle: !paper, drawComposer: !paper });
      // 僅在已載入內容時重渲染
      if (musicXmlContent) {
        try {
          osmd.render();
        } catch {
          /* ignore */
        }
      }
    }, [theme, musicXmlContent, paper]);

    /**
     * 捲動到指定小節.
     *
     * 策略改進 (vs 舊版比例近似):
     *  - 用 OSMD MeasureList 的真實 bounding box, 不是 ratio approximation
     *  - 智慧檢查: 只有當小節已經/即將離開 viewport 才捲, 否則不動
     *  - "alwaysCenter" 模式 (給 highlight click 用): 強制把小節移到視窗中心
     *  - 播放時用「將出視窗就推進」策略, 避免每個 tick 都強制居中造成抖動
     */
    /**
     * 捲動到指定小節.
     *
     * 用 *螢幕座標* (getBoundingClientRect) 比對, 不再用 offsetLeft 鏈式加法
     * (那種寫法對於有 padding/scroll/transform 的容器易出錯)。
     */
    const scrollToMeasure = (
      measureNumber: number,
      behavior: ScrollBehavior,
      alwaysCenter: boolean = false,
    ) => {
      // Emergency disable: 在 console 設 window.__SA_DISABLE_SCROLL = true 即可關
      if ((window as unknown as { __SA_DISABLE_SCROLL?: boolean })
        .__SA_DISABLE_SCROLL) return;
      if (!osmdRef.current || !containerRef.current) return;
      const container = containerRef.current;
      const osmdEl = osmdContainerRef.current;
      const svg = osmdEl?.querySelector("svg");
      const box = getMeasureBoxRaw(measureNumber);
      // 診斷 log: 在 console 設 window.__SA_SCROLL_LOG = true 開啟
      const debug = (window as unknown as { __SA_SCROLL_LOG?: boolean })
        .__SA_SCROLL_LOG;

      // 若 OSMD 還沒 layout (常見於切 layout 後立刻播放), 用比例 fallback
      if (!svg || !box) {
        const osmd = osmdRef.current;
        const measureList = (osmd as unknown as {
          GraphicSheet?: { MeasureList?: unknown[][] };
        }).GraphicSheet?.MeasureList;
        // MeasureList 結構是 [measureIndex][staffIndex] — 外層長度才是小節數
        const total = measureList?.length ?? 1;
        const ratio = (measureNumber - 1) / total;
        if (isRibbon) {
          container.scrollTo({
            left: Math.max(0, container.scrollWidth * ratio - 80),
            behavior,
          });
        } else {
          container.scrollTo({
            top: Math.max(0, container.scrollHeight * ratio - 80),
            behavior,
          });
        }
        return;
      }

      const svgRect = svg.getBoundingClientRect();
      const containerRect = container.getBoundingClientRect();
      // 小節在「螢幕」上的位置 = SVG 螢幕位置 + box 在 SVG 內偏移
      const screenLeft = svgRect.left + box.left;
      const screenRight = svgRect.left + box.left + box.width;
      const screenTop = svgRect.top + box.top;
      const screenBottom = svgRect.top + box.top + box.height;

      const margin = 60;
      if (isRibbon) {
        const inView =
          screenLeft >= containerRect.left + margin
          && screenRight <= containerRect.right - margin;
        if (alwaysCenter || !inView) {
          const measureCenter = (screenLeft + screenRight) / 2;
          const containerCenter =
            (containerRect.left + containerRect.right) / 2;
          const delta = measureCenter - containerCenter;
          const maxScroll = container.scrollWidth - container.clientWidth;
          const target = Math.max(
            0,
            Math.min(maxScroll, container.scrollLeft + delta),
          );
          if (debug) {
            console.log("[scroll ribbon]", {
              measure: measureNumber,
              boxLeft: box.left, boxWidth: box.width,
              svgRectLeft: svgRect.left,
              screenLeft, screenRight,
              containerLeft: containerRect.left,
              containerRight: containerRect.right,
              scrollLeft: container.scrollLeft,
              scrollWidth: container.scrollWidth,
              clientWidth: container.clientWidth,
              delta, target, maxScroll,
              alwaysCenter, inView,
            });
          }
          container.scrollTo({ left: target, behavior });
        }
      } else {
        const inView =
          screenTop >= containerRect.top + margin
          && screenBottom <= containerRect.bottom - margin;
        if (alwaysCenter || !inView) {
          const measureCenter = (screenTop + screenBottom) / 2;
          const containerCenter =
            (containerRect.top + containerRect.bottom) / 2;
          const delta = measureCenter - containerCenter;
          const maxScroll = container.scrollHeight - container.clientHeight;
          const target = Math.max(
            0,
            Math.min(maxScroll, container.scrollTop + delta),
          );
          if (debug) {
            console.log("[scroll page]", {
              measure: measureNumber,
              boxTop: box.top, boxHeight: box.height,
              svgRectTop: svgRect.top,
              screenTop, screenBottom,
              containerTop: containerRect.top,
              containerBottom: containerRect.bottom,
              scrollTop: container.scrollTop,
              scrollHeight: container.scrollHeight,
              clientHeight: container.clientHeight,
              delta, target, maxScroll,
              alwaysCenter, inView,
            });
          }
          container.scrollTo({ top: target, behavior });
        }
      }
    };

    /** 直接拉 OSMD bbox (給 scrollToMeasure 用; getMeasureBox 給 flash 用了相同邏輯) */
    const getMeasureBoxRaw = (
      measureNumber: number,
    ): { left: number; top: number; width: number; height: number } | null => {
      const osmd = osmdRef.current as unknown as {
        GraphicSheet?: { MeasureList?: any[][] };
        EngravingRules?: { UnitInPixels?: number };
        zoom?: number;
      } | null;
      const measureList = osmd?.GraphicSheet?.MeasureList;
      // OSMD MeasureList 結構是 [measureIndex][staffIndex] —
      // 外層 = 小節, 內層 = 各譜表。先前誤當成 [staff][measure] 反過來索引,
      // 害游標/捲動/熱圖全錯位 (第 5 小節以後直接 out-of-range 變 null)。
      if (!measureList?.length) return null;
      const idx = scoreMeasureIndex(measureList, measureNumber);
      if (idx < 0 || idx >= measureList.length) return null;
      const unitInPixel = osmd?.EngravingRules?.UnitInPixels ?? 10;
      const zoomVal = osmd?.zoom ?? 1;
      const ppu = unitInPixel * zoomVal;
      let minLeft = Infinity, minTop = Infinity;
      let maxRight = -Infinity, maxBottom = -Infinity;
      for (const m of (measureList[idx] ?? []) as any[]) {
        const pos = m?.PositionAndShape;
        const abs = pos?.AbsolutePosition;
        const size = pos?.Size ?? pos?.BoundingRectangle;
        if (!abs || !size) continue;
        const l = abs.x * ppu;
        const t = abs.y * ppu;
        const w = (size.width ?? 10) * ppu;
        const h = (size.height ?? 10) * ppu;
        minLeft = Math.min(minLeft, l);
        minTop = Math.min(minTop, t);
        maxRight = Math.max(maxRight, l + w);
        maxBottom = Math.max(maxBottom, t + h);
      }
      if (!Number.isFinite(minLeft)) return null;
      return {
        left: minLeft, top: minTop,
        width: maxRight - minLeft,
        height: maxBottom - minTop,
      };
    };

    /** 為熱圖/diff 計算所有小節的 bounding box, 以 useEffect 觸發 */
    const [overlayBoxes, setOverlayBoxes] = useState<
      Array<{ measure: number; left: number; top: number; width: number; height: number }>
    >([]);

    const recomputeOverlayBoxes = () => {
      const osmd = osmdRef.current as unknown as {
        GraphicSheet?: { MeasureList?: any[][] };
        EngravingRules?: { UnitInPixels?: number };
        zoom?: number;
      } | null;
      const measureList = osmd?.GraphicSheet?.MeasureList;
      // MeasureList 結構: [measureIndex][staffIndex]
      if (!measureList?.length) {
        setOverlayBoxes([]);
        return;
      }
      const total = measureList.length;
      const unitInPixel = osmd?.EngravingRules?.UnitInPixels ?? 10;
      const zoomVal = osmd?.zoom ?? 1;
      const ppu = unitInPixel * zoomVal;
      const out: Array<{
        measure: number;
        left: number;
        top: number;
        width: number;
        height: number;
      }> = [];
      for (let i = 0; i < total; i++) {
        // union 該小節在所有譜表上的 bounding box
        let minLeft = Infinity, minTop = Infinity;
        let maxRight = -Infinity, maxBottom = -Infinity;
        let measureNum = i + 1;
        for (const m of (measureList[i] ?? []) as any[]) {
          const pos = m?.PositionAndShape;
          if (!pos) continue;
          const abs = pos.AbsolutePosition;
          const size = pos.Size ?? pos.BoundingRectangle ?? {};
          if (!abs) continue;
          measureNum = scoreMeasureNumber(m, measureNum);
          const l = abs.x * ppu;
          const t = abs.y * ppu;
          const w = (size.width ?? 10) * ppu;
          const h = (size.height ?? 10) * ppu;
          minLeft = Math.min(minLeft, l);
          minTop = Math.min(minTop, t);
          maxRight = Math.max(maxRight, l + w);
          maxBottom = Math.max(maxBottom, t + h);
        }
        if (!Number.isFinite(minLeft)) continue;
        out.push({
          measure: measureNum,
          left: minLeft,
          top: minTop,
          width: maxRight - minLeft,
          height: maxBottom - minTop,
        });
      }
      setOverlayBoxes(out);
    };

    // 當 OSMD 重渲、zoom 改變、或 measureDifficulty/diffMeasures/issueMarkers 改變時, 重算 box
    useEffect(() => {
      if (!measureDifficulty && !diffMeasures && !issueMarkers?.length) {
        setOverlayBoxes([]);
        return;
      }
      // 稍延遲讓 OSMD 完成 render
      const t = window.setTimeout(recomputeOverlayBoxes, 50);
      return () => window.clearTimeout(t);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [measureDifficulty, diffMeasures, issueMarkers, musicXmlContent, zoom]);

    /** 取得 measure 在 OSMD content 內的 bounding box (像素座標) */
    const getMeasureBox = (measureNumber: number): FlashBox | null => {
      const osmd = osmdRef.current as unknown as {
        GraphicSheet?: { MeasureList?: any[][] };
        EngravingRules?: { UnitInPixels?: number };
        zoom?: number;
      } | null;
      const measureList = osmd?.GraphicSheet?.MeasureList;
      // MeasureList 結構: [measureIndex][staffIndex]
      if (!measureList?.length) return null;
      const idx = scoreMeasureIndex(measureList, measureNumber);
      if (idx < 0 || idx >= measureList.length) return null;
      const unitInPixel = osmd?.EngravingRules?.UnitInPixels ?? 10;
      const zoomVal = osmd?.zoom ?? 1;
      const ppu = unitInPixel * zoomVal;

      // 收集該小節在各譜表上的 bounding box, 取 union (得到整個小節的縱向切片)
      let minLeft = Infinity,
        minTop = Infinity,
        maxRight = -Infinity,
        maxBottom = -Infinity;
      for (const m of (measureList[idx] ?? []) as any[]) {
        const pos = m?.PositionAndShape;
        if (!pos) continue;
        const abs = pos.AbsolutePosition;
        const size = pos.Size ?? pos.BoundingRectangle ?? {};
        if (!abs) continue;
        const left = abs.x * ppu;
        const top = abs.y * ppu;
        const w = (size.width ?? 10) * ppu;
        const h = (size.height ?? 10) * ppu;
        minLeft = Math.min(minLeft, left);
        minTop = Math.min(minTop, top);
        maxRight = Math.max(maxRight, left + w);
        maxBottom = Math.max(maxBottom, top + h);
      }
      if (!Number.isFinite(minLeft)) return null;
      return {
        left: minLeft - 2,
        top: minTop - 2,
        width: maxRight - minLeft + 4,
        height: maxBottom - minTop + 4,
        key: Date.now(),
      };
    };

    // 反應 highlightedMeasure / highlightFlashTick (smooth scroll + flash 動畫)
    // 點 issue 時希望把小節捲到視窗中央 (alwaysCenter=true)
    useEffect(() => {
      if (highlightedMeasure == null) {
        setFlashBox(null);
        return;
      }
      scrollToMeasure(highlightedMeasure, "smooth", true);
      // 稍延遲讓 scroll 開始, 再計算 box
      const box = getMeasureBox(highlightedMeasure);
      if (box) {
        setFlashBox(box);
        if (flashTimerRef.current != null) {
          window.clearTimeout(flashTimerRef.current);
        }
        flashTimerRef.current = window.setTimeout(() => {
          setFlashBox(null);
          flashTimerRef.current = null;
        }, 1600);
      }
      return () => {
        if (flashTimerRef.current != null) {
          window.clearTimeout(flashTimerRef.current);
          flashTimerRef.current = null;
        }
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [highlightedMeasure, highlightFlashTick]);

    // 變動小節閃光 — 編輯套用後 (editFlash.tick 遞增) 閃一段範圍的小節。
    // 延遲一拍等 OSMD 重繪改編後的譜, 再算 box; 沒排版到的小節略過。
    useEffect(() => {
      if (!editFlash?.tick) return;
      let cancelled = false;
      const computeId = window.setTimeout(() => {
        if (cancelled) return;
        const boxes: FlashBox[] = [];
        for (let m = editFlash.start; m <= editFlash.end; m += 1) {
          const box = getMeasureBox(m);
          if (box) boxes.push({ ...box, key: m });
        }
        if (boxes.length === 0) return;
        setEditFlashBoxes(boxes);
        if (editFlashTimerRef.current != null) {
          window.clearTimeout(editFlashTimerRef.current);
        }
        editFlashTimerRef.current = window.setTimeout(() => {
          setEditFlashBoxes([]);
          editFlashTimerRef.current = null;
        }, 1700);
      }, 220);
      return () => {
        cancelled = true;
        window.clearTimeout(computeId);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editFlash?.tick]);

    // 0.1.90 S3: 方向性修復 ghost — fixGhost.tick 遞增時, 在該小節中央放
    // ↑/↓ 光暈 (移八度的方向暗示)。同樣延遲等 OSMD 重繪後再算 box。
    useEffect(() => {
      if (!fixGhost?.tick) return;
      const dir = fixGhost.direction;
      const measure = fixGhost.measure;
      let cancelled = false;
      const computeId = window.setTimeout(() => {
        if (cancelled) return;
        const box = getMeasureBox(measure);
        if (!box) return;
        setFixGhostBox({ ...box, direction: dir });
        if (fixGhostTimerRef.current != null) {
          window.clearTimeout(fixGhostTimerRef.current);
        }
        fixGhostTimerRef.current = window.setTimeout(() => {
          setFixGhostBox(null);
          fixGhostTimerRef.current = null;
        }, 850);
      }, 240);
      return () => {
        cancelled = true;
        window.clearTimeout(computeId);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fixGhost?.tick]);

    // 改編完成揭示 — musicXmlContent 由無→有時, 播一次淡入 + 微上滑。
    // 0.1.45 B3: 內容由 A→B 變動時 (不是由無→有), 播 crossfade.
    // 兩種揭示互斥, 用同一個 ref / state 但帶模式判別.
    useEffect(() => {
      const prev = prevContentRef.current;
      const had = !!prev;
      const has = !!musicXmlContent;
      const changed = had && has && prev !== musicXmlContent;
      prevContentRef.current = musicXmlContent;
      if (changed) {
        setCrossfading(true);
        const id = window.setTimeout(() => setCrossfading(false), 320);
        return () => window.clearTimeout(id);
      }
      if (!had && has) {
        setRevealing(true);
        const id = window.setTimeout(() => setRevealing(false), 420);
        return () => window.clearTimeout(id);
      }
    }, [musicXmlContent]);

    // 持久「選取小節」高亮 — 點 issue / 點小節後留著, 直到下次點別處。
    // flash 只閃 1.5s 太容易錯過 (尤其視線還在 issue 面板上時),
    // 故額外畫一個持久外框, 並在 zoom / 重渲後重算位置。
    useEffect(() => {
      if (highlightedMeasure == null) {
        setSelectedBox(null);
        return;
      }
      const compute = () => {
        const box = getMeasureBox(highlightedMeasure);
        if (box) setSelectedBox(box);
      };
      compute();
      // 重渲 (zoom / 換譜) 後 OSMD layout 是 async, 補一拍重算
      const id = window.setTimeout(compute, 60);
      return () => window.clearTimeout(id);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [highlightedMeasure, zoom, musicXmlContent]);

    // 反應 playbackMeasure — source / target 兩個面板都顯示播放游標。
    // 播改編譜時原譜游標亦同步移動 (反之亦然), 方便逐小節 A/B 對照。
    //
    // 游標改用「自繪 overlay」: OSMD 內建 cursor <img> 在深色 pageBackground
    // 下會被不透明的背景 rect 整片蓋住而完全看不見 (這就是 task #66
    // 「ribbon cursor 看不到」的根因)。改用 getMeasureBox 算出當前小節 bbox,
    // 自己畫一個半透明綠色高亮 — z-index / 顏色 / 位置全在掌控中,
    // 不再受 OSMD 內部渲染順序左右。
    useEffect(() => {
      const cursor = (osmdRef.current as unknown as {
        cursor?: { hide: () => void };
      })?.cursor;
      // 一律隱藏 OSMD 內建 cursor — 避免與自繪 overlay 重疊 / 殘影
      cursor?.hide?.();
      if (playbackMeasure == null) {
        setPlaybackBox(null);
        return;
      }
      // Playback emits a one-based sequence position; issue selection uses XML numbers.
      const rows = (osmdRef.current as unknown as {
        GraphicSheet?: { MeasureList?: { MeasureNumber?: number; parentSourceMeasure?: { MeasureNumberXML?: number } }[][] };
      })?.GraphicSheet?.MeasureList;
      const playbackRow = rows?.[playbackMeasure - 1]?.[0];
      const xmlMeasure = playbackRow ? scoreMeasureNumber(playbackRow, playbackMeasure) : playbackMeasure;
      const box = getMeasureBox(xmlMeasure);
      if (box) setPlaybackBox(box);
      // 播放跟隨: 用我們自己受控的 scrollToMeasure (非 OSMD 內建 follow)。
      // alwaysCenter=false → 只在當前小節捲出視窗時才捲;
      // behavior=smooth → 平順滑動跟隨, 不再瞬間跳動。
      scrollToMeasure(xmlMeasure, "smooth", false);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [playbackMeasure, zoom]);

    /** 點擊 OSMD 容器 → 透過 MeasureList 的 bounding box 找出對應小節。
     *
     * 真實版: 遍歷每個 measure 的 PositionAndShape, 比較點擊座標。
     * Fallback: 若找不到 OSMD 內部物件, 退回比例估算。
     */
    /** 在 OSMD 上 mousedown 時記錄起點; 若 onNoteDrag 設定才啟動 drag 流程 */
    const handleOsmdMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
      if (!onNoteDrag || !osmdRef.current) return;
      const hint = computeMeasureAndPitch(e);
      if (!hint) return;
      dragStartRef.current = {
        x: e.clientX,
        y: e.clientY,
        measure: hint.measure,
        approxPitch: hint.approxPitch,
      };
    };

    const handleOsmdMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
      const start = dragStartRef.current;
      if (!start || !onNoteDrag) return;
      const dy = start.y - e.clientY;  // 向上拉為正
      // 每 14 px = 1 半音
      const semitones = Math.round(dy / 14);
      if (Math.abs(semitones) >= 1) {
        setDragGhost({ x: e.clientX, y: e.clientY, semitones });
      } else {
        setDragGhost(null);
      }
    };

    const handleOsmdMouseUp = () => {
      const start = dragStartRef.current;
      const ghost = dragGhost;
      dragStartRef.current = null;
      setDragGhost(null);
      if (start && ghost && Math.abs(ghost.semitones) >= 1 && onNoteDrag) {
        onNoteDrag(start.measure, start.approxPitch, ghost.semitones);
      }
    };

    /** 計算點擊位置對應的 measure number + approxPitch (與 click 邏輯一致) */
    const computeMeasureAndPitch = (
      e: React.MouseEvent<HTMLDivElement>,
    ): { measure: number; approxPitch: number } | null => {
      const osmd = osmdRef.current as unknown as {
        GraphicSheet?: { MeasureList?: any[][] };
        EngravingRules?: { UnitInPixels?: number };
        zoom?: number;
      } | null;
      const measureList = osmd?.GraphicSheet?.MeasureList;
      const osmdEl = osmdContainerRef.current;
      if (!measureList?.length || !osmdEl) return null;
      const r = osmdEl.getBoundingClientRect();
      const relX = e.clientX - r.left;
      const relY = e.clientY - r.top;
      const unitInPixel = osmd?.EngravingRules?.UnitInPixels ?? 10;
      const zoomVal = osmd?.zoom ?? 1;
      const ppu = unitInPixel * zoomVal;
      // MeasureList[measureIndex][staffIndex]: 逐小節 union 各譜表 box
      for (let mi = 0; mi < measureList.length; mi++) {
        let mLeft = Infinity, mTop = Infinity;
        let mRight = -Infinity, mBottom = -Infinity;
        let measureNum = mi + 1;
        for (const m of (measureList[mi] ?? []) as any[]) {
          const pos = m?.PositionAndShape;
          const abs = pos?.AbsolutePosition;
          const size = pos?.Size ?? pos?.BoundingRectangle;
          if (!abs || !size) continue;
          measureNum = scoreMeasureNumber(m, measureNum);
          const l = abs.x * ppu;
          const t = abs.y * ppu;
          const w = (size.width ?? 10) * ppu;
          const h = (size.height ?? 10) * ppu;
          mLeft = Math.min(mLeft, l);
          mTop = Math.min(mTop, t);
          mRight = Math.max(mRight, l + w);
          mBottom = Math.max(mBottom, t + h);
        }
        if (!Number.isFinite(mLeft)) continue;
        if (relX >= mLeft && relX <= mRight
            && relY >= mTop && relY <= mBottom) {
          const ratio = (mBottom - mTop) > 0
            ? Math.max(0, Math.min(1, (relY - mTop) / (mBottom - mTop)))
            : 0.5;
          const approxPitch = Math.round(84 - ratio * 48);  // C6 → C2
          return { measure: measureNum, approxPitch };
        }
      }
      return null;
    };

    const handleOsmdClick = (e: React.MouseEvent<HTMLDivElement>) => {
      // 若這次點擊是一次有效拖曳 → 不再 trigger click (drag handler 處理過)
      if (dragGhost && Math.abs(dragGhost.semitones) >= 1) return;
      if (!onMeasureClick || !osmdRef.current || !containerRef.current) return;
      const osmd = osmdRef.current as unknown as {
        GraphicSheet?: { MeasureList?: any[][] };
        EngravingRules?: { UnitInPixels?: number };
        zoom?: number;
      };
      const measureList = osmd.GraphicSheet?.MeasureList;
      // MeasureList 結構: [measureIndex][staffIndex]
      if (!measureList?.length) return;
      const total = measureList.length;
      if (total === 0) return;

      const osmdEl = osmdContainerRef.current;
      if (!osmdEl) return;
      const osmdRect = osmdEl.getBoundingClientRect();
      // getBoundingClientRect 的 top/left 已是「考慮捲動後」的視窗座標,
      // clientX/Y - rect.left/top 給的是「相對於 OSMD content 內部」的座標,
      // 在水平或垂直捲動下仍正確 (osmd content 是 inner div, 不自捲動)。
      const relX = e.clientX - osmdRect.left;
      const relY = e.clientY - osmdRect.top;

      // 嘗試從 OSMD 取得 unit-to-pixel 倍率
      const unitInPixel = osmd.EngravingRules?.UnitInPixels ?? 10;
      const zoom = osmd.zoom ?? 1;
      const pixelPerUnit = unitInPixel * zoom;

      // 找到最近的 measure: 逐小節 union 各譜表 box (MeasureList 結構是
      // [measureIndex][staffIndex]), 比對 x/y bounding box。
      const candidates: Array<{ num: number; distance: number }> = [];
      for (let mi = 0; mi < measureList.length; mi++) {
        let mLeft = Infinity, mTop = Infinity;
        let mRight = -Infinity, mBottom = -Infinity;
        let measureNum = mi + 1;
        for (const m of (measureList[mi] ?? []) as any[]) {
          const pos = m?.PositionAndShape;
          if (!pos) continue;
          const abs = pos.AbsolutePosition;
          const size = pos.Size ?? pos.BoundingRectangle ?? {};
          if (!abs) continue;
          measureNum = scoreMeasureNumber(m, measureNum);
          const l = abs.x * pixelPerUnit;
          const t = abs.y * pixelPerUnit;
          const w = (size.width ?? 10) * pixelPerUnit;
          const h = (size.height ?? 10) * pixelPerUnit;
          mLeft = Math.min(mLeft, l);
          mTop = Math.min(mTop, t);
          mRight = Math.max(mRight, l + w);
          mBottom = Math.max(mBottom, t + h);
        }
        if (!Number.isFinite(mLeft)) continue;
        // 在 bounding box 內 → 直接命中
        if (
          relX >= mLeft && relX <= mRight
          && relY >= mTop && relY <= mBottom
        ) {
          // 估算 y → MIDI pitch (top=高音, bottom=低音); 線性映 C6..C2
          const pitchTop = 84;     // C6
          const pitchBottom = 36;  // C2
          const ratio = (mBottom - mTop) > 0
            ? Math.max(0, Math.min(1, (relY - mTop) / (mBottom - mTop)))
            : 0.5;
          const approxPitch = Math.round(
            pitchTop - ratio * (pitchTop - pitchBottom),
          );
          onMeasureClick(measureNum, { approxPitch });
          return;
        }
        // 不在內: 記錄最近距離 (歐式)
        const cx = (mLeft + mRight) / 2;
        const cy = (mTop + mBottom) / 2;
        candidates.push({
          num: measureNum,
          distance: Math.hypot(relX - cx, relY - cy),
        });
      }
      if (candidates.length > 0) {
        candidates.sort((a, b) => a.distance - b.distance);
        onMeasureClick(candidates[0].num);
        return;
      }

      // Fallback: 比例估算
      if (osmdRect.height <= 0) return;
      const ratio = Math.max(0, Math.min(1, relY / osmdRect.height));
      const measure = Math.min(
        total, Math.max(1, Math.floor(ratio * total) + 1),
      );
      onMeasureClick(measure);
    };

    const osmdBg =
      theme === "dark"
        ? DARK_COLORS.pageBackgroundColor
        : LIGHT_COLORS.pageBackgroundColor;

    return (
      <div
        ref={containerRef}
        style={{
          position: "relative",
          height: "100%",
          // ribbon 模式: 主要為水平捲動 (但仍允許垂直, 因為標籤/多 staff 可能超出)
          overflowX: isRibbon ? "auto" : "auto",
          overflowY: isRibbon ? "auto" : "auto",
          background: osmdBg,
          // ribbon 時要禁止 OSMD wrap → 容器寬度交給 inner 自由延伸
        }}
      >
        {label && !paper && (
          <div
            style={{
              position: "sticky",
              top: 0,
              background: "var(--bg-panel-translucent)",
              backdropFilter: "blur(6px)",
              WebkitBackdropFilter: "blur(6px)",
              padding: "4px 12px",
              fontSize: 12,
              color: "var(--fg-muted)",
              borderBottom: "1px solid var(--border)",
              zIndex: 1,
            }}
          >
            {label}
            {playbackMeasure != null && (
              <span style={{ marginLeft: 8, color: "var(--accent)" }}>
                ▶ m.{playbackMeasure}
              </span>
            )}
            {playbackMeasure == null && highlightedMeasure != null && (
              <span style={{ marginLeft: 8, color: "var(--accent)" }}>
                → m.{highlightedMeasure}
              </span>
            )}
          </div>
        )}
        {!musicXmlContent && (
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
        )}
        {error && (
          <div style={{ padding: 16, color: "var(--error-fg)" }}>
            {error}
          </div>
        )}
        {/* OSMD 與 React 自繪 overlay 必須分層: osmdContainerRef 專供 OSMD
            自行 append/remove SVG; overlay 放在獨立的 sibling 層。若兩者
            共用同一 DOM 容器, OSMD 的 DOM 變動會害 React 在 commit 期
            insertBefore 失敗 ('node is not a child') → 整個 app 崩潰。 */}
        <div
          className={
            revealing ? "fx-reveal"
              : crossfading ? "fx-crossfade"
                : undefined
          }
          style={{ position: "relative" }}
        >
          <div
            ref={osmdContainerRef}
            onClick={handleOsmdClick}
            onMouseDown={handleOsmdMouseDown}
            onMouseMove={handleOsmdMouseMove}
            onMouseUp={handleOsmdMouseUp}
            onMouseLeave={handleOsmdMouseUp}
            style={{
              minHeight: 400,
              padding: 16,
              background: osmdBg,
              cursor: onMeasureClick ? "pointer" : "default",
              userSelect: "none",
            }}
          />
          {/* React 專屬 overlay 層 — OSMD 完全不碰這層 */}
          <div
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              pointerEvents: "none",
            }}
          >
          {flashBox && (
            <div
              key={flashBox.key}
              className="score-flash-overlay"
              style={{
                position: "absolute",
                left: flashBox.left,
                top: flashBox.top,
                width: flashBox.width,
                height: flashBox.height,
                pointerEvents: "none",
                borderRadius: 4,
                zIndex: 2,
              }}
            />
          )}
          {/* 變動小節閃光 — 編輯套用後閃過的小節範圍 */}
          {editFlashBoxes.map((b) => (
            <div
              key={`editflash-${b.key}`}
              className="score-flash-overlay"
              style={{
                position: "absolute",
                left: b.left,
                top: b.top,
                width: b.width,
                height: b.height,
                pointerEvents: "none",
                borderRadius: 4,
                zIndex: 2,
              }}
            />
          ))}
          {/* 0.1.90 S3: 方向性修復 ghost — ↑/↓ 光暈自小節中央升/降淡出 */}
          {fixGhostBox && (
            <div
              className={
                fixGhostBox.direction === "up"
                  ? "fx-fixghost-up"
                  : "fx-fixghost-down"
              }
              style={{
                position: "absolute",
                left: fixGhostBox.left + fixGhostBox.width / 2 - 15,
                top: fixGhostBox.top + fixGhostBox.height / 2 - 15,
                width: 30,
                height: 30,
                pointerEvents: "none",
                zIndex: 8,
                color: "var(--accent)",
                fontSize: 24,
                fontWeight: 700,
                textAlign: "center",
                lineHeight: "30px",
                textShadow: "0 1px 4px rgba(0,0,0,.35)",
              }}
            >
              {fixGhostBox.direction === "up" ? "↑" : "↓"}
            </div>
          )}
          {/* 持久選取小節高亮 (點 issue / 點小節) */}
          {selectedBox && (
            <div
              className="score-selected-measure"
              style={{
                position: "absolute",
                left: selectedBox.left,
                top: selectedBox.top,
                width: selectedBox.width,
                height: selectedBox.height,
                pointerEvents: "none",
                zIndex: 3,
              }}
            />
          )}
          {/* 播放游標 — 自繪 measure 級 overlay (見上方 playbackMeasure effect) */}
          {playbackBox && (
            <>
              <div
                className="score-playback-cursor"
                style={{
                  position: "absolute",
                  left: playbackBox.left,
                  top: playbackBox.top,
                  width: playbackBox.width,
                  height: playbackBox.height,
                  pointerEvents: "none",
                  zIndex: 4,
                }}
              />
              {/* 0.1.46 B2: ripple — key 帶 playbackMeasure, 每換小節重播 */}
              <div
                key={`ripple-${playbackMeasure ?? 0}`}
                className="score-playback-ripple"
                style={{
                  left: playbackBox.left,
                  top: playbackBox.top,
                  width: playbackBox.width,
                  height: playbackBox.height,
                  zIndex: 5,
                }}
              />
            </>
          )}
          {overlayBoxes.map((b) => {
            const diffHit = diffMeasures?.has(b.measure) ?? false;
            const diffBorder = "2px solid rgba(124, 92, 255, 0.6)";

            const score = measureDifficulty?.get(b.measure);
            let heatColor: string | null = null;
            if (score != null) {
              // 1 = 綠, 3 = 黃, 5 = 紅
              const t = Math.max(0, Math.min(1, (score - 1) / 4));
              const hue = 120 - 120 * t;
              heatColor = `hsla(${hue}, 78%, 50%, ${0.10 + 0.20 * t})`;
            }
            return (
              <div
                key={`overlay-${b.measure}`}
                style={{
                  position: "absolute",
                  left: b.left,
                  top: b.top,
                  width: b.width,
                  height: b.height,
                  pointerEvents: "none",
                  borderRadius: 3,
                  background: heatColor ?? "transparent",
                  transition: "background 0.4s ease",
                  border: diffHit ? diffBorder : "none",
                  boxShadow: diffHit
                    ? "0 0 0 2px rgba(124, 92, 255, 0.25) inset"
                    : undefined,
                  zIndex: 1,
                  mixBlendMode: heatColor ? "multiply" as const : undefined,
                }}
                title={
                  score != null
                    ? t("scoreViewer.overlay.difficulty", {
                      measure: b.measure,
                      score: score.toFixed(1),
                    })
                    : diffHit
                    ? t("scoreViewer.overlay.diff", { measure: b.measure })
                    : undefined
                }
              />
            );
          })}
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
          </div>
        </div>
        {dragGhost && (
          <div
            style={{
              position: "fixed",
              left: dragGhost.x + 12,
              top: dragGhost.y - 28,
              padding: "4px 10px",
              background: "var(--accent)",
              color: "var(--accent-fg)",
              borderRadius: 4,
              fontSize: 12,
              fontWeight: 600,
              pointerEvents: "none",
              zIndex: 100,
              boxShadow: "0 2px 8px rgba(0,0,0,0.3)",
            }}
          >
            {dragGhost.semitones > 0 ? "↑" : "↓"}{" "}
            {t("scoreViewer.drag.semitones", {
              semitones: Math.abs(dragGhost.semitones),
            })}
          </div>
        )}
      </div>
    );
  },
);
