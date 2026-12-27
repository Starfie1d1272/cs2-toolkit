import type { MapLayer } from '@cs2-toolkit/game-data';
import {
  RADAR_PRESENTATION,
  SMOKE_PRESENTATION_DURATION_SECONDS,
  compressTrail,
  grenadeIconItemId,
  isPointsContinuous,
  radarPlayerMarkerKind,
  radarPlayerMarkerVisualRole,
  radarUtilityPhase,
  resolveEffectDurationSeconds,
  resolveExplicitMapInfo,
  resolvePlayerFlash,
  shortestAngle,
  type RadarMapResolver,
} from './presentation.js';
import type {
  RadarFramePayload,
  RadarMapInfo,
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

export type RadarReplayEvent = RadarVisualEvent & {
  readonly boundary: string;
  readonly atMs: number;
};

export interface RadarReplaySample {
  readonly boundary: string;
  readonly sequence: number;
  readonly sampleSequence?: number | null;
  readonly sourceTimeMs: number;
  readonly activeLayer: MapLayer | null;
  readonly sampleGapMs?: number;
  readonly payload: RadarFramePayload;
  /** Effects starting between grid samples (including the final playback tail). */
  readonly effectStarts?: readonly { readonly atMs: number; readonly utility: RadarUtility }[];
  /** Ordered changes after this sample, valid until the next real sample or the end of playback. */
  readonly bombTransitions?: readonly {
    readonly atMs: number;
    readonly bomb: RadarFramePayload['bomb'];
  }[];
}

export interface RadarReplayTimeline {
  readonly mapId: string;
  readonly calibrationRevision?: string | null;
  /** Explicit map calibration & floor metadata resolved by the host. */
  readonly mapInfo?: RadarMapInfo | null;
  readonly layers?: readonly MapLayer[];
  /** Samples sorted in ascending order of sourceTimeMs. */
  readonly samples: readonly RadarReplaySample[];
  /** Optional explicit visual events sorted in ascending order of atMs, each bound to a sample boundary. */
  readonly events?: readonly RadarReplayEvent[];
}

export interface ReplaySampleOptions {
  readonly autoZoom?: boolean;
  readonly reducedMotion?: boolean;
  readonly resolveMap?: RadarMapResolver;
  readonly activeLayerOverride?: MapLayer | null;
  readonly showGrenades?: boolean;
  readonly grenadeTrailMode?: 'short' | 'full-history';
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

function findFirstEventIndexAtOrAfter(
  events: readonly RadarReplayEvent[],
  minTimeMs: number,
): number {
  let lo = 0;
  let hi = events.length - 1;
  let result = events.length;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const atMs = events[mid]!.atMs;
    if (atMs >= minTimeMs) {
      result = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return result;
}

function playerAngleDeg(facing: { readonly x: number; readonly y: number } | null): number {
  return facing ? (Math.atan2(facing.y, facing.x) * 180) / Math.PI : 0;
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
 * presentationTimeMs or seeked directly to presentationTimeMs, with zero extrapolation
 * of player positions while advancing active timed effects/flashes naturally.
 * Never falls back to a default/latest game-data snapshot on unknown maps.
 */
export function sampleReplayState(
  timeline: RadarReplayTimeline,
  presentationTimeMs: number,
  options: ReplaySampleOptions = {},
): RadarRenderState {
  const mapInfo = resolveExplicitMapInfo(
    timeline.mapId,
    timeline.mapInfo,
    timeline.calibrationRevision,
    options.resolveMap,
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
      requiredFloors: [],
      calibrationSha256: null,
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
        message: `Unsupported or unresolved map "${timeline.mapId}"`,
        mapId: timeline.mapId,
      },
    };
  }

  const samples = timeline.samples;
  const prevIdx = findBracketingSampleIndex(samples, presentationTimeMs);
  if (prevIdx === -1) {
    return {
      mapId: mapInfo.mapId,
      requiredFloors: mapInfo.requiredFloors,
      calibrationSha256: mapInfo.calibrationSha256,
      layers: mapInfo.layers,
      activeLayer: options.activeLayerOverride ?? mapInfo.layers[0] ?? 'unknown',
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
  const activeBoundary = prev.boundary;
  const candidateNext = prevIdx + 1 < samples.length ? samples[prevIdx + 1]! : null;
  const maxGapMs = prev.sampleGapMs ?? RADAR_PRESENTATION.sampleGapMs;
  const nextDtMs = candidateNext ? candidateNext.sourceTimeMs - prev.sourceTimeMs : 0;
  const hasContinuousNext =
    candidateNext !== null &&
    candidateNext.boundary === activeBoundary &&
    nextDtMs > 0 &&
    nextDtMs <= maxGapMs &&
    prev.payload.playersComplete !== false &&
    candidateNext.payload.playersComplete !== false;
  const next = hasContinuousNext ? candidateNext : null;
  const alpha =
    next !== null && !options.reducedMotion
      ? Math.max(0, Math.min(1, (presentationTimeMs - prev.sourceTimeMs) / nextDtMs))
      : 0;
  const elapsedExtraSec = Math.max(0, (presentationTimeMs - prev.sourceTimeMs) / 1000);
  const showGrenades = options.showGrenades !== false;
  const grenadeTrailMode = options.grenadeTrailMode ?? 'short';

  // Binary-search explicit visual events in [presentationTimeMs - maxWindowMs, presentationTimeMs]
  const events = timeline.events ?? [];
  const shootingAlphaByPlayer = new Map<string, number>();
  const damageAlphaByPlayer = new Map<string, number>();
  const exits: RadarRenderExit[] = [];

  const maxWindowMs = Math.max(
    RADAR_PRESENTATION.damageMs,
    RADAR_PRESENTATION.shootingMs,
    RADAR_PRESENTATION.projectileExitMs,
  );
  const minEventMs = presentationTimeMs - maxWindowMs;
  const startEventIdx = findFirstEventIndexAtOrAfter(events, minEventMs);

  for (let i = startEventIdx; i < events.length; i += 1) {
    const ev = events[i]!;
    const atMs = ev.atMs;
    if (atMs > presentationTimeMs) break;
    if (ev.boundary !== activeBoundary) continue;
    const ageMs = presentationTimeMs - atMs;
    if (ageMs < 0 || ageMs > maxWindowMs) continue;

    if (ev.type === 'shot' && ageMs <= RADAR_PRESENTATION.shootingMs) {
      shootingAlphaByPlayer.set(ev.sourcePlayerId, 1);
    } else if (ev.type === 'damage' && ageMs <= RADAR_PRESENTATION.damageMs) {
      const dmgAlpha = Math.max(0, Math.min(1, 1 - ageMs / RADAR_PRESENTATION.damageMs)) * 0.95;
      const cur = damageAlphaByPlayer.get(ev.sourcePlayerId) ?? 0;
      if (dmgAlpha > cur) damageAlphaByPlayer.set(ev.sourcePlayerId, dmgAlpha);
    } else if (
      ev.type === 'grenade-detonate' &&
      showGrenades &&
      !options.reducedMotion &&
      ageMs <= RADAR_PRESENTATION.projectileExitMs
    ) {
      const exitAlpha = Math.max(0, Math.min(1, 1 - ageMs / RADAR_PRESENTATION.projectileExitMs));
      exits.push({
        sourceEntityId: ev.sourceEntityId ?? `ev:${atMs}:${ev.kind}`,
        kind: ev.kind,
        side: 'unknown',
        color: null,
        phase: 'projectile',
        position: ev.position,
        iconItemId: grenadeIconItemId(ev.kind, 'unknown'),
        includeProjectileIcon: false,
        trail: [],
        alpha: exitAlpha,
        smokeRemainingRatio: null,
        smokeRemainingSeconds: null,
        infernoApproximate: false,
        flames: [],
        showDetonation: true,
      });
    }
  }

  const nextPlayerMap = new Map(next ? next.payload.players.map((p) => [p.sourcePlayerId, p]) : []);
  let bomb = prev.payload.bomb;
  if (prev.bombTransitions) {
    for (const change of prev.bombTransitions) {
      if (change.atMs > presentationTimeMs) break;
      bomb = change.bomb;
    }
  }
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
    let { flashed, flashRatio } = resolvePlayerFlash(p, elapsedExtraSec);

    if (p.lifeState === 'alive' && alpha > 0) {
      const np = nextPlayerMap.get(p.sourcePlayerId);
      if (
        np &&
        np.lifeState === 'alive' &&
        np.side === p.side &&
        np.position &&
        !np.position.outOfBounds &&
        isPointsContinuous(p.position, np.position, nextDtMs, mapInfo.unitRadius)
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
          flashed = flashRatio > 0;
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
      color: p.color ?? null,
      hasDefuseKit: p.hasDefuseKit === true,
      flashed,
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

  if (showGrenades) {
    const started = prev.effectStarts?.filter((start) => start.atMs <= presentationTimeMs);
    const visible = started?.length
      ? [...prev.payload.grenades, ...started.map((s) => s.utility)]
      : prev.payload.grenades;
    for (const [i, g] of visible.slice(0, RADAR_PRESENTATION.maxGrenades).entries()) {
      const start = started?.[i - prev.payload.grenades.length];
      const ageSinceObservation = start
        ? (presentationTimeMs - start.atMs) / 1000
        : elapsedExtraSec;
      const basePos = infernoCentroid(g);
      if (!basePos || basePos.outOfBounds) continue;
      const phase = radarUtilityPhase(g);
      if (phase === 'terminal') continue;

      const owner = prev.payload.players.find((p) => p.sourcePlayerId === g.ownerSourceId);
      const side: RadarSide = owner?.side ?? 'unknown';
      const color = g.color ?? owner?.color ?? null;

      let pos: RadarPoint = basePos;
      let smokeRemainingRatio: number | null = null;
      let smokeRemainingSeconds: number | null = null;
      let enterAlpha = 1;
      let infernoApproximate = false;
      const trail: RadarTrailPoint[] = [];

      if (phase === 'projectile') {
        // Reconstruct projectile trail deterministically within the same boundary & entity lifecycle.
        let laterGrenade: RadarUtility = g;
        let laterPos: RadarPoint = basePos;
        let laterTimeMs = prev.sourceTimeMs;
        trail.unshift({ x: basePos.x, y: basePos.y, atMs: prev.sourceTimeMs });

        for (let i = prevIdx - 1; i >= 0; i -= 1) {
          const s = samples[i]!;
          if (s.boundary !== activeBoundary) break;
          const dtBetween = laterTimeMs - s.sourceTimeMs;
          if (dtBetween <= 0 || dtBetween > (s.sampleGapMs ?? RADAR_PRESENTATION.sampleGapMs)) {
            break;
          }

          const sg = s.payload.grenades.find((item) => item.sourceEntityId === g.sourceEntityId);
          if (
            !sg ||
            sg.kind !== g.kind ||
            sg.ownerSourceId !== g.ownerSourceId ||
            radarUtilityPhase(sg) !== 'projectile' ||
            !sg.position ||
            sg.position.outOfBounds ||
            !isPointsContinuous(sg.position, laterPos, dtBetween, mapInfo.unitRadius)
          ) {
            break;
          }
          // Detect entity ID reuse via lifetime restart.
          if (
            sg.lifetimeSeconds !== null &&
            laterGrenade.lifetimeSeconds !== null &&
            sg.lifetimeSeconds > laterGrenade.lifetimeSeconds
          ) {
            break;
          }
          const head = trail[0]!;
          if (head.x !== sg.position.x || head.y !== sg.position.y) {
            trail.unshift({ x: sg.position.x, y: sg.position.y, atMs: s.sourceTimeMs });
          }
          laterGrenade = sg;
          laterPos = sg.position;
          laterTimeMs = s.sourceTimeMs;
        }

        if (alpha > 0) {
          const ng = nextGrenadeMap.get(g.sourceEntityId);
          const lifetimeOk =
            ng !== undefined &&
            (ng.lifetimeSeconds === null ||
              g.lifetimeSeconds === null ||
              ng.lifetimeSeconds >= g.lifetimeSeconds);
          if (
            ng &&
            lifetimeOk &&
            ng.kind === g.kind &&
            ng.ownerSourceId === g.ownerSourceId &&
            radarUtilityPhase(ng) === 'projectile' &&
            ng.position &&
            !ng.position.outOfBounds &&
            isPointsContinuous(basePos, ng.position, nextDtMs, mapInfo.unitRadius)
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
        if (grenadeTrailMode !== 'full-history') {
          compressTrail(trail);
        }
      } else if (phase === 'effect' && g.kind === 'smoke') {
        const totalDuration =
          resolveEffectDurationSeconds(g) ?? SMOKE_PRESENTATION_DURATION_SECONDS;
        const baseEffectTime = g.effectTimeSeconds ?? 0;
        const effectiveTimeSec = baseEffectTime + ageSinceObservation;
        if (effectiveTimeSec >= totalDuration) {
          continue;
        }
        const remaining = Math.max(0, totalDuration - effectiveTimeSec);
        smokeRemainingRatio = remaining / totalDuration;
        smokeRemainingSeconds = remaining;
        enterAlpha = options.reducedMotion
          ? 1
          : Math.min(
              1,
              Math.max(0.25, (effectiveTimeSec * 1000) / RADAR_PRESENTATION.smokeEnterMs),
            );
      } else if (phase === 'effect' && g.kind === 'inferno') {
        const totalDuration = resolveEffectDurationSeconds(g);
        if (totalDuration !== null && g.effectTimeSeconds !== null) {
          const effectiveTimeSec = g.effectTimeSeconds + ageSinceObservation;
          if (effectiveTimeSec >= totalDuration) {
            continue;
          }
        }
        infernoApproximate = g.flames.length === 0 && g.position !== null;
      } else if (phase === 'effect') {
        const totalDuration = resolveEffectDurationSeconds(g);
        if (totalDuration !== null && g.effectTimeSeconds !== null) {
          const effectiveTimeSec = g.effectTimeSeconds + ageSinceObservation;
          if (effectiveTimeSec >= totalDuration) {
            continue;
          }
        }
      }

      grenades.push({
        sourceEntityId: g.sourceEntityId,
        kind: g.kind,
        ownerSourceId: g.ownerSourceId,
        side,
        color,
        phase,
        position: pos,
        iconItemId: grenadeIconItemId(g.kind, side),
        trail,
        enterAlpha,
        smokeRemainingRatio,
        smokeRemainingSeconds,
        infernoApproximate,
        flames: g.flames,
      });
    }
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
      bomb.state === 'exploded')
  ) {
    const active = bomb.state === 'planted' || bomb.state === 'defusing';
    const pulsePhase = options.reducedMotion
      ? 0
      : 0.5 + 0.5 * Math.sin((presentationTimeMs * Math.PI) / 450);
    const pulse = options.reducedMotion
      ? 1
      : 0.88 + 0.12 * Math.sin((presentationTimeMs * Math.PI) / 1000);
    const exploding =
      bomb.state === 'exploded' &&
      bomb.stateSinceMs != null &&
      presentationTimeMs - bomb.stateSinceMs >= 0 &&
      presentationTimeMs - bomb.stateSinceMs < 2000;
    renderBomb = {
      position: bomb.position,
      state: bomb.state,
      alpha: active ? pulse : 1,
      pulsePhase,
      exploding,
    };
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
    requiredFloors: mapInfo.requiredFloors,
    calibrationSha256: mapInfo.calibrationSha256,
    layers: mapInfo.layers,
    activeLayer: options.activeLayerOverride ?? prev.activeLayer ?? mapInfo.layers[0] ?? 'unknown',
    unitRadius: mapInfo.unitRadius,
    presentationTimeMs,
    zoom,
    players,
    grenades,
    exits,
    bomb: renderBomb,
    activeMotion: false,
    boundary: activeBoundary,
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
