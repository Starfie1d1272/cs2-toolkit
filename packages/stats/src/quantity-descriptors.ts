/**
 * Single internal source of truth for PerformanceProjection v1 positional
 * quantity blocks (index, block name, field path order, and numeric kind).
 *
 * The order is frozen for wire version 1. Not re-exported from src/index.ts.
 */
export type QuantityNumericKind = 'int' | 'number';

export type QuantityFieldDescriptor = readonly [path: string, kind: QuantityNumericKind];

export type QuantityBlockDescriptor = readonly [
  name: string,
  fields: readonly QuantityFieldDescriptor[],
];

export const QUANTITY_DESCRIPTORS = [
  [
    'combat',
    [
      ['kills', 'int'],
      ['deaths', 'int'],
      ['assists', 'int'],
      ['damage', 'number'],
      ['headshots', 'int'],
      ['twoKillRounds', 'int'],
      ['threeKillRounds', 'int'],
      ['fourKillRounds', 'int'],
      ['fiveKillRounds', 'int'],
    ],
  ],
  [
    'opening',
    [
      ['firstKills', 'int'],
      ['firstDeaths', 'int'],
      ['roundWinsAfterWinningOpeningDuel', 'int'],
      ['roundWinsAfterLosingOpeningDuel', 'int'],
    ],
  ],
  [
    'trade',
    [
      ['tradeKills', 'int'],
      ['tradedDeaths', 'int'],
      ['tradedOpeningDeaths', 'int'],
      ['deaths', 'int'],
    ],
  ],
  [
    'utility',
    [
      ['flashesThrown', 'int'],
      ['enemyBlindSeconds', 'number'],
      ['teamBlindSeconds', 'number'],
      ['enemyBlindVictims', 'int'],
      ['flashAssists', 'int'],
      ['heThrows', 'int'],
      ['heDamage', 'number'],
      ['fireThrows', 'int'],
      ['fireDamage', 'number'],
      ['smokesThrown', 'int'],
      ['utilityKills', 'int'],
      ['utilityDamage', 'number'],
    ],
  ],
  [
    'objective',
    [
      ['plants', 'int'],
      ['defuses', 'int'],
      ['plantsConverted', 'int'],
      ['knownPlantOpportunities', 'int'],
    ],
  ],
  [
    'clutch',
    [
      ['attempts', 'int'],
      ['wins', 'int'],
      ...(['1', '2', '3', '4', '5'] as const).flatMap(
        (key) =>
          [
            [`byOpponentCount.${key}.successes`, 'int'],
            [`byOpponentCount.${key}.attempts`, 'int'],
          ] as const,
      ),
    ],
  ],
] as const satisfies readonly QuantityBlockDescriptor[];
