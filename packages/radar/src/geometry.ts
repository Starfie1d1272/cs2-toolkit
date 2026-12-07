import {
  classifyMapLayer,
  normalizedToReferencePixel,
  worldToNormalized,
  type MapCalibration,
  type MapLayer,
  type Point2D,
} from '@cs2-toolkit/game-data';

export {
  classifyMapLayer,
  normalizedToReferencePixel,
  worldToNormalized,
  type MapCalibration,
  type MapLayer,
  type Point2D,
};

export const RADAR_CANVAS_GEOMETRY = Object.freeze({
  logicalSize: 1000,
  inset: 10,
  artworkSize: 980,
});

export interface NormalizedRadarPoint {
  readonly x: number;
  readonly y: number;
}

export interface RadarCanvasViewport {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RadarCanvasRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface RadarCanvasPlacement {
  readonly viewport: RadarCanvasViewport;
  readonly rect: RadarCanvasRect;
}

export interface RadarZoomState {
  readonly x: number;
  readonly y: number;
  readonly scale: number;
}

export interface RadarClientRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export type RadarLayoutPreset = 'clean' | 'broadcast' | 'canonical';

export type RadarCustomPlacements = Readonly<
  Record<
    string,
    RadarCanvasPlacement | Readonly<Partial<Record<MapLayer, RadarCanvasPlacement | null>>> | null
  >
>;

export interface RadarSiteBadge {
  readonly label: 'A' | 'B';
  readonly x: number;
  readonly y: number;
  readonly layer: MapLayer;
}

interface RadarKnownMapLayoutConfig {
  readonly calibrationSha256: string;
  readonly clean?: RadarCanvasPlacement | Readonly<Partial<Record<MapLayer, RadarCanvasPlacement>>>;
  readonly broadcast?:
    RadarCanvasPlacement | Readonly<Partial<Record<MapLayer, RadarCanvasPlacement>>>;
  readonly siteBadges?: readonly RadarSiteBadge[];
}

const ANCIENT_PLACEMENT: RadarCanvasPlacement = Object.freeze({
  viewport: Object.freeze({ x: 0.095, y: 0.025, width: 0.81, height: 0.95 }),
  rect: Object.freeze({ x: 55, y: 4, width: 890, height: 992 }),
});

const VERTIGO_PLACEMENT: RadarCanvasPlacement = Object.freeze({
  viewport: Object.freeze({ x: 0.075, y: 0.1, width: 0.78, height: 0.78 }),
  rect: Object.freeze({ x: 25, y: 15, width: 950, height: 950 }),
});

const NUKE_DEFAULT_PLACEMENT: RadarCanvasPlacement = Object.freeze({
  viewport: Object.freeze({ x: 0.04, y: 0.22, width: 0.94, height: 0.56 }),
  rect: Object.freeze({ x: 0, y: 0, width: 980, height: 595 }),
});

const NUKE_LOWER_PLACEMENT: RadarCanvasPlacement = Object.freeze({
  viewport: Object.freeze({ x: 0.5, y: 0.28, width: 0.2, height: 0.52 }),
  rect: Object.freeze({ x: 90, y: 460, width: 280, height: 540 }),
});

const NUKE_BROADCAST_DEFAULT_PLACEMENT: RadarCanvasPlacement = Object.freeze({
  viewport: NUKE_DEFAULT_PLACEMENT.viewport,
  rect: Object.freeze({ x: 55, y: -35, width: 923, height: 560 }),
});

const NUKE_BROADCAST_LOWER_PLACEMENT: RadarCanvasPlacement = Object.freeze({
  viewport: NUKE_LOWER_PLACEMENT.viewport,
  rect: Object.freeze({ x: 170, y: 400, width: 210, height: 405 }),
});

/**
 * Explicit layout & site-badge registry keyed by mapId and exact calibrationSha256.
 * Unmatched historical calibrations fall back to the canonical full-map layout.
 */
const KNOWN_MAP_LAYOUTS: Readonly<Record<string, RadarKnownMapLayoutConfig>> = Object.freeze({
  de_ancient: Object.freeze({
    calibrationSha256: '98bf7cba932f2923c5ba3874c3e3abeb5e10679c5db40199fb1595f2e30ac004',
    clean: ANCIENT_PLACEMENT,
    broadcast: ANCIENT_PLACEMENT,
    siteBadges: Object.freeze([
      Object.freeze({ label: 'A', x: 0.302, y: 0.26, layer: 'single' as MapLayer }),
      Object.freeze({ label: 'B', x: 0.8, y: 0.4, layer: 'single' as MapLayer }),
    ]),
  }),
  de_vertigo: Object.freeze({
    calibrationSha256: '1026a148bb52764a1aef602014d1f91d6b678c9baf188ab240fd10e003c85269',
    clean: VERTIGO_PLACEMENT,
    broadcast: VERTIGO_PLACEMENT,
  }),
  de_nuke: Object.freeze({
    calibrationSha256: '114a54837f1aa2fd5d2b6f12d6f8776bb6cde7efab6c3ad4527ed9970d4db8bf',
    clean: Object.freeze({
      default: NUKE_DEFAULT_PLACEMENT,
      lower: NUKE_LOWER_PLACEMENT,
    }),
    broadcast: Object.freeze({
      default: NUKE_BROADCAST_DEFAULT_PLACEMENT,
      lower: NUKE_BROADCAST_LOWER_PLACEMENT,
    }),
    siteBadges: Object.freeze([
      Object.freeze({ label: 'A', x: 0.58, y: 0.48, layer: 'default' as MapLayer }),
      Object.freeze({ label: 'B', x: 0.58, y: 0.58, layer: 'lower' as MapLayer }),
    ]),
  }),
});

function fitPlacement(placement: RadarCanvasPlacement | null): RadarCanvasPlacement | null {
  if (placement === null) return null;
  const { viewport, rect } = placement;
  const scale = Math.min(rect.width / viewport.width, rect.height / viewport.height);
  const width = viewport.width * scale;
  const height = viewport.height * scale;
  return {
    viewport,
    rect: {
      x: rect.x + (rect.width - width) / 2,
      y: rect.y + (rect.height - height) / 2,
      width,
      height,
    },
  };
}

function isPlacementObject(value: unknown): value is RadarCanvasPlacement {
  return typeof value === 'object' && value !== null && 'viewport' in value && 'rect' in value;
}

function selectLayerPlacement(
  entry: RadarCanvasPlacement | Readonly<Partial<Record<MapLayer, RadarCanvasPlacement | null>>>,
  layer: MapLayer | string,
): RadarCanvasPlacement | null {
  if (isPlacementObject(entry)) return fitPlacement(entry);
  if (layer === 'single') {
    return fitPlacement(entry.single ?? null);
  }
  const layerKey = (layer === 'default' || layer === 'lower' ? layer : 'default') as MapLayer;
  const layerEntry = entry[layerKey] !== undefined ? entry[layerKey] : entry.default;
  return fitPlacement(layerEntry ?? null);
}

/**
 * Resolve canvas placement for a map and floor under a layout preset or custom
 * placement overrides. Preserves world-space aspect ratio without stretching.
 * Special crop layouts activate only when calibrationSha256 matches the known
 * layout entry; unknown/historical calibrations use canonical full-map framing.
 */
export function resolveRadarCanvasPlacement(
  mapId: string,
  layer: MapLayer | string,
  layout: RadarLayoutPreset = 'clean',
  customPlacements?: RadarCustomPlacements,
  calibrationSha256?: string | null,
): RadarCanvasPlacement | null {
  if (customPlacements && mapId in customPlacements) {
    const entry = customPlacements[mapId];
    if (entry === null || entry === undefined) return null;
    return selectLayerPlacement(entry, layer);
  }

  if (layout === 'canonical') return null;
  const known = KNOWN_MAP_LAYOUTS[mapId];
  if (!known || !calibrationSha256 || known.calibrationSha256 !== calibrationSha256) {
    return null;
  }
  const presetEntry = layout === 'broadcast' ? known.broadcast : known.clean;
  return presetEntry ? selectLayerPlacement(presetEntry, layer) : null;
}

/**
 * Resolve site badge coordinates for a known map & matching calibrationSha256.
 */
export function resolveRadarSiteBadges(
  mapId: string,
  calibrationSha256?: string | null,
): readonly RadarSiteBadge[] {
  const known = KNOWN_MAP_LAYOUTS[mapId];
  if (!known || !calibrationSha256 || known.calibrationSha256 !== calibrationSha256) {
    return [];
  }
  return known.siteBadges ?? [];
}

export function radarCanvasArtworkRect(viewport: RadarCanvasViewport | null): RadarCanvasRect {
  if (viewport === null) {
    return {
      x: RADAR_CANVAS_GEOMETRY.inset,
      y: RADAR_CANVAS_GEOMETRY.inset,
      width: RADAR_CANVAS_GEOMETRY.artworkSize,
      height: RADAR_CANVAS_GEOMETRY.artworkSize,
    };
  }
  const aspect = viewport.width / viewport.height;
  const width =
    aspect >= 1 ? RADAR_CANVAS_GEOMETRY.artworkSize : RADAR_CANVAS_GEOMETRY.artworkSize * aspect;
  const height =
    aspect >= 1 ? RADAR_CANVAS_GEOMETRY.artworkSize / aspect : RADAR_CANVAS_GEOMETRY.artworkSize;
  return {
    x: (RADAR_CANVAS_GEOMETRY.logicalSize - width) / 2,
    y: (RADAR_CANVAS_GEOMETRY.logicalSize - height) / 2,
    width,
    height,
  };
}

export function radarPointInsideViewport(
  point: NormalizedRadarPoint,
  viewport: RadarCanvasViewport,
): boolean {
  return (
    point.x >= viewport.x &&
    point.x <= viewport.x + viewport.width &&
    point.y >= viewport.y &&
    point.y <= viewport.y + viewport.height
  );
}

/** Map pixels and projected entities share the same normalized overview space. */
export function radarCanvasPoint(
  point: NormalizedRadarPoint,
  viewport: RadarCanvasViewport | null = null,
  rectOverride: RadarCanvasRect | null = null,
): Point2D {
  if (viewport === null) {
    return {
      x: RADAR_CANVAS_GEOMETRY.inset + point.x * RADAR_CANVAS_GEOMETRY.artworkSize,
      y: RADAR_CANVAS_GEOMETRY.inset + point.y * RADAR_CANVAS_GEOMETRY.artworkSize,
    };
  }
  const rect = rectOverride ?? radarCanvasArtworkRect(viewport);
  return {
    x: rect.x + ((point.x - viewport.x) / viewport.width) * rect.width,
    y: rect.y + ((point.y - viewport.y) / viewport.height) * rect.height,
  };
}

/** Radius projections are normalized to the same display transform as points. */
export function radarCanvasRadius(
  normalizedRadius: number,
  viewport: RadarCanvasViewport | null = null,
  rectOverride: RadarCanvasRect | null = null,
): number {
  if (viewport === null) return normalizedRadius * RADAR_CANVAS_GEOMETRY.artworkSize;
  const rect = rectOverride ?? radarCanvasArtworkRect(viewport);
  return normalizedRadius * (rect.width / viewport.width);
}

/** Project a world-space point directly to logical radar canvas coordinates. */
export function worldToCanvasPoint(
  worldPos: Point2D,
  calibration: Pick<MapCalibration, 'posX' | 'posY' | 'scale' | 'referenceSize'>,
  placement: RadarCanvasPlacement | null = null,
): Point2D {
  const normalized = worldToNormalized(worldPos, calibration);
  return radarCanvasPoint(normalized, placement?.viewport ?? null, placement?.rect ?? null);
}

/**
 * Inverse projection from DOM client coordinates (e.g., pointer click on a
 * radar canvas) back to normalized [0, 1] overview coordinates.
 */
export function clientPointToNormalized(
  clientPoint: Point2D,
  canvasRect: RadarClientRect,
  placement: RadarCanvasPlacement | null = null,
  zoom: RadarZoomState = { x: 0.5, y: 0.5, scale: 1 },
): NormalizedRadarPoint | null {
  if (
    !Number.isFinite(clientPoint.x) ||
    !Number.isFinite(clientPoint.y) ||
    !Number.isFinite(canvasRect.left) ||
    !Number.isFinite(canvasRect.top) ||
    !Number.isFinite(canvasRect.width) ||
    !Number.isFinite(canvasRect.height) ||
    canvasRect.width <= 0 ||
    canvasRect.height <= 0 ||
    !Number.isFinite(zoom.x) ||
    !Number.isFinite(zoom.y) ||
    !Number.isFinite(zoom.scale) ||
    zoom.scale <= 0
  ) {
    return null;
  }

  const logicalSize = RADAR_CANVAS_GEOMETRY.logicalSize;
  const zoomedX = ((clientPoint.x - canvasRect.left) / canvasRect.width) * logicalSize;
  const zoomedY = ((clientPoint.y - canvasRect.top) / canvasRect.height) * logicalSize;

  const logicalX = (zoomedX - logicalSize * 0.5) / zoom.scale + zoom.x * logicalSize;
  const logicalY = (zoomedY - logicalSize * 0.5) / zoom.scale + zoom.y * logicalSize;

  if (placement === null) {
    return {
      x: (logicalX - RADAR_CANVAS_GEOMETRY.inset) / RADAR_CANVAS_GEOMETRY.artworkSize,
      y: (logicalY - RADAR_CANVAS_GEOMETRY.inset) / RADAR_CANVAS_GEOMETRY.artworkSize,
    };
  }

  const { viewport, rect } = placement;
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: viewport.x + ((logicalX - rect.x) / rect.width) * viewport.width,
    y: viewport.y + ((logicalY - rect.y) / rect.height) * viewport.height,
  };
}
