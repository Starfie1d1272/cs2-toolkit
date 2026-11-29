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
  createRadarMapInfo,
  sampleReplayState,
  type RadarMapInfo,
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

const snap = getLatestSnapshot();
const anubisDef = getMap(snap, 'de_anubis')!;
const anubisInfo: RadarMapInfo = createRadarMapInfo(anubisDef);
const nukeDef = getMap(snap, 'de_nuke')!;
const nukeInfo: RadarMapInfo = createRadarMapInfo(nukeDef);

function buildTimelineFromCs2dfFixture(fixture: Cs2dfRoundFixture): RadarReplayTimeline {
  const calibration = anubisDef.calibration;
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
        phase: 'projectile',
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
          phase: 'effect',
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
          phase: 'effect',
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
      boundary: `round-${fixture.roundNumber}`,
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
        boundary: `round-${fixture.roundNumber}`,
      });
    }
  }
  events.sort((a, b) => (a.atMs ?? 0) - (b.atMs ?? 0));

  return {
    mapId: fixture.mapId,
    mapInfo: anubisInfo,
    layers: ['single'],
    samples,
    events,
  };
}

describe('Deterministic ReplaySampler contract on real cs2df fixture and edge semantics', () => {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const fixturePath = path.join(__dirname, 'fixtures', 'cs2df-round.fixture.json');
  const fixture = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as Cs2dfRoundFixture;
  const timeline = buildTimelineFromCs2dfFixture(fixture);

  it('produces identical RadarRenderState when playing sequentially vs seeking directly to T', () => {
    const sampler = new ReplaySampler(timeline);
    const stepMs = (fixture.tickStep / fixture.tickrate) * 1000; // 125 ms
    const maxTimeMs = (fixture.frameCount - 1) * stepMs;

    const probeTimesMs = [60, 1800, 4200, 6150, 9500, maxTimeMs];
    const sequentialResults = new Map<number, ReturnType<typeof sampleReplayState>>();
    for (let t = 0; t <= maxTimeMs; t += 50) {
      sampler.sample(t, { autoZoom: true });
      for (const probe of probeTimesMs) {
        if (Math.abs(t - probe) < 25 && !sequentialResults.has(probe)) {
          sequentialResults.set(probe, sampler.sample(probe, { autoZoom: true }));
        }
      }
    }

    for (const probe of probeTimesMs) {
      const directSeek = sampleReplayState(timeline, probe, { autoZoom: true });
      const seqSample = sequentialResults.get(probe) ?? sampler.sample(probe, { autoZoom: true });
      expect(directSeek).toEqual(seqSample);
      expect(directSeek.mapId).toBe('de_anubis');
      expect(directSeek.players).toHaveLength(10);
      expect(directSeek.activeMotion).toBe(false);
    }

    // Verify smoke remaining ratio & zero extrapolation past the last sample
    const atSmoke = sampleReplayState(timeline, 6150);
    const activeSmokes = atSmoke.grenades.filter((g) => g.kind === 'smoke' && g.phase === 'effect');
    expect(activeSmokes.length).toBeGreaterThan(0);
    expect(activeSmokes[0]!.smokeRemainingRatio).toBeGreaterThan(0);
    expect(activeSmokes[0]!.smokeRemainingRatio).toBeLessThan(1);

    const atEnd = sampleReplayState(timeline, maxTimeMs);
    const pastEnd = sampleReplayState(timeline, maxTimeMs + 5000);
    expect(pastEnd.players).toEqual(atEnd.players);
  });

  it('interpolates coordinates, shortest angle (359° -> 1°), and z-step jumps without false teleport', () => {
    const angleRad = (deg: number) => (deg * Math.PI) / 180;
    const t: RadarReplayTimeline = {
      mapId: 'de_anubis',
      mapInfo: anubisInfo,
      samples: [
        {
          boundary: 'r1',
          sequence: 1,
          sourceTimeMs: 0,
          activeLayer: 'single',
          payload: {
            players: [
              {
                sourcePlayerId: 'p1',
                side: 'CT',
                lifeState: 'alive',
                // Step/jump: z changes by 48 world units over 125ms (well within 160 + 1100*0.125 = 297.5)
                position: { x: 0.4, y: 0.5, layer: 'single', z: 10 },
                facing: { x: Math.cos(angleRad(359)), y: Math.sin(angleRad(359)) },
              },
            ],
            bomb: null,
            grenades: [],
          },
        },
        {
          boundary: 'r1',
          sequence: 2,
          sourceTimeMs: 125,
          activeLayer: 'single',
          payload: {
            players: [
              {
                sourcePlayerId: 'p1',
                side: 'CT',
                lifeState: 'alive',
                position: { x: 0.42, y: 0.52, layer: 'single', z: 58 },
                facing: { x: Math.cos(angleRad(1)), y: Math.sin(angleRad(1)) },
              },
            ],
            bomb: null,
            grenades: [],
          },
        },
      ],
    };

    const mid = sampleReplayState(t, 62.5);
    const p1 = mid.players[0]!;
    expect(p1.position.x).toBeCloseTo(0.41, 6);
    expect(p1.position.y).toBeCloseTo(0.51, 6);
    expect(p1.position.z).toBeCloseTo(34, 6);
    // 359 -> 1 shortest angle midpoint is 360 (0 deg), not 180 deg!
    const wrappedAngle = ((p1.angleDeg % 360) + 360) % 360;
    expect(Math.min(wrappedAngle, 360 - wrappedAngle)).toBeLessThan(0.01);
  });

  it('isolates cross-round events, prevents projectile ID reuse trail stitching, and handles smoke first tick & kill', () => {
    const t: RadarReplayTimeline = {
      mapId: 'de_nuke',
      mapInfo: nukeInfo,
      layers: ['default', 'lower'],
      samples: [
        // Round 4 sample with projectile g1
        {
          boundary: 'r4',
          sequence: 1,
          sourceTimeMs: 100,
          activeLayer: 'default',
          payload: {
            players: [
              {
                sourcePlayerId: 'p1',
                side: 'CT',
                lifeState: 'alive',
                position: { x: 0.5, y: 0.5, layer: 'default', z: -100 },
                facing: { x: 1, y: 0 },
              },
            ],
            bomb: null,
            grenades: [
              {
                sourceEntityId: 'g-reused',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.2, y: 0.2, layer: 'default' },
                lifetimeSeconds: 1.5,
                effectTimeSeconds: null,
                phase: 'projectile',
                flames: [],
              },
            ],
          },
        },
        // Round 5 sample with same entity ID g-reused (new throw), smoke at first tick (effectTimeSeconds === 0), and killed player
        {
          boundary: 'r5',
          sequence: 2,
          sourceTimeMs: 200,
          activeLayer: 'lower',
          payload: {
            players: [
              {
                sourcePlayerId: 'p1',
                side: 'CT',
                lifeState: 'dead',
                position: { x: 0.55, y: 0.55, layer: 'lower', z: -600 },
                facing: null,
              },
            ],
            bomb: null,
            grenades: [
              {
                sourceEntityId: 'g-reused',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.7, y: 0.7, layer: 'lower' },
                lifetimeSeconds: 0.1,
                effectTimeSeconds: null,
                phase: 'projectile',
                flames: [],
              },
              {
                sourceEntityId: 'smoke-first-tick',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.6, y: 0.6, layer: 'lower' },
                lifetimeSeconds: 1.0,
                effectTimeSeconds: 0,
                phase: 'effect',
                flames: [],
              },
            ],
          },
        },
        // Round 5 sample where smoke is still in payload but expired (>20s / terminal)
        {
          boundary: 'r5',
          sequence: 3,
          sourceTimeMs: 25000,
          activeLayer: 'lower',
          payload: {
            players: [],
            bomb: null,
            grenades: [
              {
                sourceEntityId: 'smoke-first-tick',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.6, y: 0.6, layer: 'lower' },
                lifetimeSeconds: 22.0,
                effectTimeSeconds: 20.5,
                phase: 'terminal',
                flames: [],
              },
              // Same-round ID reuse: new throw with lifetimeSeconds restarted to 0.05
              {
                sourceEntityId: 'g-reused',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.25, y: 0.25, layer: 'lower' },
                lifetimeSeconds: 0.05,
                effectTimeSeconds: null,
                phase: 'projectile',
                flames: [],
              },
            ],
          },
        },
        // Round 5 sample 4: same-round ID reuse next tick
        {
          boundary: 'r5',
          sequence: 4,
          sourceTimeMs: 25125,
          activeLayer: 'lower',
          payload: {
            players: [],
            bomb: null,
            grenades: [
              {
                sourceEntityId: 'g-reused',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.26, y: 0.26, layer: 'lower' },
                lifetimeSeconds: 0.175,
                effectTimeSeconds: null,
                phase: 'projectile',
                flames: [],
              },
            ],
          },
        },
      ],
      events: [
        {
          type: 'damage',
          sourcePlayerId: 'p1',
          amount: 50,
          atMs: 180,
          boundary: 'r4',
        },
      ],
    };

    const atR5 = sampleReplayState(t, 200);
    // Cross-round event from r4 must NOT bleed into r5!
    expect(atR5.players[0]!.lifeState).toBe('dead');
    expect(atR5.players[0]!.position.layer).toBe('lower');
    expect(atR5.players[0]!.damageAlpha).toBe(0);
    expect(atR5.activeLayer).toBe('lower');

    // Reused projectile ID must NOT contain r4 point (0.2, 0.2) in its trail
    const proj = atR5.grenades.find((g) => g.sourceEntityId === 'g-reused')!;
    expect(proj.trail).toHaveLength(1);
    expect(proj.trail[0]!.x).toBe(0.7);

    // Smoke first tick (effectTimeSeconds === 0, phase === 'effect') is visible immediately
    const smoke = atR5.grenades.find((g) => g.sourceEntityId === 'smoke-first-tick')!;
    expect(smoke.phase).toBe('effect');
    expect(smoke.enterAlpha).toBeGreaterThan(0);
    expect(smoke.smokeRemainingRatio).toBe(1);

    // After 20s smoke is filtered out even when still present in sample payload
    const afterExpire = sampleReplayState(t, 25000);
    expect(
      afterExpire.grenades.filter((g) => g.sourceEntityId === 'smoke-first-tick'),
    ).toHaveLength(0);
    // Same-round ID reuse at t=25062.5 interpolates 0.25 -> 0.26 (0.255), without stitching from t=200 (0.7)
    const reusedMid = sampleReplayState(t, 25062.5);
    const reusedProj = reusedMid.grenades.find((g) => g.sourceEntityId === 'g-reused')!;
    expect(reusedProj.position.x).toBeCloseTo(0.255, 6);
    expect(reusedProj.trail.some((pt) => pt.x === 0.7)).toBe(false);

    // Unknown historical map rejects rendering
    const unknownHist = sampleReplayState(
      { mapId: 'de_nuke', calibrationRevision: 'missing-build', samples: [] },
      0,
      { resolveMap: () => null },
    );
    expect(unknownHist.mapId).toBeNull();
    expect(unknownHist.diagnostic?.code).toBe('unsupported-map');
  });

  it('rejects interpolation and trail stitching when same-round adjacent samples reuse an entity ID (only lifetimeSeconds resets)', () => {
    const t: RadarReplayTimeline = {
      mapId: 'de_anubis',
      mapInfo: anubisInfo,
      samples: [
        {
          boundary: 'r1',
          sequence: 1,
          sourceTimeMs: 1000,
          activeLayer: 'single',
          payload: {
            players: [],
            bomb: null,
            grenades: [
              {
                sourceEntityId: 'g-reused',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.4, y: 0.4, layer: 'single' },
                lifetimeSeconds: 1.8,
                effectTimeSeconds: null,
                phase: 'projectile',
                flames: [],
              },
            ],
          },
        },
        {
          boundary: 'r1',
          sequence: 2,
          sourceTimeMs: 1125,
          activeLayer: 'single',
          payload: {
            players: [],
            bomb: null,
            grenades: [
              {
                sourceEntityId: 'g-reused',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.41, y: 0.41, layer: 'single' },
                lifetimeSeconds: 0.05,
                effectTimeSeconds: null,
                phase: 'projectile',
                flames: [],
              },
            ],
          },
        },
        {
          boundary: 'r1',
          sequence: 3,
          sourceTimeMs: 1250,
          activeLayer: 'single',
          payload: {
            players: [],
            bomb: null,
            grenades: [
              {
                sourceEntityId: 'g-reused',
                kind: 'smoke',
                ownerSourceId: 'p1',
                position: { x: 0.42, y: 0.42, layer: 'single' },
                lifetimeSeconds: 0.175,
                effectTimeSeconds: null,
                phase: 'projectile',
                flames: [],
              },
            ],
          },
        },
      ],
    };

    // Midpoint between old throw (t=1000, x=0.40) and new throw (t=1125, x=0.41) must NOT interpolate
    const midOldToNew = sampleReplayState(t, 1062.5);
    const oldProj = midOldToNew.grenades.find((g) => g.sourceEntityId === 'g-reused')!;
    expect(oldProj.position.x).toBe(0.4);
    expect(oldProj.position.y).toBe(0.4);

    // On the new throw (t=1187.5), trail must NOT stitch the old point (0.40, 0.40)
    const midNew = sampleReplayState(t, 1187.5);
    const newProj = midNew.grenades.find((g) => g.sourceEntityId === 'g-reused')!;
    expect(newProj.position.x).toBeCloseTo(0.415, 6);
    expect(newProj.trail.some((pt) => pt.x === 0.4 && pt.y === 0.4)).toBe(false);
  });
});
