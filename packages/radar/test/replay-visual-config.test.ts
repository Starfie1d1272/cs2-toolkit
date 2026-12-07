import { afterEach, describe, expect, it } from 'vitest';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  ReplaySampler,
  broadcastTheme,
  cleanTheme,
  createRadarMapInfo,
  createRadarRenderer,
  createUrlRadarAssetBinding,
  resolveTheme,
  sampleReplayState,
  type RadarMapInfo,
  type RadarReplaySample,
  type RadarReplayTimeline,
} from '../src/index.js';

const snap = getLatestSnapshot();
const ancientInfo: RadarMapInfo = createRadarMapInfo(getMap(snap, 'de_ancient')!);
const nukeInfo: RadarMapInfo = createRadarMapInfo(getMap(snap, 'de_nuke')!);

function createMockWebGLCanvas() {
  const filledTexts: string[] = [];
  const drawnAlphas: number[] = [];
  let drawCalls = 0;

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    DYNAMIC_DRAW: 0x88e8,
    FLOAT: 0x1406,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    CLAMP_TO_EDGE: 0x812f,
    LINEAR: 0x2601,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 0x9241,
    COLOR_BUFFER_BIT: 0x4000,
    SCISSOR_TEST: 0x0c11,
    BLEND: 0x0be2,
    ONE: 1,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    TRIANGLE_STRIP: 0x0005,
    isContextLost: () => false,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: () => {},
    createVertexArray: () => ({}),
    deleteVertexArray: () => {},
    bindVertexArray: () => {},
    createBuffer: () => ({}),
    deleteBuffer: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    bufferSubData: (_target: number, _offset: number, data: Float32Array) => {
      for (let i = 0; i < data.length; i += 24) {
        drawnAlphas.push(data[i + 6]!);
      }
    },
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    vertexAttribDivisor: () => {},
    getUniformLocation: () => ({}),
    useProgram: () => {},
    uniform4f: () => {},
    uniform1i: () => {},
    viewport: () => {},
    scissor: () => {},
    enable: () => {},
    disable: () => {},
    clearColor: () => {},
    clear: () => {},
    blendFunc: () => {},
    blendFuncSeparate: () => {},
    activeTexture: () => {},
    createTexture: () => ({}),
    deleteTexture: () => {},
    bindTexture: () => {},
    pixelStorei: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    drawArraysInstanced: () => {
      drawCalls += 1;
    },
  } as unknown as WebGL2RenderingContext;

  const ctx2d = {
    save: () => {},
    restore: () => {},
    setTransform: () => {},
    clearRect: () => {},
    fillText: (text: string) => {
      filledTexts.push(text);
    },
    fillRect: () => {},
    drawImage: () => {},
    beginPath: () => {},
    arc: () => {},
    fill: () => {},
    clip: () => {},
    translate: () => {},
    createRadialGradient: () => ({ addColorStop: () => {} }),
    font: '',
    fillStyle: '',
    textAlign: 'center',
    textBaseline: 'middle',
    filter: 'none',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
  };

  const origDoc = globalThis.document;
  (globalThis as Record<string, unknown>).document = {
    createElement: () => ({
      width: 0,
      height: 0,
      getContext: () => ctx2d,
    }),
  };

  const canvas = {
    width: 512,
    height: 512,
    clientWidth: 512,
    getContext: (type: string) => (type === 'webgl2' ? gl : null),
    addEventListener: () => {},
    removeEventListener: () => {},
  } as unknown as HTMLCanvasElement;

  return {
    canvas,
    filledTexts,
    drawnAlphas,
    getDrawCalls: () => drawCalls,
    restore: () => {
      (globalThis as Record<string, unknown>).document = origDoc;
    },
  };
}

describe('SPEC-014 radar replay visual configuration & deterministic convergence', () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it('preserves cleanTheme and broadcastTheme default visual parameters without regression', () => {
    expect(cleanTheme.layout).toBe('clean');
    expect(broadcastTheme.layout).toBe('broadcast');
    expect(cleanTheme.artwork).toEqual({
      filter: 'clean',
      singleAlpha: 0.84,
      activeFloorAlpha: 0.86,
      inactiveFloorAlpha: 0.5,
      unknownFloorAlpha: 0.72,
    });
    expect(broadcastTheme.artwork).toEqual({
      filter: 'broadcast',
      singleAlpha: 0.84,
      activeFloorAlpha: 0.86,
      inactiveFloorAlpha: 0.5,
      unknownFloorAlpha: 0.72,
    });
    expect(cleanTheme.presentation).toEqual({
      playerScale: 1,
      entityFloorEmphasis: 'active',
      defuseKitStyle: 'none',
      smokeTimerStyle: 'ring',
      bombStyle: 'icon',
      projectileOutline: 'none',
    });
    expect(broadcastTheme.presentation).toEqual(cleanTheme.presentation);

    const custom = resolveTheme({
      presentation: { playerScale: 0.72, smokeTimerStyle: 'seconds', bombStyle: 'badge' },
    });
    expect(custom.presentation.playerScale).toBe(0.72);
    expect(custom.presentation.smokeTimerStyle).toBe('seconds');
    expect(custom.presentation.bombStyle).toBe('badge');
    expect(custom.presentation.entityFloorEmphasis).toBe('active');
    expect(custom.presentation.defuseKitStyle).toBe('none');
  });

  it('uses real effectDurationSeconds, per-kind fallbacks, natural post-last-sample expiration, and zero player extrapolation', () => {
    const timeline: RadarReplayTimeline = {
      mapId: 'de_ancient',
      mapInfo: ancientInfo,
      samples: [
        {
          boundary: 'r1',
          sequence: 1,
          sourceTimeMs: 1000,
          activeLayer: 'single',
          payload: {
            players: [
              {
                sourcePlayerId: 'p1',
                side: 'CT',
                lifeState: 'alive',
                position: { x: 0.4, y: 0.5, layer: 'single' },
                facing: { x: 1, y: 0 },
                color: '#38bdf8',
                hasDefuseKit: true,
                flashRemainingSeconds: 2.0,
              },
              {
                sourcePlayerId: 'p2',
                side: 'T',
                lifeState: 'alive',
                position: { x: 0.6, y: 0.5, layer: 'single' },
                facing: { x: -1, y: 0 },
                flashed: true,
              },
            ],
            bomb: null,
            grenades: [
              {
                sourceEntityId: 'smoke-short',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.5, y: 0.5, layer: 'single' },
                lifetimeSeconds: 2,
                effectTimeSeconds: 1,
                effectDurationSeconds: 12,
                phase: 'effect',
                flames: [],
              },
              {
                sourceEntityId: 'smoke-default',
                kind: 'smoke',
                ownerSourceId: 'p2',
                position: { x: 0.55, y: 0.55, layer: 'single' },
                lifetimeSeconds: 2,
                effectTimeSeconds: 18,
                phase: 'effect',
                flames: [],
              },
              {
                sourceEntityId: 'inferno-approx',
                kind: 'inferno',
                ownerSourceId: 'p2',
                position: { x: 0.45, y: 0.45, layer: 'single' },
                lifetimeSeconds: 1,
                effectTimeSeconds: 5,
                phase: 'effect',
                flames: [],
              },
            ],
          },
        },
      ],
    };

    // At t=2000ms (1s after last sample):
    // - player positions stay frozen (zero extrapolation)
    // - p1 flashRemainingSeconds = 2 - 1 = 1s > 0 -> flashed: true, flashRatio: 0.78
    // - smoke-short: 12 - (1+1) = 10s remaining (ratio 10/12)
    // - smoke-default: 20 - (18+1) = 1s remaining (ratio 1/20)
    // - inferno-approx: 7 - (5+1) = 1s remaining, infernoApproximate: true, flames: []
    const at2s = sampleReplayState(timeline, 2000);
    const p1At2s = at2s.players.find((p) => p.sourcePlayerId === 'p1')!;
    expect(p1At2s.position).toEqual({ x: 0.4, y: 0.5, layer: 'single' });
    expect(p1At2s.color).toBe('#38bdf8');
    expect(p1At2s.hasDefuseKit).toBe(true);
    expect(p1At2s.flashed).toBe(true);
    expect(p1At2s.flashRatio).toBe(0.78);

    const p2At2s = at2s.players.find((p) => p.sourcePlayerId === 'p2')!;
    expect(p2At2s.flashed).toBe(true);
    expect(p2At2s.flashRatio).toBe(0.78);

    const smokeShort = at2s.grenades.find((g) => g.sourceEntityId === 'smoke-short')!;
    expect(smokeShort.smokeRemainingSeconds).toBeCloseTo(10, 5);
    expect(smokeShort.smokeRemainingRatio).toBeCloseTo(10 / 12, 5);
    expect(smokeShort.color).toBe('#38bdf8');

    const smokeDefault = at2s.grenades.find((g) => g.sourceEntityId === 'smoke-default')!;
    expect(smokeDefault.smokeRemainingSeconds).toBeCloseTo(1, 5);

    const inferno = at2s.grenades.find((g) => g.sourceEntityId === 'inferno-approx')!;
    expect(inferno.infernoApproximate).toBe(true);
    expect(inferno.flames).toEqual([]);

    // At t=3500ms (2.5s after last sample):
    // - p1 flashRemainingSeconds = 2 - 2.5 <= 0 -> flashed: false, flashRatio: 0
    // - smoke-default (18+2.5 >= 20) naturally expired
    // - inferno-approx (5+2.5 >= 7) naturally expired
    // - smoke-short (1+2.5 < 12) still active with 8.5s remaining
    const at3500 = sampleReplayState(timeline, 3500);
    const p1At3500 = at3500.players.find((p) => p.sourcePlayerId === 'p1')!;
    expect(p1At3500.position).toEqual({ x: 0.4, y: 0.5, layer: 'single' });
    expect(p1At3500.flashed).toBe(false);
    expect(p1At3500.flashRatio).toBe(0);
    expect(at3500.grenades.map((g) => g.sourceEntityId)).toEqual(['smoke-short']);
    expect(at3500.grenades[0]!.smokeRemainingSeconds).toBeCloseTo(8.5, 5);
  });

  it('deterministically evaluates C4 defused and exploded/exploding states across forward and backward seeks', () => {
    const timeline: RadarReplayTimeline = {
      mapId: 'de_ancient',
      mapInfo: ancientInfo,
      samples: [
        {
          boundary: 'r1',
          sequence: 1,
          sourceTimeMs: 10000,
          activeLayer: 'single',
          payload: {
            players: [],
            grenades: [],
            bomb: {
              position: { x: 0.5, y: 0.5, layer: 'single' },
              state: 'exploded',
              stateSinceMs: 10000,
            },
          },
        },
        {
          boundary: 'r2',
          sequence: 2,
          sourceTimeMs: 20000,
          activeLayer: 'single',
          payload: {
            players: [],
            grenades: [],
            bomb: {
              position: { x: 0.4, y: 0.4, layer: 'single' },
              state: 'defused',
              stateSinceMs: 20000,
            },
          },
        },
      ],
    };

    const duringBlast = sampleReplayState(timeline, 11500);
    expect(duringBlast.bomb?.state).toBe('exploded');
    expect(duringBlast.bomb?.exploding).toBe(true);

    const afterBlast = sampleReplayState(timeline, 12500);
    expect(afterBlast.bomb?.state).toBe('exploded');
    expect(afterBlast.bomb?.exploding).toBe(false);

    // Seeking backward from 12500 -> 11500 produces identical result
    expect(sampleReplayState(timeline, 11500)).toEqual(duringBlast);

    const defused = sampleReplayState(timeline, 21000);
    expect(defused.bomb?.state).toBe('defused');
    expect(defused.bomb?.exploding).toBe(false);
  });

  it('supports full-history grenade trails, activeLayerOverride, and showGrenades toggle', () => {
    const samples: RadarReplaySample[] = [];
    for (let i = 0; i < 80; i += 1) {
      samples.push({
        boundary: 'r1',
        sequence: i + 1,
        sourceTimeMs: i * 100,
        activeLayer: 'default',
        sampleGapMs: 500,
        payload: {
          players: [],
          bomb: null,
          grenades: [
            {
              sourceEntityId: 'g1',
              kind: 'flashbang',
              ownerSourceId: null,
              position: { x: 0.1 + i * 0.005, y: 0.2 + Math.sin(i * 0.3) * 0.02, layer: 'default' },
              lifetimeSeconds: i * 0.1,
              effectTimeSeconds: null,
              phase: 'projectile',
              flames: [],
            },
          ],
        },
      });
    }
    const timeline: RadarReplayTimeline = {
      mapId: 'de_nuke',
      mapInfo: nukeInfo,
      layers: ['default', 'lower'],
      samples,
      events: [
        {
          type: 'grenade-detonate',
          kind: 'flashbang',
          position: { x: 0.5, y: 0.2, layer: 'default' },
          atMs: 7900,
          boundary: 'r1',
        },
      ],
    };

    const sampler = new ReplaySampler(timeline);
    const shortState = sampler.sample(7900, { grenadeTrailMode: 'short' });
    expect(shortState.grenades[0]!.trail.length).toBeLessThanOrEqual(64);

    const fullState = sampler.sample(7900, {
      grenadeTrailMode: 'full-history',
      activeLayerOverride: 'lower',
    });
    expect(fullState.grenades[0]!.trail.length).toBe(80);
    expect(fullState.activeLayer).toBe('lower');
    expect(fullState.exits).toHaveLength(1);

    const hiddenGrenades = sampler.sample(7900, {
      showGrenades: false,
      activeLayerOverride: 'lower',
    });
    expect(hiddenGrenades.grenades).toHaveLength(0);
    expect(hiddenGrenades.exits).toHaveLength(0);
    expect(hiddenGrenades.activeLayer).toBe('lower');
  });

  it('converges dual-floor mapInfo to single-floor in createUrlRadarAssetBinding when lowerUrl is omitted', async () => {
    const bindingSingle = createUrlRadarAssetBinding({
      mapInfo: nukeInfo,
      defaultUrl: 'https://cdn.example/nuke-default.png',
    });
    expect(bindingSingle.mapInfo.requiredFloors).toEqual(['default']);
    expect(bindingSingle.mapInfo.layers).toEqual(['single']);
    expect(bindingSingle.verifiedAssets.requiredFloors).toEqual(['default']);
    expect(bindingSingle.verifiedAssets.floors.default?.url).toBe(
      'https://cdn.example/nuke-default.png',
    );
    expect(bindingSingle.verifiedAssets.floors.lower).toBeUndefined();
    expect(bindingSingle.provider.getItemIconAsset('weapon_c4')).toBeNull();

    const bindingDual = createUrlRadarAssetBinding({
      mapInfo: nukeInfo,
      defaultUrl: 'https://cdn.example/nuke-default.png',
      lowerUrl: 'https://cdn.example/nuke-lower.png',
    });
    expect(bindingDual.mapInfo.requiredFloors).toEqual(['default', 'lower']);
    expect(bindingDual.mapInfo.layers).toEqual(['default', 'lower']);
    expect(bindingDual.verifiedAssets.floors.lower?.url).toBe('https://cdn.example/nuke-lower.png');

    // Verify default crossOrigin === 'anonymous', crossOrigin: null opt-out, and AbortSignal cancellation
    const createdImages: Array<{
      crossOrigin: string | null;
      src: string;
      onload: (() => void) | null;
    }> = [];
    const origImage = globalThis.Image;
    class FakeImage {
      crossOrigin: string | null = null;
      src = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      removeAttribute(name: string) {
        if (name === 'src') this.src = '';
      }
      constructor() {
        createdImages.push(this);
      }
    }
    (globalThis as Record<string, unknown>).Image = FakeImage;
    cleanup = () => {
      (globalThis as Record<string, unknown>).Image = origImage;
    };

    const controller = new AbortController();
    const loadPromise = bindingSingle.provider.loadImage(
      'https://cdn.example/nuke-default.png',
      controller.signal,
    );
    expect(createdImages[0]!.crossOrigin).toBe('anonymous');
    controller.abort(new Error('cancelled'));
    await expect(loadPromise).rejects.toThrow('cancelled');

    const noCorsBinding = createUrlRadarAssetBinding({
      mapInfo: ancientInfo,
      defaultUrl: 'https://cdn.example/ancient.png',
      crossOrigin: null,
    });
    const p2 = noCorsBinding.provider.loadImage('https://cdn.example/ancient.png');
    expect(createdImages[1]!.crossOrigin).toBeNull();
    createdImages[1]!.onload?.();
    await expect(p2).resolves.toBe(createdImages[1]);
  });

  it('renders entityFloorEmphasis equal, defuseKitStyle text, smokeTimerStyle seconds, bombStyle badge, and single-floor fallback', async () => {
    const mock = createMockWebGLCanvas();
    cleanup = mock.restore;

    const fakeBitmap = { width: 1024, height: 1024 } as unknown as ImageBitmap;
    const binding = createUrlRadarAssetBinding({
      mapInfo: nukeInfo,
      defaultUrl: 'mock://nuke-default.png',
      lowerUrl: 'mock://nuke-lower.png',
    });
    const provider = {
      ...binding.provider,
      loadImage: async () => fakeBitmap,
    };

    const renderer = createRadarRenderer(mock.canvas, {
      assetProvider: provider,
      verifiedAssets: binding.verifiedAssets,
      theme: {
        layout: 'clean',
        artwork: { activeFloorAlpha: 0.86, inactiveFloorAlpha: 0.86, unknownFloorAlpha: 0.86 },
        presentation: {
          playerScale: 0.72,
          entityFloorEmphasis: 'equal',
          defuseKitStyle: 'text',
          smokeTimerStyle: 'seconds',
          bombStyle: 'badge',
          projectileOutline: 'subtle',
        },
      },
    });

    const timeline: RadarReplayTimeline = {
      mapId: 'de_nuke',
      mapInfo: binding.mapInfo,
      samples: [
        {
          boundary: 'r1',
          sequence: 1,
          sourceTimeMs: 5000,
          activeLayer: 'default',
          payload: {
            players: [
              {
                sourcePlayerId: 'p-lower',
                side: 'CT',
                lifeState: 'alive',
                position: { x: 0.55, y: 0.55, layer: 'lower' },
                facing: { x: 1, y: 0 },
                label: '1',
                color: '#38bdf8',
                hasDefuseKit: true,
              },
            ],
            bomb: {
              position: { x: 0.56, y: 0.56, layer: 'lower' },
              state: 'exploded',
              stateSinceMs: 4500,
            },
            grenades: [
              {
                sourceEntityId: 's1',
                kind: 'smoke',
                ownerSourceId: 'p-lower',
                position: { x: 0.52, y: 0.52, layer: 'lower' },
                lifetimeSeconds: 4,
                effectTimeSeconds: 3.2,
                effectDurationSeconds: 18,
                phase: 'effect',
                flames: [],
              },
              {
                sourceEntityId: 'f1',
                kind: 'flashbang',
                ownerSourceId: 'p-lower',
                position: { x: 0.53, y: 0.53, layer: 'lower' },
                lifetimeSeconds: 0.5,
                effectTimeSeconds: null,
                phase: 'projectile',
                flames: [],
              },
              {
                sourceEntityId: 'inf1',
                kind: 'inferno',
                ownerSourceId: 'p-lower',
                position: { x: 0.51, y: 0.51, layer: 'lower' },
                lifetimeSeconds: 2,
                effectTimeSeconds: 1,
                phase: 'effect',
                flames: [],
              },
            ],
          },
        },
      ],
    };

    const state = sampleReplayState(timeline, 5000);
    renderer.render(state);
    await Promise.resolve();
    await Promise.resolve();
    renderer.render(state);

    expect(renderer.getStatus()).toBe('ready');
    expect(mock.getDrawCalls()).toBeGreaterThan(0);
    // Lower-floor entity rendered at equal emphasis (0.88) instead of dimmed (0.62)
    expect(mock.drawnAlphas.some((a) => Math.abs(a - 0.88) < 1e-4)).toBe(true);
    expect(mock.drawnAlphas.some((a) => Math.abs(a - 0.62) < 1e-4)).toBe(false);
    // Smoke seconds text (ceil(18 - 3.2) = 15), defuse kit text ('kit'), and exploding C4 badge ('BOOM')
    expect(mock.filledTexts).toContain('15');
    expect(mock.filledTexts).toContain('kit');
    expect(mock.filledTexts).toContain('BOOM');
    renderer.dispose();
  });
});
