import type { MapLayer } from '@cs2-toolkit/game-data';
import type { RadarAssetFloor, RadarAssetProvider, RadarImageSource } from './assets.js';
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
}

export interface RadarRenderer {
  render(state: RadarRenderState): void;
  setTheme(theme: RadarTheme | RadarThemeInput): void;
  setAssetProvider(provider: RadarAssetProvider | null): void;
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
  let cacheBoundary: string | null = null;
  let lastEmittedStateDiagKey: string | null = null;
  let backingSize = Math.max(1, canvas.width || 1);

  const loadedImages = new Map<string, RadarImageSource>();
  const pendingLoads = new Map<string, AbortController>();
  const failedUrls = new Set<string>();

  const emitStatus = (next: RadarStatus) => {
    if (status === next) return;
    status = next;
    options.onStatusChange?.(next);
  };

  const emitDiagnostic = (diag: RadarDiagnostic) => {
    options.onDiagnostic?.(diag);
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
  emitStatus('ready');

  const requestImage = (url: string): RadarImageSource | null => {
    const cached = loadedImages.get(url);
    if (cached) return cached;
    if (failedUrls.has(url) || pendingLoads.has(url) || disposed) return null;

    const controller = new AbortController();
    pendingLoads.set(url, controller);

    const onLoaded = (img: RadarImageSource) => {
      pendingLoads.delete(url);
      if (disposed || controller.signal.aborted) return;
      loadedImages.set(url, img);
      options.onNeedsRender?.();
    };

    const onFailed = (err: unknown) => {
      pendingLoads.delete(url);
      if (disposed || controller.signal.aborted) return;
      failedUrls.add(url);
      emitDiagnostic({
        code: 'asset-load-failed',
        message: `Failed to load radar asset "${url}"`,
        url,
        detail: err instanceof Error ? err.message : String(err),
      });
    };

    if (assetProvider?.loadImage) {
      void assetProvider.loadImage(url, controller.signal).then(onLoaded, onFailed);
      return null;
    }

    if (typeof Image === 'undefined') {
      pendingLoads.delete(url);
      return null;
    }

    const img = new Image();
    img.onload = () => onLoaded(img);
    img.onerror = () => onFailed(new Error(`Image load error for ${url}`));
    img.src = url;
    if (img.complete && img.naturalWidth > 0) {
      pendingLoads.delete(url);
      loadedImages.set(url, img);
      return img;
    }
    return null;
  };

  const resolveMapImage = (mapId: string, floor: RadarAssetFloor): RadarImageSource | null => {
    if (!assetProvider) return null;
    const desc = assetProvider.getMapAsset(mapId, floor);
    if (!desc) return null;
    return requestImage(desc.url);
  };

  const resolveIconImage = (
    itemId: string | null,
  ): { url: string; image: RadarImageSource } | null => {
    if (!assetProvider || !itemId) return null;
    const desc = assetProvider.getItemIconAsset(itemId);
    if (!desc) return null;
    const image = requestImage(desc.url);
    return image ? { url: desc.url, image } : null;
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
    if (glRenderer.handleContextRestored()) {
      emitStatus('ready');
      if (lastState) render(lastState);
      options.onNeedsRender?.();
    } else {
      emitStatus('unavailable');
      emitDiagnostic({
        code: 'webgl-init-failed',
        message: 'Failed to reinitialize WebGL 2 after context restoration.',
      });
    }
  };

  if (typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('webglcontextlost', handleContextLost);
    canvas.addEventListener('webglcontextrestored', handleContextRestored);
  }

  function render(state: RadarRenderState): void {
    if (disposed) return;
    lastState = state;

    if (state.diagnostic) {
      const diagKey = `${state.diagnostic.code}:${state.diagnostic.mapId ?? ''}`;
      if (diagKey !== lastEmittedStateDiagKey) {
        lastEmittedStateDiagKey = diagKey;
        emitDiagnostic(state.diagnostic);
      }
    } else {
      lastEmittedStateDiagKey = null;
    }

    if (!glRenderer.isReady()) return;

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

    const mapId = state.mapId;
    const multiLayer = state.layers.length > 1;
    const defaultImage = mapId ? resolveMapImage(mapId, 'default') : null;
    const lowerImage = mapId && multiLayer ? resolveMapImage(mapId, 'lower') : null;

    const placementFor = (layer: MapLayer | string): RadarCanvasPlacement | null =>
      mapId === null
        ? null
        : resolveRadarCanvasPlacement(mapId, layer, theme.layout, theme.customPlacements);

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

    if (mapId && !multiLayer && defaultImage) {
      drawArtwork(
        `${mapId}:single`,
        defaultImage,
        placementFor('single'),
        theme.artwork.singleAlpha,
      );
    } else if (mapId && multiLayer) {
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

    if (theme.siteBadges && mapId) {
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

    if (mapId) {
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
          glRenderer.drawCircle(
            point.x,
            point.y,
            24,
            theme.colors.flashOverlay,
            p.flashRatio * 0.9,
          );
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
          if (bombIcon) {
            drawContainedWebGL(
              glRenderer,
              bombIcon.url,
              bombIcon.image,
              point.x,
              point.y,
              38 / z.scale,
              38 / z.scale,
              alpha,
              active ? theme.colors.bombPlanted : undefined,
            );
          }
        }
      }
    }

    glRenderer.endFrame();
  }

  return {
    render,
    setTheme(next: RadarTheme | RadarThemeInput): void {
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
      assetProvider = provider;
      for (const controller of pendingLoads.values()) controller.abort();
      pendingLoads.clear();
      loadedImages.clear();
      failedUrls.clear();
      glRenderer.cache.clear();
      if (lastState) render(lastState);
      options.onNeedsRender?.();
    },
    resize(): void {
      computeBackingSize();
      if (lastState) render(lastState);
    },
    getStatus(): RadarStatus {
      return status;
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      for (const controller of pendingLoads.values()) controller.abort();
      pendingLoads.clear();
      loadedImages.clear();
      failedUrls.clear();
      if (typeof canvas.removeEventListener === 'function') {
        canvas.removeEventListener('webglcontextlost', handleContextLost);
        canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      }
      glRenderer.dispose();
      lastState = null;
    },
  };
}
