import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  aggregatePerformanceProjections,
  aggregatePerformanceStats,
  aggregateWeaponStats,
  collectPerformanceProjection,
  PERFORMANCE_PROJECTION_VERSION,
  remapPerformanceProjection,
  scopePerformanceProjectionToTeam,
} from '../src/index.js';
import type {
  PerformanceMapFacts,
  PerformancePlayerRoundFact,
  PerformanceUtilityFact,
  PerformanceProjection,
  WeaponMapFacts,
} from '../src/index.js';

interface PerformanceGolden {
  source?: Record<string, string>;
  projection: PerformanceProjection;
  expectedAnalytics: unknown;
}

function utility(overrides: Partial<PerformanceUtilityFact> = {}): PerformanceUtilityFact {
  return {
    flashesThrown: 1,
    enemyBlindSeconds: 1.25,
    teamBlindSeconds: 2.5,
    enemyBlindVictims: 1,
    flashAssists: 0,
    heThrows: 0,
    heDamage: 0,
    fireThrows: 0,
    fireDamage: 0,
    smokesThrown: 0,
    utilityKills: 0,
    utilityDamage: 0,
    ...overrides,
  };
}

function playerRound(
  playerEntityKey: string,
  teamEntityKey: string,
  side: 't' | 'ct',
  teamWonRound: boolean,
  openingDuel: 'won' | 'lost',
  overrides: Partial<PerformancePlayerRoundFact> = {},
): PerformancePlayerRoundFact {
  return {
    roundSeq: 1,
    playerEntityKey,
    teamEntityKey,
    side,
    teamWonRound,
    kills: playerEntityKey === 'player-a' ? 1 : 0,
    deaths: 0,
    assists: 0,
    damage: 100,
    headshots: playerEntityKey === 'player-a' ? 1 : 0,
    survived: true,
    kast: true,
    tradeKills: 0,
    tradedDeaths: 0,
    openingDuel,
    clutch: null,
    utility: utility(),
    ...overrides,
  };
}

function performanceFacts(
  mapKey = 'map-1',
  matchKey = 'match-1',
  options: { teamAWins?: boolean; mapName?: string } = {},
): PerformanceMapFacts {
  const teamAWins = options.teamAWins ?? true;
  return {
    semanticProfile: 'fixture/1',
    analysisVersion: 'analysis/1',
    mapKey,
    matchKey,
    mapName: options.mapName ?? 'de_mirage',
    teamEntityKeys: { teamA: 'team-a', teamB: 'team-b' },
    playerRounds: [
      playerRound('player-a', 'team-a', 't', teamAWins, 'won'),
      playerRound('player-b', 'team-b', 'ct', !teamAWins, 'lost', {
        kills: 0,
        headshots: 0,
        utility: utility({
          flashesThrown: 0,
          enemyBlindSeconds: 0,
          teamBlindSeconds: 0,
          enemyBlindVictims: 0,
        }),
      }),
    ],
    objectives: [
      {
        roundSeq: 1,
        type: 'planted',
        playerEntityKey: 'player-a',
        teamEntityKey: 'team-a',
        side: 't',
        teamWonRound: teamAWins,
      },
    ],
    playerWeapons: [
      {
        playerEntityKey: 'player-a',
        teamEntityKey: 'team-a',
        weapon: 'ak47',
        kills: 1,
        headshotKills: 1,
      },
    ],
  };
}

function normalizeLegacyRatios(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(normalizeLegacyRatios);
  if (typeof value !== 'object' || value === null) return value;
  const row = value as Record<string, unknown>;
  if (
    Object.keys(row).length === 3 &&
    Object.hasOwn(row, 'successes') &&
    Object.hasOwn(row, 'attempts') &&
    Object.hasOwn(row, 'rate')
  ) {
    return {
      numerator: row.successes,
      denominator: row.attempts,
      value: row.rate,
    };
  }
  return Object.fromEntries(
    Object.entries(row).map(([key, item]) => [key, normalizeLegacyRatios(item)]),
  );
}

function expectEquivalent(actual: unknown, expected: unknown, path = '$'): void {
  if (typeof actual === 'number' && typeof expected === 'number') {
    if (Number.isInteger(actual) && Number.isInteger(expected)) {
      expect(actual, path).toBe(expected);
    } else {
      expect(Math.abs(actual - expected), path).toBeLessThanOrEqual(1e-10);
    }
    return;
  }
  if (Array.isArray(actual) || Array.isArray(expected)) {
    expect(Array.isArray(actual), path).toBe(Array.isArray(expected));
    expect(actual).toHaveLength((expected as unknown[]).length);
    for (let index = 0; index < (expected as unknown[]).length; index += 1)
      expectEquivalent(
        (actual as unknown[])[index],
        (expected as unknown[])[index],
        `${path}[${index}]`,
      );
    return;
  }
  if (
    typeof actual === 'object' &&
    actual !== null &&
    typeof expected === 'object' &&
    expected !== null
  ) {
    const actualRow = actual as Record<string, unknown>;
    const expectedRow = expected as Record<string, unknown>;
    expect(Object.keys(actualRow).sort(), path).toEqual(Object.keys(expectedRow).sort());
    for (const key of Object.keys(expectedRow))
      expectEquivalent(actualRow[key], expectedRow[key], `${path}.${key}`);
    return;
  }
  expect(actual, path).toBe(expected);
}

describe('performance aggregation and v1 projections', () => {
  it('round-trips projections and matches aggregation of frozen facts', () => {
    const facts = performanceFacts();
    const projection = collectPerformanceProjection(facts);
    const restored = JSON.parse(JSON.stringify(projection)) as PerformanceProjection;

    expect(projection.version).toBe(PERFORMANCE_PROJECTION_VERSION);
    expect(aggregatePerformanceProjections([restored])).toEqual(aggregatePerformanceStats([facts]));
  });

  it('aggregates multiple maps and remaps team and player identities', () => {
    const first = performanceFacts();
    const second = performanceFacts('map-2', 'match-2', { mapName: 'de_nuke' });
    const third = performanceFacts('map-3', 'match-3', {
      mapName: 'de_ancient',
      teamAWins: false,
    });
    const facts = [first, second, third];
    const projections = facts.map((mapFacts) => collectPerformanceProjection(mapFacts));
    const combined = aggregatePerformanceProjections(projections);
    const reversed = aggregatePerformanceProjections([...projections].reverse());
    expect(combined).toEqual(aggregatePerformanceStats(facts));
    expect(reversed).toEqual(combined);
    expect(combined.totals).toMatchObject({ matchCount: 3, mapCount: 3, roundCount: 3 });
    expect(
      combined.players.find((player) => player.player.entityKey === 'player-a')?.mapCount,
    ).toBe(3);

    const remapped = remapPerformanceProjection(collectPerformanceProjection(first), {
      teamEntityKey: (key) => `club:${key}`,
      playerEntityKey: (key, team) => `${team}:${key}`,
    });
    const remappedStats = aggregatePerformanceProjections([remapped]);
    expect(remappedStats.teams.map((team) => team.team.entityKey)).toEqual([
      'club:team-a',
      'club:team-b',
    ]);
    expect(remappedStats.players.map((player) => player.player.entityKey)).toEqual([
      'team-a:player-a',
      'team-b:player-b',
    ]);
  });

  it('scopes one team contribution while preserving its opening conversion', () => {
    const projection = collectPerformanceProjection(performanceFacts());
    const scoped = scopePerformanceProjectionToTeam(projection, 'team-a');
    const stats = aggregatePerformanceProjections([scoped]);

    expect(stats.players.map((player) => player.player.entityKey)).toEqual(['player-a']);
    expect(stats.totals.opening.conversionRate).toEqual({ numerator: 1, denominator: 1, value: 1 });
    expect(stats.teams.find((team) => team.team.entityKey === 'team-a')?.roundCount).toBe(1);
    expect(stats.teams.find((team) => team.team.entityKey === 'team-b')?.roundCount).toBe(0);

    const comebackFacts = performanceFacts('map-3', 'match-3', { teamAWins: false });
    const comeback = scopePerformanceProjectionToTeam(
      collectPerformanceProjection(comebackFacts),
      'team-b',
    );
    expect(aggregatePerformanceProjections([comeback]).totals.opening.comebackRate).toEqual({
      numerator: 1,
      denominator: 1,
      value: 1,
    });
  });

  it('retains negative numerators and returns null for a zero denominator', () => {
    const stats = aggregatePerformanceStats([performanceFacts()]);
    const netBlind = stats.players.find((player) => player.player.entityKey === 'player-a')!.slices
      .overall.utility.netBlindSecondsPerFlash;
    expect(netBlind).toEqual({ numerator: -1.25, denominator: 1, value: -1.25 });
    expect(aggregatePerformanceStats([]).totals.utility.netBlindSecondsPerFlash).toEqual({
      numerator: 0,
      denominator: 0,
      value: null,
    });
  });

  it('matches the anonymized historical v1 projection and frozen legacy output', () => {
    // The fixture is frozen from the old @cs2dak/tournament projection implementation.
    const golden = JSON.parse(
      readFileSync(new URL('./fixtures/performance-projection-v1.json', import.meta.url), 'utf8'),
    ) as PerformanceGolden;
    if (golden.source !== undefined)
      expect(golden.source.projectionVersion).toEqual(expect.any(String));
    const deserialized = JSON.parse(JSON.stringify(golden.projection)) as PerformanceProjection;
    const actual = aggregatePerformanceProjections([deserialized]);
    const expected = normalizeLegacyRatios(golden.expectedAnalytics);
    expectEquivalent(actual, expected);
  });

  it('rejects mixed semantic profiles and remaps that collapse identities', () => {
    const first = collectPerformanceProjection(performanceFacts());
    const second = {
      ...collectPerformanceProjection(performanceFacts('map-2', 'match-2')),
      semanticProfile: 'fixture/2',
    };
    expect(() => aggregatePerformanceProjections([first, second])).toThrow(
      /mixed semantic profile/,
    );
    expect(() =>
      remapPerformanceProjection(first, {
        teamEntityKey: () => 'same-team',
        playerEntityKey: () => 'same-player',
      }),
    ).toThrow(/preserve distinct/);
  });

  it('aggregates narrow weapon facts identically to full performance global weapons', () => {
    const first = performanceFacts('map-1', 'match-1');
    const second: PerformanceMapFacts = {
      ...performanceFacts('map-2', 'match-1', { mapName: 'de_nuke' }),
      playerWeapons: [
        {
          playerEntityKey: 'player-a',
          teamEntityKey: 'team-a',
          weapon: 'ak47',
          kills: 2,
          headshotKills: 1,
        },
        {
          playerEntityKey: 'player-b',
          teamEntityKey: 'team-b',
          weapon: 'm4a1_silencer',
          kills: 3,
          headshotKills: 2,
        },
        {
          playerEntityKey: 'player-a',
          teamEntityKey: 'team-a',
          weapon: 'awp',
          kills: 1,
          headshotKills: 0,
        },
        {
          playerEntityKey: 'player-b',
          teamEntityKey: 'team-b',
          weapon: 'awp',
          kills: 1,
          headshotKills: 0,
        },
      ],
    };
    const labels = { players: { 'player-a': 'Alpha', 'player-b': 'Bravo' } };
    const full = aggregatePerformanceStats([first, second], { labels });
    const narrow = aggregateWeaponStats([first, second] satisfies readonly WeaponMapFacts[], {
      labels,
    });

    expect(narrow.provenance).toEqual(full.provenance);
    expect(narrow.totals).toEqual({ matchCount: 1, mapCount: 2, kills: 8 });
    expect(narrow.weapons).toEqual(
      full.weapons.map(({ killsPerRound: _killsPerRound, ...weapon }) => weapon),
    );
    expect(narrow.weapons.find((row) => row.weapon === 'awp')?.topPlayer).toEqual({
      entityKey: 'player-a',
      displayName: 'Alpha',
      kills: 1,
    });

    expect(aggregateWeaponStats([])).toEqual({
      provenance: { semanticProfile: null, analysisVersions: [] },
      totals: { matchCount: 0, mapCount: 0, kills: 0 },
      weapons: [],
    });
  });
});
