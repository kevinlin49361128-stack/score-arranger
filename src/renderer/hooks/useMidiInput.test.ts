import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMidiInputController, type MidiInputSnapshot } from "./useMidiInput";

vi.mock("../utils/i18n", () => ({ t: (key: string) => key }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
class FakeInput extends EventTarget {
  state: MIDIPortDeviceState = "connected";
  name = "Test keyboard";
  id: string;
  close = vi.fn(async () => this as unknown as MIDIInput);
  constructor(id = "one") { super(); this.id = id; }
  note(data: number[]) {
    const event = new Event("midimessage");
    Object.defineProperty(event, "data", { value: new Uint8Array(data) });
    this.dispatchEvent(event);
  }
}
class FakeAccess extends EventTarget {
  inputs = new Map<string, MIDIInput>();
  constructor(...inputs: FakeInput[]) { super(); for (const input of inputs) this.add(input); }
  add(input: FakeInput) { this.inputs.set(input.id, input as unknown as MIDIInput); }
  change() { this.dispatchEvent(new Event("statechange")); }
}
function fixture() {
  const note = vi.fn();
  const updates: MidiInputSnapshot[] = [];
  const active = { value: true };
  const controller = createMidiInputController(note, state => updates.push(state), () => active.value);
  return { ...controller, note, updates, active, state: () => updates.at(-1) };
}
async function flush() { for (let i = 0; i < 6; i++) await Promise.resolve(); }
const request = vi.fn<Navigator["requestMIDIAccess"]>();
const asAccess = (access: FakeAccess) => access as unknown as MIDIAccess;

beforeEach(() => { request.mockReset(); vi.stubGlobal("navigator", { requestMIDIAccess: request }); });
afterEach(() => vi.unstubAllGlobals());

describe("explicit MIDI input lifetime (mock devices only)", () => {
  it("does not request permission during construction or while inactive", async () => {
    const input = fixture();
    expect(request).not.toHaveBeenCalled();
    input.active.value = false;
    await input.enable();
    input.disable();
    expect(request).not.toHaveBeenCalled();
  });
  it("requests non-sysex MIDI only once per enable and filters note-on messages", async () => {
    const keyboard = new FakeInput();
    request.mockResolvedValue(asAccess(new FakeAccess(keyboard)));
    const input = fixture();
    const pending = input.enable();
    await input.enable();
    await pending;
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ sysex: false });
    keyboard.note([0x92, 64, 100]);
    keyboard.note([0x90, 64, 0]);
    keyboard.note([0x80, 64, 127]);
    keyboard.note([0xf0, 64, 127]);
    keyboard.note([0x90, 128, 127]);
    keyboard.note([0x90, 64]);
    expect(input.note).toHaveBeenCalledExactlyOnceWith(64, 100 / 127);
    input.disable();
    keyboard.note([0x90, 67, 127]);
    expect(input.note).toHaveBeenCalledTimes(1);
    expect(keyboard.close).toHaveBeenCalledTimes(1);
    expect(input.state()).toMatchObject({ enabled: false, connecting: false, devices: [] });
  });
  it("subscribes hotplug inputs and detaches disconnected devices without duplicates", async () => {
    const first = new FakeInput();
    const access = new FakeAccess(first);
    request.mockResolvedValue(asAccess(access));
    const input = fixture();
    await input.enable();
    const second = new FakeInput("two");
    access.add(second); access.change(); access.change();
    second.note([0x90, 60, 127]);
    expect(input.note).toHaveBeenCalledTimes(1);
    first.state = "disconnected"; access.change();
    first.note([0x90, 61, 127]);
    expect(input.note).toHaveBeenCalledTimes(1);
    expect(first.close).toHaveBeenCalledTimes(1);
    expect(input.state()?.devices).toHaveLength(1);
    input.disable();
    access.change(); second.note([0x90, 62, 127]);
    expect(input.note).toHaveBeenCalledTimes(1);
    expect(second.close).toHaveBeenCalledTimes(1);
  });
  it("ignores a late canceled permission result and does not close a newer shared access", async () => {
    const late = deferred<MIDIAccess>();
    const keyboard = new FakeInput();
    const access = new FakeAccess(keyboard);
    request.mockReturnValueOnce(late.promise).mockResolvedValueOnce(asAccess(access));
    const input = fixture();
    const old = input.enable();
    input.disable();
    await input.enable();
    late.resolve(asAccess(access)); await old;
    keyboard.note([0x90, 65, 127]);
    expect(input.note).toHaveBeenCalledExactlyOnceWith(65, 1);
    expect(keyboard.close).not.toHaveBeenCalled();
    expect(input.state()?.enabled).toBe(true);
    input.disable();
  });
  it("never subscribes or opens ports after cancel when no replacement run exists", async () => {
    const late = deferred<MIDIAccess>();
    const keyboard = new FakeInput();
    const access = new FakeAccess(keyboard);
    const add = vi.spyOn(keyboard, "addEventListener");
    request.mockReturnValue(late.promise);
    const input = fixture();
    const old = input.enable(); input.disable();
    late.resolve(asAccess(access)); await old;
    access.change(); keyboard.note([0x90, 60, 127]);
    expect(add).not.toHaveBeenCalled();
    expect(input.note).not.toHaveBeenCalled();
    expect(keyboard.close).not.toHaveBeenCalled();
    expect(input.state()?.enabled).toBe(false);
  });
  it("keeps a denied request disabled until a new explicit enable", async () => {
    request.mockRejectedValueOnce(new Error("denied"));
    const input = fixture();
    await input.enable(); await flush();
    expect(request).toHaveBeenCalledTimes(1);
    expect(input.state()).toMatchObject({ enabled: false, connecting: false, error: "midi.error.accessFailed" });
    request.mockResolvedValueOnce(asAccess(new FakeAccess()));
    await input.enable();
    expect(request).toHaveBeenCalledTimes(2);
    expect(input.state()).toMatchObject({ enabled: true, error: null, devices: [] });
    input.disable();
  });
  it("ignores an old rejection after a successful replacement run", async () => {
    const old = deferred<MIDIAccess>();
    request.mockReturnValueOnce(old.promise).mockResolvedValueOnce(asAccess(new FakeAccess()));
    const input = fixture();
    const pending = input.enable(); input.disable(); await input.enable();
    old.reject(new Error("old denial")); await pending;
    expect(input.state()).toMatchObject({ enabled: true, error: null });
    input.disable();
  });
  it("waits for a prior port close before resubscribing and cancels that wait safely", async () => {
    const keyboard = new FakeInput();
    const closed = deferred<MIDIInput>();
    keyboard.close.mockReturnValueOnce(closed.promise);
    request.mockResolvedValue(asAccess(new FakeAccess(keyboard)));
    const input = fixture();
    await input.enable(); input.disable();
    await input.enable();
    keyboard.note([0x90, 60, 127]);
    expect(input.note).not.toHaveBeenCalled();
    input.disable();
    closed.resolve(keyboard as unknown as MIDIInput); await flush();
    keyboard.note([0x90, 61, 127]);
    expect(input.note).not.toHaveBeenCalled();
    await input.enable();
    keyboard.note([0x90, 62, 127]);
    expect(input.note).toHaveBeenCalledExactlyOnceWith(62, 1);
    input.disable();
  });
  it("stops forwarding immediately when the editor becomes inactive", async () => {
    const keyboard = new FakeInput();
    request.mockResolvedValue(asAccess(new FakeAccess(keyboard)));
    const input = fixture(); await input.enable();
    input.active.value = false;
    keyboard.note([0x90, 60, 127]);
    expect(input.note).not.toHaveBeenCalled();
    input.disable(); input.active.value = true;
    keyboard.note([0x90, 61, 127]);
    expect(input.note).not.toHaveBeenCalled();
    expect(request).toHaveBeenCalledTimes(1);
  });
  it("reports unsupported access only after an explicit enable", async () => {
    vi.stubGlobal("navigator", {});
    const input = fixture();
    expect(input.updates).toHaveLength(0);
    await input.enable();
    expect(input.state()).toMatchObject({ error: "midi.error.unsupported", enabled: false });
  });
});
