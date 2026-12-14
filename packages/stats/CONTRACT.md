# `@cs2-toolkit/stats` Language-Neutral Wire & Metrics Contract

This document is the cross-language specification for consuming persisted `@cs2-toolkit/stats` payloads (Python, Rust, Go, SQL/DuckDB pipelines, or AI agents) without reading the TypeScript implementation.

## Machine-Readable Schemas & Source-of-Truth Hierarchy

Draft 2020-12 JSON Schemas (also resolvable in Node.js via package subpath exports `@cs2-toolkit/stats/schemas/...`):

- [`schemas/performance-projection-v1.schema.json`](./schemas/performance-projection-v1.schema.json) — authoritative wire structure and frozen `version: 1` positional field names (`x-quantitySchemas` + `$defs.*Quantity`)
- [`schemas/map-round-facts.schema.json`](./schemas/map-round-facts.schema.json) — input structure for `collectRoundStats()` and `aggregateMapStats()`

Validation is intentionally split across three layers:

1. **JSON Schema (structural validity)**: field presence, primitive types, enums, array lengths, `uniqueItems` on round/identity sets, and `prefixItems` positional schemas.
2. **This contract (semantic validity)**: cross-field invariants, map-key uniqueness, aggregation preconditions, and exact metric denominators that standard JSON Schema cannot express cleanly.
3. **TypeScript implementation + golden fixtures (`test/fixtures/performance-projection-v1.json`, `test/contract.test.ts`)**: executable reference behavior and automated drift enforcement against `src/projection.ts`.

---

## 1. `PerformanceProjection` v1 Wire Format

A persisted `PerformanceProjection` is a single-map, JSON-safe sufficient accumulator with `version: 1`.

### 1.1 Envelope Containers

Inside `projection.data`, JavaScript `Map` and `Set` structures are serialized as single-key wrapper objects:

| Wrapper Object                        | Meaning                                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ "entries": [[key, value], ...] }`  | Keyed map (`players`, `teams`, `teamOpenings`, `weapons`, `weapon.players`). Keys must be unique non-empty strings.                         |
| `{ "set": ["id1", ...] }`             | Unique non-empty string set (`teamEntityKeys`). Each player accumulator has exactly 1 team identity within a map.                           |
| `{ "rounds": [1, 2, ...] }`           | Unique positive integer local round sequence numbers (`roundKeys`, `roundsWithOpening`). Observed round count is `len(rounds)`.             |
| `{ "q": [schemaIndex, v0, v1, ...] }` | Compact positional quantity block. `q[0]` identifies the block schema; `q[1:]` holds finite non-negative numbers in fixed positional order. |

### 1.2 Positional `QUANTITY_SCHEMAS` (Frozen for `version: 1`)

The full field-by-field positional list is maintained in one machine-readable place—`x-quantitySchemas` (and mirrored in `$defs.*Quantity.properties.q.prefixItems`) inside [`schemas/performance-projection-v1.schema.json`](./schemas/performance-projection-v1.schema.json)—and verified against `src/projection.ts` by `test/contract.test.ts`.

| `q[0]` | Block Name  | Length of `q` | Value Types in `q[1:]`                                                               |
| ------ | ----------- | ------------- | ------------------------------------------------------------------------------------ |
| `0`    | `combat`    | 10            | `damage` is float ≥ 0; all other 8 counts are integer ≥ 0                            |
| `1`    | `opening`   | 5             | all 4 counts are integer ≥ 0                                                         |
| `2`    | `trade`     | 5             | all 4 counts are integer ≥ 0                                                         |
| `3`    | `utility`   | 13            | `enemyBlindSeconds`, `teamBlindSeconds`, `*Damage` are float ≥ 0; counts integer ≥ 0 |
| `4`    | `objective` | 5             | all 4 counts are integer ≥ 0                                                         |
| `5`    | `clutch`    | 13            | all 12 counts (`attempts`, `wins`, `1v1`..`1v5` successes/attempts) are integer ≥ 0  |

Reordering, removing, or inserting fields in any block requires bumping `PERFORMANCE_PROJECTION_VERSION`.

### 1.3 Structural vs. Semantic Invariants

Passing JSON Schema validates structure only. Consumers and producers must also respect the semantic invariants enforced by `restore()` / `thaw()`:

- **Unique map keys in `entries`**: JSON Schema does not enforce unique first-tuple keys inside `{ "entries": [[k, v], ...] }`. Duplicate keys are invalid—do **not** silently overwrite them with `dict(entries)` in Python; check for duplicates first.
- **Distinct map teams**: `teamEntityKeys.teamA !== teamEntityKeys.teamB`, and `data.teams.entries` must contain both keys (and no others).
- **`teamOpenings.entries` cardinality**: Valid projections may have `0`, `1`, or `2` entries (0 for empty facts, 1 for single-team observed samples or `scopePerformanceProjectionToTeam()`, 2 for a normal two-team map).
- **Single team per player per map**: Every player in `data.players.entries` has `teamEntityKeys.set` of length 1, and that key must exist in `data.teams.entries`.

### 1.4 Cross-Map Aggregation Preconditions

When aggregating multiple `PerformanceProjection` v1 payloads outside TypeScript:

- **Unique `mapKey`**: Never aggregate two projections with the same `mapKey` (would double-count kills, damage, etc.).
- **Independent `matchKey` deduplication**: Count distinct `matchKey` values separately from `mapKey` (a BO3 has 1 `matchKey` and up to 3 `mapKey`s).
- **Matching `semanticProfile`**: Only merge projections with identical `semanticProfile`.
- **`analysisVersion` may differ**: Projections with different `analysisVersion` values may be merged; retain the sorted set of versions as provenance.
- **Canonicalized identities**: Entity keys (`playerEntityKey`, `teamEntityKey`) must already be canonicalized (never merge across maps by nickname or `teamA`/`teamB` slot).
- **Never sum `q[0]`**: `q[0]` is the schema tag; only sum `q[1:]`, `kastRounds`, `survivalRounds`, `openingWinnerTeamRoundWins`, and `openingLoserTeamComebacks`.
- **Round counts via set union**: Deduplicate `roundKeys` and `roundsWithOpening` by `(mapKey, roundSeq)`. Team round count is the size of the team's round set—never sum five players' round counts.
- **Weapons rebuilt from player buckets**: On restore, team and global weapon aggregates are rebuilt by summing `players[*].weapons`; do not double-count across tiers.
- **Scoped projections are lossy**: `scopePerformanceProjectionToTeam()` retains one team's contribution and leaves the opponent as a zero-sample team identity without adding a wire-level scope flag. Do not mix scoped projections with full-map projections in population statistics.

### 1.5 Minimal Cross-Language Decoder (Python Example)

```python
import json
from pathlib import Path

schema = json.loads(Path("schemas/performance-projection-v1.schema.json").read_text("utf-8"))
Q_SCHEMAS = {int(k): v["fields"] for k, v in schema["x-quantitySchemas"].items()}


def decode_entries(wrapper: dict) -> dict:
    entries = wrapper["entries"]
    result = {}
    for key, value in entries:
        if key in result:
            raise ValueError(f"Duplicate accumulator key: {key}")
        result[key] = value
    return result


def decode_q(block: dict) -> dict[str, float | int]:
    q = block["q"]
    fields = Q_SCHEMAS[q[0]]
    if len(q) - 1 != len(fields):
        raise ValueError(f"Expected {len(fields)} quantities for schema {q[0]}, got {len(q) - 1}")
    return dict(zip(fields, q[1:]))
```

> Note: `decode_q` returns flat dotted keys for clutch splits (e.g., `byOpponentCount.1.successes`), which is convenient for DataFrames/Parquet pipelines. It is not a drop-in replacement for TypeScript's `thaw()`, which reconstructs nested objects and rebuilds team/global weapon maps.

---

## 2. `MapRoundFacts` & Round Conversion Semantics

`collectRoundStats()` and `aggregateMapStats()` consume frozen `RoundFact` rows and never infer economy labels from round numbers.

### 2.1 Semantic Invariants (Beyond JSON Schema)

- `teamEntityKeys.teamA !== teamEntityKeys.teamB`.
- `roundNumber` values within a map's `rounds` array must be unique positive integers.
- For every `WinLossCount` bucket, `wins <= opportunities`.
- When aggregating multiple maps, `mapKey` must be unique and `semanticProfile` must match across all maps.

### 2.2 Side Inference, Pistol & R2 Conversion / Break

- **Side inference**: Each `RoundFact` carries `winnerTeamKey` (`"teamA" | "teamB"`) and `winnerSide` (`"t" | "ct"`). The winning team is credited with `winnerSide`; the losing team is credited with the opposite side.
- **Pistol rounds**: Counted **only when both teams have economy `"pistol"`** (`teamAEconomy === "pistol" && teamBEconomy === "pistol"`).
- **Round-2 conversion / break**: After sorting `rounds` by `roundNumber` ascending, if a pistol round at `roundNumber = r` is immediately followed by `roundNumber = r + 1`:
  - The pistol winner receives 1 `round2.conversion` opportunity (win if they also win `r + 1`).
  - The pistol loser receives 1 `round2.break` opportunity (win if they win `r + 1`).

### 2.3 Economy vs. Full Buy & Upset

- `economyVsFull` (`eco`, `semi`, `force`) is recorded **only when one team is `"full"` and the opponent is `"eco" | "semi" | "force"`**. The lower-economy team receives 1 opportunity under its economy bucket (win if it wins the round).
- `ecoSemiUpset` is the exact sum of `economyVsFull.eco` and `economyVsFull.semi` (`opportunities` and `wins` summed independently before dividing).

### 2.4 Man-Advantage Symmetry & Missing vs. Zero Semantics

When `MapRoundFacts.manAdvantage` is supplied for `teamA` and `teamB` across `"5v4" | "4v5" | "5v3" | "3v5"`:

- `wins <= opportunities` for every bucket.
- Across `teamA + teamB`, total `"5v4"` opportunities must equal total `"4v5"` opportunities, and total `"5v4"` wins plus `"4v5"` wins must equal those opportunities. The same holds for `"5v3"` and `"3v5"`.

When `MapRoundFacts.manAdvantage` is **omitted**, `aggregateMapStats()` substitutes zero counts (`opportunities: 0, wins: 0`), which yields `value: null` in `RatioSample`. Distinguish all three states:

- **No valid sample (`opportunities = 0, wins = 0`)**: `value = null`.
- **Observed sample, 0% win rate (`opportunities > 0, wins = 0`)**: `value = 0`.
- **Observed sample with wins (`opportunities > 0, wins > 0`)**: `value = wins / opportunities`.

Because aggregated zero counts cannot distinguish "upstream did not supply `manAdvantage`" from "upstream observed zero man-advantage opportunities", research pipelines that depend on coverage should retain input-side provenance.

---

## 3. Units, `RatioSample`, and Exact Metric Denominators

- **`RatioSample`**: `{ numerator, denominator, value }`. `value` is a raw ratio (e.g., `0.5`, not `50`), or `null` when `denominator === 0`.
- **Not always `[0, 1]`**: `RatioSample.value` is used for per-round counts (e.g., KPR), damage averages (e.g., ADR, HE damage per throw), and signed differences (`netBlindSecondsPerFlash` can be negative when `teamBlindSeconds > enemyBlindSeconds`).
- **Merging ratios**: For the same metric, same entity, and compatible scope, aggregate by summing raw `numerator` and `denominator` across maps before dividing—never average map-level rates, and do not blindly merge across incompatible tiers or derived rankings (such as weapon `topPlayer`).

| Metric                                    | Numerator                               | Denominator                   |
| ----------------------------------------- | --------------------------------------- | ----------------------------- |
| `killsPerRound` (KPR)                     | `kills`                                 | observed rounds (`roundKeys`) |
| `deathsPerRound` / `assistsPerRound`      | `deaths` / `assists`                    | observed rounds               |
| `damagePerRound` (ADR)                    | `damage`                                | observed rounds               |
| `headshotRate`                            | `headshots` (or weapon `headshotKills`) | `kills`                       |
| `kast` / `survival`                       | `kastRounds` / `survivalRounds`         | observed rounds               |
| `opening.successRate`                     | `firstKills`                            | `firstKills + firstDeaths`    |
| `opening.attemptRate`                     | `firstKills + firstDeaths`              | observed rounds               |
| `winRateAfterWinningOpeningDuel`          | `roundWinsAfterWinningOpeningDuel`      | `firstKills`                  |
| `comebackRateAfterLosingOpeningDuel`      | `roundWinsAfterLosingOpeningDuel`       | `firstDeaths`                 |
| Global/map `opening.conversionRate`       | `openingWinnerTeamRoundWins`            | `roundsWithOpening`           |
| Global/map `opening.comebackRate`         | `openingLoserTeamComebacks`             | `roundsWithOpening`           |
| `tradeKillsPerRound`                      | `tradeKills`                            | observed rounds               |
| `tradedDeathsPerDeath`                    | `tradedDeaths`                          | `deaths`                      |
| `clutch.frequency`                        | `clutch.attempts`                       | observed rounds               |
| `clutch.winRate`                          | `clutch.wins`                           | `clutch.attempts`             |
| `heDamagePerThrow` / `fireDamagePerThrow` | `heDamage` / `fireDamage`               | `heThrows` / `fireThrows`     |
| `netBlindSecondsPerFlash`                 | `enemyBlindSeconds - teamBlindSeconds`  | `flashesThrown`               |
| `objective.plantConversions`              | `plantsConverted`                       | `knownPlantOpportunities`     |
| Weapon `killShare`                        | weapon `kills`                          | entity's total weapon `kills` |
