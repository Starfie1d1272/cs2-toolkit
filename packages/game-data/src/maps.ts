import type { GameDataSnapshot, MapDefinition, MapLayer, Point2D } from './types.js';

export function resolveMapId(snapshot: GameDataSnapshot, name: string): string | null {
  const normalized = name.trim().toLowerCase();
  if (!normalized) return null;

  const maps = snapshot.maps.maps;
  if (maps[normalized]) {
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
  if (!mapId) return null;
  return snapshot.maps.maps[mapId] ?? null;
}

export function getMapPools(snapshot: GameDataSnapshot) {
  return snapshot.maps.pools;
}

/**
 * Projects CS2 world coordinates (pos.x, pos.y) to unclamped normalized [0, 1] coordinates.
 */
export function worldToNormalized(pos: Point2D, map: MapDefinition): Point2D {
  const { posX, posY, scale, referenceSize } = map.calibration;
  return {
    x: (pos.x - posX) / scale / referenceSize,
    y: (posY - pos.y) / scale / referenceSize,
  };
}

/**
 * Converts normalized coordinates to reference pixel coordinates (e.g. 0..1024).
 */
export function normalizedToReferencePixel(pt: Point2D, map: MapDefinition): Point2D {
  const { referenceSize } = map.calibration;
  return {
    x: pt.x * referenceSize,
    y: pt.y * referenceSize,
  };
}

/**
 * Classifies a world Z coordinate into 'default', 'lower', 'single', or 'unknown'.
 */
export function classifyMapLayer(z: number | null | undefined, map: MapDefinition): MapLayer {
  if (z === null || z === undefined || !Number.isFinite(z)) {
    return 'unknown';
  }
  const { splitZ } = map.calibration;
  if (splitZ === null) {
    return 'single';
  }
  return z < splitZ ? 'lower' : 'default';
}

/**
 * Checks whether two map definitions share identical radar compatibility (calibration + radar asset hashes).
 */
export function isMapRadarCompatible(mapA: MapDefinition, mapB: MapDefinition): boolean {
  return mapA.compatibilitySha256 === mapB.compatibilitySha256;
}
