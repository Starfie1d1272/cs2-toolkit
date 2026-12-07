import { afterEach, describe, expect, it } from 'vitest';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  RealtimePresenter,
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
import { radarCanvasPoint, resolveRadarCanvasPlacement } from '../src/geometry.js';

const snap = getLatestSnapshot();
const ancientInfo: RadarMapInfo = createRadarMapInfo(getMap(snap, 'de_ancient')!);
const nukeInfo: RadarMapInfo = createRadarMapInfo(getMap(snap, 'de_nuke')!);

interface CapturedInstance {
  readonly cx: number;
  readonly cy: number;
  readonly halfW: number;
  readonly halfH: number;
  readonly alpha: number;
  readonly mode: number;
  readonly color1: readonly [number, number, number, number];
  readonly color2: readonly [number, number, number, number];
  readonly params: readonly [number, number, number, number];
}

function createMockWebGLCanvas() {
  const filledTexts: string[] = [];
  const drawnAlphas: number[] = [];
  const instances: CapturedInstance[] = [];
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
        instances.push({
          cx: data[i]!,
          cy: data[i + 1]!,
          halfW: data[i + 2]!,
          halfH: data[i + 3]!,
          alpha: data[i + 6]!,
          mode: Math.round(data[i + 7]!),
          color1: [data[i + 12]!, data[i + 13]!, data[i + 14]!, data[i + 15]!],
          color2: [data[i + 16]!, data[i + 17]!, data[i + 18]!, data[i + 19]!],
          params: [data[i + 20]!, data[i + 21]!, data[i + 22]!, data[i + 23]!],
        });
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
    instances,
    getDrawCalls: () => drawCalls,
    clearCaptured: () => {
      filledTexts.length = 0;
      drawnAlphas.length = 0;
      instances.length = 0;
    },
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

  it('preserves cleanTheme and broadcastTheme default visual parameters and normalizes playerScale', () => {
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

    // Invalid or non-positive playerScale safely falls back to base; tiny positive clamps to 0.25
    expect(
      resolveTheme({ presentation: { playerScale: Number.NaN } }).presentation.playerScale,
    ).toBe(1);
    expect(resolveTheme({ presentation: { playerScale: -2 } }).presentation.playerScale).toBe(1);
    expect(resolveTheme({ presentation: { playerScale: 0.1 } }).presentation.playerScale).toBe(
      0.25,
    );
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
              position: {
                x: 0.1 + i * 0.005,
                y: 0.2 + Math.sin(i * 0.3) * 0.02,
                layer: 'default',
              },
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

  it('renders rounded C4 capsules (planted bright red, defused green halo, dropped amber), scaled damage arc, equal floor emphasis, kit pill, and smoke seconds', async () => {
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

    const makeBombSample = (bombState: string, stateSinceMs?: number): RadarReplayTimeline => ({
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
              state: bombState,
              ...(stateSinceMs !== undefined ? { stateSinceMs } : {}),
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
            ],
          },
        },
      ],
      events: [
        {
          type: 'damage',
          sourcePlayerId: 'p-lower',
          amount: 25,
          atMs: 4950,
          boundary: 'r1',
        },
      ],
    });

    const plantedState = sampleReplayState(makeBombSample('planted'), 5000);
    renderer.render(plantedState);
    await Promise.resolve();
    await Promise.resolve();
    mock.clearCaptured();
    renderer.render(plantedState);

    expect(renderer.getStatus()).toBe('ready');
    expect(mock.getDrawCalls()).toBeGreaterThan(0);
    // Lower-floor entity rendered at equal emphasis (0.88) instead of dimmed (0.62)
    expect(mock.drawnAlphas.some((a) => Math.abs(a - 0.88) < 1e-4)).toBe(true);
    expect(mock.drawnAlphas.some((a) => Math.abs(a - 0.62) < 1e-4)).toBe(false);
    // Smoke seconds text (ceil(18 - 3.2) = 15), defuse kit text ('kit'), planted C4 badge ('C4')
    expect(mock.filledTexts).toContain('15');
    expect(mock.filledTexts).toContain('kit');
    expect(mock.filledTexts).toContain('C4');

    // Both kit badge and C4 badge use mode 7 (SDF rounded rect/capsule) with cornerRadius > 0
    const roundedRects = mock.instances.filter((inst) => inst.mode === 7);
    expect(roundedRects.length).toBeGreaterThanOrEqual(2);
    // Planted C4 capsule uses bright red #ff2d20 (255/255=1, 45/255≈0.176, 32/255≈0.125) and rx=6
    const plantedCapsule = roundedRects.find(
      (inst) =>
        Math.abs(inst.color1[0] - 1) < 0.02 &&
        Math.abs(inst.color1[1] - 45 / 255) < 0.02 &&
        Math.abs(inst.color1[2] - 32 / 255) < 0.02,
    );
    expect(plantedCapsule).toBeDefined();
    expect(plantedCapsule!.params[2]).toBeCloseTo(6, 4);

    // Damage arc (mode === 3) scales stroke width with playerScale = 0.72 (5 * 0.72 = 3.6)
    const dmgArc = mock.instances.find((inst) => inst.mode === 3);
    expect(dmgArc).toBeDefined();
    const expectedRadius = 31 * 0.72;
    const expectedStroke = 5 * 0.72;
    const expectedHalfW = expectedRadius + expectedStroke * 0.5 + 1.5;
    expect(dmgArc!.halfW).toBeCloseTo(expectedHalfW, 4);

    // Verify defused capsule (#16a34a + green halo) and exploding capsule ('BOOM')
    mock.clearCaptured();
    renderer.render(sampleReplayState(makeBombSample('defused', 5000), 5000));
    expect(mock.filledTexts).toContain('✓ C4');
    const defusedCapsule = mock.instances.find(
      (inst) =>
        inst.mode === 7 &&
        Math.abs(inst.color1[0] - 0x16 / 255) < 0.02 &&
        Math.abs(inst.color1[1] - 0xa3 / 255) < 0.02,
    );
    expect(defusedCapsule).toBeDefined();

    mock.clearCaptured();
    renderer.render(sampleReplayState(makeBombSample('exploded', 4500), 5000));
    expect(mock.filledTexts).toContain('BOOM');

    renderer.dispose();
  });

  it('projects both default and lower entities through single-floor placement when dual-floor map omits lowerUrl', async () => {
    const mock = createMockWebGLCanvas();
    cleanup = mock.restore;

    const fakeBitmap = { width: 1024, height: 1024 } as unknown as ImageBitmap;
    // Dual-floor de_nuke WITHOUT lowerUrl -> converges to single-floor contract
    const binding = createUrlRadarAssetBinding({
      mapInfo: nukeInfo,
      defaultUrl: 'mock://nuke-default-only.png',
    });
    expect(binding.mapInfo.layers).toEqual(['single']);
    expect(binding.mapInfo.requiredFloors).toEqual(['default']);

    const provider = {
      ...binding.provider,
      loadImage: async () => fakeBitmap,
    };
    const renderer = createRadarRenderer(mock.canvas, {
      assetProvider: provider,
      verifiedAssets: binding.verifiedAssets,
      theme: { layout: 'clean', siteBadges: false },
    });

    const timeline: RadarReplayTimeline = {
      mapId: 'de_nuke',
      mapInfo: binding.mapInfo,
      samples: [
        {
          boundary: 'r1',
          sequence: 1,
          sourceTimeMs: 1000,
          activeLayer: 'single',
          payload: {
            players: [
              {
                sourcePlayerId: 'p-upper',
                side: 'CT',
                lifeState: 'alive',
                position: { x: 0.42, y: 0.48, layer: 'default' },
                facing: null,
                label: '1',
              },
              {
                sourcePlayerId: 'p-lower',
                side: 'T',
                lifeState: 'alive',
                // Inside de_nuke lower viewport (y: 0.28..0.80) but outside default viewport (y: 0.22..0.78)
                position: { x: 0.6, y: 0.79, layer: 'lower' },
                facing: null,
                label: '2',
              },
            ],
            bomb: null,
            grenades: [],
          },
        },
      ],
    };

    const state = sampleReplayState(timeline, 1000);
    renderer.render(state);
    await Promise.resolve();
    await Promise.resolve();
    mock.clearCaptured();
    renderer.render(state);

    expect(renderer.getStatus()).toBe('ready');
    // Multi-floor map without dedicated 'single' placement must fall back to canonical full-map (null)
    const singlePlacement = resolveRadarCanvasPlacement(
      'de_nuke',
      'single',
      'clean',
      undefined,
      nukeInfo.calibrationSha256,
    );
    expect(singlePlacement).toBeNull();
    // Normal dual-floor placement and single-floor map placement remain intact
    expect(
      resolveRadarCanvasPlacement(
        'de_nuke',
        'default',
        'clean',
        undefined,
        nukeInfo.calibrationSha256,
      ),
    ).not.toBeNull();
    expect(
      resolveRadarCanvasPlacement(
        'de_ancient',
        'single',
        'clean',
        undefined,
        ancientInfo.calibrationSha256,
      ),
    ).not.toBeNull();

    const expectedUpper = radarCanvasPoint({ x: 0.42, y: 0.48 }, null, null);
    const expectedLower = radarCanvasPoint({ x: 0.6, y: 0.79 }, null, null);

    const circles = mock.instances.filter((inst) => inst.mode === 1);
    expect(
      circles.some(
        (c) => Math.abs(c.cx - expectedUpper.x) < 1e-3 && Math.abs(c.cy - expectedUpper.y) < 1e-3,
      ),
    ).toBe(true);
    expect(
      circles.some(
        (c) => Math.abs(c.cx - expectedLower.x) < 1e-3 && Math.abs(c.cy - expectedLower.y) < 1e-3,
      ),
    ).toBe(true);
    renderer.dispose();
  });

  it('unifies RealtimePresenter smoke effectDurationSeconds lifecycle, inferno implicit phase, and live C4 terminal window', () => {
    const presenter = new RealtimePresenter();

    // 1. Implicit smoke lifecycle obeys effectDurationSeconds (12s expires at 12.1s, 25s stays active at 22s)
    // 2. Inferno without explicit phase and empty flames is terminal (never falsely active)
    presenter.accept(
      {
        boundary: 'live-1',
        sequence: 1,
        sampleSequence: 1,
        mapId: 'de_ancient',
        mapInfo: ancientInfo,
        layers: ['single'],
        activeLayer: 'single',
        payload: {
          players: [],
          bomb: null,
          grenades: [
            {
              sourceEntityId: 's-12',
              kind: 'smoke',
              ownerSourceId: null,
              position: { x: 0.4, y: 0.4, layer: 'single' },
              lifetimeSeconds: 13,
              effectTimeSeconds: 12.1,
              effectDurationSeconds: 12,
              flames: [],
            },
            {
              sourceEntityId: 's-25',
              kind: 'smoke',
              ownerSourceId: null,
              position: { x: 0.6, y: 0.6, layer: 'single' },
              lifetimeSeconds: 23,
              effectTimeSeconds: 22,
              effectDurationSeconds: 25,
              flames: [],
            },
            {
              sourceEntityId: 'inf-empty',
              kind: 'inferno',
              ownerSourceId: null,
              position: { x: 0.5, y: 0.5, layer: 'single' },
              lifetimeSeconds: 5,
              effectTimeSeconds: 4,
              flames: [],
            },
          ],
        },
      },
      1000,
    );
    presenter.tick(1000, false, false);
    const s1 = presenter.getRenderState(1000, false);
    const s12 = s1.grenades.find((g) => g.sourceEntityId === 's-12');
    const s25 = s1.grenades.find((g) => g.sourceEntityId === 's-25');
    const infEmpty = s1.grenades.find((g) => g.sourceEntityId === 'inf-empty');
    expect(s12?.phase).toBe('terminal');
    expect(s25?.phase).toBe('effect');
    expect(s25?.smokeRemainingSeconds).toBeCloseTo(3, 5);
    expect(infEmpty?.phase).toBe('terminal');
    expect(infEmpty?.infernoApproximate).toBe(false);

    // 3. Live C4 exploded uses Presenter now-clock anchor (bombTerminalAt), stays visible past 180ms,
    //    and keeps hasActiveMotion true during the 2000ms blast window (independent of replay stateSinceMs)
    presenter.accept(
      {
        boundary: 'live-1',
        sequence: 2,
        sampleSequence: 2,
        mapId: 'de_ancient',
        mapInfo: ancientInfo,
        layers: ['single'],
        activeLayer: 'single',
        payload: {
          players: [],
          grenades: [],
          bomb: {
            position: { x: 0.5, y: 0.5, layer: 'single' },
            state: 'exploded',
            stateSinceMs: 999999, // different clock domain; live presenter must not mix with now
          },
        },
      },
      2000,
    );

    presenter.tick(2500, false, false);
    const at500ms = presenter.getRenderState(2500, false);
    expect(at500ms.bomb?.state).toBe('exploded');
    expect(at500ms.bomb?.exploding).toBe(true);
    expect(at500ms.activeMotion).toBe(true);

    presenter.tick(4500, false, false);
    const at2500ms = presenter.getRenderState(4500, false);
    expect(at2500ms.bomb?.state).toBe('exploded');
    expect(at2500ms.bomb?.exploding).toBe(false);
    expect(at2500ms.activeMotion).toBe(false);

    // 4. Same-boundary sampling discontinuity (skippedSample + sampleGap) must preserve
    //    bombTerminalAt and not re-trigger the 2000ms exploding flash
    presenter.accept(
      {
        boundary: 'live-1',
        sequence: 3,
        sampleSequence: 5,
        mapId: 'de_ancient',
        mapInfo: ancientInfo,
        layers: ['single'],
        activeLayer: 'single',
        payload: {
          players: [],
          grenades: [],
          bomb: {
            position: { x: 0.5, y: 0.5, layer: 'single' },
            state: 'exploded',
          },
        },
      },
      5500,
    );
    presenter.tick(5500, false, false);
    const afterDiscontinuity = presenter.getRenderState(5500, false);
    expect(afterDiscontinuity.bomb?.state).toBe('exploded');
    expect(afterDiscontinuity.bomb?.exploding).toBe(false);
    expect(afterDiscontinuity.activeMotion).toBe(false);

    // 5. Hard boundary change resets bombTerminalAt for a new round
    presenter.accept(
      {
        boundary: 'live-2',
        sequence: 4,
        sampleSequence: 6,
        mapId: 'de_ancient',
        mapInfo: ancientInfo,
        layers: ['single'],
        activeLayer: 'single',
        payload: {
          players: [],
          grenades: [],
          bomb: {
            position: { x: 0.5, y: 0.5, layer: 'single' },
            state: 'exploded',
          },
        },
      },
      6000,
    );
    presenter.tick(6200, false, false);
    const newBoundary = presenter.getRenderState(6200, false);
    expect(newBoundary.bomb?.state).toBe('exploded');
    expect(newBoundary.bomb?.exploding).toBe(true);
    expect(newBoundary.activeMotion).toBe(true);
  });
});
