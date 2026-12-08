import { describe, expect, it } from 'vitest';
import { aggregateMapStats, collectRoundStats } from '../src/index.js';
import type {
  EconomyType,
  ManAdvantageCounts,
  MapRoundFacts,
  RoundFact,
  TeamSlot,
} from '../src/index.js';

const economies: EconomyType[] = ['pistol', 'eco', 'semi', 'force', 'full'];

function round(
  roundNumber: number,
  teamAEconomy: EconomyType,
  teamBEconomy: EconomyType,
  winnerTeamKey: TeamSlot = 'teamA',
  winnerSide: 't' | 'ct' = 't',
): RoundFact {
  return { roundNumber, teamAEconomy, teamBEconomy, winnerTeamKey, winnerSide };
}

function mapFacts(
  mapKey: string,
  mapName: string,
  teamEntityKeys: Record<TeamSlot, string>,
  rounds: readonly RoundFact[],
  manAdvantage?: Record<TeamSlot, ManAdvantageCounts>,
): MapRoundFacts {
  return {
    semanticProfile: 'fixture/1',
    analysisVersion: 'fixture/1',
    mapKey,
    matchKey: `match-${mapKey}`,
    mapName,
    teamEntityKeys,
    rounds,
    ...(manAdvantage ? { manAdvantage } : {}),
  };
}

function advantageCounts(overrides: Partial<ManAdvantageCounts> = {}): ManAdvantageCounts {
  return {
    '5v4': { opportunities: 0, wins: 0 },
    '4v5': { opportunities: 0, wins: 0 },
    '5v3': { opportunities: 0, wins: 0 },
    '3v5': { opportunities: 0, wins: 0 },
    ...overrides,
  };
}

describe('collectRoundStats', () => {
  it.each(
    economies.flatMap((teamAEconomy) =>
      economies.map((teamBEconomy) => [teamAEconomy, teamBEconomy] as const),
    ),
  )('applies the frozen economy labels directly for %s vs %s', (teamAEconomy, teamBEconomy) => {
    const stats = collectRoundStats([round(1, teamAEconomy, teamBEconomy)]);
    const expectedTeamA = {
      eco: { opportunities: 0, wins: 0 },
      semi: { opportunities: 0, wins: 0 },
      force: { opportunities: 0, wins: 0 },
    };
    const expectedTeamB = structuredClone(expectedTeamA);
    if (['eco', 'semi', 'force'].includes(teamAEconomy) && teamBEconomy === 'full') {
      expectedTeamA[teamAEconomy as 'eco' | 'semi' | 'force'] = { opportunities: 1, wins: 1 };
    } else if (teamAEconomy === 'full' && ['eco', 'semi', 'force'].includes(teamBEconomy)) {
      expectedTeamB[teamBEconomy as 'eco' | 'semi' | 'force'] = { opportunities: 1, wins: 0 };
    }

    expect(stats.teams.teamA.economyVsFull).toEqual(expectedTeamA);
    expect(stats.teams.teamB.economyVsFull).toEqual(expectedTeamB);
    expect(stats.teams.teamA.ecoSemiUpset).toEqual({
      opportunities: expectedTeamA.eco.opportunities + expectedTeamA.semi.opportunities,
      wins: expectedTeamA.eco.wins + expectedTeamA.semi.wins,
    });
    expect(stats.teams.teamB.ecoSemiUpset).toEqual({
      opportunities: expectedTeamB.eco.opportunities + expectedTeamB.semi.opportunities,
      wins: expectedTeamB.eco.wins + expectedTeamB.semi.wins,
    });

    const isPistolPair = teamAEconomy === 'pistol' && teamBEconomy === 'pistol';
    expect(stats.teams.teamA.pistol).toEqual({
      opportunities: isPistolPair ? 1 : 0,
      wins: isPistolPair ? 1 : 0,
    });
    expect(stats.teams.teamB.pistol).toEqual({ opportunities: isPistolPair ? 1 : 0, wins: 0 });
    expect(stats.pistolSides).toEqual({
      t: { opportunities: isPistolPair ? 1 : 0, wins: isPistolPair ? 1 : 0 },
      ct: { opportunities: isPistolPair ? 1 : 0, wins: 0 },
    });
  });

  it('ignores one-sided pistol labels and returns null rates without opportunities', () => {
    const stats = collectRoundStats([round(1, 'pistol', 'full')]);
    expect(stats.teams.teamA.pistol).toEqual({ opportunities: 0, wins: 0 });
    expect(stats.pistolSides.t).toEqual({ opportunities: 0, wins: 0 });
    expect(stats.teams.teamA.pistolWinRate.value).toBeNull();
    expect(stats.teams.teamA.economyVsFull.force).toEqual({ opportunities: 0, wins: 0 });
    expect(stats.teams.teamA.economyVsFullWinRates.force.value).toBeNull();
    expect(stats.teams.teamA.round2.conversionRate.value).toBeNull();

    const empty = collectRoundStats([]);
    expect(empty.roundCount).toBe(0);
    expect(empty.teams.teamA.economyVsFull).toEqual({
      eco: { opportunities: 0, wins: 0 },
      semi: { opportunities: 0, wins: 0 },
      force: { opportunities: 0, wins: 0 },
    });
    expect(empty.sideWinRates.t.value).toBeNull();
  });

  it('requires an immediately consecutive row for round 2 conversion and break', () => {
    const skipped = collectRoundStats([
      round(1, 'pistol', 'pistol', 'teamA'),
      round(3, 'full', 'force', 'teamB'),
    ]);
    expect(skipped.teams.teamA.round2.conversion).toEqual({ opportunities: 0, wins: 0 });
    expect(skipped.teams.teamB.round2.break).toEqual({ opportunities: 0, wins: 0 });

    const consecutive = collectRoundStats([
      round(16, 'pistol', 'pistol', 'teamA'),
      round(17, 'full', 'full', 'teamB'),
    ]);
    expect(consecutive.teams.teamA.round2.conversion).toEqual({ opportunities: 1, wins: 0 });
    expect(consecutive.teams.teamB.round2.break).toEqual({ opportunities: 1, wins: 1 });
  });

  it('counts regular and overtime rows from their labels and records T/CT outcomes', () => {
    const stats = collectRoundStats([
      round(1, 'pistol', 'pistol', 'teamA', 't'),
      round(2, 'eco', 'full', 'teamB', 'ct'),
      round(13, 'pistol', 'pistol', 'teamB', 'ct'),
      round(14, 'semi', 'full', 'teamA', 't'),
      round(25, 'pistol', 'pistol', 'teamA', 't'),
      round(26, 'force', 'full', 'teamB', 'ct'),
      round(37, 'pistol', 'pistol', 'teamB', 'ct'),
      round(38, 'full', 'semi', 'teamA', 't'),
    ]);

    expect(stats.roundCount).toBe(8);
    expect(stats.teams.teamA.pistol).toEqual({ opportunities: 4, wins: 2 });
    expect(stats.teams.teamB.pistol).toEqual({ opportunities: 4, wins: 2 });
    expect(stats.pistolSides).toEqual({
      t: { opportunities: 4, wins: 2 },
      ct: { opportunities: 4, wins: 2 },
    });
    expect(stats.teams.teamA.round2.conversion.opportunities).toBe(2);
    expect(stats.teams.teamB.round2.conversion.opportunities).toBe(2);
    expect(stats.teams.teamA.round2.break.opportunities).toBe(2);
    expect(stats.teams.teamB.round2.break.opportunities).toBe(2);
    expect(stats.sideWins).toEqual({
      t: { opportunities: 8, wins: 4 },
      ct: { opportunities: 8, wins: 4 },
    });
  });

  it('tracks each team T/CT results through a half switch', () => {
    const stats = collectRoundStats([
      round(1, 'full', 'full', 'teamA', 't'),
      round(2, 'full', 'full', 'teamB', 'ct'),
      round(13, 'full', 'full', 'teamA', 'ct'),
      round(14, 'full', 'full', 'teamB', 't'),
    ]);

    for (const team of [stats.teams.teamA, stats.teams.teamB]) {
      expect(team.sideWins).toEqual({
        t: { opportunities: 2, wins: 1 },
        ct: { opportunities: 2, wins: 1 },
      });
      expect(team.sideWinRates).toEqual({
        t: { numerator: 1, denominator: 2, value: 0.5 },
        ct: { numerator: 1, denominator: 2, value: 0.5 },
      });
    }
  });

  it('returns a null team side rate when that team had no rounds on that side', () => {
    const stats = collectRoundStats([
      round(1, 'full', 'full', 'teamA', 't'),
      round(2, 'full', 'full', 'teamA', 't'),
    ]);

    expect(stats.teams.teamA.sideWins.ct).toEqual({ opportunities: 0, wins: 0 });
    expect(stats.teams.teamA.sideWinRates.ct).toEqual({
      numerator: 0,
      denominator: 0,
      value: null,
    });
    expect(stats.teams.teamB.sideWins.t).toEqual({ opportunities: 0, wins: 0 });
    expect(stats.teams.teamB.sideWinRates.t.value).toBeNull();
  });

  it('aggregates counts before calculating map and global rates across team identities', () => {
    const first = mapFacts('map-1', 'de_mirage', { teamA: 'alpha', teamB: 'beta' }, [
      round(1, 'eco', 'full', 'teamA', 't'),
    ]);
    const second = mapFacts(
      'map-2',
      'de_mirage',
      { teamA: 'beta', teamB: 'alpha' },
      Array.from({ length: 9 }, (_, index) => round(index + 1, 'full', 'eco', 'teamA', 'ct')),
    );
    const stats = aggregateMapStats([first, second]);
    const alpha = stats.teams.find((team) => team.team.entityKey === 'alpha')!;

    expect(alpha.roundWinRate).toEqual({ numerator: 1, denominator: 10, value: 0.1 });
    expect(alpha.sideWins).toEqual({
      t: { opportunities: 10, wins: 1 },
      ct: { opportunities: 0, wins: 0 },
    });
    expect(alpha.sideWinRates.t).toEqual({ numerator: 1, denominator: 10, value: 0.1 });
    expect(alpha.sideWinRates.ct.value).toBeNull();
    expect(alpha.economyVsFull.eco).toEqual({ opportunities: 10, wins: 1 });
    expect(alpha.economyVsFullWinRates.eco).toEqual({
      numerator: 1,
      denominator: 10,
      value: 0.1,
    });
    expect(alpha.ecoSemiUpset).toEqual({ opportunities: 10, wins: 1 });
    expect(stats.totals.sideWinRates.t).toEqual({ numerator: 1, denominator: 10, value: 0.1 });
    expect(stats.totals.sideWinRates.ct).toEqual({ numerator: 9, denominator: 10, value: 0.9 });
    expect(stats.totals.economyVsFull.eco).toEqual({ opportunities: 10, wins: 1 });
    expect(stats.totals.economyVsFullWinRates.eco).toEqual({
      numerator: 1,
      denominator: 10,
      value: 0.1,
    });
    expect(stats.maps[0]!.sideWinRates).toEqual(stats.totals.sideWinRates);
    expect(
      stats.maps[0]!.teams.find((team) => team.team.entityKey === 'alpha')!.roundWinRate,
    ).toEqual(alpha.roundWinRate);
    expect(
      stats.maps[0]!.teams.find((team) => team.team.entityKey === 'alpha')!.economyVsFull.eco,
    ).toEqual(alpha.economyVsFull.eco);
    expect(alpha.manAdvantage['5v4']).toEqual({ opportunities: 0, wins: 0 });
  });

  it('aggregates round 2 and economy counts in map and global summaries', () => {
    const first = mapFacts('r2-map-1', 'de_mirage', { teamA: 'alpha', teamB: 'beta' }, [
      round(1, 'pistol', 'pistol', 'teamA', 't'),
      round(2, 'full', 'full', 'teamA', 'ct'),
      round(3, 'eco', 'full', 'teamA', 't'),
    ]);
    const second = mapFacts('r2-map-2', 'de_mirage', { teamA: 'beta', teamB: 'alpha' }, [
      round(1, 'pistol', 'pistol', 'teamA', 't'),
      round(2, 'full', 'full', 'teamB', 'ct'),
      round(3, 'full', 'eco', 'teamB', 'ct'),
    ]);
    const stats = aggregateMapStats([first, second]);
    const map = stats.maps[0]!;

    const expectedRound2 = {
      conversion: { opportunities: 2, wins: 1 },
      conversionRate: { numerator: 1, denominator: 2, value: 0.5 },
      break: { opportunities: 2, wins: 1 },
      breakRate: { numerator: 1, denominator: 2, value: 0.5 },
    };
    expect(stats.totals.round2).toEqual(expectedRound2);
    expect(map.round2).toEqual(expectedRound2);
    expect(stats.totals.economyVsFull.eco).toEqual({ opportunities: 2, wins: 2 });
    expect(map.economyVsFull.eco).toEqual({ opportunities: 2, wins: 2 });
    expect(stats.totals.economyVsFullWinRates.eco).toEqual({
      numerator: 2,
      denominator: 2,
      value: 1,
    });
    expect(map.economyVsFullWinRates.eco).toEqual(stats.totals.economyVsFullWinRates.eco);
    expect(map.ecoSemiUpset).toEqual({ opportunities: 2, wins: 2 });
    expect(map.ecoSemiUpsetWinRate.value).toBe(1);
  });

  it('accumulates validated man advantage counts across maps and team identities', () => {
    const first = mapFacts(
      'adv-map-1',
      'de_nuke',
      { teamA: 'alpha', teamB: 'beta' },
      [round(1, 'full', 'full')],
      {
        teamA: advantageCounts({ '5v4': { opportunities: 2, wins: 1 } }),
        teamB: advantageCounts({ '4v5': { opportunities: 2, wins: 1 } }),
      },
    );
    const second = mapFacts(
      'adv-map-2',
      'de_nuke',
      { teamA: 'beta', teamB: 'alpha' },
      [round(1, 'full', 'full')],
      {
        teamA: advantageCounts({ '5v3': { opportunities: 1, wins: 1 } }),
        teamB: advantageCounts({ '3v5': { opportunities: 1, wins: 0 } }),
      },
    );
    const stats = aggregateMapStats([first, second]);
    const alpha = stats.teams.find((team) => team.team.entityKey === 'alpha')!;

    expect(alpha.manAdvantage['5v4']).toEqual({ opportunities: 2, wins: 1 });
    expect(alpha.manAdvantage['3v5']).toEqual({ opportunities: 1, wins: 0 });
    expect(alpha.manAdvantageWinRates['3v5']).toEqual({
      numerator: 0,
      denominator: 1,
      value: 0,
    });
    expect(stats.totals.manAdvantage).toEqual({
      '5v4': { opportunities: 2, wins: 1 },
      '4v5': { opportunities: 2, wins: 1 },
      '5v3': { opportunities: 1, wins: 1 },
      '3v5': { opportunities: 1, wins: 0 },
    });
    expect(stats.maps[0]!.manAdvantage).toEqual(stats.totals.manAdvantage);
    expect(stats.totals.manAdvantageWinRates['5v4']).toEqual({
      numerator: 1,
      denominator: 2,
      value: 0.5,
    });
    expect(stats.maps[0]!.manAdvantageWinRates).toEqual(stats.totals.manAdvantageWinRates);
  });

  it.each([
    { opportunities: -1, wins: 0 },
    { opportunities: 1.5, wins: 1 },
    { opportunities: 1, wins: 2 },
  ])('rejects invalid individual man advantage counts: %o', (invalidCount) => {
    const invalidCounts = advantageCounts({ '5v4': invalidCount }) as ManAdvantageCounts;
    const invalid = mapFacts('invalid-count', 'de_mirage', { teamA: 'a', teamB: 'b' }, [], {
      teamA: invalidCounts,
      teamB: advantageCounts(),
    });

    expect(() => aggregateMapStats([invalid])).toThrow(/manAdvantage\.teamA\.5v4/);
  });

  it.each([
    {
      name: 'unmatched paired opportunities',
      teamA: advantageCounts({ '5v4': { opportunities: 2, wins: 1 } }),
      teamB: advantageCounts({ '4v5': { opportunities: 1, wins: 0 } }),
      error: /opportunities must match/,
    },
    {
      name: 'non-complementary paired wins',
      teamA: advantageCounts({ '5v4': { opportunities: 1, wins: 1 } }),
      teamB: advantageCounts({ '4v5': { opportunities: 1, wins: 1 } }),
      error: /wins must sum to opportunities/,
    },
  ])('rejects $name in man advantage counts', ({ teamA, teamB, error }) => {
    const invalid = mapFacts('invalid-advantage', 'de_mirage', { teamA: 'a', teamB: 'b' }, [], {
      teamA,
      teamB,
    });

    expect(() => aggregateMapStats([invalid])).toThrow(error);
  });
});
