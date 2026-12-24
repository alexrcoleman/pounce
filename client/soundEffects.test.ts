import assert from "node:assert/strict";

type FakeAudioContextState = "running" | "suspended" | "closed" | "interrupted";
type StoredListener = EventListenerOrEventListenerObject;

const originalWindow = (globalThis as { window?: unknown }).window;
const originalDocument = (globalThis as { document?: unknown }).document;
const originalFetch = (globalThis as { fetch?: unknown }).fetch;
const originalWavExtension = require.extensions[".wav"];

require.extensions[".wav"] = (module, filename) => {
  module.exports = filename;
};

async function main(): Promise<void> {
  await testRoundSoundsRespectVolume();
  await testGestureListenersStayRegisteredAfterUnlock();
  await testInterruptedContextDoesNotStartSilentSources();
  await testFrozenClockAfterForeground();
  await testResumeOnTouchRelease();
  await testHealthyClockAndCancelledRecovery();
  restoreGlobals();
}

async function testRoundSoundsRespectVolume(): Promise<void> {
  const env = installFakeBrowser("running");
  const soundEffects = loadSoundEffectsModule();

  soundEffects.playRoundSound("deal");
  assert.equal(env.contexts.length, 0);

  soundEffects.setSoundEffectVolumePercent(50);
  soundEffects.playRoundSound("deal");
  await flushAsyncWork();
  soundEffects.playRoundSound("gather");
  await flushAsyncWork();
  assert.equal(env.sourceStartCount, 2);
  assert.deepEqual(env.gains, [0.22, 0.175]);

  soundEffects.playRoundSound("distribute");
  env.now += 50;
  soundEffects.playRoundSound("distribute");
  env.now += 100;
  soundEffects.playRoundSound("distribute");
  await flushAsyncWork();
  assert.equal(env.sourceStartCount, 4);
  assert.deepEqual(env.gains.slice(2), [0.11, 0.11]);
  assert.match(env.fetched[2], /distribute\.wav$/);
  assert.match(env.fetched[3], /distribute_2\.wav$/);

  soundEffects.setSoundEffectVolumePercent(0);
  env.now += 200;
  soundEffects.playRoundSound("distribute");
  soundEffects.playRoundSound("gather");
  await flushAsyncWork();
  assert.equal(env.sourceStartCount, 4);
}

async function testGestureListenersStayRegisteredAfterUnlock(): Promise<void> {
  const env = installFakeBrowser("suspended");
  const soundEffects = loadSoundEffectsModule();

  soundEffects.setSoundEffectVolumePercent(100);
  assert.equal(env.getWindowListenerCount("touchstart"), 1);

  env.nextResumeState = "running";
  env.dispatchWindowEvent("touchstart");
  await flushAsyncWork();

  assert.equal(env.contexts[0]?.resumeCalls, 1);
  assert.equal(env.getWindowListenerCount("touchstart"), 1);
}

async function testInterruptedContextDoesNotStartSilentSources(): Promise<void> {
  const env = installFakeBrowser("running");
  const soundEffects = loadSoundEffectsModule();

  soundEffects.setSoundEffectVolumePercent(100);
  env.dispatchWindowEvent("touchstart");
  await flushAsyncWork();

  const context = env.contexts[0];
  assert.ok(context);
  context.state = "interrupted";
  env.nextResumeState = "interrupted";

  soundEffects.playRoomActionSound({
    type: "move",
    actionId: "test-action",
    playerIndex: 0,
    move: { type: "c2c", source: { type: "pounce" }, dest: 0 },
    time: Date.now(),
    revision: 1,
  });
  await flushAsyncWork();

  assert.equal(context.resumeCalls, 1);
  assert.equal(env.sourceStartCount, 0);
  assert.equal(env.getWindowListenerCount("touchstart"), 1);
}

async function testFrozenClockAfterForeground(): Promise<void> {
  const env = installFakeBrowser("running");
  const sounds = loadSoundEffectsModule();
  sounds.setSoundEffectVolumePercent(100);
  env.dispatchWindowEvent("touchstart");
  const context = env.contexts[0];
  context.currentTime = 12;

  env.setVisibility("hidden");
  env.setVisibility("visible");
  env.dispatchWindowEvent("pageshow");
  env.dispatchWindowEvent("focus");
  env.runTimers();
  await flushAsyncWork();

  assert.equal(context.suspendCalls, 1);
  assert.equal(context.resumeCalls, 1);
  assert.equal(env.sourceStartCount, 0);
  sounds.playRoomActionSound({
    type: "move",
    actionId: "flip-after-foreground",
    playerIndex: 0,
    move: { type: "flip_deck" },
    time: Date.now(),
    revision: 1,
  });
  await flushAsyncWork();
  assert.equal(env.sourceStartCount, 1);
}

async function testResumeOnTouchRelease(): Promise<void> {
  for (const release of ["touchend", "pointerup"]) {
    const env = installFakeBrowser("running");
    const sounds = loadSoundEffectsModule();
    sounds.setSoundEffectVolumePercent(100);
    env.dispatchWindowEvent("touchstart");
    const context = env.contexts[0];
    env.setVisibility("hidden");
    context.state = "interrupted";
    env.nextResumeState = "interrupted";
    env.dispatchWindowEvent("focus");
    assert.equal(context.resumeCalls, 0);

    env.setVisibility("visible");
    env.dispatchWindowEvent("touchstart");
    await flushAsyncWork();
    assert.equal(context.state, "interrupted");
    env.nextResumeState = "running";
    env.dispatchWindowEvent(release);
    assert.equal(context.state, "running");

    sounds.setSoundEffectVolumePercent(0);
    assert.equal(env.getWindowListenerCount(release), 0);
  }
}

async function testHealthyClockAndCancelledRecovery(): Promise<void> {
  const env = installFakeBrowser("running");
  const sounds = loadSoundEffectsModule();
  sounds.setSoundEffectVolumePercent(100);
  env.dispatchWindowEvent("touchstart");
  const context = env.contexts[0];
  env.dispatchWindowEvent("pageshow");
  context.currentTime += 0.3;
  env.runTimers();

  env.dispatchWindowEvent("focus");
  env.setVisibility("hidden");
  env.runTimers();
  env.setVisibility("visible");
  sounds.setSoundEffectVolumePercent(0);
  env.runTimers();
  await flushAsyncWork();
  assert.equal(context.suspendCalls, 0);
  assert.equal(context.resumeCalls, 0);
}

function installFakeBrowser(initialAudioState: FakeAudioContextState) {
  const windowListeners = new Map<string, Set<StoredListener>>();
  const documentListeners = new Map<string, Set<StoredListener>>();
  const contexts: FakeAudioContext[] = [];
  const timers = new Map<number, () => void>();
  let nextTimer = 1;
  const env = {
    contexts,
    nextResumeState: "running" as FakeAudioContextState,
    gains: [] as number[],
    now: 0,
    fetched: [] as string[],
    sourceStartCount: 0,
    setVisibility(visibility: "visible" | "hidden") {
      fakeDocument.visibilityState = visibility;
      dispatchEvent(documentListeners, "visibilitychange");
    },
    runTimers() {
      const pending = Array.from(timers.values());
      timers.clear();
      pending.forEach((callback) => callback());
    },
    dispatchWindowEvent(eventName: string) {
      dispatchEvent(windowListeners, eventName);
    },
    getWindowListenerCount(eventName: string) {
      return windowListeners.get(eventName)?.size ?? 0;
    },
  };

  class TestAudioContext extends FakeAudioContext {
    constructor() {
      super(initialAudioState, env);
      contexts.push(this);
    }
  }

  async function fakeFetch(url: string) {
    env.fetched.push(url);
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) };
  }

  const fakeWindow = {
    AudioContext: TestAudioContext,
    performance: { now: () => env.now },
    addEventListener(
      eventName: string,
      listener: StoredListener
    ): void {
      addListener(windowListeners, eventName, listener);
    },
    removeEventListener(
      eventName: string,
      listener: StoredListener
    ): void {
      removeListener(windowListeners, eventName, listener);
    },
    requestIdleCallback(): number {
      return 1;
    },
    setTimeout(callback: () => void) {
      const id = nextTimer++;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
    fetch: fakeFetch,
  };
  const fakeDocument = {
    visibilityState: "visible",
    addEventListener(
      eventName: string,
      listener: StoredListener
    ): void {
      addListener(documentListeners, eventName, listener);
    },
    removeEventListener(
      eventName: string,
      listener: StoredListener
    ): void {
      removeListener(documentListeners, eventName, listener);
    },
  };

  (globalThis as { window?: unknown }).window = fakeWindow;
  (globalThis as { document?: unknown }).document = fakeDocument;
  (globalThis as { fetch?: unknown }).fetch = fakeFetch;

  return env;
}

class FakeAudioContext {
  currentTime = 0;
  resumeCalls = 0;
  suspendCalls = 0;
  private readonly listeners = new Map<string, Set<StoredListener>>();

  constructor(
    public state: FakeAudioContextState,
    private readonly env: {
      nextResumeState: FakeAudioContextState;
      gains: number[];
      sourceStartCount: number;
    }
  ) {}

  addEventListener(eventName: string, listener: StoredListener): void {
    addListener(this.listeners, eventName, listener);
  }

  removeEventListener(eventName: string, listener: StoredListener): void {
    removeListener(this.listeners, eventName, listener);
  }

  async suspend(): Promise<void> {
    this.suspendCalls += 1;
    this.state = "suspended";
    dispatchEvent(this.listeners, "statechange");
  }

  async resume(): Promise<void> {
    this.resumeCalls += 1;
    this.state = this.env.nextResumeState;
    dispatchEvent(this.listeners, "statechange");
  }

  decodeAudioData(
    _audioData: ArrayBuffer,
    successCallback?: DecodeSuccessCallback | null
  ): Promise<AudioBuffer> {
    const buffer = {} as AudioBuffer;
    successCallback?.(buffer);
    return Promise.resolve(buffer);
  }

  createBufferSource(): AudioBufferSourceNode {
    const env = this.env;
    return {
      buffer: null,
      playbackRate: { setValueAtTime() {} },
      connect() {},
      disconnect() {},
      start() {
        env.sourceStartCount += 1;
      },
    } as unknown as AudioBufferSourceNode;
  }

  createGain(): GainNode {
    return {
      gain: { setValueAtTime: (value: number) => this.env.gains.push(value) },
      connect() {},
      disconnect() {},
    } as unknown as GainNode;
  }
}

function addListener(
  listeners: Map<string, Set<StoredListener>>,
  eventName: string,
  listener: StoredListener
): void {
  const existing = listeners.get(eventName);
  if (existing) {
    existing.add(listener);
    return;
  }

  listeners.set(eventName, new Set([listener]));
}

function removeListener(
  listeners: Map<string, Set<StoredListener>>,
  eventName: string,
  listener: StoredListener
): void {
  listeners.get(eventName)?.delete(listener);
}

function dispatchEvent(
  listeners: Map<string, Set<StoredListener>>,
  eventName: string
): void {
  listeners.get(eventName)?.forEach((listener) => {
    if (typeof listener === "function") {
      listener({ type: eventName } as Event);
      return;
    }

    listener.handleEvent({ type: eventName } as Event);
  });
}

function loadSoundEffectsModule(): typeof import("./soundEffects") {
  const modulePath = require.resolve("./soundEffects");
  delete require.cache[modulePath];
  return require("./soundEffects") as typeof import("./soundEffects");
}

async function flushAsyncWork(): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 0));
  await Promise.resolve();
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
}

function restoreGlobals(): void {
  restoreGlobal("window", originalWindow);
  restoreGlobal("document", originalDocument);
  restoreGlobal("fetch", originalFetch);
  restoreRequireExtension(".wav", originalWavExtension);
}

function restoreGlobal(name: "window" | "document" | "fetch", value: unknown) {
  if (value === undefined) {
    delete (globalThis as Record<string, unknown>)[name];
    return;
  }

  (globalThis as Record<string, unknown>)[name] = value;
}

function restoreRequireExtension(
  extension: string,
  value: NodeJS.RequireExtensions[string] | undefined
): void {
  if (value) {
    require.extensions[extension] = value;
    return;
  }

  delete require.extensions[extension];
}

void main().catch((error) => {
  restoreGlobals();
  console.error(error);
  process.exitCode = 1;
});
