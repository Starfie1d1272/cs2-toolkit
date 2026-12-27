import { describe, expect, it } from 'vitest';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { createRadarMapInfo } from '@cs2-toolkit/radar';
import {
  buildRadarReplayTimeline,
  createReplaySampler,
  deriveReplayClock,
  replayEndTick,
  replayFrameIndex,
  ReplayPlaybackClock,
  selectActiveGroundDefusers,
  type ReplayRound,
} from '../src/index.js';
import { damageHeatmapPoints } from '../src/heatmap.js';

const map = getMap(getLatestSnapshot(), 'de_nuke')!;
const point = { x: map.calibration.posX + 100, y: map.calibration.posY - 100, z: -500 };
const player = { ...point, yaw: 90, alive: true, flashed: false, hasBomb: false, hp: 100 };
const fire = {
  grenade: 'molotov' as const,
  effectTick: 100,
  destroyTick: 108,
  effectX: point.x,
  effectY: point.y,
};
const round: ReplayRound = {
  sourceId: 'zip-a',
  roundNumber: 1,
  startTick: 100,
  tickStep: 4,
  frameCount: 3,
  targetEndTick: 120,
  players: [
    {
      steamId64: 'a',
      side: 't',
      teamKey: 'A',
      frames: [100, 104, 108].map((tick) => ({ ...player, tick })),
    },
  ],
  bomb: { ...point, plantTick: 104, defuseTick: 108, explodeTick: null },
  grenades: [fire, { ...fire, firePoints: [point] }],
  projectiles: [],
  groundDefusers: [{ ...point, startTick: 104, endTick: 108, inferred: true }],
};
const input = { sourceId: 'zip-a', round, tickrate: 32, map };

describe('single round playback', () => {
  it('isolates source and calibration, retains real samples and resolves concurrent effects on seek', () => {
    const timeline = buildRadarReplayTimeline(input);
    expect(timeline.samples.map((s) => s.sourceTimeMs)).toEqual([0, 125, 250]);
    expect(timeline.samples[0]!.payload.grenades.map((g) => g.position?.layer)).toEqual([
      'unknown',
      'unknown',
    ]);
    const sampler = createReplaySampler(input);
    const first = sampler.sample(125);
    expect(first.players[0]?.angleDeg).toBeCloseTo(-90);
    expect(first.players[0]?.position.layer).toBe('lower');
    expect(first.grenades.map((g) => g.infernoApproximate)).toEqual([true, false]);
    expect(first.bomb?.state).toBe('planted');
    expect(selectActiveGroundDefusers(round, 104)).toHaveLength(1);
    expect(selectActiveGroundDefusers(round, 108)).toHaveLength(0);
    expect(sampler.sample(250).grenades).toHaveLength(0);
    expect(sampler.sample(625).bomb?.state).toBe('defused');
    expect(replayFrameIndex(round, replayEndTick(round))).toBe(2);
    expect(sampler.sample(125)).toEqual(first);
    expect(() => createReplaySampler({ ...input, sourceId: 'zip-b' })).toThrow(RangeError);
    expect(() =>
      createReplaySampler({
        ...input,
        mapInfo: { ...createRadarMapInfo(map), calibrationSha256: 'other' },
      }),
    ).toThrow(RangeError);
  });
  it('applies C4 changes between observations and after the last frame without inserting samples', () => {
    const facts = {
      ...round,
      bomb: { ...point, plantTick: 105, defuseTick: null, explodeTick: 115 },
      groundBombs: [{ ...point, startTick: 101, endTick: 103 }],
    };
    const sampler = createReplaySampler({ ...input, round: facts });
    const at = (tick: number) => sampler.sample(((tick - 100) * 1000) / 32);
    expect(at(101).bomb?.state).toBe('dropped');
    expect(at(103).bomb).toBeNull();
    expect(at(105).bomb?.state).toBe('planted');
    expect(at(115).bomb).toMatchObject({ state: 'exploded', exploding: true });
    expect(at(115).sourceTimeMs).toBe(250);
    expect(at(114).bomb?.state).toBe('planted');
    expect(at(104).bomb).toBeNull();
  });

  it('seeks to observed sub-frame utility and C4 actions without inventing slots or owners', () => {
    const event = (
      tick: number,
      type: NonNullable<ReplayRound['bombEvents']>[number]['type'],
      actorIndex: number | null = 0,
    ) => ({ tick, type, actorIndex, position: point });
    const facts: ReplayRound = {
      ...round,
      players: round.players.map((p) => ({ ...p, playerIndex: 0 })),
      grenades: [{ ...fire, effectTick: 101, destroyTick: 103 }],
      groundBombs: [{ ...point, startTick: 100, endTick: 102 }],
      bomb: { ...point, plantTick: 104, defuseTick: null, explodeTick: 117 },
      bombEvents: [
        event(102, 'picked_up'),
        event(105, 'defuse_begin'),
        event(109, 'defuse_abort'),
        event(112, 'defuse_begin'),
      ],
    };
    const timeline = buildRadarReplayTimeline({ ...input, round: facts });
    expect(timeline.samples).toHaveLength(3);
    const sampler = createReplaySampler({ ...input, round: facts });
    const at = (tick: number) => sampler.sample(((tick - 100) * 1000) / 32);
    expect(at(100).grenades).toHaveLength(0);
    expect(at(101).grenades).toHaveLength(1);
    expect(at(103).grenades).toHaveLength(0);
    expect(at(102).players[0]?.bombCarrier).toBe(true);
    expect(at(108).bomb?.state).toBe('defusing');
    expect(at(109).bomb?.state).toBe('planted');
    expect(at(112).bomb?.state).toBe('defusing');
    expect(at(113).bomb?.state).toBe('planted');
    expect(at(117).bomb?.state).toBe('exploded');
    expect(at(101).grenades).toHaveLength(1);
    const unknown = createReplaySampler({
      ...input,
      round: { ...facts, bombEvents: [event(102, 'picked_up', null)] },
    });
    expect(unknown.sample(62.5).players[0]?.bombCarrier).toBe(false);
  });

  it('distinguishes a controlled echo from a seek to the same rounded tick', () => {
    const clock = new ReplayPlaybackClock(100, 625, 32);
    const state = { tick: 100, playing: true, speed: 1 };
    clock.sync(state, 0);
    const next = clock.advance(128)!;
    clock.sync({ ...state, ...next }, 128);
    expect(clock.timeMs).toBe(128);
    clock.seek(next.tick, 130);
    expect(clock.timeMs).toBe(125);
    clock.sync({ ...state, ...next, playing: false }, 130);
    expect(clock.advance(400)).toBeNull();
    clock.sync({ ...state, ...next, speed: 2 }, 400);
    expect(clock.advance(650)).toEqual({ tick: 120, playing: false });
    const rules = { roundSeconds: 90, bombSeconds: 30 };
    const facts = { ...round, freezeEndTick: 101 };
    expect(deriveReplayClock(facts, 108, 32, rules, 'event')).toMatchObject({
      phase: 'bomb',
      secondsRemaining: 29.875,
      durationSource: 'standard',
    });
    expect(deriveReplayClock(facts, 108, 32, rules)).toMatchObject({
      phase: 'round-end',
      nextRound: true,
    });
  });
  it('keeps missing damage distinct from zero and counts only located positive enemy HP at each endpoint', () => {
    expect(damageHeatmapPoints({}, 'victim')).toBeNull();
    expect(damageHeatmapPoints({ damages: [] }, 'victim')).toEqual([]);
    const hit = {
      tick: 105,
      victimSteamId64: 'v',
      attackerSteamId64: 'a',
      victimPosition: point,
      healthDamage: 7,
      enemy: true,
    };
    const facts = {
      damages: [
        hit,
        { ...hit, enemy: null },
        { ...hit, enemy: false },
        { ...hit, healthDamage: 0 },
      ],
    };
    expect(damageHeatmapPoints(facts, 'attacker')).toEqual([]);
    expect(damageHeatmapPoints(facts, 'victim')).toEqual([
      { ...point, tick: 105, steamId64: 'v', healthDamage: 7 },
    ]);
  });
});
