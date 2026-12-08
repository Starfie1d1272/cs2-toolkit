# @cs2-toolkit/stats

Zero-runtime-dependency ESM statistics for frozen Counter-Strike 2 match facts. The package runs in browsers and Node.js and does not parse demos or own product-specific identity rules.

## Install

```sh
pnpm add @cs2-toolkit/stats
```

## Round and economy statistics

`collectRoundStats(rounds)` accepts frozen `RoundFact` rows with a positive `roundNumber`, `teamAEconomy`, `teamBEconomy`, `winnerTeamKey` (`teamA` or `teamB`), and `winnerSide` (`t` or `ct`). It uses the economy labels on each row as supplied; round numbers do not reclassify economy.

The result keeps per-team `pistol`, `round2`, and `economyVsFull` win/loss counts, plus derived `ecoSemiUpset` and `pistolSides`. Pistol counts require both teams to have the `pistol` label. Round 2 conversion and break opportunities require the next available row to have `roundNumber + 1`. Economy-vs-full counts are recorded only for the `eco`, `semi`, or `force` team against `full`; all other pairings are excluded.

`aggregateMapStats(mapFacts)` combines map facts by stable team identity. It sums wins and opportunities before deriving rates, so map and global rates are weighted by their actual sample counts. Empty samples have a `null` value. `RatioSample` keeps the numerator and denominator visible and permits negative numerators, such as net flash efficiency.

```ts
import { aggregateMapStats, collectRoundStats } from '@cs2-toolkit/stats';

const rounds = collectRoundStats(frozenRounds);
const stats = aggregateMapStats([
  {
    semanticProfile: 'match-facts/1',
    analysisVersion: 'parser/1',
    mapKey: 'match-42:de_mirage',
    matchKey: 'match-42',
    mapName: 'de_mirage',
    teamEntityKeys: { teamA: 'team-a', teamB: 'team-b' },
    rounds: frozenRounds,
  },
]);
```

## Player performance

`aggregatePerformanceStats(facts)` aggregates already-frozen `PerformanceMapFacts` across maps. Inputs preserve the existing combat, opening, trade, utility, objective, clutch, and weapon semantics. All displayed ratios use `RatioSample { numerator, denominator, value }`; zero denominators produce `value: null`.

The v1 single-map projection API is `collectPerformanceProjection`, `aggregatePerformanceProjections`, `remapPerformanceProjection`, and `scopePerformanceProjectionToTeam`. Projection version 1 stores quantities in fixed position arrays. The order of the `combat`, `opening`, `trade`, `utility`, `objective`, and `clutch` fields is part of the persisted format and must not change without a new projection version. Aggregation rejects projections with different `semanticProfile` values.

`scopePerformanceProjectionToTeam` is a lossy single-team contribution projection. It retains the map's opening result and the opposing team identity with zero performance samples. Player summaries are limited to the fixed appearance set recorded in the supplied map facts; the projection cannot infer unobserved players or a changing roster.

## Package contract

- ESM with bundled TypeScript declarations.
- Zero runtime dependencies.
- `MIT OR Apache-2.0`.
