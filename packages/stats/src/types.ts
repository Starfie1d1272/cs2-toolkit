export type TeamSlot = 'teamA' | 'teamB';
export type EconomyType = 'pistol' | 'eco' | 'semi' | 'force' | 'full';
export type EconomyVsFull = 'eco' | 'semi' | 'force';
export type Side = 't' | 'ct';

export interface WinLossCount {
  opportunities: number;
  wins: number;
}

export type ManAdvantage = '5v4' | '4v5' | '5v3' | '3v5';
export type ManAdvantageCounts = Record<ManAdvantage, WinLossCount>;
export type ManAdvantageRates = Record<ManAdvantage, RatioSample>;

export interface RatioSample {
  numerator: number;
  denominator: number;
  value: number | null;
}

export interface RoundFact {
  roundNumber: number;
  teamAEconomy: EconomyType;
  teamBEconomy: EconomyType;
  winnerTeamKey: TeamSlot;
  winnerSide: Side;
}

export interface TeamRoundStats {
  rounds: number;
  roundWins: number;
  roundWinRate: RatioSample;
  sideWins: Record<Side, WinLossCount>;
  sideWinRates: Record<Side, RatioSample>;
  pistol: WinLossCount;
  pistolWinRate: RatioSample;
  round2: {
    conversion: WinLossCount;
    conversionRate: RatioSample;
    break: WinLossCount;
    breakRate: RatioSample;
  };
  economyVsFull: Record<EconomyVsFull, WinLossCount>;
  economyVsFullWinRates: Record<EconomyVsFull, RatioSample>;
  ecoSemiUpset: WinLossCount;
  ecoSemiUpsetWinRate: RatioSample;
}

export interface RoundStats {
  roundCount: number;
  sideWins: Record<Side, WinLossCount>;
  sideWinRates: Record<Side, RatioSample>;
  teams: Record<TeamSlot, TeamRoundStats>;
  pistolSides: Record<Side, WinLossCount>;
  pistolSideWinRates: Record<Side, RatioSample>;
}

export interface MapRoundFacts {
  semanticProfile: string;
  analysisVersion: string;
  mapKey: string;
  matchKey: string;
  mapName: string;
  teamEntityKeys: Record<TeamSlot, string>;
  rounds: readonly RoundFact[];
  manAdvantage?: Record<TeamSlot, ManAdvantageCounts>;
}

export interface EntityLabels {
  teams?: Record<string, string>;
  players?: Record<string, string>;
}

export interface EntityRef {
  entityKey: string;
  displayName: string;
}

export interface TeamMapRoundSummary extends TeamRoundStats {
  team: EntityRef;
  mapCount: number;
  manAdvantage: ManAdvantageCounts;
  manAdvantageWinRates: ManAdvantageRates;
}

export interface MapRoundSummary {
  mapName: string;
  mapCount: number;
  roundCount: number;
  sideWins: Record<Side, WinLossCount>;
  sideWinRates: Record<Side, RatioSample>;
  pistolSides: Record<Side, WinLossCount>;
  pistolSideWinRates: Record<Side, RatioSample>;
  round2: TeamRoundStats['round2'];
  economyVsFull: Record<EconomyVsFull, WinLossCount>;
  economyVsFullWinRates: Record<EconomyVsFull, RatioSample>;
  ecoSemiUpset: WinLossCount;
  ecoSemiUpsetWinRate: RatioSample;
  manAdvantage: ManAdvantageCounts;
  manAdvantageWinRates: ManAdvantageRates;
  teams: TeamMapRoundSummary[];
}

export interface MapStatsAnalytics {
  provenance: {
    semanticProfile: string | null;
    analysisVersions: string[];
  };
  totals: {
    matchCount: number;
    mapCount: number;
    roundCount: number;
    sideWins: Record<Side, WinLossCount>;
    sideWinRates: Record<Side, RatioSample>;
    pistolSides: Record<Side, WinLossCount>;
    pistolSideWinRates: Record<Side, RatioSample>;
    round2: TeamRoundStats['round2'];
    economyVsFull: Record<EconomyVsFull, WinLossCount>;
    economyVsFullWinRates: Record<EconomyVsFull, RatioSample>;
    ecoSemiUpset: WinLossCount;
    ecoSemiUpsetWinRate: RatioSample;
    manAdvantage: ManAdvantageCounts;
    manAdvantageWinRates: ManAdvantageRates;
  };
  maps: MapRoundSummary[];
  teams: TeamMapRoundSummary[];
}

/** Opening-duel state carried by a frozen player-round fact. */
export type OpeningDuel = 'none' | 'won' | 'lost';

export type ClutchOpponentCount = 1 | 2 | 3 | 4 | 5;

export interface SideSlices<T> {
  overall: T;
  t: T;
  ct: T;
}

export interface PerformanceUtilityFact {
  flashesThrown: number;
  enemyBlindSeconds: number;
  teamBlindSeconds: number;
  enemyBlindVictims: number;
  flashAssists: number;
  heThrows: number;
  heDamage: number;
  fireThrows: number;
  fireDamage: number;
  smokesThrown: number;
  utilityKills: number;
  utilityDamage: number;
}

export interface PerformancePlayerRoundFact {
  roundSeq: number;
  playerEntityKey: string;
  teamEntityKey: string;
  side: Side;
  teamWonRound: boolean;

  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  headshots: number;
  survived: boolean;
  kast: boolean;

  tradeKills: number;
  tradedDeaths: number;
  openingDuel: OpeningDuel;

  clutch: {
    opponentCount: ClutchOpponentCount;
    won: boolean;
  } | null;

  utility: PerformanceUtilityFact;
}

export interface PerformanceObjectiveFact {
  roundSeq: number;
  type: 'planted' | 'defused';
  playerEntityKey: string | null;
  teamEntityKey: string | null;
  side: Side | null;
  teamWonRound: boolean | null;
}

export interface PerformancePlayerWeaponFact {
  playerEntityKey: string;
  teamEntityKey: string;
  weapon: string;
  kills: number;
  headshotKills: number;
}

export interface WeaponMapFacts {
  semanticProfile: string;
  analysisVersion: string;
  mapKey: string;
  matchKey: string;
  mapName: string;
  playerWeapons: readonly PerformancePlayerWeaponFact[];
}

/**
 * Public additive input for player performance analytics. It contains
 * only already-frozen sufficient facts; it is not a DemoPackage replacement.
 */
export interface PerformanceMapFacts {
  semanticProfile: string;
  analysisVersion: string;
  mapKey: string;
  matchKey: string;
  mapName: string;
  teamEntityKeys: Record<TeamSlot, string>;

  playerRounds: PerformancePlayerRoundFact[];
  objectives: PerformanceObjectiveFact[];
  playerWeapons: PerformancePlayerWeaponFact[];
}

export interface PerformanceSample {
  rounds: number;
}

export interface PerformanceCombatSummary {
  kills: number;
  deaths: number;
  assists: number;
  damage: number;
  headshots: number;
  killsPerRound: RatioSample;
  deathsPerRound: RatioSample;
  assistsPerRound: RatioSample;
  damagePerRound: RatioSample;
  headshotRate: RatioSample;
  twoKillRounds: number;
  threeKillRounds: number;
  fourKillRounds: number;
  fiveKillRounds: number;
}

export interface PerformanceOpeningSummary {
  firstKills: number;
  firstDeaths: number;
  attempts: number;
  successRate: RatioSample;
  attemptRate: RatioSample;
  firstKillsPerRound: RatioSample;
  firstDeathsPerRound: RatioSample;
  roundWinsAfterWinningOpeningDuel: number;
  winRateAfterWinningOpeningDuel: RatioSample;
  roundWinsAfterLosingOpeningDuel: number;
  comebackRateAfterLosingOpeningDuel: RatioSample;
}

/**
 * Map/global opening conversion is round-based. It deliberately does not
 * expose player duel attempts, which would count both sides of one duel.
 */
export interface PerformanceOpeningConversionSummary {
  /** All rounds in the map/global scope; the coverage denominator. */
  openingRounds: number;
  /** Rounds containing one validated opening duel. */
  roundsWithOpening: number;
  openingWinnerTeamRoundWins: number;
  openingLoserTeamComebacks: number;
  conversionRate: RatioSample;
  comebackRate: RatioSample;
}

export interface PerformanceTradeSummary {
  tradeKills: number;
  tradedDeaths: number;
  tradedOpeningDeaths: number;
  deaths: number;
  tradeKillsPerRound: RatioSample;
  tradedDeathsPerDeath: RatioSample;
}

export type ClutchSplitKey = '1' | '2' | '3' | '4' | '5';
export type ClutchSplits = Record<ClutchSplitKey, RatioSample>;

export interface PerformanceClutchSummary {
  attempts: number;
  wins: number;
  winRate: RatioSample;
  frequency: RatioSample;
  byOpponentCount: ClutchSplits;
}

export interface PerformanceUtilitySummary {
  flashesThrown: number;
  enemyBlindSeconds: number;
  teamBlindSeconds: number;
  netBlindSeconds: number;
  enemyBlindVictims: number;
  flashAssists: number;
  heThrows: number;
  heDamage: number;
  fireThrows: number;
  fireDamage: number;
  smokesThrown: number;
  utilityKills: number;
  utilityDamage: number;
  enemyBlindSecondsPerFlash: RatioSample;
  netBlindSecondsPerFlash: RatioSample;
  enemyBlindSecondsPerRound: RatioSample;
  teamBlindSecondsPerRound: RatioSample;
  flashAssistsPerRound: RatioSample;
  heDamagePerThrow: RatioSample;
  heDamagePerRound: RatioSample;
  fireDamagePerThrow: RatioSample;
  fireDamagePerRound: RatioSample;
  smokesPerRound: RatioSample;
  utilityKillsPerRound: RatioSample;
  utilityDamagePerRound: RatioSample;
}

export interface PerformanceObjectiveSummary {
  plants: number;
  defuses: number;
  plantsConverted: number;
  plantConversions: RatioSample;
}

export interface PerformancePlayerSlice {
  sample: PerformanceSample;
  combat: PerformanceCombatSummary;
  kast: RatioSample;
  survival: RatioSample;
  opening: PerformanceOpeningSummary;
  trade: PerformanceTradeSummary;
  clutch: PerformanceClutchSummary;
  utility: PerformanceUtilitySummary;
  objective: PerformanceObjectiveSummary;
}

export interface PerformanceTeamSlice {
  sample: PerformanceSample;
  opening: PerformanceOpeningSummary;
  trade: PerformanceTradeSummary;
  clutch: PerformanceClutchSummary;
  utility: PerformanceUtilitySummary;
  objective: PerformanceObjectiveSummary;
}

export interface PerformanceWeaponSummary {
  weapon: string;
  kills: number;
  headshotKills: number;
  headshotRate: RatioSample;
  killShare: RatioSample;
  killsPerRound: RatioSample;
}

export interface PerformancePlayerWeaponSummary extends PerformanceWeaponSummary {
  teamEntityKeys: string[];
}

export interface WeaponSummary {
  weapon: string;
  kills: number;
  headshotKills: number;
  headshotRate: RatioSample;
  killShare: RatioSample;
  topPlayer: (EntityRef & { kills: number }) | null;
}

export interface WeaponStatsAnalytics {
  provenance: {
    semanticProfile: string | null;
    analysisVersions: string[];
  };
  totals: {
    matchCount: number;
    mapCount: number;
    kills: number;
  };
  weapons: WeaponSummary[];
}

export interface PerformanceGlobalWeaponSummary extends PerformanceWeaponSummary {
  topPlayer: (EntityRef & { kills: number }) | null;
}

export interface PerformancePlayerSummary {
  player: EntityRef;
  teamEntityKeys: string[];
  matchCount: number;
  mapCount: number;
  slices: SideSlices<PerformancePlayerSlice>;
  weapons: PerformancePlayerWeaponSummary[];
}

export interface PerformanceTeamSummary {
  team: EntityRef;
  matchCount: number;
  mapCount: number;
  roundCount: number;
  slices: SideSlices<PerformanceTeamSlice>;
  weapons: PerformanceWeaponSummary[];
}

export interface PerformanceMapSummary {
  mapName: string;
  matchCount: number;
  mapCount: number;
  roundCount: number;
  opening: PerformanceOpeningConversionSummary;
  utility: PerformanceUtilitySummary;
  objective: PerformanceObjectiveSummary;
}

export interface PerformanceAnalytics {
  provenance: {
    semanticProfile: string | null;
    analysisVersions: string[];
  };
  totals: {
    matchCount: number;
    mapCount: number;
    roundCount: number;
    opening: PerformanceOpeningConversionSummary;
    utility: PerformanceUtilitySummary;
    objective: PerformanceObjectiveSummary;
  };
  players: PerformancePlayerSummary[];
  teams: PerformanceTeamSummary[];
  maps: PerformanceMapSummary[];
  weapons: PerformanceGlobalWeaponSummary[];
}
