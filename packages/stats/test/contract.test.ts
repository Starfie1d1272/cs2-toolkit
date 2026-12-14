import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import { describe, expect, it } from 'vitest';
import { aggregatePerformanceProjections, collectPerformanceProjection } from '../src/index.js';
import type { MapRoundFacts, PerformanceMapFacts, PerformanceProjection } from '../src/index.js';

interface QuantitySchemaEntry {
  name: string;
  fields: string[];
}

interface ProjectionSchemaDoc {
  'x-quantitySchemas': Record<string, QuantitySchemaEntry>;
}

const projectionSchema = JSON.parse(
  readFileSync(
    new URL('../schemas/performance-projection-v1.schema.json', import.meta.url),
    'utf8',
  ),
) as ProjectionSchemaDoc;

const mapRoundFactsSchema = JSON.parse(
  readFileSync(new URL('../schemas/map-round-facts.schema.json', import.meta.url), 'utf8'),
) as Record<string, unknown>;

const ajv = new Ajv2020({ allErrors: true, strict: false });
const validateProjection = ajv.compile(projectionSchema);
const validateMapRoundFacts = ajv.compile(mapRoundFactsSchema);

function decodeQUsingSchema(block: { q: number[] }, expectedName: string): Record<string, number> {
  const [schemaIndex, ...values] = block.q;
  const entry = projectionSchema['x-quantitySchemas'][String(schemaIndex)];
  expect(entry, `schema index ${schemaIndex}`).toBeDefined();
  expect(entry!.name).toBe(expectedName);
  expect(values).toHaveLength(entry!.fields.length);
  return Object.fromEntries(entry!.fields.map((field, idx) => [field, values[idx]!]));
}

describe('language-neutral JSON schemas and v1 wire contract', () => {
  it('validates the frozen historical v1 golden projection fixture against the JSON Schema', () => {
    const golden = JSON.parse(
      readFileSync(new URL('./fixtures/performance-projection-v1.json', import.meta.url), 'utf8'),
    ) as { projection: PerformanceProjection };

    const ok = validateProjection(golden.projection);
    expect(validateProjection.errors, JSON.stringify(validateProjection.errors)).toBeNull();
    expect(ok).toBe(true);
  });

  it('keeps x-quantitySchemas positional indices strictly aligned with projection.ts wire output', () => {
    // Use distinct non-overlapping sentinel counts across all 6 quantity blocks so any
    // field reordering or index drift in QUANTITY_SCHEMAS fails this test immediately.
    const facts: PerformanceMapFacts = {
      semanticProfile: 'contract-sentinel/1',
      analysisVersion: 'contract-test/1',
      mapKey: 'map-sentinel',
      matchKey: 'match-sentinel',
      mapName: 'de_mirage',
      teamEntityKeys: { teamA: 'team-a', teamB: 'team-b' },
      playerRounds: [
        // Round 1: 2K, won opening, 1v1 clutch won, distinct utility numbers
        {
          roundSeq: 1,
          playerEntityKey: 'p1',
          teamEntityKey: 'team-a',
          side: 't',
          teamWonRound: true,
          kills: 2,
          deaths: 0,
          assists: 1,
          damage: 211.5,
          headshots: 1,
          survived: true,
          kast: true,
          tradeKills: 1,
          tradedDeaths: 0,
          openingDuel: 'won',
          clutch: { opponentCount: 1, won: true },
          utility: {
            flashesThrown: 2,
            enemyBlindSeconds: 3.25,
            teamBlindSeconds: 0.75,
            enemyBlindVictims: 4,
            flashAssists: 1,
            heThrows: 1,
            heDamage: 47.5,
            fireThrows: 1,
            fireDamage: 23.25,
            smokesThrown: 1,
            utilityKills: 1,
            utilityDamage: 70.75,
          },
        },
        {
          roundSeq: 1,
          playerEntityKey: 'p2',
          teamEntityKey: 'team-b',
          side: 'ct',
          teamWonRound: false,
          kills: 0,
          deaths: 1,
          assists: 0,
          damage: 15,
          headshots: 0,
          survived: false,
          kast: false,
          tradeKills: 0,
          tradedDeaths: 1,
          openingDuel: 'lost',
          clutch: null,
          utility: {
            flashesThrown: 0,
            enemyBlindSeconds: 0,
            teamBlindSeconds: 0,
            enemyBlindVictims: 0,
            flashAssists: 0,
            heThrows: 0,
            heDamage: 0,
            fireThrows: 0,
            fireDamage: 0,
            smokesThrown: 0,
            utilityKills: 0,
            utilityDamage: 0,
          },
        },
        // Round 2: 3K, lost opening (traded), 1v2 clutch lost
        {
          roundSeq: 2,
          playerEntityKey: 'p1',
          teamEntityKey: 'team-a',
          side: 'ct',
          teamWonRound: false,
          kills: 3,
          deaths: 1,
          assists: 0,
          damage: 280,
          headshots: 2,
          survived: false,
          kast: true,
          tradeKills: 0,
          tradedDeaths: 1,
          openingDuel: 'lost',
          clutch: { opponentCount: 2, won: false },
          utility: {
            flashesThrown: 0,
            enemyBlindSeconds: 0,
            teamBlindSeconds: 0,
            enemyBlindVictims: 0,
            flashAssists: 0,
            heThrows: 0,
            heDamage: 0,
            fireThrows: 0,
            fireDamage: 0,
            smokesThrown: 0,
            utilityKills: 0,
            utilityDamage: 0,
          },
        },
        {
          roundSeq: 2,
          playerEntityKey: 'p2',
          teamEntityKey: 'team-b',
          side: 't',
          teamWonRound: true,
          kills: 1,
          deaths: 0,
          assists: 0,
          damage: 100,
          headshots: 1,
          survived: true,
          kast: true,
          tradeKills: 0,
          tradedDeaths: 0,
          openingDuel: 'won',
          clutch: null,
          utility: {
            flashesThrown: 0,
            enemyBlindSeconds: 0,
            teamBlindSeconds: 0,
            enemyBlindVictims: 0,
            flashAssists: 0,
            heThrows: 0,
            heDamage: 0,
            fireThrows: 0,
            fireDamage: 0,
            smokesThrown: 0,
            utilityKills: 0,
            utilityDamage: 0,
          },
        },
        // Round 3: 4K, 1v3 clutch won
        {
          roundSeq: 3,
          playerEntityKey: 'p1',
          teamEntityKey: 'team-a',
          side: 't',
          teamWonRound: true,
          kills: 4,
          deaths: 0,
          assists: 0,
          damage: 390,
          headshots: 3,
          survived: true,
          kast: true,
          tradeKills: 0,
          tradedDeaths: 0,
          openingDuel: 'none',
          clutch: { opponentCount: 3, won: true },
          utility: {
            flashesThrown: 0,
            enemyBlindSeconds: 0,
            teamBlindSeconds: 0,
            enemyBlindVictims: 0,
            flashAssists: 0,
            heThrows: 0,
            heDamage: 0,
            fireThrows: 0,
            fireDamage: 0,
            smokesThrown: 0,
            utilityKills: 0,
            utilityDamage: 0,
          },
        },
        // Round 4: 5K, 1v4 clutch lost (team still lost), round 5: 1v5 clutch won
        {
          roundSeq: 4,
          playerEntityKey: 'p1',
          teamEntityKey: 'team-a',
          side: 'ct',
          teamWonRound: false,
          kills: 5,
          deaths: 1,
          assists: 2,
          damage: 450,
          headshots: 4,
          survived: false,
          kast: true,
          tradeKills: 2,
          tradedDeaths: 0,
          openingDuel: 'none',
          clutch: { opponentCount: 4, won: false },
          utility: {
            flashesThrown: 0,
            enemyBlindSeconds: 0,
            teamBlindSeconds: 0,
            enemyBlindVictims: 0,
            flashAssists: 0,
            heThrows: 0,
            heDamage: 0,
            fireThrows: 0,
            fireDamage: 0,
            smokesThrown: 0,
            utilityKills: 0,
            utilityDamage: 0,
          },
        },
        {
          roundSeq: 5,
          playerEntityKey: 'p1',
          teamEntityKey: 'team-a',
          side: 'ct',
          teamWonRound: true,
          kills: 1,
          deaths: 0,
          assists: 0,
          damage: 100,
          headshots: 0,
          survived: true,
          kast: true,
          tradeKills: 0,
          tradedDeaths: 0,
          openingDuel: 'none',
          clutch: { opponentCount: 5, won: true },
          utility: {
            flashesThrown: 0,
            enemyBlindSeconds: 0,
            teamBlindSeconds: 0,
            enemyBlindVictims: 0,
            flashAssists: 0,
            heThrows: 0,
            heDamage: 0,
            fireThrows: 0,
            fireDamage: 0,
            smokesThrown: 0,
            utilityKills: 0,
            utilityDamage: 0,
          },
        },
      ],
      objectives: [
        {
          roundSeq: 1,
          type: 'planted',
          playerEntityKey: 'p1',
          teamEntityKey: 'team-a',
          side: 't',
          teamWonRound: true,
        },
        {
          roundSeq: 3,
          type: 'planted',
          playerEntityKey: 'p1',
          teamEntityKey: 'team-a',
          side: 't',
          teamWonRound: true,
        },
        {
          roundSeq: 5,
          type: 'defused',
          playerEntityKey: 'p1',
          teamEntityKey: 'team-a',
          side: 'ct',
          teamWonRound: true,
        },
      ],
      playerWeapons: [
        {
          playerEntityKey: 'p1',
          teamEntityKey: 'team-a',
          weapon: 'ak47',
          kills: 15,
          headshotKills: 10,
        },
      ],
    };

    const projection = collectPerformanceProjection(facts);
    expect(validateProjection(projection), JSON.stringify(validateProjection.errors)).toBe(true);

    const data = projection.data as {
      players: {
        entries: Array<[string, { slices: { overall: Record<string, { q: number[] }> } }]>;
      };
    };
    const p1Wire = data.players.entries.find(([id]) => id === 'p1')![1].slices.overall;
    const finalized = aggregatePerformanceProjections([projection]).players.find(
      (p) => p.player.entityKey === 'p1',
    )!.slices.overall;

    const combat = decodeQUsingSchema(p1Wire.combat!, 'combat');
    expect(combat).toEqual({
      kills: finalized.combat.kills,
      deaths: finalized.combat.deaths,
      assists: finalized.combat.assists,
      damage: finalized.combat.damage,
      headshots: finalized.combat.headshots,
      twoKillRounds: finalized.combat.twoKillRounds,
      threeKillRounds: finalized.combat.threeKillRounds,
      fourKillRounds: finalized.combat.fourKillRounds,
      fiveKillRounds: finalized.combat.fiveKillRounds,
    });

    const opening = decodeQUsingSchema(p1Wire.opening!, 'opening');
    expect(opening).toEqual({
      firstKills: finalized.opening.firstKills,
      firstDeaths: finalized.opening.firstDeaths,
      roundWinsAfterWinningOpeningDuel: finalized.opening.roundWinsAfterWinningOpeningDuel,
      roundWinsAfterLosingOpeningDuel: finalized.opening.roundWinsAfterLosingOpeningDuel,
    });

    const trade = decodeQUsingSchema(p1Wire.trade!, 'trade');
    expect(trade).toEqual({
      tradeKills: finalized.trade.tradeKills,
      tradedDeaths: finalized.trade.tradedDeaths,
      tradedOpeningDeaths: finalized.trade.tradedOpeningDeaths,
      deaths: finalized.trade.deaths,
    });

    const utility = decodeQUsingSchema(p1Wire.utility!, 'utility');
    expect(utility).toEqual({
      flashesThrown: finalized.utility.flashesThrown,
      enemyBlindSeconds: finalized.utility.enemyBlindSeconds,
      teamBlindSeconds: finalized.utility.teamBlindSeconds,
      enemyBlindVictims: finalized.utility.enemyBlindVictims,
      flashAssists: finalized.utility.flashAssists,
      heThrows: finalized.utility.heThrows,
      heDamage: finalized.utility.heDamage,
      fireThrows: finalized.utility.fireThrows,
      fireDamage: finalized.utility.fireDamage,
      smokesThrown: finalized.utility.smokesThrown,
      utilityKills: finalized.utility.utilityKills,
      utilityDamage: finalized.utility.utilityDamage,
    });

    const objective = decodeQUsingSchema(p1Wire.objective!, 'objective');
    expect(objective).toEqual({
      plants: finalized.objective.plants,
      defuses: finalized.objective.defuses,
      plantsConverted: finalized.objective.plantsConverted,
      knownPlantOpportunities: finalized.objective.plantConversions.denominator,
    });

    const clutch = decodeQUsingSchema(p1Wire.clutch!, 'clutch');
    expect(clutch).toEqual({
      attempts: finalized.clutch.attempts,
      wins: finalized.clutch.wins,
      'byOpponentCount.1.successes': finalized.clutch.byOpponentCount['1'].numerator,
      'byOpponentCount.1.attempts': finalized.clutch.byOpponentCount['1'].denominator,
      'byOpponentCount.2.successes': finalized.clutch.byOpponentCount['2'].numerator,
      'byOpponentCount.2.attempts': finalized.clutch.byOpponentCount['2'].denominator,
      'byOpponentCount.3.successes': finalized.clutch.byOpponentCount['3'].numerator,
      'byOpponentCount.3.attempts': finalized.clutch.byOpponentCount['3'].denominator,
      'byOpponentCount.4.successes': finalized.clutch.byOpponentCount['4'].numerator,
      'byOpponentCount.4.attempts': finalized.clutch.byOpponentCount['4'].denominator,
      'byOpponentCount.5.successes': finalized.clutch.byOpponentCount['5'].numerator,
      'byOpponentCount.5.attempts': finalized.clutch.byOpponentCount['5'].denominator,
    });
  });

  it('validates MapRoundFacts input against stats-map-round-facts.schema.json', () => {
    const sample: MapRoundFacts = {
      semanticProfile: 'contract-sentinel/1',
      analysisVersion: 'contract-test/1',
      mapKey: 'map-1',
      matchKey: 'match-1',
      mapName: 'de_ancient',
      teamEntityKeys: { teamA: 'entry-a', teamB: 'entry-b' },
      rounds: [
        {
          roundNumber: 1,
          teamAEconomy: 'pistol',
          teamBEconomy: 'pistol',
          winnerTeamKey: 'teamA',
          winnerSide: 'ct',
        },
        {
          roundNumber: 2,
          teamAEconomy: 'full',
          teamBEconomy: 'eco',
          winnerTeamKey: 'teamA',
          winnerSide: 'ct',
        },
      ],
      manAdvantage: {
        teamA: {
          '5v4': { opportunities: 1, wins: 1 },
          '4v5': { opportunities: 1, wins: 1 },
          '5v3': { opportunities: 0, wins: 0 },
          '3v5': { opportunities: 0, wins: 0 },
        },
        teamB: {
          '5v4': { opportunities: 1, wins: 0 },
          '4v5': { opportunities: 1, wins: 0 },
          '5v3': { opportunities: 0, wins: 0 },
          '3v5': { opportunities: 0, wins: 0 },
        },
      },
    };

    const ok = validateMapRoundFacts(sample);
    expect(validateMapRoundFacts.errors, JSON.stringify(validateMapRoundFacts.errors)).toBeNull();
    expect(ok).toBe(true);
  });
});
