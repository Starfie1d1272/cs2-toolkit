import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import {
  aggregateMapStats,
  aggregatePerformanceProjections,
  collectPerformanceProjection,
  collectRoundStats,
  remapPerformanceProjection,
  scopePerformanceProjectionToTeam,
} from '../src/index.js';
import { QUANTITY_DESCRIPTORS } from '../src/quantity-descriptors.js';
import type {
  MapRoundFacts,
  MapStatsAnalytics,
  PerformanceMapFacts,
  PerformanceProjection,
  RoundStats,
} from '../src/types.js';

const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PERF_SCHEMA_PATH = path.join(
  PACKAGE_ROOT,
  'schemas',
  'performance-projection-v1.schema.json',
);
const MAP_ROUND_FACTS_SCHEMA_PATH = path.join(
  PACKAGE_ROOT,
  'schemas',
  'map-round-facts.schema.json',
);
const PERF_GOLDEN_FIXTURE_PATH = path.join(
  PACKAGE_ROOT,
  'test',
  'fixtures',
  'performance-projection-v1.json',
);
const MAP_ROUND_GOLDEN_FIXTURE_PATH = path.join(
  PACKAGE_ROOT,
  'test',
  'fixtures',
  'map-round-facts-v1.json',
);

const perfSchema = JSON.parse(fs.readFileSync(PERF_SCHEMA_PATH, 'utf8'));
const mapRoundFactsSchema = JSON.parse(fs.readFileSync(MAP_ROUND_FACTS_SCHEMA_PATH, 'utf8'));
const perfGoldenFixture = JSON.parse(fs.readFileSync(PERF_GOLDEN_FIXTURE_PATH, 'utf8')) as {
  projection: PerformanceProjection;
};
const mapRoundGoldenFixture = JSON.parse(
  fs.readFileSync(MAP_ROUND_GOLDEN_FIXTURE_PATH, 'utf8'),
) as {
  maps: MapRoundFacts[];
  expectedFirstMapRoundStats: RoundStats;
  expectedAnalytics: MapStatsAnalytics;
};

const ajv = new Ajv2020({ allErrors: true, strict: true });
ajv.addKeyword('x-quantitySchemas');
const validatePerfProjection = ajv.compile(perfSchema);
const validateMapRoundFacts = ajv.compile(mapRoundFactsSchema);

function formatErrors(errors: typeof validatePerfProjection.errors): string {
  return JSON.stringify(errors ?? [], null, 2);
}

function makeSamplePerformanceMapFacts(): PerformanceMapFacts {
  return {
    semanticProfile: 'contract-fixture/1',
    analysisVersion: 'contract-test/1',
    mapKey: 'contract-match-1:de_mirage',
    matchKey: 'contract-match-1',
    mapName: 'de_mirage',
    teamEntityKeys: { teamA: 'team-alpha', teamB: 'team-beta' },
    playerRounds: [
      {
        roundSeq: 1,
        playerEntityKey: 'player-a1',
        teamEntityKey: 'team-alpha',
        side: 't',
        teamWonRound: true,
        kills: 2,
        deaths: 0,
        assists: 1,
        damage: 185.5,
        headshots: 1,
        survived: true,
        kast: true,
        openingDuel: 'won',
        tradeKills: 1,
        tradedDeaths: 0,
        clutch: { opponentCount: 1, won: true },
        utility: {
          flashesThrown: 2,
          enemyBlindSeconds: 4.5,
          teamBlindSeconds: 0.5,
          enemyBlindVictims: 2,
          flashAssists: 1,
          heThrows: 1,
          heDamage: 32.5,
          fireThrows: 1,
          fireDamage: 18.0,
          smokesThrown: 1,
          utilityKills: 0,
          utilityDamage: 50.5,
        },
      },
      {
        roundSeq: 1,
        playerEntityKey: 'player-b1',
        teamEntityKey: 'team-beta',
        side: 'ct',
        teamWonRound: false,
        kills: 0,
        deaths: 1,
        assists: 0,
        damage: 42,
        headshots: 0,
        survived: false,
        kast: false,
        openingDuel: 'lost',
        tradeKills: 0,
        tradedDeaths: 1,
        clutch: null,
        utility: {
          flashesThrown: 1,
          enemyBlindSeconds: 0,
          teamBlindSeconds: 1.25,
          enemyBlindVictims: 0,
          flashAssists: 0,
          heThrows: 0,
          heDamage: 0,
          fireThrows: 0,
          fireDamage: 0,
          smokesThrown: 1,
          utilityKills: 0,
          utilityDamage: 0,
        },
      },
    ],
    objectives: [
      {
        roundSeq: 1,
        type: 'planted',
        playerEntityKey: 'player-a1',
        teamEntityKey: 'team-alpha',
        side: 't',
        teamWonRound: true,
      },
    ],
    playerWeapons: [
      {
        playerEntityKey: 'player-a1',
        teamEntityKey: 'team-alpha',
        weapon: 'glock',
        kills: 2,
        headshotKills: 1,
      },
    ],
  };
}

describe('language-neutral stats wire contract', () => {
  it('declares Draft 2020-12 $schema on both published JSON Schemas', () => {
    const draft202012 = 'https://json-schema.org/draft/2020-12/schema';
    expect(perfSchema.$schema).toBe(draft202012);
    expect(mapRoundFactsSchema.$schema).toBe(draft202012);
  });

  it('derives x-quantitySchemas and $defs.*Quantity (including numeric types) strictly from QUANTITY_DESCRIPTORS', () => {
    // Lock down the referenced base numeric definitions so they cannot be silently relaxed
    expect(perfSchema.$defs.nonNegInt).toEqual({ type: 'integer', minimum: 0 });
    expect(perfSchema.$defs.nonNegNumber).toEqual({ type: 'number', minimum: 0 });

    const expectedXSchemas = Object.fromEntries(
      QUANTITY_DESCRIPTORS.map(([name, fields], index) => [
        String(index),
        { name, fields: fields.map(([fieldPath]) => fieldPath) },
      ]),
    );
    expect(perfSchema['x-quantitySchemas']).toEqual(expectedXSchemas);

    QUANTITY_DESCRIPTORS.forEach(([blockName, fields], index) => {
      const expectedDef = {
        type: 'object',
        additionalProperties: false,
        required: ['q'],
        properties: {
          q: {
            type: 'array',
            prefixItems: [
              { type: 'integer', const: index },
              ...fields.map(([fieldPath, kind]) => ({
                $ref: kind === 'int' ? '#/$defs/nonNegInt' : '#/$defs/nonNegNumber',
                title: fieldPath,
              })),
            ],
            minItems: fields.length + 1,
            maxItems: fields.length + 1,
          },
        },
      };
      expect(perfSchema.$defs[`${blockName}Quantity`]).toEqual(expectedDef);
    });
  });

  it('validates the historical v1 projection in the golden fixture', () => {
    const valid = validatePerfProjection(perfGoldenFixture.projection);
    expect(
      valid,
      `Failed on ${perfGoldenFixture.projection.mapKey}: ${formatErrors(validatePerfProjection.errors)}`,
    ).toBe(true);
  });

  it('validates live collect, empty-facts, scope, remap, and opening read-path semantics', () => {
    // Normal two-team map projection: global.opening is zeroed; globalOpening holds map opening counts
    const fullProjection = collectPerformanceProjection(makeSamplePerformanceMapFacts());
    expect(
      validatePerfProjection(fullProjection),
      formatErrors(validatePerfProjection.errors),
    ).toBe(true);
    const fullData = fullProjection.data as {
      global: { opening: { q: number[] } };
      globalOpening: {
        roundsWithOpening: { rounds: number[] };
        openingWinnerTeamRoundWins: number;
      };
      teamOpenings: { entries: unknown[] };
    };
    expect(fullData.global.opening.q).toEqual([1, 0, 0, 0, 0]);
    expect(fullData.globalOpening.roundsWithOpening.rounds).toEqual([1]);
    expect(fullData.globalOpening.openingWinnerTeamRoundWins).toBe(1);
    expect(fullData.teamOpenings.entries).toHaveLength(2);

    // Empty-facts map projection (0 players, 0 teamOpenings)
    const emptyProjection = collectPerformanceProjection({
      semanticProfile: 'contract-fixture/1',
      analysisVersion: 'contract-test/1',
      mapKey: 'empty-match:de_inferno',
      matchKey: 'empty-match',
      mapName: 'de_inferno',
      teamEntityKeys: { teamA: 'team-alpha', teamB: 'team-beta' },
      playerRounds: [],
      objectives: [],
      playerWeapons: [],
    });
    expect(
      validatePerfProjection(emptyProjection),
      formatErrors(validatePerfProjection.errors),
    ).toBe(true);
    expect(
      (emptyProjection.data as { teamOpenings: { entries: unknown[] } }).teamOpenings.entries,
    ).toHaveLength(0);

    // Single-team scoped projection: 1 teamOpenings entry and global.opening mirrors selected team
    const scopedProjection = scopePerformanceProjectionToTeam(fullProjection, 'team-alpha');
    expect(
      validatePerfProjection(scopedProjection),
      formatErrors(validatePerfProjection.errors),
    ).toBe(true);
    const scopedData = scopedProjection.data as {
      global: { opening: { q: number[] } };
      teamOpenings: { entries: unknown[] };
    };
    expect(scopedData.teamOpenings.entries).toHaveLength(1);
    expect(scopedData.global.opening.q).toEqual([1, 1, 0, 1, 0]);

    // Remapped projection
    const remappedProjection = remapPerformanceProjection(fullProjection, {
      teamEntityKey: (key) => `canonical:${key}`,
      playerEntityKey: (key) => `steam:${key}`,
    });
    expect(
      validatePerfProjection(remappedProjection),
      formatErrors(validatePerfProjection.errors),
    ).toBe(true);
    expect(aggregatePerformanceProjections([remappedProjection]).totals.roundCount).toBe(1);
  });

  it('rejects structurally invalid PerformanceProjection payloads and fractional integer counts', () => {
    const base = collectPerformanceProjection(makeSamplePerformanceMapFacts());

    // Fractional damage & blind seconds are allowed (already present in base: damage=185.5, blind=4.5)
    expect(validatePerfProjection(base)).toBe(true);

    // Fractional integer count (kills = 1.5) must be rejected
    const fractionalKills = structuredClone(base) as {
      data: {
        players: { entries: Array<[string, { slices: { overall: { combat: { q: number[] } } } }]> };
      };
    };
    fractionalKills.data.players.entries[0]![1].slices.overall.combat.q[1] = 1.5;
    expect(validatePerfProjection(fractionalKills)).toBe(false);

    // Wrong version
    const wrongVersion = structuredClone(base) as Record<string, unknown>;
    wrongVersion.version = 2;
    expect(validatePerfProjection(wrongVersion)).toBe(false);

    // Truncated quantity block
    const shortQ = structuredClone(base) as {
      data: { global: { opening: { q: number[] } } };
    };
    shortQ.data.global.opening.q.pop();
    expect(validatePerfProjection(shortQ)).toBe(false);

    // Negative quantity
    const negativeQ = structuredClone(base) as {
      data: { global: { opening: { q: number[] } } };
    };
    negativeQ.data.global.opening.q[1] = -1;
    expect(validatePerfProjection(negativeQ)).toBe(false);

    // Player belonging to 0 teams (violates singleIdentitySet)
    const zeroTeamsPlayer = structuredClone(base) as {
      data: { players: { entries: Array<[string, { teamEntityKeys: { set: string[] } }]> } };
    };
    zeroTeamsPlayer.data.players.entries[0]![1].teamEntityKeys.set = [];
    expect(validatePerfProjection(zeroTeamsPlayer)).toBe(false);

    // Player belonging to 2 teams (violates singleIdentitySet)
    const twoTeamsPlayer = structuredClone(base) as {
      data: { players: { entries: Array<[string, { teamEntityKeys: { set: string[] } }]> } };
    };
    twoTeamsPlayer.data.players.entries[0]![1].teamEntityKeys.set = ['team-alpha', 'team-beta'];
    expect(validatePerfProjection(twoTeamsPlayer)).toBe(false);

    // More than 2 teamOpenings entries
    const threeTeamOpenings = structuredClone(base) as {
      data: { teamOpenings: { entries: Array<[string, unknown]> } };
    };
    threeTeamOpenings.data.teamOpenings.entries.push([
      'team-gamma',
      threeTeamOpenings.data.teamOpenings.entries[0]![1],
    ]);
    expect(validatePerfProjection(threeTeamOpenings)).toBe(false);

    // Unexpected extra top-level property
    const extraProp = { ...structuredClone(base), unexpected: true };
    expect(validatePerfProjection(extraProp)).toBe(false);
  });

  it('validates the cross-language MapRoundFacts golden fixture, executable outputs, and safe integer bounds', () => {
    for (const map of mapRoundGoldenFixture.maps) {
      expect(validateMapRoundFacts(map), formatErrors(validateMapRoundFacts.errors)).toBe(true);
    }

    // Verify executable outputs match the frozen cross-language golden fixture
    expect(collectRoundStats(mapRoundGoldenFixture.maps[0]!.rounds)).toEqual(
      mapRoundGoldenFixture.expectedFirstMapRoundStats,
    );
    expect(aggregateMapStats(mapRoundGoldenFixture.maps)).toEqual(
      mapRoundGoldenFixture.expectedAnalytics,
    );

    // Omitted manAdvantage yields null ratios, whereas 0/1 yields 0
    const singleMapWithoutManAdv = aggregateMapStats([mapRoundGoldenFixture.maps[0]!]);
    const alphaNoManAdv = singleMapWithoutManAdv.teams.find(
      (t) => t.team.entityKey === 'team-alpha',
    )!;
    expect(alphaNoManAdv.manAdvantageWinRates['5v4'].value).toBeNull();

    const alphaAggregated = mapRoundGoldenFixture.expectedAnalytics.teams.find(
      (t) => t.team.entityKey === 'team-alpha',
    )!;
    expect(alphaAggregated.manAdvantageWinRates['5v4'].value).toBe(1);
    expect(alphaAggregated.manAdvantageWinRates['4v5'].value).toBe(0);
    expect(alphaAggregated.manAdvantageWinRates['5v3'].value).toBeNull();

    // Negative schema checks
    const invalidEconomy = structuredClone(mapRoundGoldenFixture.maps[0]!) as unknown as {
      rounds: Array<{ teamAEconomy: string }>;
    };
    invalidEconomy.rounds[0]!.teamAEconomy = 'half-buy';
    expect(validateMapRoundFacts(invalidEconomy)).toBe(false);

    const invalidRoundZero = structuredClone(mapRoundGoldenFixture.maps[0]!);
    invalidRoundZero.rounds[0]!.roundNumber = 0;
    expect(validateMapRoundFacts(invalidRoundZero)).toBe(false);

    // Unsafe JS integer (> Number.MAX_SAFE_INTEGER) must be rejected
    const unsafeRoundNumber = structuredClone(mapRoundGoldenFixture.maps[0]!);
    unsafeRoundNumber.rounds[0]!.roundNumber = Number.MAX_SAFE_INTEGER + 1;
    expect(validateMapRoundFacts(unsafeRoundNumber)).toBe(false);

    const unsafeManAdv = structuredClone(mapRoundGoldenFixture.maps[1]!);
    unsafeManAdv.manAdvantage!.teamA['5v4'].opportunities = Number.MAX_SAFE_INTEGER + 1;
    expect(validateMapRoundFacts(unsafeManAdv)).toBe(false);
  });
});
