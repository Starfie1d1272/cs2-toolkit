import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  classifyMapLayer,
  getLatestSnapshot,
  getMap,
  worldToNormalized,
} from '@cs2-toolkit/game-data';
import {
  ReplaySampler,
  sampleReplayState,
  type RadarReplaySample,
  type RadarReplayTimeline,
  type RadarUtility,
  type RadarVisualEvent,
} from '../src/index.js';

interface Cs2dfRoundFixture {
  schemaVersion: string;
  mapId: string;
  tickrate: number;
  roundNumber: number;
  startTick: number;
  tickStep: number;
  frameCount: number;
  players: {
    id: string;
    label: string;
    side: 'CT' | 'T';
    x: number[];
    y: number[];
    z: number[];
    yaw: number[];
    hp: number[];
    flash: number[];
  }[];
  projectiles: {
    id: string;
    grenade: string;
    throwerId: string;
    startTick: number;
    x: number[];
    y: number[];
    z: number[];
  }[];
  grenades: {
    grenadeId: string;
    grenade: string;
    throwerId: string;
    throwTick: number;
    effectTick: number | null;
    destroyTick: number | null;
    effectPosition: { x: number; y: number; z: number } | null;
  }[];
  bombs: {
    tick: number;
    type: string;
    actorId: string | null;
    position: { x: number; y: number; z: number } | null;
  }[];
  damages: {
    tick: number;
    victimId: string;
    attackerId: string | null;
    dmgHealth: number;
  }[];
}

function buildTimelineFromCs2dfFixture(fixture: Cs2dfRoundFixture): RadarReplayTimeline {
  const snap = getLatestSnapshot();
  const mapDef = getMap(snap, fixture.mapId)!;
  const calibration = mapDef.calibration;
  const msPerTick = 1000 / fixture.tickrate;
  const tickToMs = (tick: number) => (tick - fixture.startTick) * msPerTick;

  const samples: RadarReplaySample[] = [];
  for (let i = 0; i < fixture.frameCount; i += 1) {
    const tick = fixture.startTick + i * fixture.tickStep;
    const sourceTimeMs = tickToMs(tick);

    const players = fixture.players.map((p) => {
      const hp = p.hp[i] ?? 0;
      const yawRad = (((p.yaw[i] ?? 0) / 10) * Math.PI) / 180;
      const norm = worldToNormalized({ x: p.x[i]!, y: p.y[i]! }, calibration);
      const layer = classifyMapLayer(p.z[i]!, calibration);
      return {
        sourcePlayerId: p.id,
        side: p.side,
        lifeState: (hp > 0 ? 'alive' : 'dead') as 'alive' | 'dead',
        position: { x: norm.x, y: norm.y, layer, z: p.z[i]! },
        facing: hp > 0 ? { x: Math.cos(yawRad), y: Math.sin(yawRad) } : null,
        label: p.label,
        health: hp,
        flashAmount: Math.min(255, Math.round(((p.flash[i] ?? 0) / 50) * 255)),
      };
    });

    const grenades: RadarUtility[] = [];
    for (const pr of fixture.projectiles) {
      const prIdx = Math.floor((tick - pr.startTick) / fixture.tickStep);
      if (prIdx < 0 || prIdx >= pr.x.length) continue;
      const norm = worldToNormalized({ x: pr.x[prIdx]!, y: pr.y[prIdx]! }, calibration);
      const layer = classifyMapLayer(pr.z[prIdx]!, calibration);
      grenades.push({
        sourceEntityId: pr.id,
        kind: pr.grenade === 'molotov' || pr.grenade === 'incendiary' ? 'firebomb' : pr.grenade,
        ownerSourceId: pr.throwerId,
        position: { x: norm.x, y: norm.y, layer, z: pr.z[prIdx]! },
        lifetimeSeconds: (tick - pr.startTick) / fixture.tickrate,
        effectTimeSeconds: null,
        moving: true,
        flames: [],
      });
    }

    for (const g of fixture.grenades) {
      if (g.effectTick == null || g.effectPosition == null) continue;
      if (tick < g.effectTick || (g.destroyTick != null && tick > g.destroyTick)) continue;
      const norm = worldToNormalized(g.effectPosition, calibration);
      const layer = classifyMapLayer(g.effectPosition.z, calibration);
      if (g.grenade === 'smoke') {
        grenades.push({
          sourceEntityId: g.grenadeId,
          kind: 'smoke',
          ownerSourceId: g.throwerId,
          position: { x: norm.x, y: norm.y, layer, z: g.effectPosition.z },
          lifetimeSeconds: (tick - g.throwTick) / fixture.tickrate,
          effectTimeSeconds: (tick - g.effectTick) / fixture.tickrate,
          moving: false,
          flames: [],
        });
      } else if (g.grenade === 'molotov' || g.grenade === 'incendiary') {
        grenades.push({
          sourceEntityId: `inferno-${g.grenadeId}`,
          kind: 'inferno',
          ownerSourceId: g.throwerId,
          position: { x: norm.x, y: norm.y, layer, z: g.effectPosition.z },
          lifetimeSeconds: (tick - g.effectTick) / fixture.tickrate,
          effectTimeSeconds: (tick - g.effectTick) / fixture.tickrate,
          moving: false,
          flames: [
            {
              sourceFlameId: `f-${g.grenadeId}`,
              position: { x: norm.x, y: norm.y, layer, z: g.effectPosition.z },
            },
          ],
        });
      }
    }

    // Latest bomb state up to this tick
    let bomb = null;
    for (const b of fixture.bombs) {
      if (b.tick > tick) break;
      if (b.type === 'dropped' && b.position) {
        const norm = worldToNormalized(b.position, calibration);
        bomb = {
          position: { x: norm.x, y: norm.y, layer: classifyMapLayer(b.position.z, calibration) },
          state: 'dropped',
          sourcePlayerId: null,
        };
      } else if (b.type === 'picked_up' && b.actorId) {
        const carrier = players.find((p) => p.sourcePlayerId === b.actorId);
        bomb = {
          position: carrier?.position ?? null,
          state: 'carried',
          sourcePlayerId: b.actorId,
        };
      }
    }

    samples.push({
      boundary: `round-${fixture.roundNumber}`,
      sequence: i + 1,
      sampleSequence: i + 1,
      sourceTimeMs,
      activeLayer: 'single',
      sampleGapMs: 500,
      payload: {
        players,
        bomb,
        grenades,
        playersComplete: true,
        retainEffectAnchors: true,
      },
    });
  }

  const events: RadarVisualEvent[] = [];
  for (const d of fixture.damages) {
    events.push({
      type: 'damage',
      sourcePlayerId: d.victimId,
      attackerSourceId: d.attackerId,
      amount: d.dmgHealth,
      atMs: tickToMs(d.tick),
    });
  }
  for (const g of fixture.grenades) {
    if (g.effectTick != null && g.effectPosition != null) {
      const norm = worldToNormalized(g.effectPosition, calibration);
      const layer = classifyMapLayer(g.effectPosition.z, calibration);
      const kind =
        g.grenade === 'molotov' || g.grenade === 'incendiary'
          ? 'firebomb'
          : (g.grenade as 'smoke' | 'flashbang' | 'hegrenade' | 'decoy');
      events.push({
        type: 'grenade-detonate',
        sourceEntityId: g.grenadeId,
        kind,
        position: { x: norm.x, y: norm.y, layer },
        atMs: tickToMs(g.effectTick),
      });
    }
  }
  events.sort((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0));

  return {
    mapId: fixture.mapId,
    layers: ['single'],
    samples,
    events,
  };
}

describe('Deterministic ReplaySampler contract on real cs2df fixture', () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const fixturePath = path.join(__dirname, 'fixtures', 'cs2df-round.fixture.json');
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as Cs2dfRoundFixture;
  const timeline = buildTimelineFromCs2dfFixture(fixture);

  it('produces identical RadarRenderState when playing sequentially vs seeking directly to T', () => {
    const sampler = new ReplaySampler(timeline);
    const stepMs = (fixture.tickStep / fixture.tickrate) * 1000; // 125 ms (8 Hz)
    const maxTimeMs = (fixture.frameCount - 1) * stepMs;

    // Probe sub-sample timestamps across active smoke, inferno, projectile trails, and damage events.
    const probeTimesMs = [
      60, // between sample 0 and 1
      1800, // during molotov flight
      4200, // during active inferno
      6150, // during active smoke + projectile trails + bomb pickup
      9500, // late window with active smoke remaining time
      maxTimeMs, // final sample (zero extrapolation)
    ];

    const sequentialResults = new Map<number, ReturnType<typeof sampleReplayState>>();
    for (let t = 0; t <= maxTimeMs; t += 50) {
      const state = sampler.sample(t, { autoZoom: true });
      for (const probe of probeTimesMs) {
        if (Math.abs(t - probe) < 25 && !sequentialResults.has(probe)) {
          // Sample at exact probe timestamp during sequential pass
          sequentialResults.set(probe, sampler.sample(probe, { autoZoom: true }));
        }
      }
      void state;
    }

    for (const probe of probeTimesMs) {
      const directSeek = sampleReplayState(timeline, probe, { autoZoom: true });
      const seqSample = sequentialResults.get(probe) ?? sampler.sample(probe, { autoZoom: true });
      expect(directSeek).toEqual(seqSample);
      expect(directSeek.mapId).toBe('de_anubis');
      expect(directSeek.players).toHaveLength(10);
      expect(directSeek.activeMotion).toBe(false);
    }

    // Verify smoke remaining ratio & projectile trail reconstruction at 6150 ms
    const atSmoke = sampleReplayState(timeline, 6150);
    const activeSmokes = atSmoke.grenades.filter((g) => g.kind === 'smoke' && g.phase === 'effect');
    expect(activeSmokes.length).toBeGreaterThan(0);
    expect(activeSmokes[0]!.smokeRemainingRatio).toBeGreaterThan(0);
    expect(activeSmokes[0]!.smokeRemainingRatio).toBeLessThan(1);

    // Verify zero extrapolation past the last sample
    const atEnd = sampleReplayState(timeline, maxTimeMs);
    const pastEnd = sampleReplayState(timeline, maxTimeMs + 5000);
    expect(pastEnd.players).toEqual(atEnd.players);
  });
});
