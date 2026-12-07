import type { MapLayer } from '@cs2-toolkit/game-data';
import type { RadarAssetFloor } from './assets.js';
import type {
  RadarBomb,
  RadarDiagnostic,
  RadarMapInfo,
  RadarPlayer,
  RadarPoint,
  RadarRenderBomb,
  RadarRenderExit,
  RadarRenderGrenade,
  RadarRenderPlayer,
  RadarRenderState,
  RadarSide,
  RadarTrailPoint,
  RadarUtility,
  RadarUtilityPhase,
  RadarViewFrame,
} from './types.js';

// Freezes the broadcast smoke presentation at 20 s. This is not a server cvar
// or a claim about the exact volumetric visibility/collision field.
export const SMOKE_PRESENTATION_DURATION_SECONDS = 20;
export const SMOKE_LIFETIME_JITTER_SECONDS = 1 / 64;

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

export interface RealtimePresenterEventAuthority {
  readonly shot?: 'state-diff' | 'events';
  readonly damage?: 'state-diff' | 'events';
  readonly grenadeDetonate?: 'state-diff' | 'events';
}

export type RadarMapResolver = (
  mapId: string,
  calibrationRevision?: string | null,
) => RadarMapInfo | null;

export interface RealtimePresenterOptions {
  readonly eventAuthority?: RealtimePresenterEventAuthority;
  readonly resolveMap?: RadarMapResolver;
}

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

export interface Motion {
  x: number;
  y: number;
  angle: number;
  previousTarget: { readonly x: number; readonly y: number };
  target: RadarPoint;
  targetAngle: number;
  world: RadarPoint;
  previousSampleAt: number;
  sampledAt: number;
  velocity: { readonly x: number; readonly y: number };
  interpolationDurationMs: number;
}

export interface PlayerMarker extends Motion {
  source: RadarPlayer;
  damageUntil: number;
  shootingUntil: number;
  deathPosition: { readonly x: number; readonly y: number } | null;
}

export interface GrenadeMarker extends Motion {
  source: RadarUtility;
  side: RadarSide;
  trail: RadarTrailPoint[];
  phase: RadarUtilityPhase;
  phaseStartedAt: number;
  iconItemId: string | null;
  positionAvailable: boolean;
}

export interface GrenadeExit {
  marker: GrenadeMarker;
  startedAt: number;
  until: number;
  durationMs: number;
  includeProjectileIcon: boolean;
  showDetonation: boolean;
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

export function smokeRemaining(
  effectTimeSeconds: number | null,
  durationSeconds = SMOKE_PRESENTATION_DURATION_SECONDS,
): number | null {
  return effectTimeSeconds === null
    ? null
    : Math.max(0, Math.min(durationSeconds, durationSeconds - effectTimeSeconds));
}

export function radarBoundary(snapshot: RadarViewFrame, calibrationSha256?: string | null): string {
  return JSON.stringify([
    snapshot.boundary,
    snapshot.mapId,
    calibrationSha256 ??
      snapshot.mapInfo?.calibrationSha256 ??
      snapshot.calibrationRevision ??
      null,
  ]);
}

export function onLayer(point: RadarPoint, layer: MapLayer): boolean {
  if (point.outOfBounds) return false;
  if (layer === 'unknown') return false;
  return point.layer === layer || point.layer === 'single';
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

export function isActiveSmoke(g: Parameters<typeof radarUtilityPhase>[0]): boolean {
  return g.kind === 'smoke' && radarUtilityPhase(g) === 'effect';
}

function transitionSmokePhase(
  previousPhase: RadarUtilityPhase,
  source: RadarUtility,
): RadarUtilityPhase {
  if (source.phase !== undefined) return source.phase;
  if (previousPhase === 'terminal') return 'terminal';
  const duration = resolveEffectDurationSeconds(source) ?? SMOKE_PRESENTATION_DURATION_SECONDS;
  if (source.effectTimeSeconds !== null && source.effectTimeSeconds >= duration) {
    return 'terminal';
  }
  if (previousPhase === 'effect') return 'effect';
  if (source.effectTimeSeconds !== null && source.effectTimeSeconds > 0) return 'effect';
  return 'projectile';
}

function lifetimeRestarted(previous: RadarUtility, source: RadarUtility): boolean {
  return (
    previous.lifetimeSeconds !== null &&
    source.lifetimeSeconds !== null &&
    previous.lifetimeSeconds - source.lifetimeSeconds >
      (source.kind === 'smoke' ? SMOKE_LIFETIME_JITTER_SECONDS : 0)
  );
}

function sameSmokeLifecycle(
  old: GrenadeMarker | undefined,
  source: RadarUtility,
): old is GrenadeMarker {
  return (
    source.kind === 'smoke' &&
    old?.source.kind === 'smoke' &&
    old.source.sourceEntityId === source.sourceEntityId &&
    !lifetimeRestarted(old.source, source)
  );
}

function exitDuration(marker: GrenadeMarker): number {
  if (marker.phase === 'projectile') return RADAR_PRESENTATION.projectileExitMs;
  if (marker.phase !== 'effect') return 0;
  return marker.source.kind === 'smoke'
    ? RADAR_PRESENTATION.smokeExitMs
    : RADAR_PRESENTATION.infernoExitMs;
}

function presentationPosition(grenade: RadarUtility): RadarPoint | null {
  if (grenade.position !== null) return grenade.position;
  if (grenade.kind !== 'inferno' || grenade.flames.length === 0) return null;
  let x = 0;
  let y = 0;
  let z = 0;
  for (const flame of grenade.flames) {
    x += flame.position.x;
    y += flame.position.y;
    z += flame.position.z ?? 0;
  }
  return {
    x: x / grenade.flames.length,
    y: y / grenade.flames.length,
    z: z / grenade.flames.length,
    layer: grenade.flames[0]!.position.layer,
  };
}

function direction(player: RadarPlayer): number {
  const d = player.lifeState === 'alive' ? player.facing : null;
  return d ? (Math.atan2(d.y, d.x) * 180) / Math.PI : 0;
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

function discontinuous(
  previous: Motion,
  world: RadarPoint,
  point: RadarPoint,
  now: number,
  unitRadius: number,
  sampleGapMs: number,
): boolean {
  const dt = now - previous.sampledAt;
  if (dt < 0 || dt > sampleGapMs) return true;
  if (previous.target.layer !== point.layer) return true;
  return !isPointsContinuous(previous.world, world, dt, unitRadius);
}

function motion(world: RadarPoint, point: RadarPoint, angle: number, now: number): Motion {
  return {
    x: point.x,
    y: point.y,
    angle,
    previousTarget: { x: point.x, y: point.y },
    target: point,
    targetAngle: angle,
    world,
    previousSampleAt: now,
    sampledAt: now,
    velocity: { x: 0, y: 0 },
    interpolationDurationMs: 0,
  };
}

function retarget(
  previous: Motion,
  world: RadarPoint,
  point: RadarPoint,
  angle: number,
  now: number,
): Motion {
  const sampleIntervalMs = Math.max(0, now - previous.sampledAt);
  return {
    ...previous,
    previousTarget: { x: previous.x, y: previous.y },
    target: point,
    targetAngle: angle,
    world,
    previousSampleAt: previous.sampledAt,
    sampledAt: now,
    velocity:
      sampleIntervalMs > 0
        ? {
            x: (point.x - previous.target.x) / sampleIntervalMs,
            y: (point.y - previous.target.y) / sampleIntervalMs,
          }
        : { x: 0, y: 0 },
    interpolationDurationMs: Math.max(RADAR_PRESENTATION.correctionSmoothingMs, sampleIntervalMs),
  };
}

function isShooting(before: RadarPlayer, after: RadarPlayer): boolean {
  const a = before.activeWeapon;
  const b = after.activeWeapon;
  if (
    !a ||
    !b ||
    a.name === null ||
    a.name !== b.name ||
    a.state !== 'active' ||
    b.state !== 'active' ||
    a.ammoClip === null ||
    b.ammoClip === null ||
    b.ammoClip < 0 ||
    b.ammoClip >= a.ammoClip
  ) {
    return false;
  }
  return a.firearm && b.firearm;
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

/**
 * Stateful real-time radar presenter. Accumulates bounded motion/trail/effect
 * history from live RadarViewFrame updates and emits RadarRenderState snapshots.
 * Never falls back to a default/latest game-data snapshot on unknown maps.
 */
export class RealtimePresenter {
  snapshot: RadarViewFrame | null = null;
  mapInfo: ResolvedMapCalibrationInfo | null = null;
  layer: MapLayer = 'unknown';
  unsupportedMap: string | null = null;
  diagnostic: RadarDiagnostic | null = null;
  private readonly players = new Map<string, PlayerMarker>();
  private readonly grenades = new Map<string, GrenadeMarker>();
  private readonly exits = new Map<string, GrenadeExit>();
  zoom = { x: 0.5, y: 0.5, scale: 1 };
  private zoomTarget = { x: 0.5, y: 0.5, scale: 1 };
  private boundary: string | null = null;
  private lastFrame: number | null = null;
  private acceptedAt: number | null = null;
  private bombTerminalAt: number | null = null;
  private readonly options: RealtimePresenterOptions;

  constructor(options: RealtimePresenterOptions = {}) {
    this.options = options;
  }

  private beginExit(
    id: string,
    marker: GrenadeMarker,
    now: number,
    includeProjectileIcon = true,
    showDetonation = marker.source.moving !== undefined,
  ): void {
    const durationMs = exitDuration(marker);
    if (durationMs <= 0) return;
    this.exits.set(id, {
      marker,
      startedAt: now,
      until: now + durationMs,
      durationMs,
      includeProjectileIcon,
      showDetonation,
    });
  }

  reset(diagnostic: RadarDiagnostic | null = null): void {
    this.snapshot = null;
    this.mapInfo = null;
    this.layer = 'unknown';
    this.players.clear();
    this.grenades.clear();
    this.exits.clear();
    this.zoom = { x: 0.5, y: 0.5, scale: 1 };
    this.zoomTarget = { x: 0.5, y: 0.5, scale: 1 };
    this.boundary = null;
    this.lastFrame = null;
    this.acceptedAt = null;
    this.bombTerminalAt = null;
    this.diagnostic = diagnostic;
  }

  accept(snapshot: RadarViewFrame | null, now: number, reconnect = false): void {
    if (!snapshot) {
      this.unsupportedMap = null;
      this.reset(null);
      return;
    }

    const mapInfo = resolveExplicitMapInfo(
      snapshot.mapId,
      snapshot.mapInfo,
      snapshot.calibrationRevision,
      this.options.resolveMap,
    );
    if (
      !mapInfo ||
      (snapshot.layers.length > 0 &&
        (mapInfo.layers.length !== snapshot.layers.length ||
          !mapInfo.layers.every((layer) => snapshot.layers.includes(layer))))
    ) {
      this.unsupportedMap = snapshot.mapId;
      this.reset({
        code: 'unsupported-map',
        message: `Unsupported or unresolved map "${snapshot.mapId}"`,
        mapId: snapshot.mapId,
      });
      return;
    }

    this.unsupportedMap = null;
    this.diagnostic = null;
    const boundary = radarBoundary(snapshot, mapInfo.calibrationSha256);
    const layer = snapshot.activeLayer ?? 'unknown';
    const sameBoundary = this.boundary === boundary;
    if (
      !reconnect &&
      sameBoundary &&
      this.snapshot &&
      snapshot.sequence <= this.snapshot.sequence
    ) {
      return;
    }

    const runtimeOnlyPublication =
      !reconnect &&
      sameBoundary &&
      snapshot.sampleSequence != null &&
      this.snapshot?.sampleSequence === snapshot.sampleSequence;
    if (runtimeOnlyPublication) {
      this.snapshot = snapshot;
      return;
    }

    const previousSequence = this.snapshot?.sampleSequence;
    const nextSequence = snapshot.sampleSequence;
    const skippedSample =
      previousSequence !== undefined &&
      previousSequence !== null &&
      nextSequence !== undefined &&
      nextSequence !== null &&
      nextSequence !== previousSequence + 1;
    const sampleGapMs = snapshot.sampleGapMs ?? RADAR_PRESENTATION.sampleGapMs;
    const sampleGap = this.acceptedAt !== null && now - this.acceptedAt > sampleGapMs;
    const hardBoundaryReset = reconnect || !sameBoundary;
    const samplingDiscontinuity = skippedSample || sampleGap;
    const restoringPresentationHistory = hardBoundaryReset || samplingDiscontinuity;
    const preservedSmokeEffects =
      samplingDiscontinuity && !hardBoundaryReset
        ? [...this.grenades.entries()].filter(
            ([, marker]) => marker.source.kind === 'smoke' && marker.phase === 'effect',
          )
        : [];
    const previousBomb = this.snapshot?.payload.bomb?.state;
    const preservedBombTerminalAt =
      samplingDiscontinuity &&
      !hardBoundaryReset &&
      (previousBomb === 'defused' || previousBomb === 'exploded')
        ? this.bombTerminalAt
        : null;

    if (restoringPresentationHistory) {
      this.reset(null);
      for (const [id, marker] of preservedSmokeEffects) this.grenades.set(id, marker);
      this.bombTerminalAt = preservedBombTerminalAt;
    }

    const effectivePreviousBomb = hardBoundaryReset ? undefined : previousBomb;
    this.boundary = boundary;
    this.mapInfo = mapInfo;
    this.layer = layer;
    this.acceptedAt = now;

    const authority = this.options.eventAuthority ?? {};
    const shotAuthority = authority.shot ?? 'state-diff';
    const damageAuthority = authority.damage ?? 'state-diff';
    const detonateAuthority = authority.grenadeDetonate ?? 'state-diff';
    const events = snapshot.payload.events ?? [];

    const explicitShotPlayers = new Set<string>();
    const explicitDamagePlayers = new Set<string>();
    if (shotAuthority === 'events' || damageAuthority === 'events') {
      for (const ev of events) {
        if (ev.boundary !== undefined && ev.boundary !== snapshot.boundary) continue;
        if (ev.type === 'shot' && shotAuthority === 'events') {
          explicitShotPlayers.add(ev.sourcePlayerId);
        } else if (ev.type === 'damage' && damageAuthority === 'events') {
          explicitDamagePlayers.add(ev.sourcePlayerId);
        }
      }
    }

    const currentPlayers = new Set<string>();
    for (const source of snapshot.payload.players.slice(0, RADAR_PRESENTATION.maxPlayers)) {
      const point = source.position;
      const id = source.sourcePlayerId;
      const old = this.players.get(id);
      const projectedPoint = point && !point.outOfBounds ? point : null;

      if (source.lifeState === 'dead') {
        if (!snapshot.payload.retainEffectAnchors && !projectedPoint) continue;
        const deathPosition =
          old?.source.lifeState === 'dead' && old.deathPosition !== null
            ? old.deathPosition
            : projectedPoint
              ? { x: projectedPoint.x, y: projectedPoint.y }
              : old
                ? { x: old.target.x, y: old.target.y }
                : null;
        if (deathPosition === null) continue;
        currentPlayers.add(id);
        if (old?.source.lifeState === 'dead' && old.deathPosition !== null) {
          this.players.set(id, { ...old, source, deathPosition: old.deathPosition });
          continue;
        }
        const world = source.position ?? old?.world;
        const target = projectedPoint ?? old?.target;
        if (world === undefined || target === undefined) continue;
        const baseMotion = old ?? motion(world, target, direction(source), now);
        this.players.set(id, {
          ...baseMotion,
          source,
          x: deathPosition.x,
          y: deathPosition.y,
          previousTarget: { ...deathPosition },
          target,
          targetAngle: baseMotion.angle,
          world,
          previousSampleAt: now,
          sampledAt: now,
          velocity: { x: 0, y: 0 },
          interpolationDurationMs: 0,
          damageUntil: 0,
          shootingUntil: 0,
          deathPosition,
        });
        continue;
      }

      if (!source.position || !projectedPoint) continue;
      currentPlayers.add(id);
      const angle = direction(source);
      const continuous =
        old &&
        !discontinuous(
          old,
          source.position,
          projectedPoint,
          now,
          mapInfo.unitRadius,
          sampleGapMs,
        ) &&
        old.source.lifeState === source.lifeState &&
        old.source.side === source.side &&
        snapshot.payload.playersComplete !== false &&
        this.snapshot?.payload.playersComplete !== false;

      const next: PlayerMarker = {
        ...(continuous
          ? retarget(old, source.position, projectedPoint, angle, now)
          : motion(source.position, projectedPoint, angle, now)),
        source,
        target: projectedPoint,
        targetAngle: angle,
        world: source.position,
        sampledAt: now,
        damageUntil: continuous ? old.damageUntil : 0,
        shootingUntil: continuous ? old.shootingUntil : 0,
        deathPosition: null,
      };

      if (damageAuthority === 'events') {
        if (explicitDamagePlayers.has(id)) next.damageUntil = now + RADAR_PRESENTATION.damageMs;
      } else if (
        continuous &&
        old.source.health != null &&
        source.health != null &&
        source.health < old.source.health
      ) {
        next.damageUntil = now + RADAR_PRESENTATION.damageMs;
      }

      if (shotAuthority === 'events') {
        if (explicitShotPlayers.has(id) && source.lifeState === 'alive') {
          next.shootingUntil = now + RADAR_PRESENTATION.shootingMs;
        }
      } else if (continuous && source.lifeState === 'alive' && isShooting(old.source, source)) {
        next.shootingUntil = now + RADAR_PRESENTATION.shootingMs;
      }

      this.players.set(id, next);
    }
    for (const id of this.players.keys()) {
      if (!currentPlayers.has(id)) this.players.delete(id);
    }

    const infernoEvidenceOwners = new Set(
      snapshot.payload.grenades
        .filter((grenade) => grenade.kind === 'inferno' && grenade.flames.length > 0)
        .map((grenade) => grenade.ownerSourceId)
        .filter((owner): owner is string => owner !== null),
    );
    const currentGrenades = new Set<string>();
    const invalidGrenades = new Set<string>();

    for (const source of snapshot.payload.grenades.slice(0, RADAR_PRESENTATION.maxGrenades)) {
      const id = source.sourceEntityId;
      const old = this.grenades.get(id);
      const smokeLifecycleContinuous = sameSmokeLifecycle(old, source);
      const owner = snapshot.payload.players.find((p) => p.sourcePlayerId === source.ownerSourceId);
      const smokeSide =
        smokeLifecycleContinuous && old.side !== 'unknown'
          ? old.side
          : (owner?.side ?? (smokeLifecycleContinuous ? old.side : 'unknown'));

      if (
        smokeLifecycleContinuous &&
        old.phase === 'effect' &&
        (source.position !== null || snapshot.payload.retainEffectAnchors)
      ) {
        currentGrenades.add(id);
        const phase = transitionSmokePhase(old.phase, source);
        if (phase !== old.phase) this.beginExit(id, old, now);
        const activeExit = this.exits.get(id);
        if (activeExit && activeExit.marker.phase === phase) this.exits.delete(id);
        this.grenades.set(id, {
          ...old,
          source,
          side: smokeSide,
          phase,
          iconItemId: grenadeIconItemId(source.kind, smokeSide),
          trail: [],
          positionAvailable: phase === 'effect' ? old.positionAvailable : false,
        });
        continue;
      }

      const world = presentationPosition(source);
      if (world === null) {
        if (!snapshot.payload.retainEffectAnchors || old?.phase !== 'effect') {
          invalidGrenades.add(id);
          this.exits.delete(id);
        }
        if (snapshot.payload.retainEffectAnchors && sameSmokeLifecycle(old, source)) {
          currentGrenades.add(id);
          const phase = transitionSmokePhase(old.phase, source);
          if (old.phase !== phase && old.phase !== 'projectile') this.beginExit(id, old, now);
          const activeExit = this.exits.get(id);
          if (activeExit && activeExit.marker.phase === phase) this.exits.delete(id);
          this.grenades.set(id, {
            ...old,
            source,
            phase,
            phaseStartedAt: old.phase === phase ? old.phaseStartedAt : now,
            positionAvailable: phase === 'effect' ? old.positionAvailable : false,
            trail: [],
          });
        }
        continue;
      }

      const point = world;
      if (point.outOfBounds) {
        invalidGrenades.add(id);
        continue;
      }
      currentGrenades.add(id);
      const side = smokeSide;

      const motionContinuous =
        old &&
        old.source.kind === source.kind &&
        old.source.ownerSourceId === source.ownerSourceId &&
        old.positionAvailable &&
        !discontinuous(old, world, point, now, mapInfo.unitRadius, sampleGapMs) &&
        !lifetimeRestarted(old.source, source);
      const phase = smokeLifecycleContinuous
        ? transitionSmokePhase(old.phase, source)
        : radarUtilityPhase(source);
      const phaseContinuous =
        old !== undefined &&
        old.source.kind === source.kind &&
        old.phase === phase &&
        (source.kind !== 'smoke' || smokeLifecycleContinuous);

      if (old && old.phase !== phase && detonateAuthority === 'state-diff') {
        const infernoHandoff =
          old.source.kind === 'firebomb' &&
          old.phase === 'projectile' &&
          source.ownerSourceId !== null &&
          infernoEvidenceOwners.has(source.ownerSourceId);
        this.beginExit(id, old, now, !infernoHandoff);
      }
      const activeExit = this.exits.get(id);
      if (activeExit && activeExit.marker.phase === phase) this.exits.delete(id);

      const trail =
        motionContinuous && old.phase === 'projectile' && phase === 'projectile'
          ? old.trail.slice()
          : [];
      const lastTrailPoint = trail.at(-1);
      if (
        phase === 'projectile' &&
        (!lastTrailPoint || point.x !== lastTrailPoint.x || point.y !== lastTrailPoint.y)
      ) {
        trail.push({ x: point.x, y: point.y, atMs: now });
      }
      compressTrail(trail);

      const restoredEffectEnterMs =
        restoringPresentationHistory && phase === 'effect'
          ? source.kind === 'smoke'
            ? RADAR_PRESENTATION.smokeEnterMs
            : source.kind === 'inferno'
              ? RADAR_PRESENTATION.infernoEnterMs
              : 0
          : 0;

      this.grenades.set(id, {
        ...(source.kind === 'smoke' && phase === 'effect'
          ? motion(world, point, 0, now)
          : motionContinuous
            ? retarget(old, world, point, 0, now)
            : motion(world, point, 0, now)),
        source,
        side,
        phase,
        phaseStartedAt:
          restoredEffectEnterMs > 0
            ? now - restoredEffectEnterMs
            : phaseContinuous
              ? old.phaseStartedAt
              : now,
        iconItemId: grenadeIconItemId(source.kind, side),
        trail,
        positionAvailable: true,
        target: point,
        targetAngle: 0,
        world,
        sampledAt: now,
      });
    }

    for (const [id, marker] of this.grenades) {
      if (!currentGrenades.has(id)) {
        const infernoHandoff =
          marker.source.kind === 'firebomb' &&
          marker.phase === 'projectile' &&
          marker.source.ownerSourceId !== null &&
          infernoEvidenceOwners.has(marker.source.ownerSourceId);
        if (!invalidGrenades.has(id) && detonateAuthority === 'state-diff') {
          this.beginExit(id, marker, now, !infernoHandoff);
        } else {
          this.exits.delete(id);
        }
        this.grenades.delete(id);
      }
    }

    if (detonateAuthority === 'events') {
      for (let i = 0; i < events.length; i += 1) {
        const ev = events[i]!;
        if (ev.boundary !== undefined && ev.boundary !== snapshot.boundary) continue;
        if (ev.type !== 'grenade-detonate') continue;
        const exitId = ev.sourceEntityId ?? `ev:${snapshot.sequence}:${i}`;
        const syntheticSource: RadarUtility = {
          sourceEntityId: exitId,
          kind: ev.kind,
          ownerSourceId: null,
          position: ev.position,
          lifetimeSeconds: null,
          effectTimeSeconds: null,
          moving: true,
          flames: [],
        };
        const syntheticMarker: GrenadeMarker = {
          ...motion(ev.position, ev.position, 0, now),
          source: syntheticSource,
          side: 'unknown',
          trail: [],
          phase: 'projectile',
          phaseStartedAt: now,
          iconItemId: grenadeIconItemId(ev.kind, 'unknown'),
          positionAvailable: true,
        };
        this.beginExit(exitId, syntheticMarker, now, false, true);
      }
    }

    while (this.exits.size > RADAR_PRESENTATION.maxGrenades) {
      this.exits.delete(this.exits.keys().next().value!);
    }

    const bombState = snapshot.payload.bomb?.state;
    if (
      (bombState === 'defused' || bombState === 'exploded') &&
      bombState !== effectivePreviousBomb
    ) {
      this.bombTerminalAt = now;
    }
    if (bombState !== 'defused' && bombState !== 'exploded') {
      this.bombTerminalAt = null;
    }
    this.snapshot = snapshot;
  }

  bombVisible(now: number): boolean {
    const state = this.snapshot?.payload.bomb?.state;
    if (state === 'defused' || state === 'exploded') return true;
    return this.bombTerminalAt === null || now - this.bombTerminalAt < RADAR_PRESENTATION.exitMs;
  }

  tick(now: number, autoZoom: boolean, reducedMotion = false): void {
    const dt = this.lastFrame === null ? 0 : Math.max(0, Math.min(100, now - this.lastFrame));
    this.lastFrame = now;
    const mix = reducedMotion ? 1 : 1 - Math.exp(-dt / 180);
    if (reducedMotion) this.exits.clear();

    const updateMotion = (marker: Motion) => {
      if (reducedMotion) {
        marker.x = marker.target.x;
        marker.y = marker.target.y;
        marker.angle = marker.targetAngle;
        return;
      }
      const elapsedMs = Math.max(0, now - marker.sampledAt);
      const intervalMs = marker.interpolationDurationMs;
      if (intervalMs > 0 && elapsedMs < intervalMs) {
        const progress = elapsedMs / intervalMs;
        marker.x = marker.previousTarget.x + (marker.target.x - marker.previousTarget.x) * progress;
        marker.y = marker.previousTarget.y + (marker.target.y - marker.previousTarget.y) * progress;
        marker.angle +=
          shortestAngle(marker.angle, marker.targetAngle) *
          Math.min(1, Math.max(0, dt / RADAR_PRESENTATION.correctionSmoothingMs));
      } else {
        const predictedMs = Math.min(
          RADAR_PRESENTATION.maxExtrapolationMs,
          Math.max(0, elapsedMs - intervalMs),
        );
        marker.x = marker.target.x + marker.velocity.x * predictedMs;
        marker.y = marker.target.y + marker.velocity.y * predictedMs;
        marker.angle = marker.targetAngle;
      }
    };

    for (const marker of this.players.values()) {
      if (marker.source.lifeState === 'dead') {
        if (marker.deathPosition !== null) {
          marker.x = marker.deathPosition.x;
          marker.y = marker.deathPosition.y;
        }
        continue;
      }
      updateMotion(marker);
    }

    for (const marker of this.grenades.values()) {
      if (marker.phase === 'projectile') updateMotion(marker);
    }

    for (const [id, exit] of this.exits) {
      if (now >= exit.until) this.exits.delete(id);
    }

    let x = 0.5;
    let y = 0.5;
    let scale = 1;
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const player of this.players.values()) {
      if (player.source.lifeState !== 'alive') continue;
      minX = Math.min(minX, player.target.x);
      maxX = Math.max(maxX, player.target.x);
      minY = Math.min(minY, player.target.y);
      maxY = Math.max(maxY, player.target.y);
    }
    if (autoZoom && Number.isFinite(minX)) {
      scale = Math.max(
        1,
        Math.min(
          RADAR_PRESENTATION.maxZoom,
          1 / (Math.max(maxX - minX, maxY - minY) + 2 * RADAR_PRESENTATION.zoomPadding),
        ),
      );
      const half = 0.5 / scale;
      x = Math.max(half, Math.min(1 - half, (minX + maxX) / 2));
      y = Math.max(half, Math.min(1 - half, (minY + maxY) / 2));
    }
    this.zoomTarget.x = x;
    this.zoomTarget.y = y;
    this.zoomTarget.scale = scale;
    this.zoom.x += (x - this.zoom.x) * mix;
    this.zoom.y += (y - this.zoom.y) * mix;
    this.zoom.scale += (scale - this.zoom.scale) * mix;
  }

  hasActiveMotion(now: number, reducedMotion = false): boolean {
    if (reducedMotion) return false;
    if (this.exits.size > 0) return true;
    if (
      Math.abs(this.zoom.x - this.zoomTarget.x) > 0.0005 ||
      Math.abs(this.zoom.y - this.zoomTarget.y) > 0.0005 ||
      Math.abs(this.zoom.scale - this.zoomTarget.scale) > 0.001
    ) {
      return true;
    }
    const bombState = this.snapshot?.payload.bomb?.state;
    if (
      bombState === 'planted' ||
      bombState === 'defusing' ||
      (bombState === 'exploded' &&
        this.bombTerminalAt !== null &&
        now - this.bombTerminalAt >= 0 &&
        now - this.bombTerminalAt < 2000)
    ) {
      return true;
    }
    for (const marker of this.players.values()) {
      if (marker.damageUntil > now || marker.shootingUntil > now) return true;
      if (marker.source.lifeState === 'dead') continue;
      if (
        now - marker.sampledAt <
          marker.interpolationDurationMs + RADAR_PRESENTATION.maxExtrapolationMs &&
        (marker.x !== marker.target.x ||
          marker.y !== marker.target.y ||
          Math.abs(shortestAngle(marker.angle, marker.targetAngle)) > 0.1 ||
          marker.velocity.x !== 0 ||
          marker.velocity.y !== 0)
      ) {
        return true;
      }
    }
    for (const marker of this.grenades.values()) {
      if (marker.phase === 'effect') {
        const enterMs =
          marker.source.kind === 'inferno'
            ? RADAR_PRESENTATION.infernoEnterMs
            : RADAR_PRESENTATION.smokeEnterMs;
        if (now - marker.phaseStartedAt < enterMs) return true;
      } else if (
        marker.phase === 'projectile' &&
        now - marker.sampledAt <
          marker.interpolationDurationMs + RADAR_PRESENTATION.maxExtrapolationMs &&
        (marker.velocity.x !== 0 ||
          marker.velocity.y !== 0 ||
          marker.x !== marker.target.x ||
          marker.y !== marker.target.y)
      ) {
        return true;
      }
    }
    return false;
  }

  getRenderState(now: number, reducedMotion = false): RadarRenderState {
    const payload = this.snapshot?.payload ?? null;
    const bomb = payload?.bomb ?? null;
    const observedId = payload?.observedPlayerSourceId ?? null;

    const players: RadarRenderPlayer[] = [];
    for (const marker of this.players.values()) {
      const p = marker.source;
      if (radarPlayerMarkerKind(p.lifeState) === null) continue;
      if (p.lifeState === 'dead' && marker.deathPosition === null) continue;
      const position: RadarPoint =
        p.lifeState === 'dead' && marker.deathPosition !== null
          ? { ...marker.target, x: marker.deathPosition.x, y: marker.deathPosition.y }
          : { ...marker.target, x: marker.x, y: marker.y };
      const { flashed, flashRatio } = resolvePlayerFlash(p);
      players.push({
        sourcePlayerId: p.sourcePlayerId,
        side: p.side,
        lifeState: p.lifeState,
        position,
        angleDeg: marker.angle,
        hasFacing: p.facing !== null,
        label: p.label ?? '',
        color: p.color ?? null,
        hasDefuseKit: p.hasDefuseKit === true,
        flashed,
        flashRatio,
        observed: observedId === p.sourcePlayerId,
        bombCarrier: radarPlayerMarkerVisualRole(p.sourcePlayerId, bomb) === 'bomb-carrier',
        damageAlpha:
          marker.damageUntil > now
            ? Math.max(0, Math.min(1, (marker.damageUntil - now) / RADAR_PRESENTATION.damageMs)) *
              0.95
            : 0,
        shootingAlpha: marker.shootingUntil > now ? 1 : 0,
        deathPosition: marker.deathPosition,
      });
    }

    const grenades: RadarRenderGrenade[] = [];
    for (const marker of this.grenades.values()) {
      if (!marker.positionAvailable) continue;
      const enterMs =
        marker.source.kind === 'inferno'
          ? RADAR_PRESENTATION.infernoEnterMs
          : marker.source.kind === 'smoke'
            ? RADAR_PRESENTATION.smokeEnterMs
            : 0;
      const enterAlpha =
        enterMs > 0 ? Math.min(1, Math.max(0, (now - marker.phaseStartedAt) / enterMs)) : 1;
      const totalDuration =
        resolveEffectDurationSeconds(marker.source) ?? SMOKE_PRESENTATION_DURATION_SECONDS;
      const remaining =
        marker.source.kind === 'smoke' && marker.phase === 'effect'
          ? smokeRemaining(marker.source.effectTimeSeconds, totalDuration)
          : null;
      const ownerColor = marker.source.ownerSourceId
        ? (this.players.get(marker.source.ownerSourceId)?.source.color ?? null)
        : null;
      grenades.push({
        sourceEntityId: marker.source.sourceEntityId,
        kind: marker.source.kind,
        ownerSourceId: marker.source.ownerSourceId,
        side: marker.side,
        color: marker.source.color ?? ownerColor,
        phase: marker.phase,
        position: { ...marker.target, x: marker.x, y: marker.y },
        iconItemId: marker.iconItemId,
        trail: marker.trail,
        enterAlpha,
        smokeRemainingRatio: remaining !== null ? remaining / totalDuration : null,
        smokeRemainingSeconds: remaining,
        infernoApproximate:
          marker.phase === 'effect' &&
          marker.source.kind === 'inferno' &&
          marker.source.flames.length === 0 &&
          marker.source.position !== null,
        flames: marker.source.flames,
      });
    }

    const exits: RadarRenderExit[] = [];
    for (const exit of this.exits.values()) {
      if (!exit.marker.positionAvailable) continue;
      const alpha = Math.min(1, Math.max(0, (exit.until - now) / exit.durationMs));
      const totalDuration =
        resolveEffectDurationSeconds(exit.marker.source) ?? SMOKE_PRESENTATION_DURATION_SECONDS;
      const remaining =
        exit.marker.source.kind === 'smoke' && exit.marker.phase === 'effect'
          ? smokeRemaining(exit.marker.source.effectTimeSeconds, totalDuration)
          : null;
      const ownerColor = exit.marker.source.ownerSourceId
        ? (this.players.get(exit.marker.source.ownerSourceId)?.source.color ?? null)
        : null;
      exits.push({
        sourceEntityId: exit.marker.source.sourceEntityId,
        kind: exit.marker.source.kind,
        side: exit.marker.side,
        color: exit.marker.source.color ?? ownerColor,
        phase: exit.marker.phase,
        position: exit.marker.target,
        iconItemId: exit.marker.iconItemId,
        includeProjectileIcon: exit.includeProjectileIcon,
        trail: exit.marker.trail,
        alpha,
        smokeRemainingRatio: remaining !== null ? remaining / totalDuration : null,
        smokeRemainingSeconds: remaining,
        infernoApproximate:
          exit.marker.phase === 'effect' &&
          exit.marker.source.kind === 'inferno' &&
          exit.marker.source.flames.length === 0 &&
          exit.marker.source.position !== null,
        flames: exit.marker.source.flames,
        showDetonation: exit.showDetonation,
      });
    }

    let renderBomb: RadarRenderBomb | null = null;
    if (
      bomb &&
      bomb.position &&
      !bomb.position.outOfBounds &&
      (bomb.state === 'dropped' ||
        bomb.state === 'planted' ||
        bomb.state === 'defusing' ||
        bomb.state === 'defused' ||
        bomb.state === 'exploded') &&
      this.bombVisible(now)
    ) {
      const active = bomb.state === 'planted' || bomb.state === 'defusing';
      const pulsePhase = reducedMotion ? 0 : 0.5 + 0.5 * Math.sin((now * Math.PI) / 450);
      const pulse = reducedMotion ? 1 : 0.88 + 0.12 * Math.sin((now * Math.PI) / 1000);
      const exploding =
        bomb.state === 'exploded' &&
        this.bombTerminalAt !== null &&
        now - this.bombTerminalAt >= 0 &&
        now - this.bombTerminalAt < 2000;
      renderBomb = {
        position: bomb.position,
        state: bomb.state,
        alpha: active ? pulse : 1,
        pulsePhase,
        exploding,
      };
    }

    return {
      mapId: this.mapInfo?.mapId ?? null,
      requiredFloors: this.mapInfo?.requiredFloors ?? [],
      calibrationSha256: this.mapInfo?.calibrationSha256 ?? null,
      layers: this.mapInfo?.layers ?? [],
      activeLayer: this.layer,
      unitRadius: this.mapInfo?.unitRadius ?? 1,
      presentationTimeMs: now,
      zoom: { ...this.zoom },
      players,
      grenades,
      exits,
      bomb: renderBomb,
      activeMotion: this.hasActiveMotion(now, reducedMotion),
      boundary: this.snapshot?.boundary ?? null,
      sequence: this.snapshot?.sequence ?? null,
      sampleSequence: this.snapshot?.sampleSequence ?? null,
      sourceTimeMs: this.snapshot?.sourceTimeMs ?? null,
      diagnostic: this.diagnostic,
    };
  }
}
