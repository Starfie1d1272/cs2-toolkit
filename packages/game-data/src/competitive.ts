import type { CompetitiveSnapshot, GameDataSnapshot } from './types.js';

export function getCompetitiveRules(snapshot: GameDataSnapshot): CompetitiveSnapshot {
  return snapshot.competitive;
}

/**
 * Pure table lookup for Competitive/Premier loss bonus by consecutive loss level (0..4).
 */
export function getLossBonus(snapshot: GameDataSnapshot, consecutiveLosses: number): number {
  if (!Number.isFinite(consecutiveLosses)) {
    throw new RangeError(
      `consecutiveLosses must be a finite number, received ${consecutiveLosses}`,
    );
  }
  const table = snapshot.competitive.constants.lossBonusTable;
  if (table.length === 0) {
    throw new Error('Snapshot lossBonusTable is empty');
  }
  const index = Math.max(0, Math.min(table.length - 1, Math.floor(consecutiveLosses)));
  const bonus = table[index];
  if (bonus === undefined) {
    throw new Error(`Missing loss bonus entry at index ${index}`);
  }
  return bonus;
}
