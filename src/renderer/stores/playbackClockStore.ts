/**
 * 播放時鐘 — PlaybackControls 啟動播放時放進來, 播放進度譜讀它。
 *
 * 位置以「樂譜開頭起算的四分音符」為單位, 每一格畫面由讀取端自己取,
 * 不經 React state (60fps 寫 store 會讓所有訂閱者跟著重繪)。
 */
import { create } from "zustand";

export interface PlaybackClock {
  side: "source" | "target";
  /** 播放用 MIDI 的每個起音點 (四分音符), 用來核對譜面小節的實際長度 */
  onsets: ReadonlyArray<number>;
  /** 此刻「聽到」的位置 */
  position: () => number;
  seek: (quarter: number) => void;
  /** 拖動開始 / 結束: 播放中先暫停, 放開再繼續 */
  scrub: (active: boolean) => void;
}

interface PlaybackClockState {
  clock: PlaybackClock | null;
  running: boolean;
  setClock: (clock: PlaybackClock | null) => void;
  setRunning: (running: boolean) => void;
}

export const usePlaybackClock = create<PlaybackClockState>((set) => ({
  clock: null,
  running: false,
  setClock: (clock) => set({ clock }),
  setRunning: (running) => set({ running }),
}));
