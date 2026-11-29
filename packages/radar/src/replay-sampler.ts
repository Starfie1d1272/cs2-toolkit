import type { MapCalibration, MapLayer } from '@cs2-toolkit/game-data';
import {
  RADAR_PRESENTATION,
  SMOKE_PRESENTATION_DURATION_SECONDS,
  compressTrail,
  grenadeIconItemId,
  radarPlayerMarkerKind,
  radarPlayerMarkerVisualRole,
  radarUtilityPhase,
  resolveMapCalibrationInfo,
  shortestAngle,
  type RealtimePresenterOptions,
} from './realtime-presenter.js';
import type {
  RadarFramePayload,
  RadarPoint,
  RadarRenderBomb,
  RadarRenderExit,
  RadarRenderGrenade,
  RadarRenderPlayer,
  RadarRenderState,
  RadarSide,
  RadarTrailPoint,
  RadarUtility,
  RadarVisualEvent,
} from './types.js';

export interface RadarReplaySample {
  readonly boundary: string;
  readonly sequence: number;
  readonly sampleSequence?: number | null;
  readonly sourceTimeMs: number;
  readonly activeLayer: MapLayer | null;
  readonly sampleGapMs?: number;
  readonly payload: RadarFramePayload;
}

export interface RadarReplayTimeline {
  readonly mapId: string;
  readonly calibrationRevision?: string | null;
  readonly calibration?: Pick<MapCalibration, 'posX' | 'posY' | 'scale' | 'referenceSize'> | null;
  readonly layers?: readonly MapLayer[];
  /** Samples sorted in ascending order of sourceTimeMs. */
  readonly samples: readonly RadarReplaySample[];
  /** Optional explicit visual events sorted in ascending order of atMs. */
  readonly events?: readonly RadarVisualEvent[];
}

export interface ReplaySampleOptions {
  readonly autoZoom?: boolean;
  readonly reducedMotion?: boolean;
  readonly resolveMapInfo?: RealtimePresenterOptions['resolveMapInfo'];
}

function findBracketingSampleIndex(samples: readonly RadarReplaySample[], timeMs: number): number {
  let lo = 0;
  let hi = samples.length - 1;
  let result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (samples[mid]!.sourceTimeMs <= timeMs) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return result;
}

function playerAngleDeg(facing: { readonly x: number; readonly y: number } | null): number {
  return facing ? (Math.atan2(facing.y, facing.x) * 180) / Math.PI : 0;
}

function isPlayerContinuous(
  a: RadarPoint,
  b: RadarPoint,
  dtMs: number,
  unitRadius: number,
): boolean {
  if (a.outOfBounds || b.outOfBounds) return false;
  if (a.layer !== b.layer) return false;
  const dist = Math.hypot(b.x - a.x, b.y - a.y, (b.z ?? 0) - (a.z ?? 0));
  return (
    dist <=
    unitRadius *
      (RADAR_PRESENTATION.teleportBaseWorld +
        (RADAR_PRESENTATION.teleportSpeedWorldPerSecond * dtMs) / 1000)
  );
}

function infernoCentroid(grenade: RadarUtility): RadarPoint | null {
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

/**
 * Deterministic, path-independent replay sampler.
 * Produces identical RadarRenderState whether played sequentially to
 * presentationTimeMs or seeked directly to presentationTimeMs, with zero extrapolation.
 */
export function sampleReplayState(
  timeline: RadarReplayTimeline,
  presentationTimeMs: number,
  options: ReplaySampleOptions = {},
): RadarRenderState {
  const mapInfo = resolveMapCalibrationInfo(
    timeline.mapId,
    timeline.calibration,
    timeline.calibrationRevision,
    options.resolveMapInfo,
  );

  if (
    !mapInfo ||
    (timeline.layers &&
      timeline.layers.length > 0 &&
      (mapInfo.layers.length !== timeline.layers.length ||
        !mapInfo.layers.every((layer) => timeline.layers!.includes(layer))))
  ) {
    return {
      mapId: null,
      calibrationRevision: null,
      layers: [],
      activeLayer: 'unknown',
      unitRadius: 1,
      presentationTimeMs,
      zoom: { x: 0.5, y: 0.5, scale: 1 },
      players: [],
      grenades: [],
      exits: [],
      bomb: null,
      activeMotion: false,
      boundary: null,
      sequence: null,
      sampleSequence: null,
      sourceTimeMs: null,
      diagnostic: {
        code: 'unsupported-map',
        message: `Unsupported map or layer mismatch for "${timeline.mapId}"`,
        mapId: timeline.mapId,
      },
    };
  }

  const samples = timeline.samples;
  const prevIdx = findBracketingSampleIndex(samples, presentationTimeMs);
  if (prevIdx === -1) {
    return {
      mapId: mapInfo.mapId,
      calibrationRevision: mapInfo.calibrationRevision,
      layers: mapInfo.layers,
      activeLayer: mapInfo.layers[0] ?? 'unknown',
      unitRadius: mapInfo.unitRadius,
      presentationTimeMs,
      zoom: { x: 0.5, y: 0.5, scale: 1 },
      players: [],
      grenades: [],
      exits: [],
      bomb: null,
      activeMotion: false,
      boundary: null,
      sequence: null,
      sampleSequence: null,
      sourceTimeMs: null,
      diagnostic: null,
    };
  }

  const prev = samples[prevIdx]!;
  const candidateNext = prevIdx + 1 < samples.length ? samples[prevIdx + 1]! : null;
  const maxGapMs = prev.sampleGapMs ?? RADAR_PRESENTATION.sampleGapMs;
  const nextDtMs = candidateNext ? candidateNext.sourceTimeMs - prev.sourceTimeMs : 0;
  const hasContinuousNext =
    candidateNext !== null &&
    candidateNext.boundary === prev.boundary &&
    nextDtMs > 0 &&
    nextDtMs <= maxGapMs &&
    prev.payload.playersComplete !== false &&
    candidateNext.payload.playersComplete !== false;
  const next = hasContinuousNext ? candidateNext : null;
  const alpha =
    next !== null && !options.reducedMotion
      ? Math.max(0, Math.min(1, (presentationTimeMs - prev.sourceTimeMs) / nextDtMs))
      : 0;

  // Scan explicit visual events within the active animation window.
  const events = timeline.events ?? [];
  const shootingAlphaByPlayer = new Map<string, number>();
  const damageAlphaByPlayer = new Map<string, number>();
  const exits: RadarRenderExit[] = [];
  let bombTerminalAtMs: number | null = null;

  const maxWindowMs = Math.max(
    RADAR_PRESENTATION.damageMs,
    RADAR_PRESENTATION.shootingMs,
    RADAR_PRESENTATION.projectileExitMs,
    RADAR_PRESENTATION.exitMs,
  );

  for (const ev of events) {
    const atMs = ev.atMs;
    if (atMs === undefined) continue;
    if (atMs > presentationTimeMs) continue;
    const ageMs = presentationTimeMs - atMs;
    if (ageMs > maxWindowMs) continue;

    if (ev.type === 'shot' && ageMs <= RADAR_PRESENTATION.shootingMs) {
      shootingAlphaByPlayer.set(ev.sourcePlayerId, 1);
    } else if (ev.type === 'damage' && ageMs <= RADAR_PRESENTATION.damageMs) {
      const dmgAlpha = Math.max(0, Math.min(1, 1 - ageMs / RADAR_PRESENTATION.damageMs)) * 0.95;
      const cur = damageAlphaByPlayer.get(ev.sourcePlayerId) ?? 0;
      if (dmgAlpha > cur) damageAlphaByPlayer.set(ev.sourcePlayerId, dmgAlpha);
    } else if (
      (ev.type === 'grenade-detonate' || ev.type === 'flash') &&
      !options.reducedMotion &&
      ageMs <= RADAR_PRESENTATION.projectileExitMs
    ) {
      const kind = ev.type === 'flash' ? 'flashbang' : ev.kind;
      const exitAlpha = Math.max(0, Math.min(1, 1 - ageMs / RADAR_PRESENTATION.projectileExitMs));
      exits.push({
        sourceEntityId: ev.sourceEntityId ?? `ev:${atMs}:${kind}`,
        kind,
        side: 'unknown',
        phase: 'projectile',
        position: ev.position,
        iconItemId: grenadeIconItemId(kind, 'unknown'),
        includeProjectileIcon: false,
        trail: [],
        alpha: exitAlpha,
        smokeRemainingRatio: null,
        flames: [],
        showDetonation: true,
      });
    } else if (ev.type === 'bomb-defused' || ev.type === 'bomb-exploded') {
      bombTerminalAtMs = atMs;
    }
  }

  const nextPlayerMap = new Map(next ? next.payload.players.map((p) => [p.sourcePlayerId, p]) : []);
  const bomb = prev.payload.bomb;
  const observedId = prev.payload.observedPlayerSourceId ?? null;
  const players: RadarRenderPlayer[] = [];

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const p of prev.payload.players.slice(0, RADAR_PRESENTATION.maxPlayers)) {
    const markerKind = radarPlayerMarkerKind(p.lifeState);
    if (markerKind === null) continue;
    if (!p.position || p.position.outOfBounds) continue;

    let pos: RadarPoint = p.position;
    let angleDeg = playerAngleDeg(p.facing);
    let flashRatio = p.flashAmount != null ? Math.min(1, Math.max(0, p.flashAmount / 255)) : 0;

    if (p.lifeState === 'alive' && alpha > 0) {
      const np = nextPlayerMap.get(p.sourcePlayerId);
      if (
        np &&
        np.lifeState === 'alive' &&
        np.side === p.side &&
        np.position &&
        isPlayerContinuous(p.position, np.position, nextDtMs, mapInfo.unitRadius)
      ) {
        pos = {
          x: p.position.x + (np.position.x - p.position.x) * alpha,
          y: p.position.y + (np.position.y - p.position.y) * alpha,
          layer: p.position.layer,
          z:
            p.position.z !== undefined && np.position.z !== undefined
              ? p.position.z + (np.position.z - p.position.z) * alpha
              : p.position.z,
        };
        const nextAngle = playerAngleDeg(np.facing);
        angleDeg = angleDeg + shortestAngle(angleDeg, nextAngle) * alpha;
        if (p.flashAmount != null && np.flashAmount != null) {
          const interpFlash = p.flashAmount + (np.flashAmount - p.flashAmount) * alpha;
          flashRatio = Math.min(1, Math.max(0, interpFlash / 255));
        }
      }
    }

    if (p.lifeState === 'alive') {
      minX = Math.min(minX, pos.x);
      maxX = Math.max(maxX, pos.x);
      minY = Math.min(minY, pos.y);
      maxY = Math.max(maxY, pos.y);
    }

    players.push({
      sourcePlayerId: p.sourcePlayerId,
      side: p.side,
      lifeState: p.lifeState,
      position: pos,
      angleDeg,
      hasFacing: p.facing !== null,
      label: p.label ?? '',
      flashRatio,
      observed: observedId === p.sourcePlayerId,
      bombCarrier: radarPlayerMarkerVisualRole(p.sourcePlayerId, bomb) === 'bomb-carrier',
      damageAlpha: damageAlphaByPlayer.get(p.sourcePlayerId) ?? 0,
      shootingAlpha: shootingAlphaByPlayer.get(p.sourcePlayerId) ?? 0,
      deathPosition: p.lifeState === 'dead' ? { x: pos.x, y: pos.y } : null,
    });
  }

  const nextGrenadeMap = new Map(
    next ? next.payload.grenades.map((g) => [g.sourceEntityId, g]) : [],
  );
  const grenades: RadarRenderGrenade[] = [];

  for (const g of prev.payload.grenades.slice(0, RADAR_PRESENTATION.maxGrenades)) {
    const basePos = infernoCentroid(g);
    if (!basePos || basePos.outOfBounds) continue;
    const phase = radarUtilityPhase(g);
    const owner = prev.payload.players.find((p) => p.sourcePlayerId === g.ownerSourceId);
    const side: RadarSide = owner?.side ?? 'unknown';

    let pos: RadarPoint = basePos;
    let smokeRemainingRatio: number | null = null;
    let enterAlpha = 1;
    const trail: RadarTrailPoint[] = [];

    if (phase === 'projectile') {
      // Reconstruct projectile trail deterministically from prior samples in the same boundary.
      for (let i = prevIdx; i >= 0; i -= 1) {
        const s = samples[i]!;
        if (s.boundary !== prev.boundary) break;
        const sg = s.payload.grenades.find((item) => item.sourceEntityId === g.sourceEntityId);
        if (
          !sg ||
          radarUtilityPhase(sg) !== 'projectile' ||
          !sg.position ||
          sg.position.outOfBounds
        ) {
          break;
        }
        const prevPt = trail[0];
        if (!prevPt || prevPt.x !== sg.position.x || prevPt.y !== sg.position.y) {
          trail.unshift({ x: sg.position.x, y: sg.position.y, atMs: s.sourceTimeMs });
        }
      }

      if (alpha > 0) {
        const ng = nextGrenadeMap.get(g.sourceEntityId);
        if (
          ng &&
          ng.kind === g.kind &&
          radarUtilityPhase(ng) === 'projectile' &&
          ng.position &&
          isPlayerContinuous(basePos, ng.position, nextDtMs, mapInfo.unitRadius)
        ) {
          pos = {
            x: basePos.x + (ng.position.x - basePos.x) * alpha,
            y: basePos.y + (ng.position.y - basePos.y) * alpha,
            layer: basePos.layer,
          };
          const last = trail.at(-1);
          if (!last || last.x !== pos.x || last.y !== pos.y) {
            trail.push({ x: pos.x, y: pos.y, atMs: presentationTimeMs });
          }
        }
      }
      compressTrail(trail);
    } else if (phase === 'effect' && g.kind === 'smoke' && g.effectTimeSeconds !== null) {
      const elapsedExtraSec = next !== null ? (presentationTimeMs - prev.sourceTimeMs) / 1000 : 0;
      const effectiveTimeSec = Math.min(
        SMOKE_PRESENTATION_DURATION_SECONDS,
        g.effectTimeSeconds + Math.max(0, elapsedExtraSec),
      );
      const remaining = Math.max(0, SMOKE_PRESENTATION_DURATION_SECONDS - effectiveTimeSec);
      smokeRemainingRatio = remaining / SMOKE_PRESENTATION_DURATION_SECONDS;
      enterAlpha = options.reducedMotion
        ? 1
        : Math.min(1, Math.max(0, (effectiveTimeSec * 1000) / RADAR_PRESENTATION.smokeEnterMs));
    }

    grenades.push({
      sourceEntityId: g.sourceEntityId,
      kind: g.kind,
      ownerSourceId: g.ownerSourceId,
      side,
      phase,
      position: pos,
      iconItemId: grenadeIconItemId(g.kind, side),
      trail,
      enterAlpha,
      smokeRemainingRatio,
      flames: g.flames,
    });
  }

  let renderBomb: RadarRenderBomb | null = null;
  if (
    bomb &&
    bomb.position &&
    !bomb.position.outOfBounds &&
    (bomb.state === 'dropped' || bomb.state === 'planted' || bomb.state === 'defusing')
  ) {
    const bombStillVisible =
      bombTerminalAtMs === null ||
      presentationTimeMs - bombTerminalAtMs < RADAR_PRESENTATION.exitMs;
    if (bombStillVisible) {
      const active = bomb.state === 'planted' || bomb.state === 'defusing';
      const pulse = options.reducedMotion
        ? 1
        : 0.88 + 0.12 * Math.sin((presentationTimeMs * Math.PI) / 1000);
      renderBomb = {
        position: bomb.position,
        state: bomb.state,
        alpha: active ? pulse : 1,
      };
    }
  }

  let zoom = { x: 0.5, y: 0.5, scale: 1 };
  if (options.autoZoom && Number.isFinite(minX)) {
    const scale = Math.max(
      1,
      Math.min(
        RADAR_PRESENTATION.maxZoom,
        1 / (Math.max(maxX - minX, maxY - minY) + 2 * RADAR_PRESENTATION.zoomPadding),
      ),
    );
    const half = 0.5 / scale;
    zoom = {
      x: Math.max(half, Math.min(1 - half, (minX + maxX) / 2)),
      y: Math.max(half, Math.min(1 - half, (minY + maxY) / 2)),
      scale,
    };
  }

  return {
    mapId: mapInfo.mapId,
    calibrationRevision: mapInfo.calibrationRevision,
    layers: mapInfo.layers,
    activeLayer: prev.activeLayer ?? mapInfo.layers[0] ?? 'unknown',
    unitRadius: mapInfo.unitRadius,
    presentationTimeMs,
    zoom,
    players,
    grenades,
    exits,
    bomb: renderBomb,
    activeMotion: false,
    boundary: prev.boundary,
    sequence: prev.sequence,
    sampleSequence: prev.sampleSequence ?? null,
    sourceTimeMs: prev.sourceTimeMs,
    diagnostic: null,
  };
}

/** Convenience wrapper around sampleReplayState for a fixed RadarReplayTimeline. */
export class ReplaySampler {
  private readonly timeline: RadarReplayTimeline;
  private readonly defaultOptions: ReplaySampleOptions;

  constructor(timeline: RadarReplayTimeline, defaultOptions: ReplaySampleOptions = {}) {
    this.timeline = timeline;
    this.defaultOptions = defaultOptions;
  }

  sample(presentationTimeMs: number, options?: ReplaySampleOptions): RadarRenderState {
    return sampleReplayState(this.timeline, presentationTimeMs, {
      ...this.defaultOptions,
      ...options,
    });
  }
}
