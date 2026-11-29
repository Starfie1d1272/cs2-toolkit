import { afterEach, describe, expect, it } from 'vitest';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  RealtimePresenter,
  broadcastTheme,
  cleanTheme,
  createRadarMapInfo,
  createRadarRenderer,
  type RadarAssetProvider,
  type RadarDiagnostic,
  type RadarFrameRenderedInfo,
  type RadarMapInfo,
  type RadarStatus,
  type RadarVerifiedMapAssets,
  type RadarViewFrame,
} from '../src/index.js';
import { WebGL2RadarRenderer } from '../src/webgl-renderer.js';

function createMockCanvasAndGl(options: { compileOk?: boolean } = {}) {
  const compileOk = options.compileOk ?? true;
  const boundTextures: unknown[] = [];
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  let createdTextures = 0;
  let deletedTextures = 0;
  let drawCalls = 0;
  let clearCalls = 0;
  let contextLost = false;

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
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    TRIANGLE_STRIP: 0x0005,
    isContextLost: () => contextLost,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => compileOk,
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => compileOk,
    deleteProgram: () => {},
    createVertexArray: () => ({}),
    deleteVertexArray: () => {},
    bindVertexArray: () => {},
    createBuffer: () => ({}),
    deleteBuffer: () => {},
    bindBuffer: () => {},
    bufferData: () => {},
    bufferSubData: () => {},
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
    clear: () => {
      clearCalls += 1;
    },
    blendFunc: () => {},
    blendFuncSeparate: () => {},
    activeTexture: () => {},
    createTexture: () => ({ id: ++createdTextures }),
    deleteTexture: () => {
      deletedTextures += 1;
    },
    bindTexture: (_target: number, tex: unknown) => {
      boundTextures.push(tex);
    },
    pixelStorei: () => {},
    texParameteri: () => {},
    texImage2D: () => {},
    drawArraysInstanced: () => {
      drawCalls += 1;
    },
  } as unknown as WebGL2RenderingContext;

  let saveDepth = 0;
  let clippedWhileSaved = false;
  const ctx2d = {
    save: () => {
      saveDepth += 1;
    },
    restore: () => {
      saveDepth = Math.max(0, saveDepth - 1);
      if (saveDepth === 0) clippedWhileSaved = false;
    },
    setTransform: () => {},
    clearRect: () => {},
    fillText: () => {
      expect(clippedWhileSaved).toBe(false);
    },
    fillRect: () => {},
    drawImage: () => {},
    beginPath: () => {},
    arc: () => {},
    fill: () => {},
    clip: () => {
      if (saveDepth > 0) clippedWhileSaved = true;
    },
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
    addEventListener: (name: string, fn: (event: unknown) => void) => {
      let set = listeners.get(name);
      if (!set) {
        set = new Set();
        listeners.set(name, set);
      }
      set.add(fn);
    },
    removeEventListener: (name: string, fn: (event: unknown) => void) => {
      listeners.get(name)?.delete(fn);
    },
  } as unknown as HTMLCanvasElement;

  return {
    gl,
    canvas,
    setContextLost: (lost: boolean) => {
      contextLost = lost;
    },
    dispatch: (name: string) => {
      const ev = { preventDefault: () => {} };
      for (const fn of listeners.get(name) ?? []) fn(ev);
    },
    listenerCount: (name: string) => listeners.get(name)?.size ?? 0,
    getCreatedTextures: () => createdTextures,
    getDeletedTextures: () => deletedTextures,
    getBoundTextures: () => boundTextures,
    getDrawCalls: () => drawCalls,
    getClearCalls: () => clearCalls,
    restore: () => {
      (globalThis as Record<string, unknown>).document = origDoc;
    },
  };
}

const snap = getLatestSnapshot();
const ancientInfo: RadarMapInfo = createRadarMapInfo(getMap(snap, 'de_ancient')!);
const nukeInfo: RadarMapInfo = createRadarMapInfo(getMap(snap, 'de_nuke')!);

function makeFrame(
  seq: number,
  x = 0.5,
  bombState: string | null = null,
  mapInfo: RadarMapInfo = ancientInfo,
): RadarViewFrame {
  return {
    boundary: 'b1',
    sequence: seq,
    sampleSequence: seq,
    mapId: mapInfo.mapId,
    mapInfo,
    layers: mapInfo.layers,
    activeLayer: mapInfo.layers[0] ?? 'single',
    payload: {
      players: [
        {
          sourcePlayerId: 'p1',
          side: 'CT',
          lifeState: 'alive',
          position: { x, y: 0.5, layer: mapInfo.layers[0] ?? 'single' },
          facing: { x: 1, y: 0 },
          label: '1',
          health: 100,
        },
        {
          sourcePlayerId: 'p2',
          side: 'T',
          lifeState: 'alive',
          position: { x: 0.3, y: 0.4, layer: mapInfo.layers[0] ?? 'single' },
          facing: { x: -1, y: 0 },
          label: '2',
          health: 100,
        },
      ],
      bomb: bombState
        ? { position: { x: 0.5, y: 0.5, layer: mapInfo.layers[0] ?? 'single' }, state: bombState }
        : null,
      grenades: [],
      observedPlayerSourceId: 'p1',
    },
  };
}

describe('WebGL 2 radar renderer and lifecycle', () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it('shares a single static glyph grid texture across 0-9 and A/B and isolates smoke clip state', () => {
    const mock = createMockCanvasAndGl();
    cleanup = mock.restore;

    const renderer = new WebGL2RadarRenderer(mock.gl);
    expect(renderer.isReady()).toBe(true);
    renderer.beginFrame(512, 0.5, 0.5, 1);

    const smokeTex = renderer.cache.smoke('smoke-1');
    expect(smokeTex).not.toBeNull();

    const g1 = renderer.cache.glyph(
      '1',
      cleanTheme.typography.playerFont,
      cleanTheme.colors.labelDark,
    )!;
    const g2 = renderer.cache.glyph(
      '2',
      cleanTheme.typography.playerFont,
      cleanTheme.colors.labelDark,
    )!;
    const gA = renderer.cache.glyph(
      'A',
      cleanTheme.typography.playerFont,
      cleanTheme.colors.labelDark,
    )!;

    expect(mock.getCreatedTextures()).toBe(2);
    expect(g1.texture).toBe(g2.texture);
    expect(g1.texture).toBe(gA.texture);
    expect(g1.u0).not.toBe(g2.u0);

    renderer.drawTexturedQuad(g1, 100, 100, 32, 32, 1);
    renderer.drawTexturedQuad(g2, 200, 200, 32, 32, 1);
    renderer.drawTexturedQuad(gA, 300, 300, 32, 32, 1);
    renderer.drawFlameGlow(250, 250, 20, 5, '#e85f2f', 0.46);
    renderer.drawLine(10, 10, 10.2, 10.2, 2, '#6aa8ff', 0.72, 13, 0);
    renderer.endFrame();

    expect(mock.getDrawCalls()).toBe(1);
    renderer.dispose();
    expect(mock.getDeletedTextures()).toBe(2);
  });

  it('stops active motion when stationary and resumes on new frame or planted bomb', () => {
    const presenter = new RealtimePresenter();
    presenter.accept(makeFrame(1, 0.5), 1000);
    presenter.tick(1000, false, false);
    expect(presenter.hasActiveMotion(1000, false)).toBe(false);

    presenter.accept(makeFrame(2, 0.505), 1050);
    presenter.tick(1060, false, false);
    expect(presenter.hasActiveMotion(1060, false)).toBe(true);

    presenter.tick(1500, false, false);
    expect(presenter.hasActiveMotion(1500, false)).toBe(false);

    presenter.accept(makeFrame(3, 0.505, 'planted'), 1600);
    presenter.tick(1600, false, false);
    expect(presenter.hasActiveMotion(1600, false)).toBe(true);

    const state = presenter.getRenderState(1600, false);
    expect(state.mapId).toBe('de_ancient');
    expect(state.requiredFloors).toEqual(['default']);
    expect(state.calibrationSha256).toBe(ancientInfo.calibrationSha256);
    expect(state.activeMotion).toBe(true);
    expect(state.bomb?.state).toBe('planted');
  });

  it('handles loading -> ready, single-entry scheduling, webglcontextlost -> recovering -> restored, and clear', async () => {
    const mock = createMockCanvasAndGl();
    cleanup = mock.restore;

    const statuses: RadarStatus[] = [];
    const diagnostics: RadarDiagnostic[] = [];
    const renderedFrames: RadarFrameRenderedInfo[] = [];
    let needsRenderCount = 0;

    const fakeBitmap = { width: 1024, height: 1024 } as unknown as ImageBitmap;
    const ancientDesc = {
      mapId: 'de_ancient',
      floor: 'default' as const,
      url: 'mock://de_ancient.png',
      width: 1024,
      height: 1024,
      origin: 'official' as const,
      vtexSha256: null,
      outputSha256: 'out-1',
      calibrationSha256: ancientInfo.calibrationSha256,
      geometricTransform: 'none' as const,
    };
    const validVerified: RadarVerifiedMapAssets = {
      mapId: 'de_ancient',
      calibrationSha256: ancientInfo.calibrationSha256,
      requiredFloors: ['default'],
      floors: { default: ancientDesc },
    };
    const validProvider: RadarAssetProvider = {
      getMapAsset: (mapId, floor) =>
        mapId === 'de_ancient' && floor === 'default' ? ancientDesc : null,
      getItemIconAsset: () => null,
      loadImage: async () => fakeBitmap,
    };

    const renderer = createRadarRenderer(mock.canvas, {
      assetProvider: validProvider,
      verifiedAssets: validVerified,
      onStatusChange: (s) => statuses.push(s),
      onDiagnostic: (d) => diagnostics.push(d),
      onFrameRendered: (info) => renderedFrames.push(info),
      onNeedsRender: () => {
        needsRenderCount += 1;
      },
    });

    expect(renderer.getStatus()).toBe('loading');
    expect(statuses).toEqual([]);

    const presenter = new RealtimePresenter();
    presenter.accept(makeFrame(1, 0.5), 1000);
    presenter.tick(1000, false, false);
    renderer.render(presenter.getRenderState(1000, false));
    // Still loading while async image resolves
    expect(renderer.getStatus()).toBe('loading');
    expect(renderedFrames).toHaveLength(0);

    await Promise.resolve();
    await Promise.resolve();
    expect(needsRenderCount).toBe(1);

    renderer.render(presenter.getRenderState(1000, false));
    expect(renderer.getStatus()).toBe('ready');
    expect(renderedFrames).toEqual([{ sequence: 1, sampleSequence: 1, mapId: 'de_ancient' }]);

    // setTheme marks dirty and requests host render without synchronous double-rendering.
    const needsBeforeTheme = needsRenderCount;
    renderer.setTheme(broadcastTheme);
    expect(needsRenderCount).toBe(needsBeforeTheme + 1);
    expect(renderedFrames).toHaveLength(1);
    renderer.render(presenter.getRenderState(1000, false));
    expect(renderedFrames).toHaveLength(2);

    // Same-map boundary change preserves map artwork GPU texture (only clears smokes)
    const texturesBeforeBoundary = mock.getCreatedTextures();
    presenter.accept({ ...makeFrame(2, 0.55), boundary: 'b2' }, 1100);
    presenter.tick(1100, false, false);
    renderer.render(presenter.getRenderState(1100, false));
    expect(mock.getCreatedTextures()).toBe(texturesBeforeBoundary);

    // Context lost -> recovering (even clear() during recovering must not overwrite recovering)
    mock.setContextLost(true);
    mock.dispatch('webglcontextlost');
    expect(renderer.getStatus()).toBe('recovering');
    expect(diagnostics.at(-1)?.code).toBe('webgl-context-lost');
    renderer.clear();
    expect(renderer.getStatus()).toBe('recovering');
    presenter.accept({ ...makeFrame(3, 0.55), boundary: 'b2' }, 1150);
    presenter.tick(1150, false, false);

    // Context restored -> re-evaluates lastState -> loading -> render -> ready
    mock.setContextLost(false);
    mock.dispatch('webglcontextrestored');
    expect(renderer.getStatus()).toBe('loading');
    renderer.render(presenter.getRenderState(1000, false));
    expect(renderer.getStatus()).toBe('ready');

    const clearsBefore = mock.getClearCalls();
    renderer.clear();
    expect(mock.getClearCalls()).toBe(clearsBefore + 1);
    expect(renderer.getStatus()).toBe('loading');

    renderer.dispose();
    expect(mock.listenerCount('webglcontextlost')).toBe(0);
    expect(mock.listenerCount('webglcontextrestored')).toBe(0);
  });

  it('rejects rendering when assetProvider is absent (no bypass)', () => {
    const mock = createMockCanvasAndGl();
    cleanup = mock.restore;

    const diagnostics: RadarDiagnostic[] = [];
    const renderer = createRadarRenderer(mock.canvas, {
      onDiagnostic: (d) => diagnostics.push(d),
    });

    const presenter = new RealtimePresenter();
    presenter.accept(makeFrame(1, 0.5), 1000);
    presenter.tick(1000, false, false);
    renderer.render(presenter.getRenderState(1000, false));

    expect(renderer.getStatus()).toBe('unavailable');
    expect(diagnostics.at(-1)?.code).toBe('unsupported-map');
    expect(mock.getDrawCalls()).toBe(0);
    renderer.dispose();
  });

  it('enforces bound verifiedAssets identity & floor gate on setMapResources', async () => {
    const mock = createMockCanvasAndGl();
    cleanup = mock.restore;

    const statuses: RadarStatus[] = [];
    const diagnostics: RadarDiagnostic[] = [];
    const fakeBitmap = { width: 1024, height: 1024 } as unknown as ImageBitmap;

    const badDesc = {
      mapId: 'de_ancient',
      floor: 'default' as const,
      url: 'mock://wrong-cal.png',
      width: 1024,
      height: 1024,
      origin: 'official' as const,
      vtexSha256: null,
      outputSha256: null,
      calibrationSha256: 'deadbeef-wrong-hash',
    };
    const badProvider: RadarAssetProvider = {
      getMapAsset: () => badDesc,
      getItemIconAsset: () => null,
      loadImage: async () => fakeBitmap,
    };

    const renderer = createRadarRenderer(mock.canvas, {
      assetProvider: badProvider,
      verifiedAssets: {
        mapId: 'de_ancient',
        calibrationSha256: 'deadbeef-wrong-hash',
        requiredFloors: ['default'],
        floors: { default: badDesc },
      },
      onStatusChange: (s) => statuses.push(s),
      onDiagnostic: (d) => diagnostics.push(d),
    });

    const presenter = new RealtimePresenter();
    presenter.accept(makeFrame(1, 0.5), 1000);
    presenter.tick(1000, false, false);
    const drawCallsBefore = mock.getDrawCalls();
    renderer.render(presenter.getRenderState(1000, false));

    expect(renderer.getStatus()).toBe('unavailable');
    expect(diagnostics.at(-1)?.code).toBe('map-calibration-mismatch');
    expect(mock.getDrawCalls()).toBe(drawCallsBefore);

    // Missing lower floor on dual-floor de_nuke -> unsupported-map + unavailable
    const nukeDefaultDesc = {
      mapId: 'de_nuke',
      floor: 'default' as const,
      url: 'mock://nuke-default.png',
      width: 1024,
      height: 1024,
      origin: 'official' as const,
      vtexSha256: null,
      outputSha256: null,
      calibrationSha256: nukeInfo.calibrationSha256,
    };
    renderer.setMapResources(badProvider, {
      mapId: 'de_nuke',
      calibrationSha256: nukeInfo.calibrationSha256,
      requiredFloors: ['default', 'lower'],
      floors: { default: nukeDefaultDesc },
    });
    presenter.accept(makeFrame(2, 0.5, null, nukeInfo), 1100);
    presenter.tick(1100, false, false);
    renderer.render(presenter.getRenderState(1100, false));
    expect(renderer.getStatus()).toBe('unavailable');
    expect(diagnostics.at(-1)?.code).toBe('unsupported-map');

    renderer.dispose();
  });

  it('guards against resourceEpoch races and never calls close() on borrowed ImageBitmap', async () => {
    const mock = createMockCanvasAndGl();
    cleanup = mock.restore;

    let closeCalls = 0;
    const fakeBitmapA = {
      width: 1024,
      height: 1024,
      close: () => {
        closeCalls += 1;
      },
    } as unknown as ImageBitmap;
    const fakeBitmapB = {
      width: 1024,
      height: 1024,
      close: () => {
        closeCalls += 1;
      },
    } as unknown as ImageBitmap;

    const ancientDesc = {
      mapId: 'de_ancient',
      floor: 'default' as const,
      url: 'mock://shared-url.png',
      width: 1024,
      height: 1024,
      origin: 'official' as const,
      vtexSha256: null,
      outputSha256: null,
      calibrationSha256: ancientInfo.calibrationSha256,
    };
    const verifiedAncient: RadarVerifiedMapAssets = {
      mapId: 'de_ancient',
      calibrationSha256: ancientInfo.calibrationSha256,
      requiredFloors: ['default'],
      floors: { default: ancientDesc },
    };

    let resolveA!: (img: ImageBitmap) => void;
    const providerA: RadarAssetProvider = {
      getMapAsset: (mapId, floor) => (floor === 'default' ? ancientDesc : null),
      getItemIconAsset: () => null,
      loadImage: () =>
        new Promise((resolve) => {
          resolveA = resolve;
        }),
    };

    const providerB: RadarAssetProvider = {
      getMapAsset: providerA.getMapAsset,
      getItemIconAsset: () => null,
      loadImage: async () => fakeBitmapB,
    };

    const renderer = createRadarRenderer(mock.canvas, {
      assetProvider: providerA,
      verifiedAssets: verifiedAncient,
    });
    const presenter = new RealtimePresenter();
    presenter.accept(makeFrame(1, 0.5, 'dropped'), 1000);
    presenter.tick(1000, false, false);
    renderer.render(presenter.getRenderState(1000, false));
    expect(renderer.getStatus()).toBe('loading');

    // Switch provider while providerA's load is still pending for the same URL.
    renderer.setMapResources(providerB, verifiedAncient);
    renderer.render(presenter.getRenderState(1000, false));
    // Stale providerA resolves later: must be ignored.
    resolveA(fakeBitmapA);
    await Promise.resolve();
    await Promise.resolve();

    renderer.render(presenter.getRenderState(1000, false));
    expect(renderer.getStatus()).toBe('ready');
    // C4 icon is missing -> procedural fallback draws without failing.
    expect(mock.getDrawCalls()).toBeGreaterThan(0);

    renderer.dispose();
    expect(closeCalls).toBe(0);
  });

  it('emits unavailable on WebGL absent/init-failed and rejects unresolved historical maps without fallback', async () => {
    const statuses: RadarStatus[] = [];
    const diagnostics: RadarDiagnostic[] = [];
    const nullCanvas = {
      width: 512,
      height: 512,
      clientWidth: 512,
      getContext: () => null,
    } as unknown as HTMLCanvasElement;

    const r1 = createRadarRenderer(nullCanvas, {
      onStatusChange: (s) => statuses.push(s),
      onDiagnostic: (d) => diagnostics.push(d),
    });
    expect(r1.getStatus()).toBe('unavailable');
    expect(diagnostics.map((d) => d.code)).toEqual(['webgl-unavailable']);
    r1.dispose();

    const mock = createMockCanvasAndGl({ compileOk: false });
    cleanup = mock.restore;
    const d2: RadarDiagnostic[] = [];
    const r2 = createRadarRenderer(mock.canvas, { onDiagnostic: (d) => d2.push(d) });
    expect(r2.getStatus()).toBe('unavailable');
    expect(d2.map((d) => d.code)).toEqual(['webgl-init-failed']);
    r2.dispose();

    // Loaded image with 0x0 dimensions fails texture creation -> unavailable (never stuck in loading)
    const mockTexFail = createMockCanvasAndGl();
    cleanup = mockTexFail.restore;
    const d3: RadarDiagnostic[] = [];
    const badDesc = {
      mapId: 'de_ancient',
      floor: 'default' as const,
      url: 'mock://zero-dim.png',
      width: 1024,
      height: 1024,
      origin: 'official' as const,
      vtexSha256: null,
      outputSha256: null,
      calibrationSha256: ancientInfo.calibrationSha256,
    };
    const r3 = createRadarRenderer(mockTexFail.canvas, {
      assetProvider: {
        getItemIconAsset: () => null,
        loadImage: async () => ({ width: 0, height: 0 }) as unknown as ImageBitmap,
      },
      verifiedAssets: {
        mapId: 'de_ancient',
        calibrationSha256: ancientInfo.calibrationSha256,
        requiredFloors: ['default'],
        floors: { default: badDesc },
      },
      onDiagnostic: (d) => d3.push(d),
    });
    const p3 = new RealtimePresenter();
    p3.accept(makeFrame(1, 0.5), 1000);
    p3.tick(1000, false, false);
    r3.render(p3.getRenderState(1000, false));
    await Promise.resolve();
    await Promise.resolve();
    r3.render(p3.getRenderState(1000, false));
    expect(r3.getStatus()).toBe('unavailable');
    expect(d3.at(-1)?.code).toBe('webgl-init-failed');
    r3.dispose();

    // Unresolved historical map (even for a known mapId like de_ancient if resolver returns null)
    const presenter = new RealtimePresenter({ resolveMap: () => null });
    presenter.accept(
      {
        boundary: 'b-old',
        sequence: 1,
        mapId: 'de_ancient',
        calibrationRevision: 'unknown-historical-build',
        layers: ['single'],
        activeLayer: 'single',
        payload: { players: [], bomb: null, grenades: [] },
      },
      1000,
    );
    const state = presenter.getRenderState(1000, false);
    expect(state.mapId).toBeNull();
    expect(state.diagnostic?.code).toBe('unsupported-map');
  });
});
