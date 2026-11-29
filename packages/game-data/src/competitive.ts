import type { CompetitiveSnapshot, GameDataSnapshot } from './types.js';

export function getCompetitiveRules(snapshot: GameDataSnapshot): CompetitiveSnapshot {
  return snapshot.competitive;
}

/**
 * Pure table lookup for Competitive/Premier loss bonus by non-negative integer loss level.
 * Levels above the maximum table index are capped at the highest tier.
 */
export function getLossBonus(snapshot: GameDataSnapshot, consecutiveLosses: number): number {
  if (!Number.isInteger(consecutiveLosses) || consecutiveLosses < 0) {
    throw new RangeError(
      `consecutiveLosses must be a non-negative integer, received ${consecutiveLosses}`,
    );
  }
  const table = snapshot.competitive.constants.lossBonusTable;
  const index = Math.min(table.length - 1, consecutiveLosses);
  return table[index]!;
}
