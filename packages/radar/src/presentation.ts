import type { MapLayer } from '@cs2-toolkit/game-data';
import type { RadarAssetFloor } from './assets.js';
import type {
  RadarBomb,
  RadarMapInfo,
  RadarPlayer,
  RadarPoint,
  RadarSide,
  RadarTrailPoint,
  RadarUtility,
  RadarUtilityPhase,
} from './types.js';

// Freezes the broadcast smoke presentation at 20 s. This is not a server cvar
// or a claim about the exact volumetric visibility/collision field.
export const SMOKE_PRESENTATION_DURATION_SECONDS = 20;

export const RADAR_PRESENTATION = Object.freeze({
  correctionSmoothingMs: 80,
  maxExtrapolationMs: 100,
  utilityVelocityEpsilon: 0.01,
  teleportBaseWorld: 160,
  teleportSpeedWorldPerSecond: 1100,
  sampleGapMs: 500,
  trailPoints: 64,
  projectileExitMs: 180,
  smokeEnterMs: 160,
  smokeExitMs: 200,
  infernoEnterMs: 120,
  infernoExitMs: 160,
  exitMs: 180,
  damageMs: 220,
  shootingMs: 110,
  maxPlayers: 64,
  maxGrenades: 128,
  maxFlames: 512,
  zoomPadding: 0.12,
  maxZoom: 2.5,
});

export type RadarMapResolver = (
  mapId: string,
  calibrationRevision?: string | null,
) => RadarMapInfo | null;

/**
 * Fixed-cost simplification: preserve endpoints and remove the least geometric
 * information first. Distance to the segment (not its infinite line) retains
 * reversals as well as corners. No synthetic points or future positions.
 */
export function compressTrail(
  trail: RadarTrailPoint[],
  maxPoints = RADAR_PRESENTATION.trailPoints,
): void {
  while (trail.length > maxPoints) {
    let remove = 1;
    let smallestError = Number.POSITIVE_INFINITY;
    for (let index = 1; index < trail.length - 1; index++) {
      const a = trail[index - 1]!;
      const b = trail[index]!;
      const c = trail[index + 1]!;
      const dx = c.x - a.x;
      const dy = c.y - a.y;
      const length = dx * dx + dy * dy;
      const t =
        length === 0 ? 0 : Math.max(0, Math.min(1, ((b.x - a.x) * dx + (b.y - a.y) * dy) / length));
      const error = (b.x - a.x - t * dx) ** 2 + (b.y - a.y - t * dy) ** 2;
      if (error < smallestError) {
        smallestError = error;
        remove = index;
      }
    }
    trail.splice(remove, 1);
  }
}

export function shortestAngle(from: number, to: number): number {
  return ((((to - from + 540) % 360) + 360) % 360) - 180;
}

export function defaultEffectDurationSeconds(kind: string | null): number | null {
  switch (kind) {
    case 'smoke':
    case 'smokegrenade':
      return SMOKE_PRESENTATION_DURATION_SECONDS;
    case 'molotov':
      return 7;
    case 'incgrenade':
    case 'incendiary':
      return 5.5;
    case 'inferno':
      return 7;
    case 'decoy':
      return 15;
    default:
      return null;
  }
}

export function resolveEffectDurationSeconds(
  grenade: Pick<RadarUtility, 'kind' | 'effectDurationSeconds'>,
): number | null {
  if (
    grenade.effectDurationSeconds != null &&
    Number.isFinite(grenade.effectDurationSeconds) &&
    grenade.effectDurationSeconds > 0
  ) {
    return grenade.effectDurationSeconds;
  }
  return defaultEffectDurationSeconds(grenade.kind);
}

export function resolvePlayerFlash(
  player: Pick<RadarPlayer, 'flashAmount' | 'flashRemainingSeconds' | 'flashed'>,
  elapsedExtraSec = 0,
): { readonly flashed: boolean; readonly flashRatio: number } {
  if (player.flashAmount != null) {
    const flashRatio = Math.min(1, Math.max(0, player.flashAmount / 255));
    return { flashed: flashRatio > 0, flashRatio };
  }
  if (player.flashRemainingSeconds != null) {
    const flashed = player.flashRemainingSeconds - elapsedExtraSec > 0;
    return { flashed, flashRatio: flashed ? 0.78 : 0 };
  }
  const flashed = player.flashed === true;
  return { flashed, flashRatio: flashed ? 0.78 : 0 };
}

export function layerOpacity(point: RadarPoint, primary: MapLayer): number {
  if (point.layer === 'unknown' || primary === 'unknown') return 0.76;
  return point.layer === primary ? 0.88 : 0.62;
}

export function radarPlayerMarkerKind(
  lifeState: RadarPlayer['lifeState'],
): 'alive' | 'dead' | null {
  if (lifeState === 'alive') return 'alive';
  if (lifeState === 'dead') return 'dead';
  return null;
}

export function radarPlayerMarkerVisualRole(
  sourcePlayerId: string,
  bomb: Pick<NonNullable<RadarBomb>, 'state' | 'sourcePlayerId'> | null,
): 'side' | 'bomb-carrier' {
  return bomb?.sourcePlayerId === sourcePlayerId &&
    (bomb.state === 'carried' || bomb.state === 'planting')
    ? 'bomb-carrier'
    : 'side';
}

export function grenadeIconItemId(kind: string | null, side: RadarSide = 'unknown'): string | null {
  if (kind === 'firebomb') {
    return side === 'CT' ? 'weapon_incgrenade' : side === 'T' ? 'weapon_molotov' : null;
  }
  switch (kind) {
    case 'smoke':
    case 'smokegrenade':
      return 'weapon_smokegrenade';
    case 'flashbang':
      return 'weapon_flashbang';
    case 'frag':
    case 'hegrenade':
      return 'weapon_hegrenade';
    case 'decoy':
      return 'weapon_decoy';
    case 'molotov':
      return 'weapon_molotov';
    case 'incgrenade':
    case 'incendiary':
      return 'weapon_incgrenade';
    default:
      return null;
  }
}

/**
 * Resolve a utility's lifecycle phase. For 'inferno' without explicit phase,
 * empty flames implies 'terminal' (never treat unknown/ended live fire as active);
 * approximate inferno rendering applies only when the host confirms phase === 'effect'.
 */
export function radarUtilityPhase(
  g: Pick<
    RadarUtility,
    | 'kind'
    | 'moving'
    | 'position'
    | 'effectTimeSeconds'
    | 'effectDurationSeconds'
    | 'flames'
    | 'phase'
  >,
): RadarUtilityPhase {
  if (g.phase !== undefined) return g.phase;
  const moving = g.moving === undefined ? g.position !== null : g.moving === true;
  switch (g.kind) {
    case 'smoke': {
      const duration = resolveEffectDurationSeconds(g) ?? SMOKE_PRESENTATION_DURATION_SECONDS;
      if (g.effectTimeSeconds !== null && g.effectTimeSeconds >= duration) {
        return 'terminal';
      }
      if (g.effectTimeSeconds !== null && g.effectTimeSeconds > 0) return 'effect';
      return 'projectile';
    }
    case 'firebomb':
    case 'molotov':
    case 'incgrenade':
    case 'incendiary':
      return moving ? 'projectile' : 'terminal';
    case 'inferno':
      return g.flames.length > 0 ? 'effect' : 'terminal';
    default:
      return moving ? 'projectile' : 'terminal';
  }
}

export function isPointsContinuous(
  prev: RadarPoint,
  next: RadarPoint,
  dtMs: number,
  unitRadius: number,
): boolean {
  if (prev.layer !== next.layer) return false;
  const maxWorldDist =
    RADAR_PRESENTATION.teleportBaseWorld +
    (RADAR_PRESENTATION.teleportSpeedWorldPerSecond * Math.max(0, dtMs)) / 1000;
  // Horizontal coordinates are normalized [0, 1]; z is calibrated in world units.
  const planarDist = Math.hypot(next.x - prev.x, next.y - prev.y);
  if (planarDist > unitRadius * maxWorldDist) return false;
  if (prev.z !== undefined && next.z !== undefined) {
    const zDist = Math.abs(next.z - prev.z);
    if (zDist > maxWorldDist) return false;
  }
  return true;
}

export interface ResolvedMapCalibrationInfo {
  readonly mapId: string;
  readonly requiredFloors: readonly RadarAssetFloor[];
  readonly layers: readonly MapLayer[];
  readonly unitRadius: number;
  readonly calibrationSha256: string;
}

export function resolveExplicitMapInfo(
  mapId: string,
  explicitInfo?: RadarMapInfo | null,
  calibrationRevision?: string | null,
  resolver?: RadarMapResolver,
): ResolvedMapCalibrationInfo | null {
  const info = explicitInfo ?? resolver?.(mapId, calibrationRevision) ?? null;
  if (!info || info.mapId !== mapId) return null;
  if (
    !Number.isFinite(info.calibration.scale) ||
    !Number.isFinite(info.calibration.referenceSize) ||
    info.calibration.scale <= 0 ||
    info.calibration.referenceSize <= 0 ||
    !info.calibrationSha256 ||
    info.requiredFloors.length === 0
  ) {
    return null;
  }
  return {
    mapId: info.mapId,
    requiredFloors: info.requiredFloors,
    layers: info.layers,
    unitRadius: 1 / (info.calibration.scale * info.calibration.referenceSize),
    calibrationSha256: info.calibrationSha256,
  };
}
