/** Explicit, cancelable Web MIDI input for the visible measure editor. */
import { useEffect, useRef, useState } from "react";
import { t } from "../utils/i18n";

export interface MidiInputSnapshot {
  devices: string[];
  enabled: boolean;
  connecting: boolean;
  error: string | null;
}
export interface MidiInputState extends MidiInputSnapshot {
  /** Call only from an explicit user action. */
  enable: () => Promise<void>;
  disable: () => void;
}
const idle = (): MidiInputSnapshot => ({ devices: [], enabled: false, connecting: false, error: null });

/** No permission request or port access occurs during construction. */
export function createMidiInputController(
  onNoteOn: (midi: number, velocity: number) => void,
  publish: (state: MidiInputSnapshot) => void,
  canEnable: () => boolean,
) {
  let generation = 0;
  let state = idle();
  type MessageHandler = (event: MIDIMessageEvent) => void;
  type Session = {
    access: MIDIAccess;
    handlers: Map<MIDIInput, MessageHandler>;
    pending: Map<MIDIInput, object>;
    onStateChange: () => void;
  };
  let session: Session | null = null;
  const closing = new Map<MIDIInput, Promise<void>>();
  const update = (next: MidiInputSnapshot) => { state = next; publish(next); };
  function detach(owner: Session, input: MIDIInput) {
    owner.pending.delete(input);
    const handler = owner.handlers.get(input);
    if (!handler) return;
    owner.handlers.delete(input);
    input.removeEventListener("midimessage", handler);
    // Close only ports this controller actually subscribed to. A late, unused
    // MIDIAccess may be shared with a newer request; never close all its ports.
    try {
      const done = Promise.resolve(input.close()).then(() => {}, () => {});
      closing.set(input, done);
      void done.then(() => { if (closing.get(input) === done) closing.delete(input); });
    } catch { /* Listeners are already removed even if the device disappeared. */ }
  }
  function disable() {
    generation++;
    const old = session;
    session = null;
    if (old) {
      old.access.removeEventListener("statechange", old.onStateChange);
      old.pending.clear();
      for (const input of old.handlers.keys()) detach(old, input);
    }
    update(idle());
  }
  async function enable() {
    if (!canEnable() || state.connecting || state.enabled) return;
    const request = navigator.requestMIDIAccess;
    if (!request) { update({ ...idle(), error: t("midi.error.unsupported") }); return; }
    const run = ++generation;
    update({ ...idle(), connecting: true });
    const current = () => run === generation && canEnable();
    try {
      const access = await request.call(navigator, { sysex: false });
      if (!current()) return;
      const owner: Session = { access, handlers: new Map(), pending: new Map(), onStateChange: () => {} };
      session = owner;
      const live = () => current() && session === owner;
      async function attach(input: MIDIInput) {
        const token = {};
        owner.pending.set(input, token);
        const previousClose = closing.get(input);
        if (previousClose) await previousClose;
        if (!live() || owner.pending.get(input) !== token || input.state === "disconnected") return;
        owner.pending.delete(input);
        const handler: MessageHandler = (event) => {
          if (!live() || input.state === "disconnected") return;
          const data = event.data;
          if (!data || data.length < 3) return;
          if ((data[0] & 0xf0) === 0x90 && data[1] <= 127 && data[2] > 0 && data[2] <= 127) {
            onNoteOn(data[1], data[2] / 127);
          }
        };
        input.addEventListener("midimessage", handler);
        owner.handlers.set(input, handler);
      }
      owner.onStateChange = () => {
        if (!live()) return;
        const inputs = Array.from(access.inputs.values()).filter(input => input.state !== "disconnected");
        const connected = new Set(inputs);
        for (const input of owner.handlers.keys()) if (!connected.has(input)) detach(owner, input);
        for (const input of owner.pending.keys()) if (!connected.has(input)) owner.pending.delete(input);
        for (const input of inputs) {
          if (!owner.handlers.has(input) && !owner.pending.has(input)) {
            void attach(input).catch(error => {
              owner.pending.delete(input);
              if (live()) update({ ...state, error: t("midi.error.accessFailed", { message: String(error) }) });
            });
          }
        }
        update({ devices: inputs.map(input => input.name || input.id), enabled: true, connecting: false, error: null });
      };
      access.addEventListener("statechange", owner.onStateChange);
      owner.onStateChange();
    } catch (error) {
      if (current()) {
        disable();
        update({ ...idle(), error: t("midi.error.accessFailed", {
          message: error instanceof Error ? error.message : String(error),
        }) });
      }
    }
  }
  return { enable, disable };
}

export function useMidiInput(
  onNoteOn: (midi: number, velocity: number) => void,
  active = true,
): MidiInputState {
  const [state, setState] = useState<MidiInputSnapshot>(idle);
  const handlerRef = useRef(onNoteOn);
  const activeRef = useRef(active);
  const mountedRef = useRef(false);
  handlerRef.current = onNoteOn;
  activeRef.current = active;
  const controllerRef = useRef<ReturnType<typeof createMidiInputController> | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createMidiInputController(
      (midi, velocity) => handlerRef.current(midi, velocity),
      next => { if (mountedRef.current) setState(next); },
      () => mountedRef.current && activeRef.current && document.visibilityState !== "hidden",
    );
  }
  const controller = controllerRef.current;
  useEffect(() => {
    mountedRef.current = true;
    const hidden = () => { if (document.visibilityState === "hidden") controller.disable(); };
    window.addEventListener("sa:stop-score-playback", controller.disable);
    window.addEventListener("pagehide", controller.disable);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      mountedRef.current = false;
      controller.disable();
      window.removeEventListener("sa:stop-score-playback", controller.disable);
      window.removeEventListener("pagehide", controller.disable);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [controller]);
  useEffect(() => { if (!active) controller.disable(); }, [active, controller]);
  return { ...state, ...controller };
}
