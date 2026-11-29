import { afterEach, describe, expect, it } from 'vitest';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { checkMapAssetCompatibility, createAssetProvider } from '@cs2-toolkit/assets';
import {
  RealtimePresenter,
  createRadarMapInfo,
  createRadarRenderer,
  type RadarAssetProvider,
  type RadarDiagnostic,
  type RadarStatus,
  type RadarVerifiedMapAssets,
  type RadarViewFrame,
} from '../src/index.js';

function createMockCanvasAndGl() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  let contextLost = false;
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
    SRC_ALPHA: 0x0302,
    ONE_MINUS_SRC_ALPHA: 0x0303,
    TRIANGLE_STRIP: 0x0005,
    isContextLost: () => contextLost,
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
    fillText: () => {},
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
    canvas,
    setContextLost: (lost: boolean) => {
      contextLost = lost;
    },
    dispatch: (name: string) => {
      const ev = { preventDefault: () => {} };
      for (const fn of listeners.get(name) ?? []) fn(ev);
    },
    getDrawCalls: () => drawCalls,
    restore: () => {
      (globalThis as Record<string, unknown>).document = origDoc;
    },
  };
}

describe('Cross-package integration: @cs2-toolkit/assets + @cs2-toolkit/radar', () => {
  let cleanup: (() => void) | undefined;
  afterEach(() => {
    cleanup?.();
    cleanup = undefined;
  });

  it('assigns createAssetProvider() and checkMapAssetCompatibility() directly with zero casts and enforces 4-state gate', async () => {
    const mock = createMockCanvasAndGl();
    cleanup = mock.restore;

    const snapshot = getLatestSnapshot();
    const mirageDef = getMap(snapshot, 'de_mirage')!;
    const nukeDef = getMap(snapshot, 'de_nuke')!;

    const fakeBitmap = { width: 1024, height: 1024 } as unknown as ImageBitmap;
    const provider: RadarAssetProvider = createAssetProvider({
      imageLoader: async () => fakeBitmap,
    });

    const mirageCompat = checkMapAssetCompatibility(mirageDef, provider);
    expect(mirageCompat.compatible).toBe(true);
    const verifiedMirage: RadarVerifiedMapAssets | null = mirageCompat.verifiedAssets;
    expect(verifiedMirage).not.toBeNull();

    const statuses: RadarStatus[] = [];
    const diagnostics: RadarDiagnostic[] = [];
    let frameCount = 0;

    const renderer = createRadarRenderer(mock.canvas, {
      assetProvider: provider,
      verifiedAssets: verifiedMirage,
      onStatusChange: (s) => statuses.push(s),
      onDiagnostic: (d) => diagnostics.push(d),
      onFrameRendered: () => {
        frameCount += 1;
      },
    });

    const mirageInfo = createRadarMapInfo(mirageDef, verifiedMirage);
    const presenter = new RealtimePresenter();
    const frame: RadarViewFrame = {
      boundary: 'b1',
      sequence: 1,
      sampleSequence: 1,
      mapId: 'de_mirage',
      mapInfo: mirageInfo,
      layers: ['single'],
      activeLayer: 'single',
      payload: { players: [], bomb: null, grenades: [] },
    };

    presenter.accept(frame, 1000);
    presenter.tick(1000, false, false);
    renderer.render(presenter.getRenderState(1000, false));
    expect(renderer.getStatus()).toBe('loading');

    await new Promise((resolve) => setTimeout(resolve, 0));
    renderer.render(presenter.getRenderState(1000, false));
    expect(renderer.getStatus()).toBe('ready');
    expect(frameCount).toBe(1);
    expect(mock.getDrawCalls()).toBeGreaterThan(0);

    // 2. Wrong calibrationSha256 -> unavailable + map-calibration-mismatch
    const badCalProvider = createAssetProvider({
      imageLoader: async () => fakeBitmap,
      mapOverrides: {
        de_mirage: {
          default: {
            url: 'mock://bad-mirage.png',
            width: 1024,
            height: 1024,
            origin: 'official',
            vtexSha256: mirageDef.radarAssets?.default?.vtexSha256 ?? null,
            outputSha256: mirageDef.radarAssets?.default?.pngSha256 ?? null,
            calibrationSha256: '0'.repeat(64),
            geometricTransform: 'none',
          },
        },
      },
    });
    expect(checkMapAssetCompatibility(mirageDef, badCalProvider).status).toBe('mismatch');
    renderer.setAssetProvider(badCalProvider);
    presenter.accept(
      {
        ...frame,
        sequence: 2,
        sampleSequence: 2,
        verifiedAssets: null,
        mapInfo: createRadarMapInfo(mirageDef),
      },
      1100,
    );
    presenter.tick(1100, false, false);
    renderer.render(presenter.getRenderState(1100, false));
    expect(renderer.getStatus()).toBe('unavailable');
    expect(diagnostics.at(-1)?.code).toBe('map-calibration-mismatch');

    // 3. Missing lower floor on dual-floor de_nuke -> unavailable + unsupported-map
    const missingLowerProvider: RadarAssetProvider = {
      getMapAsset: (mapId, floor) =>
        floor === 'default' ? provider.getMapAsset(mapId, floor) : null,
      getItemIconAsset: (id) => provider.getItemIconAsset(id),
      loadImage: async () => fakeBitmap,
    };
    expect(checkMapAssetCompatibility(nukeDef, missingLowerProvider).status).toBe('incomplete');
    renderer.setAssetProvider(missingLowerProvider);
    presenter.accept(
      {
        boundary: 'b-nuke',
        sequence: 1,
        mapId: 'de_nuke',
        mapInfo: createRadarMapInfo(nukeDef),
        layers: ['default', 'lower'],
        activeLayer: 'default',
        payload: { players: [], bomb: null, grenades: [] },
      },
      1200,
    );
    presenter.tick(1200, false, false);
    renderer.render(presenter.getRenderState(1200, false));
    expect(renderer.getStatus()).toBe('unavailable');
    expect(diagnostics.at(-1)?.code).toBe('unsupported-map');

    // 4. Missing calibrationSha256 -> unavailable + map-calibration-mismatch
    const missingHashProvider = createAssetProvider({
      imageLoader: async () => fakeBitmap,
      mapOverrides: {
        de_mirage: {
          default: {
            url: 'mock://no-hash.png',
            width: 1024,
            height: 1024,
            origin: 'custom',
            calibrationSha256: null,
          },
        },
      },
    });
    expect(checkMapAssetCompatibility(mirageDef, missingHashProvider).status).toBe('incomplete');
    renderer.setAssetProvider(missingHashProvider);
    presenter.accept(
      {
        ...frame,
        sequence: 3,
        sampleSequence: 3,
        verifiedAssets: null,
        mapInfo: createRadarMapInfo(mirageDef),
      },
      1300,
    );
    presenter.tick(1300, false, false);
    renderer.render(presenter.getRenderState(1300, false));
    expect(renderer.getStatus()).toBe('unavailable');
    expect(diagnostics.at(-1)?.code).toBe('map-calibration-mismatch');

    // 5. Map switch aborts pending load of old map
    let oldAborted = false;
    const abortTrackingProvider: RadarAssetProvider = {
      getMapAsset: (mapId, floor) => provider.getMapAsset(mapId, floor),
      getItemIconAsset: (id) => provider.getItemIconAsset(id),
      loadImage: (url, signal) =>
        new Promise((resolve) => {
          if (url.includes('de_mirage')) {
            signal?.addEventListener('abort', () => {
              oldAborted = true;
            });
          } else {
            resolve(fakeBitmap);
          }
        }),
    };
    renderer.setAssetProvider(abortTrackingProvider);
    presenter.accept(
      {
        ...frame,
        sequence: 4,
        sampleSequence: 4,
        verifiedAssets: null,
        mapInfo: createRadarMapInfo(mirageDef),
      },
      1400,
    );
    presenter.tick(1400, false, false);
    renderer.render(presenter.getRenderState(1400, false));
    expect(oldAborted).toBe(false);

    // Switch to de_nuke -> old de_mirage load must abort immediately
    presenter.accept(
      {
        boundary: 'b-nuke-2',
        sequence: 1,
        mapId: 'de_nuke',
        mapInfo: createRadarMapInfo(nukeDef),
        layers: ['default', 'lower'],
        activeLayer: 'default',
        payload: { players: [], bomb: null, grenades: [] },
      },
      1500,
    );
    presenter.tick(1500, false, false);
    renderer.render(presenter.getRenderState(1500, false));
    expect(oldAborted).toBe(true);

    // Context lost -> recovering -> restored -> loading -> render -> ready
    await new Promise((resolve) => setTimeout(resolve, 0));
    renderer.render(presenter.getRenderState(1500, false));
    expect(renderer.getStatus()).toBe('ready');

    mock.setContextLost(true);
    mock.dispatch('webglcontextlost');
    expect(renderer.getStatus()).toBe('recovering');

    mock.setContextLost(false);
    mock.dispatch('webglcontextrestored');
    expect(renderer.getStatus()).toBe('loading');
    renderer.render(presenter.getRenderState(1500, false));
    expect(renderer.getStatus()).toBe('ready');

    renderer.clear();
    expect(renderer.getStatus()).toBe('loading');
    renderer.dispose();
  });
});
