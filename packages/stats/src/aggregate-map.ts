import type {
  EconomyType,
  EconomyVsFull,
  EntityLabels,
  EntityRef,
  MapRoundFacts,
  MapRoundSummary,
  MapStatsAnalytics,
  RatioSample,
  RoundFact,
  RoundStats,
  Side,
  TeamMapRoundSummary,
  TeamRoundStats,
  TeamSlot,
  WinLossCount,
} from './types.js';

const TEAM_SLOTS = ['teamA', 'teamB'] as const satisfies readonly TeamSlot[];
const SIDES = ['t', 'ct'] as const satisfies readonly Side[];
const ECONOMY_VS_FULL = ['eco', 'semi', 'force'] as const satisfies readonly EconomyVsFull[];
const ECONOMIES = ['pistol', ...ECONOMY_VS_FULL, 'full'] as const satisfies readonly EconomyType[];

type MutableCount = { opportunities: number; wins: number };

interface MutableTeam {
  rounds: number;
  roundWins: number;
  pistol: MutableCount;
  round2: { conversion: MutableCount; break: MutableCount };
  economyVsFull: Record<EconomyVsFull, MutableCount>;
}

interface MutableRoundStats {
  roundCount: number;
  sideWins: Record<Side, MutableCount>;
  pistolSides: Record<Side, MutableCount>;
  teams: Record<TeamSlot, MutableTeam>;
}

interface MutableMapAggregate extends MutableRoundStats {
  mapCount: number;
  teamsByEntity: Map<string, MutableTeam & { mapCount: number }>;
}

interface MutableAggregate extends MutableRoundStats {
  mapCount: number;
  mapNames: Map<string, MutableMapAggregate>;
  teamsByEntity: Map<string, MutableTeam & { mapCount: number }>;
}

function zeroCount(): MutableCount {
  return { opportunities: 0, wins: 0 };
}

function zeroEconomyCounts(): Record<EconomyVsFull, MutableCount> {
  return { eco: zeroCount(), semi: zeroCount(), force: zeroCount() };
}

function zeroTeam(): MutableTeam {
  return {
    rounds: 0,
    roundWins: 0,
    pistol: zeroCount(),
    round2: { conversion: zeroCount(), break: zeroCount() },
    economyVsFull: zeroEconomyCounts(),
  };
}

function zeroStats(): MutableRoundStats {
  return {
    roundCount: 0,
    sideWins: { t: zeroCount(), ct: zeroCount() },
    pistolSides: { t: zeroCount(), ct: zeroCount() },
    teams: { teamA: zeroTeam(), teamB: zeroTeam() },
  };
}

function ratio(numerator: number, denominator: number): RatioSample {
  return {
    numerator,
    denominator,
    value: denominator === 0 ? null : numerator / denominator,
  };
}

function addCount(target: MutableCount, source: WinLossCount): void {
  target.opportunities += source.opportunities;
  target.wins += source.wins;
}

function addOpportunity(target: MutableCount, won: boolean): void {
  target.opportunities += 1;
  if (won) target.wins += 1;
}

function addTeam(target: MutableTeam, source: TeamRoundStats): void {
  target.rounds += source.rounds;
  target.roundWins += source.roundWins;
  addCount(target.pistol, source.pistol);
  addCount(target.round2.conversion, source.round2.conversion);
  addCount(target.round2.break, source.round2.break);
  for (const economy of ECONOMY_VS_FULL)
    addCount(target.economyVsFull[economy], source.economyVsFull[economy]);
}

function derivedEcoSemiUpset(economyVsFull: Record<EconomyVsFull, WinLossCount>): WinLossCount {
  return {
    opportunities: economyVsFull.eco.opportunities + economyVsFull.semi.opportunities,
    wins: economyVsFull.eco.wins + economyVsFull.semi.wins,
  };
}

function finalizeTeam(value: MutableTeam): TeamRoundStats {
  const economyVsFull = Object.fromEntries(
    ECONOMY_VS_FULL.map((economy) => [economy, { ...value.economyVsFull[economy] }]),
  ) as Record<EconomyVsFull, WinLossCount>;
  const ecoSemiUpset = derivedEcoSemiUpset(economyVsFull);
  return {
    rounds: value.rounds,
    roundWins: value.roundWins,
    roundWinRate: ratio(value.roundWins, value.rounds),
    pistol: { ...value.pistol },
    pistolWinRate: ratio(value.pistol.wins, value.pistol.opportunities),
    round2: {
      conversion: { ...value.round2.conversion },
      conversionRate: ratio(value.round2.conversion.wins, value.round2.conversion.opportunities),
      break: { ...value.round2.break },
      breakRate: ratio(value.round2.break.wins, value.round2.break.opportunities),
    },
    economyVsFull,
    economyVsFullWinRates: Object.fromEntries(
      ECONOMY_VS_FULL.map((economy) => [
        economy,
        ratio(economyVsFull[economy].wins, economyVsFull[economy].opportunities),
      ]),
    ) as Record<EconomyVsFull, RatioSample>,
    ecoSemiUpset,
    ecoSemiUpsetWinRate: ratio(ecoSemiUpset.wins, ecoSemiUpset.opportunities),
  };
}

function finalizeSides(value: Record<Side, MutableCount>): Record<Side, WinLossCount> {
  return { t: { ...value.t }, ct: { ...value.ct } };
}

function finalizeSideRates(value: Record<Side, WinLossCount>): Record<Side, RatioSample> {
  return {
    t: ratio(value.t.wins, value.t.opportunities),
    ct: ratio(value.ct.wins, value.ct.opportunities),
  };
}

function otherTeam(team: TeamSlot): TeamSlot {
  return team === 'teamA' ? 'teamB' : 'teamA';
}

function validateRound(row: RoundFact, index: number): void {
  if (!row || typeof row !== 'object') throw new Error(`rounds[${index}] must be an object`);
  if (!Number.isSafeInteger(row.roundNumber) || row.roundNumber <= 0)
    throw new Error(`rounds[${index}].roundNumber must be a positive safe integer`);
  if (!ECONOMIES.includes(row.teamAEconomy) || !ECONOMIES.includes(row.teamBEconomy))
    throw new Error(`rounds[${index}] has an unknown economy label`);
  if (!TEAM_SLOTS.includes(row.winnerTeamKey))
    throw new Error(`rounds[${index}].winnerTeamKey must be teamA or teamB`);
  if (!SIDES.includes(row.winnerSide))
    throw new Error(`rounds[${index}].winnerSide must be t or ct`);
}

function isPistolVsPistol(row: RoundFact): boolean {
  return row.teamAEconomy === 'pistol' && row.teamBEconomy === 'pistol';
}

/** Collects one map's frozen round facts without inferring economy from round numbers. */
export function collectRoundStats(rounds: readonly RoundFact[]): RoundStats {
  const ordered = rounds.map((row, index) => {
    validateRound(row, index);
    return row;
  });
  ordered.sort((left, right) => left.roundNumber - right.roundNumber);
  for (let index = 1; index < ordered.length; index += 1) {
    if (ordered[index - 1]!.roundNumber === ordered[index]!.roundNumber)
      throw new Error(`Duplicate round number ${ordered[index]!.roundNumber}`);
  }

  const result = zeroStats();
  for (let index = 0; index < ordered.length; index += 1) {
    const row = ordered[index]!;
    const winner = row.winnerTeamKey;
    const loser = otherTeam(winner);
    result.roundCount += 1;
    for (const side of SIDES) {
      result.sideWins[side].opportunities += 1;
      if (row.winnerSide === side) result.sideWins[side].wins += 1;
    }
    for (const team of TEAM_SLOTS) {
      const stats = result.teams[team];
      stats.rounds += 1;
      if (winner === team) stats.roundWins += 1;
    }

    if (isPistolVsPistol(row)) {
      for (const team of TEAM_SLOTS) addOpportunity(result.teams[team].pistol, winner === team);
      for (const side of SIDES) addOpportunity(result.pistolSides[side], row.winnerSide === side);

      const next = ordered[index + 1];
      if (next?.roundNumber === row.roundNumber + 1) {
        addOpportunity(result.teams[winner].round2.conversion, next.winnerTeamKey === winner);
        addOpportunity(result.teams[loser].round2.break, next.winnerTeamKey === loser);
      }
    }

    if (
      row.teamAEconomy === 'full' &&
      ECONOMY_VS_FULL.includes(row.teamBEconomy as EconomyVsFull)
    ) {
      addOpportunity(
        result.teams.teamB.economyVsFull[row.teamBEconomy as EconomyVsFull],
        winner === 'teamB',
      );
    } else if (
      row.teamBEconomy === 'full' &&
      ECONOMY_VS_FULL.includes(row.teamAEconomy as EconomyVsFull)
    ) {
      addOpportunity(
        result.teams.teamA.economyVsFull[row.teamAEconomy as EconomyVsFull],
        winner === 'teamA',
      );
    }
  }

  const finalizedTeams = {
    teamA: finalizeTeam(result.teams.teamA),
    teamB: finalizeTeam(result.teams.teamB),
  };
  const sideWins = finalizeSides(result.sideWins);
  const pistolSides = finalizeSides(result.pistolSides);
  return {
    roundCount: result.roundCount,
    sideWins,
    sideWinRates: finalizeSideRates(sideWins),
    teams: finalizedTeams,
    pistolSides,
    pistolSideWinRates: finalizeSideRates(pistolSides),
  };
}

function assertNonEmptyString(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || value.length === 0)
    throw new Error(`${path} must be a non-empty string`);
}

function entityRef(entityKey: string, labels: EntityLabels | undefined, kind: 'teams'): EntityRef {
  return { entityKey, displayName: labels?.[kind]?.[entityKey] ?? entityKey };
}

function addRoundStats(target: MutableRoundStats, source: RoundStats): void {
  target.roundCount += source.roundCount;
  for (const side of SIDES) {
    addCount(target.sideWins[side], source.sideWins[side]);
    addCount(target.pistolSides[side], source.pistolSides[side]);
  }
}

function createAggregate(): MutableAggregate {
  return {
    ...zeroStats(),
    mapCount: 0,
    mapNames: new Map(),
    teamsByEntity: new Map(),
  };
}

function createMapAggregate(): MutableMapAggregate {
  return {
    ...zeroStats(),
    mapCount: 0,
    teamsByEntity: new Map(),
  };
}

function addToAggregate(
  aggregate: MutableAggregate,
  mapFacts: MapRoundFacts,
  stats: RoundStats,
): void {
  aggregate.mapCount += 1;
  addRoundStats(aggregate, stats);

  const map = aggregate.mapNames.get(mapFacts.mapName) ?? createMapAggregate();
  map.mapCount += 1;
  addRoundStats(map, stats);
  for (const slot of TEAM_SLOTS) {
    const entityKey = mapFacts.teamEntityKeys[slot];
    const source = stats.teams[slot];
    const team = aggregate.teamsByEntity.get(entityKey) ?? {
      ...zeroTeam(),
      mapCount: 0,
    };
    team.mapCount += 1;
    addTeam(team, source);
    aggregate.teamsByEntity.set(entityKey, team);

    const teamInMap = map.teamsByEntity.get(entityKey) ?? { ...zeroTeam(), mapCount: 0 };
    teamInMap.mapCount += 1;
    addTeam(teamInMap, source);
    map.teamsByEntity.set(entityKey, teamInMap);
  }
  aggregate.mapNames.set(mapFacts.mapName, map);
}

function finalizeMapSummary(
  mapName: string,
  value: MutableMapAggregate,
  labels: EntityLabels | undefined,
): MapRoundSummary {
  const sideWins = finalizeSides(value.sideWins);
  const pistolSides = finalizeSides(value.pistolSides);
  const teams = [...value.teamsByEntity.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([entityKey, stats]) => ({
      team: entityRef(entityKey, labels, 'teams'),
      mapCount: stats.mapCount,
      ...finalizeTeam(stats),
    }));
  return {
    mapName,
    mapCount: value.mapCount,
    roundCount: value.roundCount,
    sideWins,
    sideWinRates: finalizeSideRates(sideWins),
    pistolSides,
    pistolSideWinRates: finalizeSideRates(pistolSides),
    teams,
  };
}

/** Aggregate frozen map rounds by map and stable team identity, weighting rates by raw counts. */
export function aggregateMapStats(
  facts: readonly MapRoundFacts[],
  options: { labels?: EntityLabels } = {},
): MapStatsAnalytics {
  const mapKeys = new Set<string>();
  const matchKeys = new Set<string>();
  let semanticProfile: string | null = null;
  const analysisVersions = new Set<string>();
  const aggregate = createAggregate();

  for (const mapFacts of [...facts].sort((left, right) =>
    left.mapKey < right.mapKey ? -1 : left.mapKey > right.mapKey ? 1 : 0,
  )) {
    for (const [field, value] of Object.entries({
      semanticProfile: mapFacts.semanticProfile,
      analysisVersion: mapFacts.analysisVersion,
      mapKey: mapFacts.mapKey,
      matchKey: mapFacts.matchKey,
      mapName: mapFacts.mapName,
      teamA: mapFacts.teamEntityKeys?.teamA,
      teamB: mapFacts.teamEntityKeys?.teamB,
    }))
      assertNonEmptyString(value, `${mapFacts.mapKey}.${field}`);
    if (mapFacts.teamEntityKeys.teamA === mapFacts.teamEntityKeys.teamB)
      throw new Error(`Invalid MapRoundFacts ${mapFacts.mapKey}.teamEntityKeys: teams must differ`);
    if (mapKeys.has(mapFacts.mapKey))
      throw new Error(`Invalid MapRoundFacts ${mapFacts.mapKey}.mapKey: duplicate mapKey`);
    mapKeys.add(mapFacts.mapKey);
    matchKeys.add(mapFacts.matchKey);
    if (semanticProfile === null) semanticProfile = mapFacts.semanticProfile;
    else if (semanticProfile !== mapFacts.semanticProfile)
      throw new Error(`Invalid MapRoundFacts ${mapFacts.mapKey}.semanticProfile: mixed profile`);
    analysisVersions.add(mapFacts.analysisVersion);
    addToAggregate(aggregate, mapFacts, collectRoundStats(mapFacts.rounds));
  }

  const teams = [...aggregate.teamsByEntity.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([entityKey, stats]): TeamMapRoundSummary => ({
      team: entityRef(entityKey, options.labels, 'teams'),
      mapCount: stats.mapCount,
      ...finalizeTeam(stats),
    }));
  const maps: MapRoundSummary[] = [...aggregate.mapNames.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([mapName, stats]) => finalizeMapSummary(mapName, stats, options.labels));

  const economyVsFull = zeroEconomyCounts();
  for (const team of aggregate.teamsByEntity.values()) {
    for (const economy of ECONOMY_VS_FULL)
      addCount(economyVsFull[economy], team.economyVsFull[economy]);
  }
  const finalizedEconomy = Object.fromEntries(
    ECONOMY_VS_FULL.map((economy) => [economy, { ...economyVsFull[economy] }]),
  ) as Record<EconomyVsFull, WinLossCount>;
  const ecoSemiUpset = derivedEcoSemiUpset(finalizedEconomy);
  const sideWins = finalizeSides(aggregate.sideWins);
  const pistolSides = finalizeSides(aggregate.pistolSides);

  return {
    provenance: { semanticProfile, analysisVersions: [...analysisVersions].sort() },
    totals: {
      matchCount: matchKeys.size,
      mapCount: aggregate.mapCount,
      roundCount: aggregate.roundCount,
      sideWins,
      sideWinRates: finalizeSideRates(sideWins),
      pistolSides,
      pistolSideWinRates: finalizeSideRates(pistolSides),
      economyVsFull: finalizedEconomy,
      economyVsFullWinRates: Object.fromEntries(
        ECONOMY_VS_FULL.map((economy) => [
          economy,
          ratio(finalizedEconomy[economy].wins, finalizedEconomy[economy].opportunities),
        ]),
      ) as Record<EconomyVsFull, RatioSample>,
      ecoSemiUpset,
      ecoSemiUpsetWinRate: ratio(ecoSemiUpset.wins, ecoSemiUpset.opportunities),
    },
    maps,
    teams,
  };
}
