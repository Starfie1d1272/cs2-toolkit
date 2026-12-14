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
import { QUANTITY_SCHEMAS } from '../src/projection.js';
import type { MapRoundFacts, PerformanceMapFacts, PerformanceProjection } from '../src/types.js';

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
const GOLDEN_FIXTURE_PATH = path.join(
  PACKAGE_ROOT,
  'test',
  'fixtures',
  'performance-projection-v1.json',
);

const perfSchema = JSON.parse(fs.readFileSync(PERF_SCHEMA_PATH, 'utf8'));
const mapRoundFactsSchema = JSON.parse(fs.readFileSync(MAP_ROUND_FACTS_SCHEMA_PATH, 'utf8'));
const goldenFixture = JSON.parse(fs.readFileSync(GOLDEN_FIXTURE_PATH, 'utf8')) as {
  projection: PerformanceProjection;
};

const ajv = new Ajv2020({ allErrors: true, strict: false });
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

  it('keeps QUANTITY_SCHEMAS in projection.ts strictly aligned with x-quantitySchemas and $defs prefixItems', () => {
    const xSchemas = perfSchema['x-quantitySchemas'] as Record<
      string,
      { name: string; fields: string[] }
    >;
    const defs = perfSchema.$defs as Record<
      string,
      {
        properties: {
          q: {
            prefixItems: Array<{ const?: number; title?: string }>;
            minItems: number;
            maxItems: number;
          };
        };
      }
    >;

    expect(Object.keys(xSchemas)).toHaveLength(QUANTITY_SCHEMAS.length);

    QUANTITY_SCHEMAS.forEach(([blockName, expectedFields], index) => {
      // 1. x-quantitySchemas entry matches projection.ts exactly
      const xEntry = xSchemas[String(index)];
      expect(xEntry, `missing x-quantitySchemas["${index}"]`).toBeDefined();
      expect(xEntry.name).toBe(blockName);
      expect(xEntry.fields).toEqual([...expectedFields]);

      // 2. $defs.<blockName>Quantity.properties.q matches projection.ts exactly
      const defKey = `${blockName}Quantity`;
      const qDef = defs[defKey]?.properties.q;
      expect(qDef, `missing $defs.${defKey}.properties.q`).toBeDefined();

      const expectedLength = expectedFields.length + 1;
      expect(qDef.minItems).toBe(expectedLength);
      expect(qDef.maxItems).toBe(expectedLength);
      expect(qDef.prefixItems).toHaveLength(expectedLength);
      expect(qDef.prefixItems[0]?.const).toBe(index);

      const schemaTitles = qDef.prefixItems.slice(1).map((item) => item.title);
      expect(schemaTitles).toEqual([...expectedFields]);
    });
  });

  it('validates the historical v1 projection in the golden fixture', () => {
    const valid = validatePerfProjection(goldenFixture.projection);
    expect(
      valid,
      `Failed on ${goldenFixture.projection.mapKey}: ${formatErrors(validatePerfProjection.errors)}`,
    ).toBe(true);
  });

  it('validates live collect, empty-facts, scope, and remap projections', () => {
    // Normal two-team map projection
    const fullProjection = collectPerformanceProjection(makeSamplePerformanceMapFacts());
    expect(
      validatePerfProjection(fullProjection),
      formatErrors(validatePerfProjection.errors),
    ).toBe(true);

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

    // Single-team scoped projection (1 teamOpenings entry)
    const scopedProjection = scopePerformanceProjectionToTeam(fullProjection, 'team-alpha');
    expect(
      validatePerfProjection(scopedProjection),
      formatErrors(validatePerfProjection.errors),
    ).toBe(true);
    expect(
      (scopedProjection.data as { teamOpenings: { entries: unknown[] } }).teamOpenings.entries,
    ).toHaveLength(1);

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

  it('rejects structurally invalid PerformanceProjection payloads', () => {
    const base = collectPerformanceProjection(makeSamplePerformanceMapFacts());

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

  it('validates MapRoundFacts schema and verifies executable round & man-advantage semantics', () => {
    const mapWithoutManAdvantage: MapRoundFacts = {
      semanticProfile: 'match-facts/1',
      analysisVersion: 'demo-parser/1',
      mapKey: 'match-1:de_mirage',
      matchKey: 'match-1',
      mapName: 'de_mirage',
      teamEntityKeys: { teamA: 'team-alpha', teamB: 'team-beta' },
      rounds: [
        {
          roundNumber: 1,
          teamAEconomy: 'pistol',
          teamBEconomy: 'pistol',
          winnerTeamKey: 'teamA',
          winnerSide: 't',
        },
        {
          roundNumber: 2,
          teamAEconomy: 'full',
          teamBEconomy: 'eco',
          winnerTeamKey: 'teamA',
          winnerSide: 't',
        },
        {
          roundNumber: 3,
          teamAEconomy: 'full',
          teamBEconomy: 'semi',
          winnerTeamKey: 'teamB',
          winnerSide: 'ct',
        },
      ],
    };

    const mapWithManAdvantage: MapRoundFacts = {
      ...mapWithoutManAdvantage,
      mapKey: 'match-1:de_inferno',
      mapName: 'de_inferno',
      manAdvantage: {
        teamA: {
          '5v4': { opportunities: 2, wins: 2 },
          '4v5': { opportunities: 1, wins: 0 },
          '5v3': { opportunities: 0, wins: 0 },
          '3v5': { opportunities: 0, wins: 0 },
        },
        teamB: {
          '5v4': { opportunities: 1, wins: 1 },
          '4v5': { opportunities: 2, wins: 0 },
          '5v3': { opportunities: 0, wins: 0 },
          '3v5': { opportunities: 0, wins: 0 },
        },
      },
    };

    expect(
      validateMapRoundFacts(mapWithoutManAdvantage),
      formatErrors(validateMapRoundFacts.errors),
    ).toBe(true);
    expect(
      validateMapRoundFacts(mapWithManAdvantage),
      formatErrors(validateMapRoundFacts.errors),
    ).toBe(true);

    // Executable round semantics check
    const roundStats = collectRoundStats(mapWithoutManAdvantage.rounds);
    expect(roundStats.teams.teamA.pistol).toEqual({ opportunities: 1, wins: 1 });
    expect(roundStats.teams.teamA.round2.conversion).toEqual({ opportunities: 1, wins: 1 });
    expect(roundStats.teams.teamB.round2.break).toEqual({ opportunities: 1, wins: 0 });
    expect(roundStats.teams.teamB.economyVsFull.eco).toEqual({ opportunities: 1, wins: 0 });
    expect(roundStats.teams.teamB.economyVsFull.semi).toEqual({ opportunities: 1, wins: 1 });
    expect(roundStats.teams.teamB.ecoSemiUpset).toEqual({
      opportunities: 2,
      wins: 1,
    });

    // Omitted manAdvantage yields null ratios, whereas 0/1 yields 0
    const noManAdvAnalytics = aggregateMapStats([mapWithoutManAdvantage]);
    const alphaNoManAdv = noManAdvAnalytics.teams.find((t) => t.team.entityKey === 'team-alpha')!;
    expect(alphaNoManAdv.manAdvantageWinRates['5v4'].value).toBeNull();

    const withManAdvAnalytics = aggregateMapStats([mapWithManAdvantage]);
    const alphaWithManAdv = withManAdvAnalytics.teams.find(
      (t) => t.team.entityKey === 'team-alpha',
    )!;
    expect(alphaWithManAdv.manAdvantageWinRates['5v4'].value).toBe(1);
    expect(alphaWithManAdv.manAdvantageWinRates['4v5'].value).toBe(0);
    expect(alphaWithManAdv.manAdvantageWinRates['5v3'].value).toBeNull();

    // Negative schema checks
    const invalidEconomy = structuredClone(mapWithoutManAdvantage) as unknown as {
      rounds: Array<{ teamAEconomy: string }>;
    };
    invalidEconomy.rounds[0]!.teamAEconomy = 'half-buy';
    expect(validateMapRoundFacts(invalidEconomy)).toBe(false);

    const invalidRoundZero = structuredClone(mapWithoutManAdvantage);
    invalidRoundZero.rounds[0]!.roundNumber = 0;
    expect(validateMapRoundFacts(invalidRoundZero)).toBe(false);
  });
});
