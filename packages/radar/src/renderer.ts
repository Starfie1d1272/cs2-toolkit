import type { MapLayer } from '@cs2-toolkit/game-data';
import type {
  RadarAssetFloor,
  RadarAssetProvider,
  RadarImageSource,
  RadarMapAssetDescriptor,
} from './assets.js';
import {
  RADAR_CANVAS_GEOMETRY,
  radarCanvasPoint,
  radarCanvasRadius,
  radarPointInsideViewport,
  resolveRadarCanvasPlacement,
  type RadarCanvasPlacement,
} from './geometry.js';
import { RADAR_PRESENTATION, layerOpacity } from './realtime-presenter.js';
import { cleanTheme, resolveTheme, type RadarTheme, type RadarThemeInput } from './theme.js';
import type {
  RadarDiagnostic,
  RadarFrameRenderedInfo,
  RadarPoint,
  RadarRenderExit,
  RadarRenderGrenade,
  RadarRenderState,
  RadarSide,
  RadarStatus,
  RadarTrailPoint,
} from './types.js';
import { WebGL2RadarRenderer } from './webgl-renderer.js';

export interface RadarRendererOptions {
  readonly assetProvider?: RadarAssetProvider | null;
  readonly theme?: RadarTheme | RadarThemeInput | null;
  readonly devicePixelRatioCap?: number;
  readonly onStatusChange?: (status: RadarStatus) => void;
  readonly onDiagnostic?: (diagnostic: RadarDiagnostic) => void;
  readonly onNeedsRender?: () => void;
  readonly onFrameRendered?: (info: RadarFrameRenderedInfo) => void;
}

export interface RadarRenderer {
  render(state: RadarRenderState): void;
  clear(): void;
  setTheme(theme: RadarTheme | RadarThemeInput | null | undefined): void;
  setAssetProvider(provider: RadarAssetProvider | null): void;
  resize(): void;
  getStatus(): RadarStatus;
  dispose(): void;
}

const MAX_BORROWED_IMAGE_REFS = 32;

function sideColor(side: RadarSide, theme: RadarTheme): string {
  if (side === 'CT') return theme.colors.ct;
  if (side === 'T') return theme.colors.t;
  return theme.colors.unknownSide;
}

function drawContainedWebGL(
  glRenderer: WebGL2RadarRenderer,
  cacheId: string,
  image: RadarImageSource,
  cx: number,
  cy: number,
  boxWidth: number,
  boxHeight: number,
  alpha: number,
  tintColor?: string,
): void {
  const region = glRenderer.cache.image(cacheId, image, tintColor);
  if (!region) return;
  const scale = Math.min(boxWidth / region.width, boxHeight / region.height);
  glRenderer.drawTexturedQuad(region, cx, cy, region.width * scale, region.height * scale, alpha);
}

function drawProceduralBombFallback(
  glRenderer: WebGL2RadarRenderer,
  cx: number,
  cy: number,
  size: number,
  alpha: number,
  active: boolean,
  theme: RadarTheme,
): void {
  const bgColor = active ? theme.colors.bombPlanted : theme.colors.t;
  glRenderer.drawRect(cx, cy, size, size * 0.72, theme.colors.playerStroke, alpha);
  glRenderer.drawRect(cx, cy, size - 4, size * 0.72 - 4, bgColor, alpha);
  glRenderer.drawCircle(cx, cy, size * 0.16, theme.colors.playerOutline, alpha);
}

/**
 * Create a framework-agnostic WebGL 2 radar renderer bound to a single <canvas>.
 * Consumes RadarRenderState snapshots produced by RealtimePresenter or ReplaySampler.
 */
export function createRadarRenderer(
  canvas: HTMLCanvasElement,
  options: RadarRendererOptions = {},
): RadarRenderer {
  let theme: RadarTheme = resolveTheme(options.theme, cleanTheme);
  let assetProvider: RadarAssetProvider | null = options.assetProvider ?? null;
  const dprCap = Math.max(1, options.devicePixelRatioCap ?? 2);

  let status: RadarStatus = 'loading';
  let disposed = false;
  let lastState: RadarRenderState | null = null;
  let lastMapId: string | null = null;
  let cacheBoundary: string | null = null;
  let lastEmittedDiagKey: string | null = null;
  let backingSize = Math.max(1, canvas.width || 1);
  let providerEpoch = 0;

  // Bounded LRU map of borrowed image references (never calls .close() on ImageBitmap).
  const loadedImages = new Map<string, RadarImageSource>();
  const pendingLoads = new Map<string, { controller: AbortController; epoch: number }>();
  const failedUrls = new Set<string>();

  const emitStatus = (next: RadarStatus) => {
    if (status === next) return;
    status = next;
    options.onStatusChange?.(next);
  };

  const emitDiagnostic = (diag: RadarDiagnostic) => {
    const key = `${diag.code}:${diag.mapId ?? ''}:${diag.url ?? ''}`;
    if (key === lastEmittedDiagKey) return;
    lastEmittedDiagKey = key;
    options.onDiagnostic?.(diag);
  };

  const clearDiagnosticKey = () => {
    lastEmittedDiagKey = null;
  };

  const setLoadedImage = (url: string, img: RadarImageSource) => {
    if (loadedImages.has(url)) loadedImages.delete(url);
    loadedImages.set(url, img);
    while (loadedImages.size > MAX_BORROWED_IMAGE_REFS) {
      const oldestKey = loadedImages.keys().next().value;
      if (oldestKey === undefined) break;
      loadedImages.delete(oldestKey);
    }
  };

  const clearImageState = () => {
    for (const entry of pendingLoads.values()) entry.controller.abort();
    pendingLoads.clear();
    loadedImages.clear();
    failedUrls.clear();
  };

  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });

  if (!gl) {
    emitStatus('unavailable');
    emitDiagnostic({
      code: 'webgl-unavailable',
      message: 'WebGL 2 rendering context is unavailable on this canvas.',
    });
    return {
      render: () => {},
      clear: () => {},
      setTheme: (next) => {
        theme = resolveTheme(next, cleanTheme);
      },
      setAssetProvider: (provider) => {
        assetProvider = provider;
      },
      resize: () => {},
      getStatus: () => status,
      dispose: () => {
        disposed = true;
      },
    };
  }

  const glRenderer = new WebGL2RadarRenderer(gl);
  if (!glRenderer.isReady()) {
    glRenderer.dispose();
    emitStatus('unavailable');
    emitDiagnostic({
      code: 'webgl-init-failed',
      message: 'Failed to initialize WebGL 2 radar shaders or buffers.',
    });
    return {
      render: () => {},
      clear: () => {},
      setTheme: (next) => {
        theme = resolveTheme(next, cleanTheme);
      },
      setAssetProvider: (provider) => {
        assetProvider = provider;
      },
      resize: () => {},
      getStatus: () => status,
      dispose: () => {
        disposed = true;
      },
    };
  }

  const computeBackingSize = () => {
    const clientWidth = canvas.clientWidth;
    if (typeof clientWidth === 'number' && clientWidth > 0) {
      const dpr =
        typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, dprCap) : 1;
      backingSize = Math.max(1, Math.round(clientWidth * dpr));
    } else if (canvas.width > 0) {
      backingSize = canvas.width;
    }
  };
  computeBackingSize();
  // WebGL 2 context is ready, awaiting map assets before transitioning to 'ready'.
  emitStatus('loading');

  const clearCanvas = () => {
    if (disposed || !glRenderer.isReady()) return;
    if (canvas.width !== backingSize || canvas.height !== backingSize) {
      canvas.width = backingSize;
      canvas.height = backingSize;
    }
    gl.viewport(0, 0, backingSize, backingSize);
    gl.disable(gl.SCISSOR_TEST);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  };

  const requestImage = (url: string): { image: RadarImageSource | null; failed: boolean } => {
    const cached = loadedImages.get(url);
    if (cached) {
      // Touch LRU
      loadedImages.delete(url);
      loadedImages.set(url, cached);
      return { image: cached, failed: false };
    }
    if (failedUrls.has(url)) return { image: null, failed: true };
    if (pendingLoads.has(url) || disposed) return { image: null, failed: false };

    const controller = new AbortController();
    const epoch = providerEpoch;
    pendingLoads.set(url, { controller, epoch });

    const onLoaded = (img: RadarImageSource) => {
      const entry = pendingLoads.get(url);
      if (entry && entry.epoch === epoch) pendingLoads.delete(url);
      if (disposed || epoch !== providerEpoch || controller.signal.aborted) return;
      setLoadedImage(url, img);
      options.onNeedsRender?.();
    };

    const onFailed = (err: unknown) => {
      const entry = pendingLoads.get(url);
      if (entry && entry.epoch === epoch) pendingLoads.delete(url);
      if (disposed || epoch !== providerEpoch || controller.signal.aborted) return;
      failedUrls.add(url);
      emitDiagnostic({
        code: 'asset-load-failed',
        message: `Failed to load radar asset "${url}"`,
        url,
        detail: err instanceof Error ? err.message : String(err),
      });
      options.onNeedsRender?.();
    };

    if (assetProvider?.loadImage) {
      void assetProvider.loadImage(url, controller.signal).then(onLoaded, onFailed);
      return { image: null, failed: false };
    }

    if (typeof Image === 'undefined') {
      pendingLoads.delete(url);
      return { image: null, failed: false };
    }

    const img = new Image();
    img.onload = () => onLoaded(img);
    img.onerror = () => onFailed(new Error(`Image load error for ${url}`));
    img.src = url;
    if (img.complete && img.naturalWidth > 0) {
      pendingLoads.delete(url);
      setLoadedImage(url, img);
      return { image: img, failed: false };
    }
    return { image: null, failed: false };
  };

  const validateAndResolveMapAssets = (
    state: RadarRenderState,
  ):
    | { ok: true; images: Map<RadarAssetFloor, RadarImageSource>; allLoaded: boolean }
    | { ok: false } => {
    const mapId = state.mapId;
    if (!mapId || state.requiredFloors.length === 0 || !state.calibrationSha256) {
      emitStatus('unavailable');
      emitDiagnostic(
        state.diagnostic ?? {
          code: 'unsupported-map',
          message: `Map "${mapId ?? 'unknown'}" has no valid calibration or required floors.`,
          ...(mapId ? { mapId } : {}),
        },
      );
      return { ok: false };
    }

    if (!assetProvider) {
      clearDiagnosticKey();
      return { ok: true, images: new Map(), allLoaded: true };
    }

    const resolvedDescriptors = new Map<RadarAssetFloor, RadarMapAssetDescriptor>();
    for (const floor of state.requiredFloors) {
      const desc = assetProvider.getMapAsset(mapId, floor);
      if (!desc) {
        emitStatus('unavailable');
        emitDiagnostic({
          code: 'unsupported-map',
          message: `Missing required "${floor}" floor asset for map "${mapId}".`,
          mapId,
        });
        return { ok: false };
      }

      if (
        desc.mapId !== mapId ||
        desc.floor !== floor ||
        !desc.calibrationSha256 ||
        desc.calibrationSha256 !== state.calibrationSha256
      ) {
        emitStatus('unavailable');
        emitDiagnostic({
          code: 'map-calibration-mismatch',
          message: `Calibration hash mismatch for "${mapId}" (${floor}).`,
          mapId,
          url: desc.url,
        });
        return { ok: false };
      }

      const expectedVtex = state.expectedVtexSha256?.[floor];
      if (desc.origin === 'official' && expectedVtex != null && desc.vtexSha256 !== expectedVtex) {
        emitStatus('unavailable');
        emitDiagnostic({
          code: 'map-calibration-mismatch',
          message: `Source texture vtexSha256 mismatch for official map "${mapId}" (${floor}).`,
          mapId,
          url: desc.url,
        });
        return { ok: false };
      }

      resolvedDescriptors.set(floor, desc);
    }

    const images = new Map<RadarAssetFloor, RadarImageSource>();
    let allLoaded = true;
    let anyFailed = false;
    for (const [floor, desc] of resolvedDescriptors) {
      const res = requestImage(desc.url);
      if (res.failed) {
        anyFailed = true;
      } else if (res.image) {
        images.set(floor, res.image);
      } else {
        allLoaded = false;
      }
    }

    if (anyFailed) {
      emitStatus('unavailable');
      return { ok: false };
    }

    clearDiagnosticKey();
    return { ok: true, images, allLoaded };
  };

  const resolveIconImage = (
    itemId: string | null,
  ): { url: string; image: RadarImageSource } | null => {
    if (!assetProvider || !itemId) return null;
    const desc = assetProvider.getItemIconAsset(itemId);
    if (!desc) return null;
    const res = requestImage(desc.url);
    return res.image ? { url: desc.url, image: res.image } : null;
  };

  const handleContextLost = (event: Event) => {
    if (typeof event.preventDefault === 'function') event.preventDefault();
    glRenderer.handleContextLost();
    emitStatus('recovering');
    emitDiagnostic({
      code: 'webgl-context-lost',
      message: 'WebGL 2 rendering context was lost; awaiting restoration.',
    });
  };

  const handleContextRestored = () => {
    if (disposed) return;
    if (!glRenderer.handleContextRestored()) {
      emitStatus('unavailable');
      emitDiagnostic({
        code: 'webgl-init-failed',
        message: 'Failed to reinitialize WebGL 2 after context restoration.',
      });
      return;
    }
    clearDiagnosticKey();
    if (lastState) {
      render(lastState);
    } else {
      emitStatus('loading');
    }
    options.onNeedsRender?.();
  };

  if (typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);
  }

  function render(state: RadarRenderState): void {
    if (disposed) return;
    lastState = state;

    if (state.mapId !== lastMapId) {
      lastMapId = state.mapId;
      failedUrls.clear();
      loadedImages.clear();
    }

    if (state.diagnostic) {
      emitStatus('unavailable');
      emitDiagnostic(state.diagnostic);
      clearCanvas();
      return;
    }

    if (!glRenderer.isReady()) {
      if (status !== 'recovering') emitStatus('unavailable');
      return;
    }

    const assetCheck = validateAndResolveMapAssets(state);
    if (!assetCheck.ok) {
      clearCanvas();
      return;
    }

    emitStatus(assetCheck.allLoaded ? 'ready' : 'loading');

    if (canvas.width !== backingSize || canvas.height !== backingSize) {
      canvas.width = backingSize;
      canvas.height = backingSize;
    }

    const size = backingSize;
    const logicalSize = RADAR_CANVAS_GEOMETRY.logicalSize;

    const nextBoundary = state.boundary ? `${state.boundary}:${state.mapId ?? ''}` : state.mapId;
    if (nextBoundary !== cacheBoundary) {
      cacheBoundary = nextBoundary;
      glRenderer.cache.clear();
    }

    const mapId = state.mapId!;
    const multiLayer = state.layers.length > 1;
    const defaultImage = assetCheck.images.get('default') ?? null;
    const lowerImage = multiLayer ? (assetCheck.images.get('lower') ?? null) : null;

    const placementFor = (layer: MapLayer | string): RadarCanvasPlacement | null =>
      resolveRadarCanvasPlacement(mapId, layer, theme.layout, theme.customPlacements);

    const pointAt = (point: { x: number; y: number; layer?: MapLayer }, layerHint?: MapLayer) => {
      const placement = placementFor(layerHint ?? point.layer ?? state.activeLayer);
      if (placement !== null && !radarPointInsideViewport(point, placement.viewport)) return null;
      return radarCanvasPoint(point, placement?.viewport ?? null, placement?.rect ?? null);
    };

    const radiusAt = (normalizedRadius: number, layer: MapLayer) => {
      const placement = placementFor(layer);
      return radarCanvasRadius(
        normalizedRadius,
        placement?.viewport ?? null,
        placement?.rect ?? null,
      );
    };

    const z = state.zoom;
    glRenderer.beginFrame(size, z.x, z.y, z.scale);

    const drawArtwork = (
      cacheId: string,
      image: RadarImageSource,
      placement: RadarCanvasPlacement | null,
      alpha: number,
    ) => {
      const region = glRenderer.cache.artwork(
        cacheId,
        image,
        placement,
        size,
        theme.artwork.filter,
      );
      if (region) {
        glRenderer.drawTexturedQuad(
          region,
          logicalSize * 0.5,
          logicalSize * 0.5,
          logicalSize,
          logicalSize,
          alpha,
        );
      }
    };

    if (!multiLayer && defaultImage) {
      drawArtwork(
        `${mapId}:single`,
        defaultImage,
        placementFor('single'),
        theme.artwork.singleAlpha,
      );
    } else if (multiLayer) {
      const floors: readonly RadarAssetFloor[] =
        state.activeLayer === 'default' || state.activeLayer === 'single'
          ? ['lower', 'default']
          : ['default', 'lower'];
      for (const floor of floors) {
        const image = floor === 'default' ? defaultImage : lowerImage;
        if (!image) continue;
        const isActiveFloor =
          floor === state.activeLayer || (floor === 'default' && state.activeLayer === 'single');
        const alpha = isActiveFloor
          ? theme.artwork.activeFloorAlpha
          : state.activeLayer === 'unknown'
            ? theme.artwork.unknownFloorAlpha
            : theme.artwork.inactiveFloorAlpha;
        drawArtwork(`${mapId}:${floor}`, image, placementFor(floor), alpha);
      }
    }

    if (theme.siteBadges) {
      const drawSiteBadge = (
        label: 'A' | 'B',
        normalized: { readonly x: number; readonly y: number },
        layer: MapLayer,
      ) => {
        const placement = placementFor(layer);
        const point = radarCanvasPoint(
          normalized,
          placement?.viewport ?? null,
          placement?.rect ?? null,
        );
        glRenderer.drawRect(point.x, point.y, 56, 56, theme.colors.siteBadgeBg, 1);
        const region = glRenderer.cache.glyph(
          label,
          theme.typography.siteBadgeFont,
          theme.colors.siteBadgeText,
        );
        if (region) glRenderer.drawTexturedQuad(region, point.x, point.y + 1, 32, 32, 1);
      };
      if (mapId === 'de_ancient') {
        drawSiteBadge('A', { x: 0.302, y: 0.26 }, 'single');
        drawSiteBadge('B', { x: 0.8, y: 0.4 }, 'single');
      } else if (mapId === 'de_nuke') {
        drawSiteBadge('A', { x: 0.58, y: 0.48 }, 'default');
        drawSiteBadge('B', { x: 0.58, y: 0.58 }, 'lower');
      }
    }

    let flameCount = 0;
    const drawInferno = (
      item: Pick<RadarRenderGrenade, 'flames' | 'ownerSourceId'>,
      alpha: number,
    ) => {
      if (item.flames.length === 0) return;
      let totalX = 0;
      let totalY = 0;
      let totalOpacity = 0;
      let pointCount = 0;
      let processedFlames = 0;
      const worldRadius = 52 * state.unitRadius;
      const glowBlur = (5 * logicalSize) / (size * z.scale);

      for (const flame of item.flames) {
        if (flameCount >= RADAR_PRESENTATION.maxFlames) break;
        flameCount += 1;
        processedFlames += 1;
        const projected = flame.position;
        if (!projected || projected.outOfBounds) continue;
        const point = pointAt(projected);
        if (point === null) continue;
        const radius = radiusAt(worldRadius, projected.layer);
        const opacity = layerOpacity(projected, state.activeLayer);
        totalX += point.x;
        totalY += point.y;
        totalOpacity += opacity;
        pointCount += 1;
        glRenderer.drawFlameGlow(
          point.x,
          point.y,
          radius,
          glowBlur,
          theme.colors.flameGlow,
          alpha * opacity * 0.46,
        );
      }

      let drawnFlames = 0;
      for (const flame of item.flames) {
        if (drawnFlames >= processedFlames) break;
        drawnFlames += 1;
        const projected = flame.position;
        if (!projected || projected.outOfBounds) continue;
        const point = pointAt(projected);
        if (point === null) continue;
        const radius = radiusAt(worldRadius, projected.layer);
        const opacity = layerOpacity(projected, state.activeLayer);
        glRenderer.drawCircle(
          point.x,
          point.y,
          radius * 0.9,
          theme.colors.flameMid,
          alpha * opacity * 0.58,
          undefined,
          0,
          true,
        );
        glRenderer.drawCircle(
          point.x,
          point.y,
          radius * 0.42,
          theme.colors.flameCore,
          alpha * opacity * 0.34,
          undefined,
          0,
          true,
        );
      }

      if (pointCount > 0) {
        const ownerSide =
          state.players.find((p) => p.sourcePlayerId === item.ownerSourceId)?.side ?? 'unknown';
        glRenderer.drawCircle(
          totalX / pointCount,
          totalY / pointCount,
          5,
          sideColor(ownerSide, theme),
          (totalOpacity / pointCount / 2.5) * alpha,
        );
      }
    };

    for (const grenade of state.grenades) {
      if (grenade.phase === 'effect' && grenade.kind === 'inferno') {
        drawInferno(grenade, grenade.enterAlpha);
      }
    }
    for (const exit of state.exits) {
      if (exit.phase === 'effect' && exit.kind === 'inferno') {
        drawInferno({ flames: exit.flames, ownerSourceId: null }, exit.alpha);
      }
    }

    const drawSmoke = (
      entityId: string,
      position: RadarPoint,
      side: RadarSide,
      alpha: number,
      smokeRemainingRatio: number | null,
    ) => {
      const point = pointAt(position);
      if (point === null) return;
      const opacity = layerOpacity(position, state.activeLayer) * alpha;
      const radius = radiusAt(144 * state.unitRadius, position.layer);
      const smokeTex = glRenderer.cache.smoke(entityId);
      if (smokeTex) {
        glRenderer.drawTexturedQuad(smokeTex, point.x, point.y, radius * 2, radius * 2, opacity);
      }
      glRenderer.drawCircle(
        point.x,
        point.y,
        radius,
        '#00000000',
        opacity * 0.78,
        theme.colors.smokeStroke,
        2,
      );
      if (smokeRemainingRatio !== null) {
        glRenderer.drawSmokeTimer(
          point.x,
          point.y,
          radius * 0.4,
          smokeRemainingRatio,
          sideColor(side, theme),
          opacity,
        );
      }
    };

    for (const grenade of state.grenades) {
      if (grenade.phase === 'effect' && grenade.kind === 'smoke') {
        drawSmoke(
          grenade.sourceEntityId,
          grenade.position,
          grenade.side,
          grenade.enterAlpha,
          grenade.smokeRemainingRatio,
        );
      }
    }
    for (const exit of state.exits) {
      if (exit.phase === 'effect' && exit.kind === 'smoke') {
        drawSmoke(
          exit.sourceEntityId,
          exit.position,
          exit.side,
          exit.alpha,
          exit.smokeRemainingRatio,
        );
      }
    }

    const drawTrail = (
      trail: readonly RadarTrailPoint[],
      layer: MapLayer,
      side: RadarSide,
      alpha: number,
    ) => {
      if (trail.length < 2) return;
      const color = sideColor(side, theme);
      const trailAlpha = alpha * 0.72;
      let prev: { x: number; y: number } | null = null;
      let dashOffset = 0;
      for (const sample of trail) {
        const pt = pointAt({ x: sample.x, y: sample.y, layer }, layer);
        if (pt === null) {
          prev = null;
          continue;
        }
        if (prev !== null) {
          const segLen = Math.hypot(pt.x - prev.x, pt.y - prev.y);
          glRenderer.drawLine(prev.x, prev.y, pt.x, pt.y, 2, color, trailAlpha, 13, dashOffset);
          dashOffset += segLen;
        }
        prev = pt;
      }
    };

    const drawExitProjectile = (exit: RadarRenderExit) => {
      drawTrail(exit.trail, exit.position.layer, exit.side, exit.alpha);
      const exitPoint = pointAt(exit.position);
      if (exitPoint === null) return;
      const kind = exit.kind;

      if (
        exit.phase === 'projectile' &&
        (kind === 'firebomb' || kind === 'molotov' || kind === 'incgrenade')
      ) {
        const icon = exit.includeProjectileIcon ? resolveIconImage(exit.iconItemId) : null;
        if (icon) {
          drawContainedWebGL(
            glRenderer,
            icon.url,
            icon.image,
            exitPoint.x,
            exitPoint.y,
            28,
            28,
            exit.alpha * layerOpacity(exit.position, state.activeLayer),
          );
        }
        return;
      }

      if (
        exit.showDetonation &&
        exit.phase === 'projectile' &&
        (kind === 'frag' || kind === 'hegrenade')
      ) {
        glRenderer.drawCircle(
          exitPoint.x,
          exitPoint.y,
          10 + (1 - exit.alpha) * 26,
          '#00000000',
          exit.alpha * 0.8,
          theme.colors.playerOutline,
          2.5,
        );
        glRenderer.drawCircle(
          exitPoint.x,
          exitPoint.y,
          5 + (1 - exit.alpha) * 14,
          '#f0b45e',
          exit.alpha * 0.36,
        );
        return;
      }

      if (exit.showDetonation && exit.phase === 'projectile' && kind === 'flashbang') {
        for (let ray = 0; ray < 8; ray += 1) {
          const angle = (ray / 8) * Math.PI * 2;
          const inner = 5 + (1 - exit.alpha) * 3;
          const outer = 14 + (1 - exit.alpha) * 16;
          glRenderer.drawLine(
            exitPoint.x + Math.cos(angle) * inner,
            exitPoint.y + Math.sin(angle) * inner,
            exitPoint.x + Math.cos(angle) * outer,
            exitPoint.y + Math.sin(angle) * outer,
            2.5,
            '#ffffff',
            exit.alpha * 0.88,
          );
        }
        glRenderer.drawCircle(
          exitPoint.x,
          exitPoint.y,
          6 + (1 - exit.alpha) * 4,
          '#ffffff',
          exit.alpha * 0.7,
        );
        return;
      }

      if (exit.phase === 'projectile' && exit.includeProjectileIcon) {
        const icon = resolveIconImage(exit.iconItemId);
        if (icon) {
          drawContainedWebGL(
            glRenderer,
            icon.url,
            icon.image,
            exitPoint.x,
            exitPoint.y,
            28,
            28,
            exit.alpha * layerOpacity(exit.position, state.activeLayer),
          );
        }
      }
    };

    for (const exit of state.exits) {
      drawExitProjectile(exit);
    }

    for (const grenade of state.grenades) {
      if (grenade.phase !== 'projectile') continue;
      drawTrail(grenade.trail, grenade.position.layer, grenade.side, 1);
      const point = pointAt(grenade.position);
      if (point === null) continue;
      const op = layerOpacity(grenade.position, state.activeLayer);
      const icon = resolveIconImage(grenade.iconItemId);
      if (icon) {
        drawContainedWebGL(glRenderer, icon.url, icon.image, point.x, point.y, 28, 28, op);
      } else {
        glRenderer.drawRect(point.x, point.y, 12, 12, theme.colors.fallbackProjectile, op);
      }
    }

    for (const p of state.players) {
      const point = pointAt(p.position);
      if (point === null) continue;
      const color = sideColor(p.side, theme);
      const baseAlpha = layerOpacity(p.position, state.activeLayer);

      if (p.lifeState === 'dead') {
        glRenderer.drawLine(
          point.x - 19,
          point.y - 19,
          point.x + 19,
          point.y + 19,
          7,
          color,
          baseAlpha,
        );
        glRenderer.drawLine(
          point.x - 19,
          point.y + 19,
          point.x + 19,
          point.y - 19,
          7,
          color,
          baseAlpha,
        );
        continue;
      }

      if (p.observed) {
        glRenderer.drawCircle(
          point.x,
          point.y,
          33,
          '#00000000',
          baseAlpha,
          theme.colors.observedRing,
          4,
        );
      }
      const angleRad = (p.angleDeg * Math.PI) / 180;
      if (p.hasFacing) {
        glRenderer.drawFacingArrow(point.x, point.y, angleRad, color, baseAlpha);
        if (p.shootingAlpha > 0) {
          const mx = point.x + Math.cos(angleRad) * 45.5;
          const my = point.y + Math.sin(angleRad) * 45.5;
          glRenderer.drawRect(
            mx,
            my,
            15,
            8,
            theme.colors.muzzleFlash,
            baseAlpha * p.shootingAlpha,
            angleRad,
          );
        }
      }

      const markerFill = p.bombCarrier ? theme.colors.bombCarrier : color;
      glRenderer.drawCircle(point.x, point.y, 29, theme.colors.playerOutline, baseAlpha);
      glRenderer.drawCircle(
        point.x,
        point.y,
        25,
        markerFill,
        baseAlpha,
        theme.colors.playerStroke,
        2,
      );

      if (p.flashRatio > 0) {
        glRenderer.drawCircle(point.x, point.y, 24, theme.colors.flashOverlay, p.flashRatio * 0.9);
      }

      const lblColor = p.flashRatio > 0.72 ? theme.colors.labelFlash : theme.colors.labelDark;
      const lbl = glRenderer.cache.glyph(p.label, theme.typography.playerFont, lblColor);
      if (lbl) {
        glRenderer.drawTexturedQuad(lbl, point.x, point.y + 1, 32, 32, baseAlpha);
      }

      if (p.damageAlpha > 0) {
        glRenderer.drawDamageArc(
          point.x,
          point.y,
          31,
          angleRad,
          p.damageAlpha,
          theme.colors.damageArc,
        );
      }
    }

    if (state.bomb) {
      const point = pointAt(state.bomb.position);
      if (point !== null) {
        const active = state.bomb.state === 'planted' || state.bomb.state === 'defusing';
        const alpha = layerOpacity(state.bomb.position, state.activeLayer) * state.bomb.alpha;
        const bombIcon = resolveIconImage('weapon_c4');
        const bombSize = 38 / z.scale;
        if (bombIcon) {
          drawContainedWebGL(
            glRenderer,
            bombIcon.url,
            bombIcon.image,
            point.x,
            point.y,
            bombSize,
            bombSize,
            alpha,
            active ? theme.colors.bombPlanted : undefined,
          );
        } else {
          drawProceduralBombFallback(
            glRenderer,
            point.x,
            point.y,
            bombSize * 0.72,
            alpha,
            active,
            theme,
          );
        }
      }
    }

    glRenderer.endFrame();
    options.onFrameRendered?.({
      sequence: state.sequence,
      sampleSequence: state.sampleSequence,
      mapId: state.mapId,
    });
  }

  return {
    render,
    clear(): void {
      lastState = null;
      clearCanvas();
    },
    setTheme(next: RadarTheme | RadarThemeInput | null | undefined): void {
      const resolved = resolveTheme(next, cleanTheme);
      const artworkChanged = resolved.artwork.filter !== theme.artwork.filter;
      const typographyChanged =
        resolved.typography.playerFont !== theme.typography.playerFont ||
        resolved.typography.siteBadgeFont !== theme.typography.siteBadgeFont;
      theme = resolved;
      if (artworkChanged) glRenderer.cache.clearArtwork();
      if (typographyChanged) glRenderer.cache.clearGlyphs();
      if (lastState) render(lastState);
      options.onNeedsRender?.();
    },
    setAssetProvider(provider: RadarAssetProvider | null): void {
      if (assetProvider === provider) return;
      providerEpoch += 1;
      assetProvider = provider;
      clearImageState();
      clearDiagnosticKey();
      glRenderer.cache.clear();
      if (lastState) render(lastState);
      options.onNeedsRender?.();
    },
    resize(): void {
      computeBackingSize();
      if (lastState) render(lastState);
      else clearCanvas();
    },
    getStatus(): RadarStatus {
      return status;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      providerEpoch += 1;
      clearImageState();
      if (typeof canvas.removeEventListener === 'function') {
        canvas.removeEventListener('webglcontextlost', handleContextLost);
        canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      }
      glRenderer.dispose();
      lastState = null;
    },
  };
}
