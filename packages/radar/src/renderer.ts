import type { MapLayer } from '@cs2-toolkit/game-data';
import type {
  RadarAssetFloor,
  RadarAssetProvider,
  RadarImageSource,
  RadarMapAssetDescriptor,
  RadarVerifiedMapAssets,
} from './assets.js';
import {
  RADAR_CANVAS_GEOMETRY,
  radarCanvasPoint,
  radarCanvasRadius,
  radarPointInsideViewport,
  resolveRadarCanvasPlacement,
  resolveRadarSiteBadges,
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
  readonly verifiedAssets?: RadarVerifiedMapAssets | null;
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
  setMapResources(
    provider: RadarAssetProvider | null,
    verifiedMapAssets: RadarVerifiedMapAssets | null,
  ): void;
  resize(): void;
  getStatus(): RadarStatus;
  dispose(): void;
}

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
  bgColor: string,
  theme: RadarTheme,
): void {
  glRenderer.drawRect(cx, cy, size, size * 0.72, theme.colors.playerStroke, alpha);
  glRenderer.drawRect(cx, cy, size - 4, size * 0.72 - 4, bgColor, alpha);
  glRenderer.drawCircle(cx, cy, size * 0.16, theme.colors.playerOutline, alpha);
}

function checkBinding(
  state: RadarRenderState,
  provider: RadarAssetProvider | null,
  verified: RadarVerifiedMapAssets | null,
): { readonly ok: true } | { readonly ok: false; readonly diagnostic: RadarDiagnostic } {
  const mapId = state.mapId;
  if (!mapId || state.requiredFloors.length === 0 || !state.calibrationSha256) {
    return {
      ok: false,
      diagnostic: state.diagnostic ?? {
        code: 'unsupported-map',
        message: `Map "${mapId ?? 'unknown'}" has no valid calibration or required floors.`,
        ...(mapId ? { mapId } : {}),
      },
    };
  }
  if (!provider || !verified) {
    return {
      ok: false,
      diagnostic: {
        code: 'unsupported-map',
        message: `No verified map resources bound for "${mapId}".`,
        mapId,
      },
    };
  }
  if (verified.mapId !== mapId || verified.calibrationSha256 !== state.calibrationSha256) {
    return {
      ok: false,
      diagnostic: {
        code: 'map-calibration-mismatch',
        message: `Bound verified map resources do not match "${mapId}" calibration.`,
        mapId,
      },
    };
  }
  for (const floor of state.requiredFloors) {
    if (!verified.floors[floor]) {
      return {
        ok: false,
        diagnostic: {
          code: 'unsupported-map',
          message: `Missing verified "${floor}" floor descriptor for map "${mapId}".`,
          mapId,
        },
      };
    }
  }
  return { ok: true };
}

/**
 * Create a framework-agnostic WebGL 2 radar renderer bound to a single <canvas>.
 * Pure draw executor: setters/resize/async image loads mark dirty state and
 * notify the host via onNeedsRender() without synchronous double-rendering.
 */
export function createRadarRenderer(
  canvas: HTMLCanvasElement,
  options: RadarRendererOptions = {},
): RadarRenderer {
  let theme: RadarTheme = resolveTheme(options.theme, cleanTheme);
  let boundProvider: RadarAssetProvider | null = options.assetProvider ?? null;
  let boundVerifiedAssets: RadarVerifiedMapAssets | null = options.verifiedAssets ?? null;
  const dprCap = Math.max(1, options.devicePixelRatioCap ?? 2);

  let status: RadarStatus = 'loading';
  let disposed = false;
  let contextLost = false;
  let glRestoreFailed = false;
  let textureUploadFailed = false;
  let lastState: RadarRenderState | null = null;
  let lastMapIdentity: string | null = null;
  let lastGameBoundary: string | null = null;
  let floorsUploadedForState = false;
  let lastEmittedDiagKey: string | null = null;
  let backingSize = Math.max(1, canvas.width || 1);
  let resourceEpoch = 0;

  // Borrowed image references for the active verified map binding (never calls .close()).
  const activeImages = new Map<string, RadarImageSource>();
  const pendingLoads = new Map<string, { controller: AbortController; epoch: number }>();
  const failedUrls = new Set<string>();

  const emitDiagnostic = (diag: RadarDiagnostic) => {
    const key = `${diag.code}:${diag.mapId ?? ''}:${diag.url ?? ''}`;
    if (key === lastEmittedDiagKey) return;
    lastEmittedDiagKey = key;
    options.onDiagnostic?.(diag);
  };

  const clearDiagnosticKey = () => {
    lastEmittedDiagKey = null;
  };

  const clearImageState = () => {
    for (const entry of pendingLoads.values()) entry.controller.abort();
    pendingLoads.clear();
    activeImages.clear();
    failedUrls.clear();
    textureUploadFailed = false;
    floorsUploadedForState = false;
  };

  const gl = canvas.getContext('webgl2', {
    alpha: true,
    premultipliedAlpha: true,
    antialias: true,
    powerPreference: 'high-performance',
  });

  if (!gl) {
    status = 'unavailable';
    options.onStatusChange?.(status);
    emitDiagnostic({
      code: 'webgl-unavailable',
      message: 'WebGL 2 rendering context is unavailable on this canvas.',
    });
    return {
      render: () => {},
      clear: () => {},
      setTheme: (next) => {
        theme = resolveTheme(next, cleanTheme);
        options.onNeedsRender?.();
      },
      setMapResources: (provider, verifiedMapAssets) => {
        boundProvider = provider;
        boundVerifiedAssets = verifiedMapAssets;
        options.onNeedsRender?.();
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
    status = 'unavailable';
    options.onStatusChange?.(status);
    emitDiagnostic({
      code: 'webgl-init-failed',
      message: 'Failed to initialize WebGL 2 radar shaders or buffers.',
    });
    return {
      render: () => {},
      clear: () => {},
      setTheme: (next) => {
        theme = resolveTheme(next, cleanTheme);
        options.onNeedsRender?.();
      },
      setMapResources: (provider, verifiedMapAssets) => {
        boundProvider = provider;
        boundVerifiedAssets = verifiedMapAssets;
        options.onNeedsRender?.();
      },
      resize: () => {},
      getStatus: () => status,
      dispose: () => {
        disposed = true;
      },
    };
  }

  const hasFailedRequiredFloor = (state: RadarRenderState): boolean => {
    if (!boundVerifiedAssets) return false;
    return state.requiredFloors.some((floor) => {
      const desc = boundVerifiedAssets!.floors[floor];
      return desc ? failedUrls.has(desc.url) : false;
    });
  };

  const deriveStatus = (): RadarStatus => {
    if (glRestoreFailed || (!glRenderer.isReady() && !contextLost)) return 'unavailable';
    if (contextLost) return 'recovering';
    if (lastState === null) return 'loading';
    if (lastState.diagnostic) return 'unavailable';
    if (!checkBinding(lastState, boundProvider, boundVerifiedAssets).ok) return 'unavailable';
    if (hasFailedRequiredFloor(lastState) || textureUploadFailed) return 'unavailable';
    return floorsUploadedForState ? 'ready' : 'loading';
  };

  const syncStatus = () => {
    const next = deriveStatus();
    if (status === next) return;
    status = next;
    options.onStatusChange?.(next);
  };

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
    const cached = activeImages.get(url);
    if (cached) return { image: cached, failed: false };
    if (failedUrls.has(url)) return { image: null, failed: true };
    if (pendingLoads.has(url) || disposed) return { image: null, failed: false };

    const controller = new AbortController();
    const epoch = resourceEpoch;
    pendingLoads.set(url, { controller, epoch });

    const onLoaded = (img: RadarImageSource) => {
      const entry = pendingLoads.get(url);
      if (entry && entry.epoch === epoch && entry.controller === controller) {
        pendingLoads.delete(url);
      }
      if (disposed || epoch !== resourceEpoch || controller.signal.aborted) return;
      activeImages.set(url, img);
      options.onNeedsRender?.();
    };

    const onFailed = (err: unknown) => {
      const entry = pendingLoads.get(url);
      if (entry && entry.epoch === epoch && entry.controller === controller) {
        pendingLoads.delete(url);
      }
      if (disposed || epoch !== resourceEpoch || controller.signal.aborted) return;
      failedUrls.add(url);
      emitDiagnostic({
        code: 'asset-load-failed',
        message: `Failed to load radar asset "${url}"`,
        url,
        detail: err instanceof Error ? err.message : String(err),
      });
      syncStatus();
      options.onNeedsRender?.();
    };

    if (!boundProvider) {
      pendingLoads.delete(url);
      return { image: null, failed: false };
    }
    void boundProvider.loadImage(url, controller.signal).then(onLoaded, onFailed);
    return { image: null, failed: false };
  };

  const resolveIconImage = (
    itemId: string | null,
  ): { url: string; image: RadarImageSource } | null => {
    if (!boundProvider || !itemId) return null;
    const desc = boundProvider.getItemIconAsset(itemId);
    if (!desc) return null;
    const res = requestImage(desc.url);
    return res.image ? { url: desc.url, image: res.image } : null;
  };

  const handleContextLost = (event: Event) => {
    if (typeof event.preventDefault === 'function') event.preventDefault();
    contextLost = true;
    floorsUploadedForState = false;
    glRenderer.handleContextLost();
    syncStatus();
    emitDiagnostic({
      code: 'webgl-context-lost',
      message: 'WebGL 2 rendering context was lost; awaiting restoration.',
    });
  };

  const handleContextRestored = () => {
    if (disposed) return;
    contextLost = false;
    glRestoreFailed = false;
    textureUploadFailed = false;
    floorsUploadedForState = false;
    if (!glRenderer.handleContextRestored()) {
      glRestoreFailed = true;
      syncStatus();
      emitDiagnostic({
        code: 'webgl-init-failed',
        message: 'Failed to reinitialize WebGL 2 after context restoration.',
      });
      return;
    }
    clearDiagnosticKey();
    syncStatus();
    options.onNeedsRender?.();
  };

  if (typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);
  }

  function render(state: RadarRenderState): void {
    if (disposed) return;
    lastState = state;

    const mapIdentity = `${state.mapId ?? ''}:${state.calibrationSha256 ?? ''}`;
    if (mapIdentity !== lastMapIdentity) {
      lastMapIdentity = mapIdentity;
      resourceEpoch += 1;
      clearImageState();
      clearDiagnosticKey();
      glRenderer.cache.clearArtwork();
    }

    if (state.diagnostic) {
      floorsUploadedForState = false;
      emitDiagnostic(state.diagnostic);
      clearCanvas();
      syncStatus();
      return;
    }

    if (!glRenderer.isReady()) {
      floorsUploadedForState = false;
      syncStatus();
      return;
    }

    const binding = checkBinding(state, boundProvider, boundVerifiedAssets);
    if (!binding.ok) {
      floorsUploadedForState = false;
      emitDiagnostic(binding.diagnostic);
      clearCanvas();
      syncStatus();
      return;
    }

    const floors = new Map<
      RadarAssetFloor,
      { descriptor: RadarMapAssetDescriptor; image: RadarImageSource }
    >();
    let allLoaded = true;
    let anyFailed = false;
    for (const floor of state.requiredFloors) {
      const descriptor = boundVerifiedAssets!.floors[floor]!;
      const res = requestImage(descriptor.url);
      if (res.failed) {
        anyFailed = true;
      } else if (res.image) {
        floors.set(floor, { descriptor, image: res.image });
      } else {
        allLoaded = false;
      }
    }

    if (anyFailed) {
      floorsUploadedForState = false;
      clearCanvas();
      syncStatus();
      return;
    }

    if (!allLoaded) {
      floorsUploadedForState = false;
      clearCanvas();
      syncStatus();
      return;
    }

    clearDiagnosticKey();

    if (canvas.width !== backingSize || canvas.height !== backingSize) {
      canvas.width = backingSize;
      canvas.height = backingSize;
    }

    const size = backingSize;
    const logicalSize = RADAR_CANVAS_GEOMETRY.logicalSize;

    const nextGameBoundary = state.boundary ?? null;
    if (nextGameBoundary !== lastGameBoundary) {
      lastGameBoundary = nextGameBoundary;
      glRenderer.cache.clearSmokes();
    }

    const mapId = state.mapId!;
    const multiLayer = state.layers.length > 1;
    const presentation = theme.presentation;

    const placementFor = (layer: MapLayer | string): RadarCanvasPlacement | null =>
      resolveRadarCanvasPlacement(
        mapId,
        layer,
        theme.layout,
        theme.customPlacements,
        state.calibrationSha256,
      );

    const pointAt = (point: { x: number; y: number; layer?: MapLayer }, layerHint?: MapLayer) => {
      const placement = placementFor(
        !multiLayer ? 'single' : (layerHint ?? point.layer ?? state.activeLayer),
      );
      if (placement !== null && !radarPointInsideViewport(point, placement.viewport)) return null;
      return radarCanvasPoint(point, placement?.viewport ?? null, placement?.rect ?? null);
    };

    const radiusAt = (normalizedRadius: number, layer: MapLayer) => {
      const placement = placementFor(!multiLayer ? 'single' : layer);
      return radarCanvasRadius(
        normalizedRadius,
        placement?.viewport ?? null,
        placement?.rect ?? null,
      );
    };

    const entityOpacity = (point: RadarPoint): number => {
      if (point.layer === 'unknown') return 0.76;
      if (!multiLayer || presentation.entityFloorEmphasis === 'equal') return 0.88;
      return layerOpacity(point, state.activeLayer);
    };

    const z = state.zoom;
    glRenderer.beginFrame(size, z.x, z.y, z.scale);

    const drawArtwork = (
      floor: RadarAssetFloor,
      placement: RadarCanvasPlacement | null,
      alpha: number,
    ): boolean => {
      const floorAsset = floors.get(floor);
      if (!floorAsset) return false;
      const cacheId = `${mapId}:${floor}:${floorAsset.descriptor.outputSha256 ?? floorAsset.descriptor.url}`;
      const region = glRenderer.cache.artwork(
        cacheId,
        floorAsset.image,
        placement,
        size,
        theme.artwork.filter,
      );
      if (!region) return false;
      glRenderer.drawTexturedQuad(
        region,
        logicalSize * 0.5,
        logicalSize * 0.5,
        logicalSize,
        logicalSize,
        alpha,
      );
      return true;
    };

    let allFloorsUploaded = true;
    if (!multiLayer) {
      allFloorsUploaded = drawArtwork('default', placementFor('single'), theme.artwork.singleAlpha);
    } else {
      const orderedFloors: readonly RadarAssetFloor[] =
        state.activeLayer === 'default' || state.activeLayer === 'single'
          ? ['lower', 'default']
          : ['default', 'lower'];
      for (const floor of orderedFloors) {
        const isActiveFloor =
          floor === state.activeLayer || (floor === 'default' && state.activeLayer === 'single');
        const alpha = isActiveFloor
          ? theme.artwork.activeFloorAlpha
          : state.activeLayer === 'unknown'
            ? theme.artwork.unknownFloorAlpha
            : theme.artwork.inactiveFloorAlpha;
        if (!drawArtwork(floor, placementFor(floor), alpha)) {
          allFloorsUploaded = false;
        }
      }
    }

    if (!allFloorsUploaded || !glRenderer.isReady()) {
      glRenderer.endFrame();
      floorsUploadedForState = false;
      if (!contextLost && !allFloorsUploaded) {
        textureUploadFailed = true;
        emitDiagnostic({
          code: 'webgl-init-failed',
          message: `Failed to upload WebGL 2 radar map texture for "${mapId}".`,
          mapId,
        });
      }
      syncStatus();
      return;
    }

    if (theme.siteBadges) {
      for (const badge of resolveRadarSiteBadges(mapId, state.calibrationSha256)) {
        const placement = placementFor(!multiLayer ? 'single' : badge.layer);
        const point = radarCanvasPoint(badge, placement?.viewport ?? null, placement?.rect ?? null);
        glRenderer.drawRect(point.x, point.y, 56, 56, theme.colors.siteBadgeBg, 1);
        const region = glRenderer.cache.glyph(
          badge.label,
          theme.typography.siteBadgeFont,
          theme.colors.siteBadgeText,
        );
        if (region) glRenderer.drawTexturedQuad(region, point.x, point.y + 1, 32, 32, 1);
      }
    }

    let flameCount = 0;
    const drawInferno = (
      item: Pick<
        RadarRenderGrenade,
        'flames' | 'ownerSourceId' | 'position' | 'side' | 'color' | 'infernoApproximate'
      >,
      alpha: number,
    ) => {
      const glowBlur = (5 * logicalSize) / (size * z.scale);
      if (item.flames.length === 0) {
        if (!item.infernoApproximate || item.position.outOfBounds) return;
        const point = pointAt(item.position);
        if (point === null) return;
        const approxRadius = radiusAt(120 * state.unitRadius, item.position.layer);
        const opacity = entityOpacity(item.position) * alpha;
        glRenderer.drawFlameGlow(
          point.x,
          point.y,
          approxRadius * 0.78,
          glowBlur,
          theme.colors.flameGlow,
          opacity * 0.36,
        );
        glRenderer.drawCircle(
          point.x,
          point.y,
          approxRadius,
          theme.colors.flameMid,
          opacity * 0.34,
          theme.colors.flameCore,
          2,
        );
        glRenderer.drawCircle(
          point.x,
          point.y,
          approxRadius * 0.52,
          theme.colors.flameCore,
          opacity * 0.24,
          undefined,
          0,
          true,
        );
        const owner = state.players.find((p) => p.sourcePlayerId === item.ownerSourceId);
        const dotColor =
          item.color ?? owner?.color ?? sideColor(owner?.side ?? item.side ?? 'unknown', theme);
        glRenderer.drawCircle(point.x, point.y, 5, dotColor, (opacity / 2.5) * alpha);
        return;
      }

      let totalX = 0;
      let totalY = 0;
      let totalOpacity = 0;
      let pointCount = 0;
      let processedFlames = 0;
      const worldRadius = 52 * state.unitRadius;

      for (const flame of item.flames) {
        if (flameCount >= RADAR_PRESENTATION.maxFlames) break;
        flameCount += 1;
        processedFlames += 1;
        const projected = flame.position;
        if (!projected || projected.outOfBounds) continue;
        const point = pointAt(projected);
        if (point === null) continue;
        const radius = radiusAt(worldRadius, projected.layer);
        const opacity = entityOpacity(projected);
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
        const opacity = entityOpacity(projected);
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
        const owner = state.players.find((p) => p.sourcePlayerId === item.ownerSourceId);
        const dotColor =
          item.color ?? owner?.color ?? sideColor(owner?.side ?? item.side ?? 'unknown', theme);
        glRenderer.drawCircle(
          totalX / pointCount,
          totalY / pointCount,
          5,
          dotColor,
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
        drawInferno(
          {
            flames: exit.flames,
            ownerSourceId: null,
            position: exit.position,
            side: exit.side,
            color: exit.color,
            infernoApproximate: exit.infernoApproximate,
          },
          exit.alpha,
        );
      }
    }

    const drawSmoke = (
      entityId: string,
      position: RadarPoint,
      side: RadarSide,
      color: string | null,
      alpha: number,
      smokeRemainingRatio: number | null,
      smokeRemainingSeconds: number | null,
    ) => {
      const point = pointAt(position);
      if (point === null) return;
      const opacity = entityOpacity(position) * alpha;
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
      const timerStyle = presentation.smokeTimerStyle;
      const smokeColor = color ?? sideColor(side, theme);
      if ((timerStyle === 'ring' || timerStyle === 'both') && smokeRemainingRatio !== null) {
        glRenderer.drawSmokeTimer(
          point.x,
          point.y,
          radius * 0.4,
          smokeRemainingRatio,
          smokeColor,
          opacity,
        );
      }
      if (
        (timerStyle === 'seconds' || timerStyle === 'both') &&
        smokeRemainingSeconds !== null &&
        smokeRemainingSeconds > 0
      ) {
        const secText = String(Math.max(1, Math.ceil(smokeRemainingSeconds)));
        const backingRadius =
          timerStyle === 'both' ? Math.max(14, radius * 0.28) : Math.max(18, radius * 0.34);
        glRenderer.drawCircle(point.x, point.y, backingRadius, '#0b1119', opacity * 0.72);
        const secGlyph = glRenderer.cache.glyph(secText, '800 44px Inter, sans-serif', '#ffffff');
        if (secGlyph) {
          const textSize = Math.max(22, radius * 0.44);
          glRenderer.drawTexturedQuad(secGlyph, point.x, point.y + 1, textSize, textSize, opacity);
        }
      }
    };

    for (const grenade of state.grenades) {
      if (grenade.phase === 'effect' && grenade.kind === 'smoke') {
        drawSmoke(
          grenade.sourceEntityId,
          grenade.position,
          grenade.side,
          grenade.color,
          grenade.enterAlpha,
          grenade.smokeRemainingRatio,
          grenade.smokeRemainingSeconds,
        );
      }
    }
    for (const exit of state.exits) {
      if (exit.phase === 'effect' && exit.kind === 'smoke') {
        drawSmoke(
          exit.sourceEntityId,
          exit.position,
          exit.side,
          exit.color,
          exit.alpha,
          exit.smokeRemainingRatio,
          exit.smokeRemainingSeconds,
        );
      }
    }

    const drawTrail = (
      trail: readonly RadarTrailPoint[],
      layer: MapLayer,
      side: RadarSide,
      colorOverride: string | null,
      alpha: number,
    ) => {
      if (trail.length < 2) return;
      const color = colorOverride ?? sideColor(side, theme);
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
      drawTrail(exit.trail, exit.position.layer, exit.side, exit.color, exit.alpha);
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
            exit.alpha * entityOpacity(exit.position),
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
            exit.alpha * entityOpacity(exit.position),
          );
        }
      }
    };

    for (const exit of state.exits) {
      drawExitProjectile(exit);
    }

    for (const grenade of state.grenades) {
      if (grenade.phase !== 'projectile') continue;
      drawTrail(grenade.trail, grenade.position.layer, grenade.side, grenade.color, 1);
      const point = pointAt(grenade.position);
      if (point === null) continue;
      const op = entityOpacity(grenade.position);
      const projColor = grenade.color ?? sideColor(grenade.side, theme);
      if (presentation.projectileOutline !== 'none') {
        const isMedium = presentation.projectileOutline === 'medium';
        glRenderer.drawCircle(
          point.x,
          point.y,
          isMedium ? 16.5 : 15.5,
          isMedium ? 'rgba(11,17,25,0.68)' : 'rgba(11,17,25,0.42)',
          op * (isMedium ? 0.92 : 0.52),
          projColor,
          isMedium ? 3 : 2,
        );
      }
      const icon = resolveIconImage(grenade.iconItemId);
      if (icon) {
        drawContainedWebGL(glRenderer, icon.url, icon.image, point.x, point.y, 28, 28, op);
      } else {
        glRenderer.drawRect(point.x, point.y, 12, 12, theme.colors.fallbackProjectile, op);
      }
    }

    const ps = Math.max(0.25, presentation.playerScale);
    for (const p of state.players) {
      const point = pointAt(p.position);
      if (point === null) continue;
      const color = p.color ?? sideColor(p.side, theme);
      const baseAlpha = entityOpacity(p.position);

      if (p.lifeState === 'dead') {
        const span = 19 * ps;
        const width = 7 * ps;
        glRenderer.drawLine(
          point.x - span,
          point.y - span,
          point.x + span,
          point.y + span,
          width,
          color,
          baseAlpha,
        );
        glRenderer.drawLine(
          point.x - span,
          point.y + span,
          point.x + span,
          point.y - span,
          width,
          color,
          baseAlpha,
        );
        continue;
      }

      if (p.observed) {
        glRenderer.drawCircle(
          point.x,
          point.y,
          33 * ps,
          '#00000000',
          baseAlpha,
          theme.colors.observedRing,
          4 * ps,
        );
      }
      const angleRad = (p.angleDeg * Math.PI) / 180;
      if (p.hasFacing) {
        glRenderer.drawFacingArrow(point.x, point.y, angleRad, color, baseAlpha, ps);
        if (p.shootingAlpha > 0) {
          const mx = point.x + Math.cos(angleRad) * (45.5 * ps);
          const my = point.y + Math.sin(angleRad) * (45.5 * ps);
          glRenderer.drawRect(
            mx,
            my,
            15 * ps,
            8 * ps,
            theme.colors.muzzleFlash,
            baseAlpha * p.shootingAlpha,
            angleRad,
          );
        }
      }

      const markerFill = p.bombCarrier ? theme.colors.bombCarrier : color;
      glRenderer.drawCircle(point.x, point.y, 29 * ps, theme.colors.playerOutline, baseAlpha);
      glRenderer.drawCircle(
        point.x,
        point.y,
        25 * ps,
        markerFill,
        baseAlpha,
        theme.colors.playerStroke,
        2 * ps,
      );

      if (p.flashRatio > 0) {
        glRenderer.drawCircle(
          point.x,
          point.y,
          24 * ps,
          theme.colors.flashOverlay,
          p.flashRatio * 0.9,
        );
      }

      const lblColor = p.flashRatio > 0.72 ? theme.colors.labelFlash : theme.colors.labelDark;
      const lbl = glRenderer.cache.glyph(p.label, theme.typography.playerFont, lblColor);
      if (lbl) {
        glRenderer.drawTexturedQuad(lbl, point.x, point.y + 1 * ps, 32 * ps, 32 * ps, baseAlpha);
      }

      if (p.damageAlpha > 0) {
        glRenderer.drawDamageArc(
          point.x,
          point.y,
          31 * ps,
          angleRad,
          p.damageAlpha,
          theme.colors.damageArc,
          ps,
        );
      }

      if (p.hasDefuseKit && presentation.defuseKitStyle !== 'none') {
        const kx = point.x + 24 * ps;
        const ky = point.y - 22 * ps;
        const kitIcon =
          presentation.defuseKitStyle === 'icon' ? resolveIconImage('item_defuser') : null;
        if (kitIcon) {
          glRenderer.drawCircle(
            kx,
            ky,
            13 * ps,
            theme.colors.defuseKitBg,
            baseAlpha * 0.9,
            theme.colors.defuseKitStroke,
            2 * ps,
          );
          drawContainedWebGL(
            glRenderer,
            kitIcon.url,
            kitIcon.image,
            kx,
            ky,
            20 * ps,
            20 * ps,
            baseAlpha,
          );
        } else {
          glRenderer.drawRoundedRect(
            kx,
            ky,
            28 * ps,
            16 * ps,
            4 * ps,
            theme.colors.defuseKitBg,
            baseAlpha,
            theme.colors.defuseKitStroke,
            1.6 * ps,
          );
          const kitGlyph = glRenderer.cache.glyph(
            'kit',
            '800 32px Inter, sans-serif',
            theme.colors.defuseKitText,
          );
          if (kitGlyph) {
            glRenderer.drawTexturedQuad(kitGlyph, kx, ky + 0.5 * ps, 24 * ps, 13 * ps, baseAlpha);
          }
        }
      }
    }

    if (state.bomb) {
      const point = pointAt(state.bomb.position);
      if (point !== null) {
        const bombState = state.bomb.state;
        const active = bombState === 'planted' || bombState === 'defusing';
        const exploding = bombState === 'exploded' && state.bomb.exploding === true;
        const extinguished = bombState === 'exploded' && !exploding;
        const defused = bombState === 'defused';
        const pulse = state.bomb.pulsePhase ?? 0;
        const invZoom = 1 / z.scale;
        const alpha = entityOpacity(state.bomb.position) * state.bomb.alpha;
        const pulseStroke = '#ff3b30';
        const drawPulseRing = (baseRadius: number) => {
          glRenderer.drawCircle(
            point.x,
            point.y,
            (baseRadius + pulse * 14) * invZoom,
            '#00000000',
            (0.95 - pulse * 0.55) * alpha,
            pulseStroke,
            3.5 * invZoom,
          );
        };

        if (presentation.bombStyle === 'badge') {
          let badgeText = 'C4';
          let badgeW = 38 * invZoom;
          let badgeH = 23 * invZoom;
          let fillCol = theme.colors.bombPlanted;
          let borderCol = '#ffffff';
          let borderW = 2.4 * invZoom;
          let textCol = '#ffffff';

          if (active) {
            drawPulseRing(24);
            glRenderer.drawCircle(point.x, point.y, 22 * invZoom, '#ff3b30', 0.28 * alpha);
          } else if (defused) {
            glRenderer.drawCircle(
              point.x,
              point.y,
              24 * invZoom,
              'rgba(34,197,94,0.24)',
              alpha,
              '#22c55e',
              2.6 * invZoom,
            );
            badgeText = '✓ C4';
            badgeW = 42 * invZoom;
            badgeH = 22 * invZoom;
            fillCol = theme.colors.bombDefused;
            borderCol = '#dcfce7';
            borderW = 2 * invZoom;
          } else if (exploding) {
            glRenderer.drawCircle(
              point.x,
              point.y,
              48 * invZoom,
              'rgba(255,107,53,0.38)',
              alpha,
              '#ff6b35',
              3.5 * invZoom,
            );
            badgeText = 'BOOM';
            badgeW = 48 * invZoom;
            badgeH = 24 * invZoom;
            fillCol = theme.colors.bombExploding;
            borderCol = '#fff7ed';
            borderW = 2.2 * invZoom;
          } else if (extinguished) {
            badgeText = 'C4✕';
            badgeW = 38 * invZoom;
            badgeH = 22 * invZoom;
            fillCol = theme.colors.bombExploded;
            borderCol = '#d1d5db';
            borderW = 1.8 * invZoom;
            textCol = '#e5e7eb';
          } else {
            // dropped
            badgeW = 36 * invZoom;
            badgeH = 22 * invZoom;
            fillCol = theme.colors.bombDropped;
            borderCol = '#fef3c7';
            borderW = 2 * invZoom;
          }

          glRenderer.drawRoundedRect(
            point.x,
            point.y,
            badgeW,
            badgeH,
            6 * invZoom,
            fillCol,
            alpha,
            borderCol,
            borderW,
          );
          const badgeGlyph = glRenderer.cache.glyph(
            badgeText,
            '900 32px Inter, sans-serif',
            textCol,
          );
          if (badgeGlyph) {
            const gw = badgeText.length > 2 ? badgeW * 0.92 : badgeH * 1.1;
            glRenderer.drawTexturedQuad(
              badgeGlyph,
              point.x,
              point.y + 0.5 * invZoom,
              gw,
              badgeH * 0.85,
              alpha,
            );
          }
        } else {
          // 'icon' style with high-contrast dark backing + state ring + pulse ring
          const ringColor = defused
            ? '#22c55e'
            : extinguished
              ? '#9ca3af'
              : active || exploding
                ? pulseStroke
                : '#fbbf24';
          if (active || exploding) {
            drawPulseRing(22);
          }
          glRenderer.drawCircle(
            point.x,
            point.y,
            21 * invZoom,
            'rgba(11,17,25,0.88)',
            alpha,
            ringColor,
            3 * invZoom,
          );
          const bombIcon = resolveIconImage('weapon_c4');
          const iconSize = 28 * invZoom;
          if (bombIcon) {
            drawContainedWebGL(
              glRenderer,
              bombIcon.url,
              bombIcon.image,
              point.x,
              point.y,
              iconSize,
              iconSize,
              alpha,
              active || defused || exploding || extinguished ? ringColor : undefined,
            );
          } else {
            drawProceduralBombFallback(
              glRenderer,
              point.x,
              point.y,
              iconSize,
              alpha,
              ringColor,
              theme,
            );
          }
        }
      }
    }

    glRenderer.endFrame();
    if (glRenderer.isReady() && !contextLost) {
      textureUploadFailed = false;
      floorsUploadedForState = true;
      syncStatus();
      options.onFrameRendered?.({
        sequence: state.sequence,
        sampleSequence: state.sampleSequence,
        mapId: state.mapId,
      });
    } else {
      floorsUploadedForState = false;
      syncStatus();
    }
  }

  return {
    render,
    clear(): void {
      lastState = null;
      floorsUploadedForState = false;
      clearCanvas();
      syncStatus();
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
      options.onNeedsRender?.();
    },
    setMapResources(
      provider: RadarAssetProvider | null,
      verifiedMapAssets: RadarVerifiedMapAssets | null,
    ): void {
      if (boundProvider === provider && boundVerifiedAssets === verifiedMapAssets) return;
      resourceEpoch += 1;
      boundProvider = provider;
      boundVerifiedAssets = verifiedMapAssets;
      clearImageState();
      clearDiagnosticKey();
      glRenderer.cache.clear();
      syncStatus();
      options.onNeedsRender?.();
    },
    resize(): void {
      computeBackingSize();
      options.onNeedsRender?.();
    },
    getStatus(): RadarStatus {
      return status;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      resourceEpoch += 1;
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
