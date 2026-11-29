import type { CompetitiveSnapshot, GameDataSnapshot } from './types.js';

export function getCompetitiveRules(snapshot: GameDataSnapshot): CompetitiveSnapshot {
  return snapshot.competitive;
}

/**
 * Pure table lookup for Competitive/Premier loss bonus by integer consecutive loss level.
 */
export function getLossBonus(snapshot: GameDataSnapshot, consecutiveLosses: number): number {
  if (!Number.isInteger(consecutiveLosses)) {
    throw new RangeError(
      `consecutiveLosses must be a finite integer, received ${consecutiveLosses}`,
    );
  }
  const table = snapshot.competitive.constants.lossBonusTable;
  const index = Math.max(0, Math.min(table.length - 1, consecutiveLosses));
  return table[index]!;
}
