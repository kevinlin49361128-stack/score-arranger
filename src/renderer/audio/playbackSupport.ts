import * as Tone from "tone";
import type { PolyBowedString } from "./bowedStringSynth";

// 速度顯示根本修: 從原譜 MusicXML 直接讀 BPM (<sound tempo> 優先, 否則
// <per-minute>)。原譜播放器原本借用「改編譜」的 tempo, 沒改編時就退成 %;
// 改讀原譜自己的速度後, 還沒改編也能顯示 ♩=BPM + 義式術語。
export function parseSourceBpm(xml: string | null): number | null {
  if (!xml) return null;
  const sound = xml.match(/<sound\b[^>]*\btempo="([\d.]+)"/);
  if (sound) return Math.round(Number.parseFloat(sound[1]));
  const perMin = xml.match(/<per-minute>\s*([\d.]+)\s*<\/per-minute>/);
  if (perMin) return Math.round(Number.parseFloat(perMin[1]));
  return null;
}

/**
 * Karplus-Strong 多聲部撥弦合成器 — wrap a pool of Tone.PluckSynth.
 *
 * Tone.PluckSynth 本身單音, 不能直接餵給 Tone.PolySynth (後者要 Monophonic).
 * 用 round-robin 配置 16 個 voice, 每個 triggerAttackRelease 找下一個 free voice.
 * 對 harpsichord 4-音和弦 + 旋律 8 音同時鳴響的場景綽綽有餘.
 */
export class PolyPluckSynth {
  private voices: Tone.PluckSynth[];
  private cursor = 0;
  private _volumeNode: Tone.Volume;
  /** Volume Param 對外 (跟 Tone.PolySynth / Sampler 介面一致 — obj.volume.value). */
  readonly volume: Tone.Param<"decibels">;

  constructor(voiceCount: number, options: Partial<{
    attackNoise: number;
    dampening: number;
    resonance: number;
    release: number;
  }>) {
    this._volumeNode = new Tone.Volume(0);
    this.volume = this._volumeNode.volume;
    this.voices = Array.from({ length: voiceCount }, () => {
      const v = new Tone.PluckSynth({
        // 調過的撥弦參數: 高 attackNoise 給清脆的撥片起音, 低 resonance +
        // 短 release 對應大鍵琴 jack 放開即止音的乾衰減 (不是長殘響)。
        attackNoise: options.attackNoise ?? 4,
        dampening: options.dampening ?? 4500,
        resonance: options.resonance ?? 0.78,
        release: options.release ?? 0.4,
      } as ConstructorParameters<typeof Tone.PluckSynth>[0]);
      v.connect(this._volumeNode);
      return v;
    });
  }

  connect(destination: Tone.ToneAudioNode): this {
    this._volumeNode.connect(destination);
    return this;
  }

  toDestination(): this {
    this._volumeNode.toDestination();
    return this;
  }

  triggerAttackRelease(
    note: string | string[] | number,
    _duration: Tone.Unit.Time,
    time?: Tone.Unit.Time,
    _velocity?: number,
  ): this {
    const notes = Array.isArray(note) ? note : [note];
    for (const n of notes) {
      const v = this.voices[this.cursor];
      this.cursor = (this.cursor + 1) % this.voices.length;
      try {
        v.triggerAttack(n as Tone.Unit.Frequency, time);
      } catch {
        /* ignore — pluck overlap */
      }
    }
    return this;
  }

  dispose(): this {
    this.voices.forEach((v) => {
      v.dispose();
    });
    this._volumeNode.dispose();
    return this;
  }
}


export interface InstrumentRouter {
  /** 路由 track index → instrument key ("piano" | "violin" | ...) */
  routeTrack: (trackIndex: number, trackName: string) => string;
  /** 取得對應 instrument 的可發聲節點 */
  get: (key: string) =>
    | Tone.PolySynth | Tone.Sampler | PolyPluckSynth | PolyBowedString;
}


// A3 弦樂自然化: 在共享 vibrato 節點上疊 / 撤 慢速漂移 LFO。depth 與 rate
// 各自獨立漂移 → 去掉「整排弦樂同一個機械抖動」的破綻。module-level (穩定)
// 以免進 effect 依賴。撤除時還原 0.1.54 的固定值 (5.5Hz / depth 0.025)。
export function setVibratoHumanize(
  vib: Tone.Vibrato | null,
  depthLfo: { current: Tone.LFO | null },
  rateLfo: { current: Tone.LFO | null },
  on: boolean,
): void {
  if (!vib) return;
  // 防禦: humanize 是錦上添花的疊加, 任何 Tone API 不符都不該弄壞播放
  try {
    if (on) {
      if (!depthLfo.current) {
        const d = new Tone.LFO({
          frequency: 0.18, min: 0.018, max: 0.045, type: "sine",
        });
        d.connect(vib.depth);
        d.start();
        depthLfo.current = d;
      }
      if (!rateLfo.current) {
        const r = new Tone.LFO({
          frequency: 0.12, min: 4.8, max: 6.4, type: "triangle",
        });
        r.connect(vib.frequency);
        r.start();
        rateLfo.current = r;
      }
    } else {
      depthLfo.current?.dispose();
      depthLfo.current = null;
      rateLfo.current?.dispose();
      rateLfo.current = null;
      vib.depth.value = 0.025;
      vib.frequency.value = 5.5;
    }
  } catch {
    /* humanize 套用失敗 → 退回固定 vibrato, 不影響播放 */
  }
}

// A3: unison 微離調的 cents 表 — 同樂器同音同時發聲的第 2+ 聲部各偏一點,
// 去掉完全同相位的「假齊奏」。值小 (±5~12 cents), 像真實合奏的細微音準差。
export const UNISON_DETUNE_CENTS = [0, 7, -6, 12, -11, 5];

export function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
