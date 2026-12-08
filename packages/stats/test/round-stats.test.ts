import { describe, expect, it } from 'vitest';
import { aggregateMapStats, collectRoundStats } from '../src/index.js';
import type { EconomyType, MapRoundFacts, RoundFact, TeamSlot } from '../src/index.js';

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
): MapRoundFacts {
  return {
    semanticProfile: 'fixture/1',
    analysisVersion: 'fixture/1',
    mapKey,
    matchKey: `match-${mapKey}`,
    mapName,
    teamEntityKeys,
    rounds,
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
  });
});
