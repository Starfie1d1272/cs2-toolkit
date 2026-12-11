import type {
  DisplayLocale,
  GameDataSnapshot,
  MapCalibration,
  MapDefinition,
  MapLayer,
  MapPools,
  Point2D,
} from './types.js';
import { MAP_DISPLAY_NAMES_ZH_CN } from './generated-catalog.js';

export function resolveMapId(snapshot: GameDataSnapshot, name: string): string | null {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return null;

  const maps = snapshot.maps.maps;
  if (Object.hasOwn(maps, normalized)) {
    return normalized;
  }

  for (const map of Object.values(maps)) {
    if (map.id.toLowerCase() === normalized) return map.id;
    if (map.name.toLowerCase() === normalized) return map.id;
    for (const alias of map.aliases) {
      if (alias.toLowerCase() === normalized) return map.id;
    }
  }

  return null;
}

export function getMap(snapshot: GameDataSnapshot, idOrName: string): MapDefinition | null {
  const mapId = resolveMapId(snapshot, idOrName);
  if (!mapId || !Object.hasOwn(snapshot.maps.maps, mapId)) return null;
  return snapshot.maps.maps[mapId]!;
}

/**
 * Resolve a map ID, name, or alias to its canonical display name in the
 * requested locale (`'en'` reuses `map.name` from the snapshot; `'zh-CN'`
 * uses official Valve Simplified Chinese map names).
 *
 * Returns `null` if the map is not in the snapshot or has no maintained name
 * for the requested locale.
 */
export function getMapDisplayName(
  snapshot: GameDataSnapshot,
  idOrName: string,
  locale: DisplayLocale = 'en',
): string | null {
  const map = getMap(snapshot, idOrName);
  if (!map) return null;
  if (locale === 'en') return map.name;
  if (locale === 'zh-CN') {
    return Object.hasOwn(MAP_DISPLAY_NAMES_ZH_CN, map.id) ? MAP_DISPLAY_NAMES_ZH_CN[map.id]! : null;
  }
  return null;
}

export function getMapPools(snapshot: GameDataSnapshot): MapPools {
  return snapshot.maps.pools;
}

/**
 * Projects CS2 world coordinates (pos.x, pos.y) to unclamped normalized [0, 1] coordinates.
 * Accepts either a full `map.calibration` or the minimal calibration fields.
 */
export function worldToNormalized(
  pos: Point2D,
  calibration: Pick<MapCalibration, 'posX' | 'posY' | 'scale' | 'referenceSize'>,
): Point2D {
  const { posX, posY, scale, referenceSize } = calibration;
  return {
    x: (pos.x - posX) / scale / referenceSize,
    y: (posY - pos.y) / scale / referenceSize,
  };
}

/**
 * Converts normalized coordinates to reference pixel coordinates (e.g. 0..1024).
 * Accepts either a full `map.calibration` or `{ referenceSize }`.
 */
export function normalizedToReferencePixel(
  pt: Point2D,
  calibration: Pick<MapCalibration, 'referenceSize'>,
): Point2D {
  const { referenceSize } = calibration;
  return {
    x: pt.x * referenceSize,
    y: pt.y * referenceSize,
  };
}

/**
 * Classifies a world Z coordinate into 'default', 'lower', 'single', or 'unknown'.
 * Accepts either a full `map.calibration` or `{ splitZ }`.
 */
export function classifyMapLayer(
  z: number | null | undefined,
  calibration: Pick<MapCalibration, 'splitZ'>,
): MapLayer {
  if (z === null || z === undefined || !Number.isFinite(z)) {
    return 'unknown';
  }
  const { splitZ } = calibration;
  if (splitZ === null) {
    return 'single';
  }
  return z < splitZ ? 'lower' : 'default';
}

function hasRequiredRadarAssets(map: MapDefinition): boolean {
  if (!map.radarAssets || !map.radarAssets.default) {
    return false;
  }
  if (map.calibration.splitZ !== null && !map.radarAssets.lower) {
    return false;
  }
  return true;
}

/**
 * Checks whether two map definitions have complete required radar assets and
 * share identical non-null `compatibilitySha256` hashes.
 *
 * Hash semantics:
 * - `radarAssets.<layer>.vtexSha256`: **源纹理来源一致** — SHA-256 of the compiled Valve `.vtex_c` source texture.
 * - `radarAssets.<layer>.pngSha256`: **编码后 PNG 文件字节一致** — SHA-256 of the encoded PNG file bytes (sensitive to encoder/compression settings).
 * - `compatibilitySha256`: combines `calibrationSha256` and `radarAssets` metadata (dimensions, `pngSha256`, and `vtexSha256`).
 *   If a caller only needs to verify that two radar assets come from the same Valve source texture across differently encoded PNGs, compare `vtexSha256` directly.
 */
export function isMapRadarCompatible(mapA: MapDefinition, mapB: MapDefinition): boolean {
  if (!hasRequiredRadarAssets(mapA) || !hasRequiredRadarAssets(mapB)) {
    return false;
  }
  if (mapA.compatibilitySha256 === null || mapB.compatibilitySha256 === null) {
    return false;
  }
  return mapA.compatibilitySha256 === mapB.compatibilitySha256;
}
