import type { TimelineInput } from './contract.js';
import { replayFrameIndex, tickToTimeMs } from './clock.js';
import {
  createRadarMapInfo,
  ReplaySampler,
  type RadarBomb,
  type RadarPoint,
  type RadarReplayEvent,
  type RadarReplaySample,
  type RadarReplayTimeline,
  type RadarUtility,
} from '@cs2-toolkit/radar';
import { classifyMapLayer, worldToNormalized } from '@cs2-toolkit/game-data';

export function selectActiveGroundDefusers<T extends { startTick: number; endTick: number }>(
  round: { groundDefusers?: readonly T[] | null },
  currentTick: number,
) {
  return (round.groundDefusers ?? []).filter(
    (gd) => currentTick >= gd.startTick && currentTick < gd.endTick,
  );
}

const EFFECT_SECONDS = { smoke: 20, molotov: 7, incendiary: 5.5, decoy: 15 };

/** Only the active radar timeline is retained by the sampler. */
export function createReplaySampler(input: TimelineInput): ReplaySampler {
  return new ReplaySampler(buildRadarReplayTimeline(input));
}

export function buildRadarReplayTimeline({
  sourceId,
  tickrate,
  round,
  map: mapDef,
  mapInfo: explicitMapInfo,
  playerNumbers = {},
  teamColors = {},
}: TimelineInput): RadarReplayTimeline {
  if (
    !sourceId.trim() ||
    (round.sourceId != null && round.sourceId !== sourceId) ||
    (round.tickrate != null && round.tickrate !== tickrate) ||
    (round.mapName != null &&
      ![mapDef.id, mapDef.name, ...mapDef.aliases].some(
        (name) => name.toLowerCase() === round.mapName!.toLowerCase(),
      ))
  ) {
    throw new RangeError('Replay source, rate or map does not match the round');
  }
  if (
    !Number.isFinite(tickrate) ||
    tickrate <= 0 ||
    !Number.isSafeInteger(round.tickStep) ||
    round.tickStep <= 0 ||
    !Number.isSafeInteger(round.frameCount) ||
    round.frameCount < 0 ||
    !Number.isSafeInteger(round.startTick) ||
    !Number.isSafeInteger(round.roundNumber) ||
    round.roundNumber < 1
  )
    throw new RangeError('Invalid replay grid');
  const mapInfo = explicitMapInfo ?? createRadarMapInfo(mapDef);
  if (
    mapInfo.mapId !== mapDef.id ||
    mapInfo.calibrationSha256 !== mapDef.calibration.calibrationSha256
  ) {
    throw new RangeError('Incompatible radar calibration');
  }
  const boundary = JSON.stringify([
    sourceId,
    mapDef.id,
    mapInfo.calibrationSha256,
    round.roundNumber,
    round.startTick,
  ]);
  const sampleGapMs = Math.ceil((round.tickStep / tickrate) * 1000 * 1.5);
  const atMs = (tick: number) => tickToTimeMs(tick, round.startTick, tickrate);
  const point = (x: number, y: number, z: number | null | undefined): RadarPoint => {
    const normalized = worldToNormalized({ x, y }, mapDef.calibration);
    return {
      ...normalized,
      z: z ?? undefined,
      layer: classifyMapLayer(z, mapDef.calibration),
      outOfBounds: normalized.x < 0 || normalized.x > 1 || normalized.y < 0 || normalized.y > 1,
    };
  };
  const steamIdByIndex = new Map(
    round.players
      .filter((player) => player.playerIndex != null)
      .map((player) => [player.playerIndex!, player.steamId64]),
  );
  const teamColorByIndex = new Map(
    round.players
      .filter((player) => player.playerIndex != null)
      .map((player) => [player.playerIndex!, teamColors[player.teamKey]]),
  );

  const events: RadarReplayEvent[] = [
    ...(round.shots ?? []).map((shot): RadarReplayEvent => ({
      type: 'shot',
      sourcePlayerId: shot.playerSteamId64,
      weapon: shot.weapon,
      atMs: atMs(shot.tick),
      boundary,
    })),
    ...(round.damages ?? []).map((damage): RadarReplayEvent => ({
      type: 'damage',
      sourcePlayerId: damage.victimSteamId64,
      attackerSourceId: damage.attackerSteamId64,
      amount: damage.healthDamage,
      atMs: atMs(damage.tick),
      boundary,
    })),
  ];

  const effects: { startTick: number; endTick: number; utility: RadarUtility }[] = [];
  round.grenades.forEach((row, index) => {
    const position = point(row.effectX, row.effectY, row.effectZ);
    if (row.grenade === 'hegrenade' || row.grenade === 'flashbang') {
      events.push({
        type: 'grenade-detonate',
        sourceEntityId: `det:${round.roundNumber}:${index}:${row.effectTick}`,
        kind: row.grenade,
        position,
        atMs: atMs(row.effectTick),
        boundary,
      });
      return;
    }
    const sourceEntityId = `fx:${round.roundNumber}:${row.grenadeId ?? 'unknown'}:${index}:${row.effectTick}:${row.grenade}`;
    const kind =
      row.grenade === 'molotov' || row.grenade === 'incendiary' ? 'inferno' : row.grenade;
    const endTick =
      row.destroyTick != null && row.destroyTick > row.effectTick
        ? row.destroyTick
        : row.effectTick + EFFECT_SECONDS[row.grenade] * tickrate;
    const effectDurationSeconds = (endTick - row.effectTick) / tickrate;
    const ownerSourceId =
      row.throwerIndex == null ? null : (steamIdByIndex.get(row.throwerIndex) ?? null);
    const color =
      row.throwerIndex == null ? null : (teamColorByIndex.get(row.throwerIndex) ?? null);
    effects.push({
      startTick: row.effectTick,
      endTick,
      utility: {
        sourceEntityId,
        kind,
        phase: 'effect',
        ownerSourceId,
        color,
        position,
        lifetimeSeconds: null,
        effectTimeSeconds: null,
        effectDurationSeconds,
        flames:
          kind === 'inferno'
            ? (row.firePoints ?? []).map(({ x, y, z }, flameIdx) => ({
                sourceFlameId: `${sourceEntityId}:f${flameIdx}`,
                position: point(x, y, z),
              }))
            : [],
      },
    });
  });
  events.sort((a, b) => a.atMs - b.atMs);

  // Do not shift the player grid to accommodate C4 observations between frames.
  const transitions = new Map<number, { atMs: number; bomb: RadarBomb | null }[]>();
  const effectStarts = new Map<number, { atMs: number; utility: RadarUtility }[]>();
  for (const effect of effects) {
    const index = replayFrameIndex(round, effect.startTick);
    if (index == null || effect.startTick === round.startTick + index * round.tickStep) continue;
    const list = effectStarts.get(index) ?? [];
    list.push({
      atMs: atMs(effect.startTick),
      utility: { ...effect.utility, effectTimeSeconds: 0 },
    });
    effectStarts.set(index, list);
  }
  const plant = round.bomb;
  const pickups = new Map<number, RadarBomb | null>();
  // Treat equal ticks in their input order; a later drop cancels a same-tick pickup.
  const actions = [...(round.bombEvents ?? [])].sort((a, b) => a.tick - b.tick);
  const defuses: { start: number; end: number }[] = [];
  let attempt: (typeof actions)[number] | undefined;
  for (const e of actions) {
    if (e.type === 'picked_up') {
      const id = e.actorIndex == null ? undefined : steamIdByIndex.get(e.actorIndex);
      pickups.set(e.tick, id ? { state: 'carried', sourcePlayerId: id, position: null } : null);
    } else if (e.type === 'dropped') pickups.delete(e.tick);
    if (e.type === 'defuse_begin') {
      // Unpaired starts only prove the action at that tick (legacy dumps may omit aborts).
      if (attempt) defuses.push({ start: attempt.tick, end: Math.min(attempt.tick + 1, e.tick) });
      attempt = e;
    } else if (attempt && ['defused', 'defuse_abort', 'exploded'].includes(e.type)) {
      const matched =
        e.type !== 'exploded' && attempt.actorIndex != null && attempt.actorIndex === e.actorIndex;
      defuses.push({
        start: attempt.tick,
        end: matched ? e.tick : Math.min(attempt.tick + 1, e.tick),
      });
      attempt = undefined;
    }
  }
  if (attempt) defuses.push({ start: attempt.tick, end: attempt.tick + 1 });
  const bombAt = (tick: number, carrier: RadarBomb | null): RadarBomb | null => {
    if (plant && tick >= plant.plantTick) {
      const defused = plant.defuseTick != null && tick >= plant.defuseTick;
      const exploded = plant.explodeTick != null && tick >= plant.explodeTick;
      const attempt = defuses.find((d) => d.start <= tick && tick < d.end);
      return {
        state: defused ? 'defused' : exploded ? 'exploded' : attempt ? 'defusing' : 'planted',
        stateSinceMs: atMs(
          defused
            ? plant.defuseTick!
            : exploded
              ? plant.explodeTick!
              : (attempt?.start ?? plant.plantTick),
        ),
        position: point(plant.x, plant.y, plant.z),
      };
    }
    if (pickups.has(tick)) return pickups.get(tick) ?? carrier;
    if (carrier) return carrier;
    const drop = round.groundBombs?.find((row) => tick >= row.startTick && tick < row.endTick);
    return drop
      ? {
          state: 'dropped',
          stateSinceMs: atMs(drop.startTick),
          position: point(drop.x, drop.y, drop.z),
        }
      : null;
  };
  const changes = new Set((round.groundBombs ?? []).flatMap((row) => [row.startTick, row.endTick]));
  for (const tick of pickups.keys()) changes.add(tick);
  for (const d of defuses) {
    changes.add(d.start);
    changes.add(d.end);
  }
  if (plant) {
    changes.add(plant.plantTick);
    if (plant.defuseTick != null) changes.add(plant.defuseTick);
    if (plant.explodeTick != null) changes.add(plant.explodeTick);
  }
  for (const tick of [...changes].sort((a, b) => a - b)) {
    const index = replayFrameIndex(round, tick);
    if (index == null || tick === round.startTick + index * round.tickStep) continue;
    const rows = transitions.get(index) ?? [];
    rows.push({ atMs: atMs(tick), bomb: bombAt(tick, null) });
    transitions.set(index, rows);
  }

  const samples: RadarReplaySample[] = Array.from({ length: round.frameCount }, (_, index) => {
    const tick = round.startTick + index * round.tickStep;
    let bomb: RadarBomb | null = null;
    const players: RadarReplaySample['payload']['players'] = round.players.flatMap((player) => {
      const frame = player.frames[index];
      if (!frame) return [];
      if (frame.tick !== tick) throw new RangeError('Player frame does not match replay grid');
      const position = point(frame.x, frame.y, frame.z);
      if (!bomb && frame.alive && frame.hasBomb) {
        bomb = { state: 'carried', sourcePlayerId: player.steamId64, position };
      }
      const rad = (frame.yaw * Math.PI) / 180;
      return [
        {
          sourcePlayerId: player.steamId64,
          side: player.side === 'ct' ? 'CT' : 'T',
          lifeState: frame.alive ? 'alive' : 'dead',
          position,
          facing: { x: Math.cos(rad), y: -Math.sin(rad) },
          label: playerNumbers[player.steamId64] ?? '',
          color: teamColors[player.teamKey],
          hasDefuseKit: frame.hasDefuseKit ?? undefined,
          health: frame.hp,
          flashed: frame.flashed,
          flashRemainingSeconds: frame.flashRemainingSeconds,
        },
      ];
    });
    bomb = bombAt(tick, bomb);
    const grenades: RadarUtility[] = [];
    round.projectiles.forEach((projectile, projIndex) => {
      const frame = Math.floor((tick - projectile.startTick) / round.tickStep);
      const x = projectile.x[frame];
      const y = projectile.y[frame];
      if (x == null || y == null) return;
      const throwerIndex = projectile.throwerIndex ?? null;
      grenades.push({
        sourceEntityId: `proj:${round.roundNumber}:${projIndex}:${projectile.startTick}:${projectile.grenade}`,
        kind: projectile.grenade === 'incendiary' ? 'incgrenade' : projectile.grenade,
        phase: 'projectile',
        ownerSourceId: throwerIndex == null ? null : (steamIdByIndex.get(throwerIndex) ?? null),
        color: throwerIndex == null ? null : (teamColorByIndex.get(throwerIndex) ?? null),
        position: point(x, y, projectile.z?.[frame]),
        lifetimeSeconds: (tick - projectile.startTick) / tickrate,
        effectTimeSeconds: null,
        flames: [],
      });
    });
    // Preserve the terminal observation. Radar hides expired effects at their exact duration.
    for (const effect of effects) {
      if (tick >= effect.startTick && tick <= effect.endTick) {
        grenades.push({
          ...effect.utility,
          effectTimeSeconds: (tick - effect.startTick) / tickrate,
        });
      }
    }
    return {
      boundary,
      sequence: index,
      sourceTimeMs: atMs(tick),
      activeLayer: mapInfo.layers[0] ?? null,
      sampleGapMs,
      bombTransitions: transitions.get(index),
      effectStarts: effectStarts.get(index),
      payload: { players, bomb, grenades },
    };
  });
  return { mapId: mapDef.id, mapInfo, samples, events };
}
