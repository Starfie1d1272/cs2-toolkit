import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  createRadarMapInfo,
  type RadarRenderState,
  type RadarViewFrame,
  type RadarViewSource,
} from '../src/types.js';
import { cleanTheme, broadcastTheme } from '../src/theme.js';

const mockRender = vi.fn();
const mockClear = vi.fn();
const mockSetTheme = vi.fn();
let mockStatus: 'loading' | 'ready' | 'recovering' | 'unavailable' = 'ready';
const mockSetMapResources = vi.fn();
const mockResize = vi.fn();
const mockDispose = vi.fn();
const mockCreateRadarRenderer = vi.fn(() => ({
  render: mockRender,
  clear: mockClear,
  setTheme: mockSetTheme,
  setMapResources: mockSetMapResources,
  resize: mockResize,
  getStatus: () => mockStatus,
  dispose: mockDispose,
}));

vi.mock('../src/renderer.js', () => ({
  createRadarRenderer: mockCreateRadarRenderer,
}));

// Minimal synchronous React hook harness to test RadarView scheduling & lifecycle without DOM.
const refSlots: { current: unknown }[] = [];
const effectCleanups: ((() => void) | void)[] = [];
const effectDeps: (unknown[] | undefined)[] = [];
let refIdx = 0;
let effectIdx = 0;

vi.mock('react', () => ({
  useRef: (init: unknown) => {
    const idx = refIdx++;
    if (!refSlots[idx]) refSlots[idx] = { current: init };
    return refSlots[idx];
  },
  useEffect: (fn: () => void | (() => void), deps?: unknown[]) => {
    const idx = effectIdx++;
    const prevDeps = effectDeps[idx];
    const changed =
      !prevDeps ||
      !deps ||
      deps.length !== prevDeps.length ||
      deps.some((d, i) => d !== prevDeps[i]);
    if (changed) {
      effectCleanups[idx]?.();
      effectDeps[idx] = deps;
      effectCleanups[idx] = fn();
    }
  },
}));

vi.mock('react/jsx-runtime', () => ({
  jsx: (_type: unknown, props: Record<string, unknown>) => props,
  jsxs: (_type: unknown, props: Record<string, unknown>) => props,
}));

function makeState(seq: number, activeMotion = false): RadarRenderState {
  return {
    mapId: 'de_ancient',
    requiredFloors: ['default'],
    calibrationSha256: 'abc',
    layers: ['single'],
    activeLayer: 'single',
    unitRadius: 0.0002,
    presentationTimeMs: 1000,
    zoom: { x: 0.5, y: 0.5, scale: 1 },
    players: [],
    grenades: [],
    exits: [],
    bomb: null,
    activeMotion,
    boundary: 'b1',
    sequence: seq,
    sampleSequence: seq,
    sourceTimeMs: 1000,
    diagnostic: null,
  };
}

describe('RadarView React wrapper scheduling & lifecycle', () => {
  const rafQueue: FrameRequestCallback[] = [];
  const origRaf = globalThis.requestAnimationFrame;
  const origCancel = globalThis.cancelAnimationFrame;
  const origPerf = globalThis.performance;

  afterEach(() => {
    mockStatus = 'ready';
    refSlots.length = 0;
    effectCleanups.length = 0;
    effectDeps.length = 0;
    refIdx = 0;
    effectIdx = 0;
    rafQueue.length = 0;
    vi.clearAllMocks();
    globalThis.requestAnimationFrame = origRaf;
    globalThis.cancelAnimationFrame = origCancel;
    globalThis.performance = origPerf;
  });

  it('freezes timestamp on paused, clears on null state, preserves renderer across source changes, and disposes on unmount', async () => {
    let fakeNow = 1000;
    globalThis.performance = { now: () => fakeNow } as unknown as Performance;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = (() => {}) as typeof cancelAnimationFrame;

    const { RadarView } = await import('../src/react.js');

    const flushRaf = () => {
      const cbs = rafQueue.splice(0, rafQueue.length);
      for (const cb of cbs) cb(fakeNow);
    };

    const renderComponent = (props: Parameters<typeof RadarView>[0]) => {
      refIdx = 0;
      effectIdx = 0;
      const out = RadarView(props) as unknown as { ref: { current: unknown } };
      // Simulate canvas ref assignment on first render
      if (refSlots[0] && !refSlots[0].current) {
        refSlots[0].current = { width: 512, height: 512 };
      }
      void out;
    };

    // Mount with ref already attached before effects run
    refSlots[0] = { current: { width: 512, height: 512 } };

    const getStateA = vi.fn((now: number) => makeState(Math.round(now), false));
    const sourceA = { getState: getStateA, subscribe: () => () => {} };
    const sourceB = { getState: vi.fn(() => null), subscribe: () => () => {} };

    // 1. Initial paused render freezes timestamp at 1000
    renderComponent({ source: sourceA, paused: true, reducedMotion: true, theme: broadcastTheme });
    flushRaf();
    expect(mockCreateRadarRenderer).toHaveBeenCalledTimes(1);
    expect(getStateA).toHaveBeenLastCalledWith(1000, { reducedMotion: true });
    expect(mockRender).toHaveBeenCalledTimes(1);

    // 2. Advance clock while paused: timestamp remains frozen at 1000
    fakeNow = 2500;
    renderComponent({ source: sourceA, paused: true, reducedMotion: true, theme: null });
    flushRaf();
    expect(getStateA).toHaveBeenLastCalledWith(1000, { reducedMotion: true });
    expect(mockSetTheme).toHaveBeenLastCalledWith(cleanTheme);

    // 3. Switch source -> does NOT recreate WebGL2 renderer, and null state calls clear()
    renderComponent({ source: sourceB, paused: false });
    flushRaf();
    expect(mockCreateRadarRenderer).toHaveBeenCalledTimes(1);
    expect(mockDispose).not.toHaveBeenCalled();
    expect(mockClear).toHaveBeenCalledTimes(1);

    // 4. When status !== 'ready', activeMotion=true must NOT idle-spin requestAnimationFrame
    mockStatus = 'unavailable';
    const sourceMotion = {
      getState: vi.fn((now: number) => makeState(Math.round(now), true)),
      subscribe: () => () => {},
    };
    renderComponent({ source: sourceMotion, paused: false, reducedMotion: false });
    flushRaf();
    expect(rafQueue).toHaveLength(0);

    // 5. Unmount -> disposes renderer
    for (const cleanupFn of effectCleanups) cleanupFn?.();
    expect(mockDispose).toHaveBeenCalledTimes(1);
  });
});

describe('useRealtimeRadarSource hook', () => {
  afterEach(() => {
    refSlots.length = 0;
    effectCleanups.length = 0;
    effectDeps.length = 0;
    refIdx = 0;
    effectIdx = 0;
    vi.clearAllMocks();
  });

  it('advances frames, freezes on pause, resets on revision change, and cleans up listeners on unmount', async () => {
    const { useRealtimeRadarSource } = await import('../src/react.js');
    const ancientInfo = createRadarMapInfo(getMap(getLatestSnapshot(), 'de_ancient')!);

    const makeFrame = (sequence: number, x: number): RadarViewFrame => ({
      boundary: 'round-1',
      sequence,
      sampleSequence: sequence,
      sourceTimeMs: sequence * 100,
      mapId: 'de_ancient',
      mapInfo: ancientInfo,
      layers: ['single'],
      activeLayer: 'single',
      payload: {
        players: [
          {
            sourcePlayerId: 'p1',
            side: 'CT',
            lifeState: 'alive',
            position: { x, y: 0.5, layer: 'single' },
            facing: { x: 1, y: 0 },
            label: 'P1',
          },
        ],
        grenades: [],
        bomb: null,
      },
    });

    let currentSnapshot: RadarViewFrame | null = makeFrame(1, 0.2);
    const hostListeners = new Set<() => void>();
    const hostUnsubscribe = vi.fn((listener: () => void) => {
      hostListeners.delete(listener);
    });
    const hostSource: RadarViewSource = {
      getSnapshot: () => currentSnapshot,
      subscribe: (listener) => {
        hostListeners.add(listener);
        return () => hostUnsubscribe(listener);
      },
    };

    let clockNow = 1000;
    const renderHook = (props: Parameters<typeof useRealtimeRadarSource>[0]) => {
      refIdx = 0;
      effectIdx = 0;
      return useRealtimeRadarSource(props);
    };

    const renderSource = renderHook({
      source: hostSource,
      revision: 1,
      paused: false,
      now: () => clockNow,
    });
    const listener = vi.fn();
    const unsubscribe = renderSource.subscribe!(listener);
    expect(hostListeners.size).toBe(1);

    // 1. Initial frame & frame advancement
    const s1 = renderSource.getState(1000);
    expect(s1?.sequence).toBe(1);
    expect(s1?.players[0]?.position.x).toBeCloseTo(0.2, 5);

    clockNow = 1100;
    currentSnapshot = makeFrame(2, 0.22);
    for (const l of hostListeners) l();
    expect(listener).toHaveBeenCalledTimes(1);

    // Halfway through 100ms interpolation interval -> x ~ 0.21
    const s2 = renderSource.getState(1150);
    expect(s2?.sequence).toBe(2);
    expect(s2?.presentationTimeMs).toBe(1150);
    expect(s2?.players[0]?.position.x).toBeCloseTo(0.21, 5);

    // 2. Pause freezes presentationTimeMs and interpolated position
    renderHook({ source: hostSource, revision: 1, paused: true, now: () => clockNow });
    const paused1 = renderSource.getState(1160);
    const paused2 = renderSource.getState(1900);
    expect(paused1?.presentationTimeMs).toBe(1160);
    expect(paused2?.presentationTimeMs).toBe(1160);
    expect(paused2?.players[0]?.position.x).toBeCloseTo(paused1!.players[0]!.position.x, 6);

    // Unpausing resumes advancement
    renderHook({ source: hostSource, revision: 1, paused: false, now: () => clockNow });
    const resumed = renderSource.getState(1200);
    expect(resumed?.presentationTimeMs).toBe(1200);
    expect(resumed?.players[0]?.position.x).toBeCloseTo(0.22, 5);

    // 3. Revision change resets presenter and notifies subscribers
    const callsBeforeReset = listener.mock.calls.length;
    currentSnapshot = null;
    renderHook({ source: hostSource, revision: 2, paused: false, now: () => clockNow });
    expect(listener.mock.calls.length).toBeGreaterThan(callsBeforeReset);
    expect(renderSource.getState(1300)).toBeNull();

    // 4. Unmount cleans up host subscription and internal listeners without leaks
    for (const cleanupFn of effectCleanups) cleanupFn?.();
    expect(hostUnsubscribe).toHaveBeenCalledTimes(1);
    expect(hostListeners.size).toBe(0);
    unsubscribe();
  });
});
