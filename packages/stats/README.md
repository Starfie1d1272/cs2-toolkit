# @cs2-toolkit/stats

[![npm version](https://img.shields.io/npm/v/@cs2-toolkit/stats)](https://www.npmjs.com/package/@cs2-toolkit/stats)
[![license](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT)
[![node](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org/)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@cs2-toolkit/stats)

Zero-runtime-dependency Counter-Strike 2 statistics for frozen round facts and player performance projections. Runs in browsers and Node.js; it does not parse demos or apply product-specific identity rules.

## Installation

```sh
npm install @cs2-toolkit/stats
```

```sh
pnpm add @cs2-toolkit/stats
```

## Quick Start

This four-round example covers a pistol round, the following round 2 conversion, and an eco win against a full buy:

```ts
import { aggregateMapStats, collectRoundStats } from '@cs2-toolkit/stats';
import type { RoundFact } from '@cs2-toolkit/stats';

const rounds: RoundFact[] = [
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
    teamBEconomy: 'full',
    winnerTeamKey: 'teamA',
    winnerSide: 't',
  },
  {
    roundNumber: 3,
    teamAEconomy: 'eco',
    teamBEconomy: 'full',
    winnerTeamKey: 'teamA',
    winnerSide: 't',
  },
  {
    roundNumber: 4,
    teamAEconomy: 'semi',
    teamBEconomy: 'full',
    winnerTeamKey: 'teamB',
    winnerSide: 'ct',
  },
];

const roundStats = collectRoundStats(rounds);
const analytics = aggregateMapStats([
  {
    semanticProfile: 'match-facts/1',
    analysisVersion: 'demo-parser/1',
    mapKey: 'match-42:de_mirage',
    matchKey: 'match-42',
    mapName: 'de_mirage',
    teamEntityKeys: { teamA: 'team-a', teamB: 'team-b' },
    rounds,
  },
]);

const teamA = analytics.teams.find((team) => team.team.entityKey === 'team-a')!;
console.log({
  pistol: teamA.pistol,
  round2Conversion: teamA.round2.conversionRate,
  ecoVsFull: teamA.economyVsFull.eco,
  tCtWinRates: roundStats.teams.teamA.sideWinRates,
});
```

## Entry Points & API

The package exposes a single universal ESM entry point, `@cs2-toolkit/stats`:

- `collectRoundStats(rounds)` aggregates frozen `RoundFact` rows without changing or inferring their supplied economy labels.
- `aggregateMapStats(mapFacts, options?)` aggregates maps by stable team identity and derives rates from summed wins and opportunities. `MapRoundFacts.manAdvantage` optionally supplies frozen per-team man-advantage counts.
- `aggregatePerformanceStats(facts, options?)` aggregates frozen player-round performance facts across maps.
- `aggregateWeaponStats(facts, options?)` aggregates frozen `WeaponMapFacts` weapon kills, headshot rates, kill shares, and top players across maps without requiring full player-round or objective facts.
- `collectPerformanceProjection`, `aggregatePerformanceProjections`, `remapPerformanceProjection`, and `scopePerformanceProjectionToTeam` provide the version 1 serialization, merge, and identity operations.

## Usage & Behavior

- Pistol counts require both teams to have the `pistol` label. Round 2 conversion and break opportunities require the next row to have `roundNumber + 1`.
- Economy-versus-full counts are recorded only when one team is labeled `eco`, `semi`, or `force` and the other is `full`. `ecoSemiUpset` combines the `eco` and `semi` counts.
- Team T/CT results are inferred from `winnerSide`: the winning team played that side and the losing team played the opposite side.
- If supplied, `manAdvantage` counts must use non-negative integer opportunities and wins, with wins no greater than opportunities. Across the two teams, `5v4` pairs with `4v5`, and `5v3` pairs with `3v5`; paired opportunities must match and paired wins must sum to those opportunities. If omitted, all counts are zero.
- `RatioSample` includes numerator and denominator so consumers can display the sample size and interpret the rate.

## Performance Projection

Projection version 1 stores its sufficient quantities in fixed position arrays. Preserve the serialized `data` as-is, and aggregate projections only when their `semanticProfile` values match.

The `combat`, `opening`, `trade`, `utility`, `objective`, and `clutch` quantity order is part of the persisted v1 format. Do not reorder those fields without introducing a new projection version. Player summaries are limited to appearances recorded in the map facts and cannot infer unobserved players or later roster changes.

For non-TypeScript consumers (Python, Rust, SQL/DuckDB pipelines, or agents), see the language-neutral wire and metrics specification in [CONTRACT.md](./CONTRACT.md) and the machine-readable JSON Schemas in [`schemas/performance-projection-v1.schema.json`](./schemas/performance-projection-v1.schema.json) and [`schemas/map-round-facts.schema.json`](./schemas/map-round-facts.schema.json).

```ts
import { aggregatePerformanceProjections, collectPerformanceProjection } from '@cs2-toolkit/stats';
import type { PerformanceMapFacts, PerformanceProjection } from '@cs2-toolkit/stats';

function restoreAndMerge(firstMapFacts: PerformanceMapFacts, secondMapFacts: PerformanceMapFacts) {
  const firstProjection = collectPerformanceProjection(firstMapFacts);
  const persisted = JSON.stringify(firstProjection);
  const restored = JSON.parse(persisted) as PerformanceProjection;

  return aggregatePerformanceProjections([restored, collectPerformanceProjection(secondMapFacts)]);
}
```

## Statistics Units & Boundaries

- `RatioSample.value` is a raw ratio such as `0.5`, not a percentage. A zero denominator produces `null`.
- `netBlindSecondsPerFlash` permits a negative numerator when team blind time exceeds enemy blind time.
- Team round counts describe observed team-round samples. They are not calculated by adding five player round counts, since player appearances can be incomplete.
- `scopePerformanceProjectionToTeam` creates a lossy single-team contribution projection; it does not preserve a full two-team map projection.
- Global opening conversion counts each round with a validated opening duel once, using those rounds as its denominator. Per-team opening win rates use that team's first kills as the denominator; comeback rates use its first deaths.

## Scope & Compatibility

- ESM with bundled TypeScript declarations; zero runtime dependencies.
- The package consumes already-frozen facts and leaves demo parsing, identity policy, and product-specific interpretation to the host.
- Public code API uses the root `.` entry point; static JSON Schemas are also resolvable via `@cs2-toolkit/stats/schemas/performance-projection-v1.schema.json` and `@cs2-toolkit/stats/schemas/map-round-facts.schema.json`.

## License

Dual-licensed under [MIT](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT) OR [Apache-2.0](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-APACHE).
