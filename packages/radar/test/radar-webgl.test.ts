import { afterEach, describe, expect, it } from 'vitest';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  RealtimePresenter,
  broadcastTheme,
  cleanTheme,
  createRadarRenderer,
  type RadarAssetProvider,
  type RadarDiagnostic,
  type RadarStatus,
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
    clear: () => {},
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
    restore: () => {
      (globalThis as Record<string, unknown>).document = origDoc;
    },
  };
}

function makeFrame(seq: number, x = 0.5, bombState: string | null = null): RadarViewFrame {
  return {
    boundary: 'b1',
    sequence: seq,
    sampleSequence: seq,
    mapId: 'de_ancient',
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
          label: '1',
          health: 100,
        },
        {
          sourcePlayerId: 'p2',
          side: 'T',
          lifeState: 'alive',
          position: { x: 0.3, y: 0.4, layer: 'single' },
          facing: { x: -1, y: 0 },
          label: '2',
          health: 100,
        },
      ],
      bomb: bombState ? { position: { x: 0.5, y: 0.5, layer: 'single' }, state: bombState } : null,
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
    expect(state.activeMotion).toBe(true);
    expect(state.bomb?.state).toBe('planted');
  });

  it('handles webglcontextlost -> recovering -> webglcontextrestored -> ready and dispose', () => {
    const mock = createMockCanvasAndGl();
    cleanup = mock.restore;

    const statuses: RadarStatus[] = [];
    const diagnostics: RadarDiagnostic[] = [];
    let needsRenderCount = 0;

    const renderer = createRadarRenderer(mock.canvas, {
      onStatusChange: (s) => statuses.push(s),
      onDiagnostic: (d) => diagnostics.push(d),
      onNeedsRender: () => {
        needsRenderCount += 1;
      },
    });

    expect(renderer.getStatus()).toBe('ready');
    expect(statuses).toEqual(['ready']);
    expect(mock.listenerCount('webglcontextlost')).toBe(1);
    expect(mock.listenerCount('webglcontextrestored')).toBe(1);

    const presenter = new RealtimePresenter();
    presenter.accept(makeFrame(1, 0.5), 1000);
    presenter.tick(1000, false, false);
    renderer.render(presenter.getRenderState(1000, false));
    expect(mock.getDrawCalls()).toBeGreaterThan(0);

    // Explicit theme switch triggers re-render without MutationObserver.
    renderer.setTheme(broadcastTheme);

    // Context lost -> recovering
    mock.setContextLost(true);
    mock.dispatch('webglcontextlost');
    expect(renderer.getStatus()).toBe('recovering');
    expect(diagnostics.at(-1)?.code).toBe('webgl-context-lost');

    // Context restored -> ready
    mock.setContextLost(false);
    mock.dispatch('webglcontextrestored');
    expect(renderer.getStatus()).toBe('ready');
    expect(statuses).toEqual(['ready', 'recovering', 'ready']);
    expect(needsRenderCount).toBeGreaterThanOrEqual(2);

    // Dispose cleans up listeners and GL resources.
    renderer.dispose();
    expect(mock.listenerCount('webglcontextlost')).toBe(0);
    expect(mock.listenerCount('webglcontextrestored')).toBe(0);
  });

  it('emits unavailable + webgl-unavailable when WebGL 2 is absent', () => {
    const statuses: RadarStatus[] = [];
    const diagnostics: RadarDiagnostic[] = [];
    const nullCanvas = {
      width: 512,
      height: 512,
      clientWidth: 512,
      getContext: () => null,
    } as unknown as HTMLCanvasElement;

    const renderer = createRadarRenderer(nullCanvas, {
      onStatusChange: (s) => statuses.push(s),
      onDiagnostic: (d) => diagnostics.push(d),
    });

    expect(renderer.getStatus()).toBe('unavailable');
    expect(statuses).toEqual(['unavailable']);
    expect(diagnostics.map((d) => d.code)).toEqual(['webgl-unavailable']);
    renderer.dispose();
  });

  it('emits unavailable + webgl-init-failed when shader compilation fails', () => {
    const mock = createMockCanvasAndGl({ compileOk: false });
    cleanup = mock.restore;

    const statuses: RadarStatus[] = [];
    const diagnostics: RadarDiagnostic[] = [];

    const renderer = createRadarRenderer(mock.canvas, {
      onStatusChange: (s) => statuses.push(s),
      onDiagnostic: (d) => diagnostics.push(d),
    });

    expect(renderer.getStatus()).toBe('unavailable');
    expect(statuses).toEqual(['unavailable']);
    expect(diagnostics.map((d) => d.code)).toEqual(['webgl-init-failed']);
    renderer.dispose();
  });

  it('consumes RadarAssetProvider without calling close() on borrowed ImageBitmap', async () => {
    const mock = createMockCanvasAndGl();
    cleanup = mock.restore;

    let closeCalls = 0;
    const fakeBitmap = {
      width: 1024,
      height: 1024,
      close: () => {
        closeCalls += 1;
      },
    } as unknown as ImageBitmap;

    const provider: RadarAssetProvider = {
      buildId: '26879581',
      getMapAsset: (mapId, floor) =>
        mapId === 'de_ancient' && floor === 'default'
          ? {
              mapId,
              floor,
              url: 'mock://de_ancient.png',
              width: 1024,
              height: 1024,
              origin: 'official',
              vtexSha256: null,
              outputSha256: null,
              calibrationSha256: null,
            }
          : null,
      getItemIconAsset: () => null,
      loadImage: async () => fakeBitmap,
    };

    let needsRender = 0;
    const renderer = createRadarRenderer(mock.canvas, {
      assetProvider: provider,
      onNeedsRender: () => {
        needsRender += 1;
      },
    });

    const presenter = new RealtimePresenter();
    presenter.accept(makeFrame(1, 0.5), 1000);
    presenter.tick(1000, false, false);
    renderer.render(presenter.getRenderState(1000, false));

    await Promise.resolve();
    await Promise.resolve();
    expect(needsRender).toBeGreaterThanOrEqual(1);

    renderer.render(presenter.getRenderState(1000, false));
    renderer.dispose();
    expect(closeCalls).toBe(0);
  });

  it('resolves all 10 standard maps from @cs2-toolkit/game-data and rejects unknown maps', () => {
    const snap = getLatestSnapshot();
    const presenter = new RealtimePresenter();

    for (const mapId of snap.maps.pools.localActiveDuty.maps) {
      const def = getMap(snap, mapId)!;
      const layers =
        def.calibration.splitZ != null ? (['default', 'lower'] as const) : (['single'] as const);
      presenter.accept(
        {
          boundary: `b-${mapId}`,
          sequence: 1,
          mapId,
          layers: [...layers],
          activeLayer: layers[0],
          payload: { players: [], bomb: null, grenades: [] },
        },
        1000,
      );
      expect(presenter.diagnostic).toBeNull();
      expect(presenter.mapInfo?.mapId).toBe(mapId);
    }

    presenter.accept(
      {
        boundary: 'b-unknown',
        sequence: 1,
        mapId: 'de_unknown_test_map',
        layers: ['single'],
        activeLayer: 'single',
        payload: { players: [], bomb: null, grenades: [] },
      },
      1000,
    );
    expect(presenter.diagnostic?.code).toBe('unsupported-map');
  });
});
