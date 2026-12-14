# `@cs2-toolkit/stats` Language-Neutral Wire & Metrics Contract

This document is the cross-language specification for consuming persisted `@cs2-toolkit/stats` payloads (Python, Rust, Go, SQL/DuckDB pipelines, or AI agents) without reading the TypeScript implementation.

## Machine-Readable Schemas, Golden Fixtures & Validation Layers

Draft 2020-12 JSON Schemas (shipped in npm and resolvable in Node.js via `@cs2-toolkit/stats/schemas/...`; for non-JS consumers, pin to a Git release tag such as `stats-v0.2.0` or commit SHA):

- [`schemas/performance-projection-v1.schema.json`](./schemas/performance-projection-v1.schema.json) — authoritative wire structure and frozen `version: 1` positional field mapping (`x-quantitySchemas` + `$defs.*Quantity`, verified 1-to-1 against `src/quantity-descriptors.ts`).
- [`schemas/map-round-facts.schema.json`](./schemas/map-round-facts.schema.json) — input structure for the `MapRoundFacts` object consumed by `aggregateMapStats()`. `collectRoundStats()` consumes its `rounds` array (`$defs/roundFact`).

Cross-language golden fixtures (maintained in Git only—not bundled in npm; fetch from `https://github.com/Starfie1d1272/cs2-toolkit` pinned to a release tag such as `stats-v0.2.0` or a commit SHA):

- `packages/stats/test/fixtures/performance-projection-v1.json` — anonymized historical v1 `PerformanceProjection` + frozen legacy `expectedAnalytics`. Note: `expectedAnalytics` preserves the pre-Toolkit legacy ratio shape `{ successes, attempts, rate }` (which maps to current `{ numerator, denominator, value }`, as done by `normalizeLegacyRatios()` in `test/performance.test.ts`); compare integer counts exactly and floating-point values within `1e-10`.
- `packages/stats/test/fixtures/map-round-facts-v1.json` — minimal two-map `MapRoundFacts` + exact current-format `expectedFirstMapRoundStats` and `expectedAnalytics`.

Validation is split across three layers:

1. **JSON Schema (structural validity)**: field presence, primitive/numeric types, enums, safe integer bounds (`MapRoundFacts`), array lengths, `uniqueItems`, and `prefixItems` positional schemas.
2. **This contract (semantic validity)**: cross-field invariants, map-key uniqueness, authoritative accumulator read paths, aggregation preconditions, and exact metric denominators.
3. **TypeScript implementation + golden fixtures (`test/contract.test.ts`)**: executable reference behavior and strict automated drift enforcement.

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

The full field-by-field positional order and numeric types (`nonNegInt` vs. `nonNegNumber`) are defined in `src/quantity-descriptors.ts` and mirrored verbatim into `x-quantitySchemas` and `$defs.*Quantity.properties.q.prefixItems` in [`schemas/performance-projection-v1.schema.json`](./schemas/performance-projection-v1.schema.json), enforced strictly by `test/contract.test.ts`.

| `q[0]` | Block Name  | Length of `q` | Value Types in `q[1:]`                                                               |
| ------ | ----------- | ------------- | ------------------------------------------------------------------------------------ |
| `0`    | `combat`    | 10            | `damage` is float ≥ 0; all other 8 counts are integer ≥ 0                            |
| `1`    | `opening`   | 5             | all 4 counts are integer ≥ 0                                                         |
| `2`    | `trade`     | 5             | all 4 counts are integer ≥ 0                                                         |
| `3`    | `utility`   | 13            | `enemyBlindSeconds`, `teamBlindSeconds`, `*Damage` are float ≥ 0; counts integer ≥ 0 |
| `4`    | `objective` | 5             | all 4 counts are integer ≥ 0                                                         |
| `5`    | `clutch`    | 13            | all 12 counts (`attempts`, `wins`, `1v1`..`1v5` successes/attempts) are integer ≥ 0  |

Reordering, removing, or inserting fields in any block requires bumping `PERFORMANCE_PROJECTION_VERSION`.

### 1.3 Authoritative Read Paths (Global vs. Team vs. Player)

`data.global.opening` is **not** a mirror of `data.globalOpening`. On a complete map, `collectPerformanceAccumulator()` deliberately skips accumulating player opening counts into `data.global.opening` (`data.global.opening.q` is always `[1, 0, 0, 0, 0]`), whereas `scopePerformanceProjectionToTeam()` sets `data.global` to the selected team's `overall` slice. Always read from the authoritative path below:

| Target Metric                               | Authoritative Wire Path                            | Notes                                                                    |
| ------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------------ |
| Map-level opening conversion & comeback     | `data.globalOpening`                               | Never read `data.global.opening` for complete-map opening totals.        |
| Per-team opening conversion contribution    | `data.teamOpenings.entries`                        | 0–2 entries (0 for empty facts, 1 when scoped, 2 on complete maps).      |
| Player opening / combat / utility / clutch  | `data.players.entries[*][1].slices.{overall,t,ct}` | Includes `combat`, `kastRounds`, `survivalRounds`.                       |
| Team opening / utility / clutch / objective | `data.teams.entries[*][1].slices.{overall,t,ct}`   | Excludes `combat`, `kastRounds`, `survivalRounds`.                       |
| Map-level observed round count              | `data.global.roundKeys.rounds`                     | `len(rounds)` for one map; deduplicate `(mapKey, roundSeq)` across maps. |
| Team or player observed round count         | Corresponding slice's `roundKeys.rounds`           | Never sum five players' round counts to estimate team rounds.            |

### 1.4 Base Count & Observed-Round Semantics

| Field                     | Exact Semantics in `@cs2-toolkit/stats`                                                                       |
| ------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `twoKillRounds`           | Rounds where the player recorded **exactly** 2 kills (`kills === 2`).                                         |
| `threeKillRounds`         | Rounds where the player recorded **exactly** 3 kills (`kills === 3`).                                         |
| `fourKillRounds`          | Rounds where the player recorded **exactly** 4 kills (`kills === 4`).                                         |
| `fiveKillRounds`          | Rounds where the player recorded **at least** 5 kills (`kills >= 5`).                                         |
| `tradedOpeningDeaths`     | Cumulative `tradedDeaths` on player-rounds where `openingDuel === "lost"`.                                    |
| `knownPlantOpportunities` | Bomb plant events where `teamWonRound !== null` (denominator for `plantConversions`).                         |
| `kastRounds`              | Count of player-rounds where upstream frozen boolean `kast === true`.                                         |
| `survivalRounds`          | Count of player-rounds where upstream frozen boolean `survived === true`.                                     |
| `roundKeys`               | Set of observed `(mapKey, roundSeq)` touched by supplied player-round **or objective** facts—not final score. |

> Do not substitute final map score for `roundKeys` when computing ADR, KPR, KAST, or survival rates; Toolkit strictly uses observed sample rounds.

### 1.5 Structural vs. Semantic Invariants (and Legacy Decoder Permissiveness)

Passing JSON Schema validates structure only. Conversely, JSON Schema describes **compliant producers**; the legacy v1 TypeScript `thaw()` decoder intentionally checks only that quantities are finite non-negative numbers rather than rejecting fractional values on `int`-tagged slots. A payload accepted by `thaw()` is therefore not automatically guaranteed to satisfy the strict producer Schema.

Consumers and producers must also respect the semantic invariants enforced by `restore()` / `thaw()`:

- **Unique map keys in `entries`**: JSON Schema does not enforce unique first-tuple keys inside `{ "entries": [[k, v], ...] }`. Duplicate keys are invalid—do **not** silently overwrite them with `dict(entries)` in Python; check for duplicates first.
- **Distinct map teams**: `teamEntityKeys.teamA !== teamEntityKeys.teamB`, and `data.teams.entries` must contain both keys (and no others).
- **`teamOpenings.entries` cardinality**: Valid projections may have `0`, `1`, or `2` entries (0 for empty facts, 1 for single-team observed samples or `scopePerformanceProjectionToTeam()`, 2 for a normal two-team map).
- **Single team per player per map**: Every player in `data.players.entries` has `teamEntityKeys.set` of length 1 (enforced by `singleIdentitySet` in Schema), and that key must exist in `data.teams.entries`.

### 1.6 Cross-Map Aggregation Preconditions

When aggregating multiple `PerformanceProjection` v1 payloads outside TypeScript:

- **Unique `mapKey`**: Never aggregate two projections with the same `mapKey`.
- **Independent `matchKey` deduplication**: Count distinct `matchKey` values separately from `mapKey` (a BO3 has 1 `matchKey` and up to 3 `mapKey`s).
- **Matching `semanticProfile`**: Only merge projections with identical `semanticProfile`.
- **`analysisVersion` may differ**: Projections with different `analysisVersion` values may be merged; retain the sorted set of versions as provenance.
- **Canonicalized identities**: Entity keys (`playerEntityKey`, `teamEntityKey`) must already be canonicalized (never merge across maps by nickname or `teamA`/`teamB` slot).
- **Never sum `q[0]`**: `q[0]` is the schema tag; only sum `q[1:]`, `kastRounds`, `survivalRounds`, `openingWinnerTeamRoundWins`, and `openingLoserTeamComebacks`.
- **Round counts via set union**: Deduplicate `roundKeys` and `roundsWithOpening` by `(mapKey, roundSeq)`.
- **Weapon bucket merging & tier rebuild**: When merging player weapon buckets across maps, sum `kills`, `headshotKills`, and each per-player kill count in `weapon.players.entries`, and take the set union of `weapon.teamEntityKeys`. On restore, team and global weapon aggregates are rebuilt by summing `players[*].weapons`; do not double-count across tiers.
- **Scoped projections are lossy**: `scopePerformanceProjectionToTeam()` retains one team's contribution and leaves the opponent as a zero-sample team identity without adding a wire-level scope flag. Do not mix scoped projections with full-map projections in population statistics.

### 1.7 Minimal Cross-Language Decoder (Python Example)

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

> Note: `decode_q` returns flat dotted keys for clutch splits (e.g., `byOpponentCount.1.successes`), which is convenient for DataFrame/Parquet pipelines. It is not a drop-in replacement for TypeScript's `thaw()`, which reconstructs nested objects and rebuilds team/global weapon maps.

---

## 2. `MapRoundFacts` & Round Conversion Semantics

`aggregateMapStats()` consumes `MapRoundFacts` objects; `collectRoundStats()` consumes the `rounds` array (`$defs/roundFact`). Neither infers economy labels from round numbers.

### 2.1 Semantic Invariants (Beyond JSON Schema)

- `teamEntityKeys.teamA !== teamEntityKeys.teamB`.
- `roundNumber` values within a map's `rounds` array must be unique positive safe integers (`1 <= roundNumber <= 9007199254740991`).
- For every `WinLossCount` bucket, `0 <= wins <= opportunities <= 9007199254740991`.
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

### 3.1 Performance Analytics Ratios (`performance.ts`)

| Metric                                                                                                                                                                                               | Numerator                                                    | Denominator                                       |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ | ------------------------------------------------- |
| `combat.killsPerRound`, `deathsPerRound`, `assistsPerRound`, `damagePerRound`                                                                                                                        | `kills`, `deaths`, `assists`, `damage`                       | observed rounds (`roundKeys`)                     |
| `combat.headshotRate` / `weapon.headshotRate`                                                                                                                                                        | `headshots` / `headshotKills`                                | `kills`                                           |
| `kast` / `survival`                                                                                                                                                                                  | `kastRounds` / `survivalRounds`                              | observed rounds                                   |
| `opening.successRate`                                                                                                                                                                                | `firstKills`                                                 | `firstKills + firstDeaths`                        |
| `opening.attemptRate`, `firstKillsPerRound`, `firstDeathsPerRound`                                                                                                                                   | `firstKills + firstDeaths`, `firstKills`, `firstDeaths`      | observed rounds                                   |
| `opening.winRateAfterWinningOpeningDuel` / `comebackRateAfterLosingOpeningDuel`                                                                                                                      | `roundWinsAfterWinning...` / `roundWinsAfterLosing...`       | `firstKills` / `firstDeaths`                      |
| Global/map `opening.conversionRate` / `comebackRate`                                                                                                                                                 | `openingWinnerTeamRoundWins` / `openingLoserTeamComebacks`   | `roundsWithOpening`                               |
| `trade.tradeKillsPerRound`                                                                                                                                                                           | `tradeKills`                                                 | observed rounds                                   |
| `trade.tradedDeathsPerDeath`                                                                                                                                                                         | `tradedDeaths`                                               | `deaths`                                          |
| `clutch.frequency`                                                                                                                                                                                   | `clutch.attempts`                                            | observed rounds                                   |
| `clutch.winRate` / `clutch.byOpponentCount["1".."5"]`                                                                                                                                                | `clutch.wins` / `byOpponentCount[k].successes`               | `clutch.attempts` / `byOpponentCount[k].attempts` |
| `utility.enemyBlindSecondsPerFlash` / `netBlindSecondsPerFlash`                                                                                                                                      | `enemyBlindSeconds` / `enemyBlindSeconds - teamBlindSeconds` | `flashesThrown`                                   |
| `utility.heDamagePerThrow` / `fireDamagePerThrow`                                                                                                                                                    | `heDamage` / `fireDamage`                                    | `heThrows` / `fireThrows`                         |
| `utility.enemyBlindSecondsPerRound`, `teamBlindSecondsPerRound`, `flashAssistsPerRound`, `heDamagePerRound`, `fireDamagePerRound`, `smokesPerRound`, `utilityKillsPerRound`, `utilityDamagePerRound` | respective raw utility total                                 | observed rounds                                   |
| `objective.plantConversions`                                                                                                                                                                         | `plantsConverted`                                            | `knownPlantOpportunities`                         |
| `weapon.killShare`                                                                                                                                                                                   | weapon `kills`                                               | entity's total weapon `kills`                     |
| `weapon.killsPerRound`                                                                                                                                                                               | weapon `kills`                                               | entity's observed rounds                          |

### 3.2 Round & Map Analytics Ratios (`aggregate-map.ts`)

Every `WinLossCount`-backed rate—including `roundWinRate`, `pistolWinRate`, `round2.conversionRate`, `round2.breakRate`, `sideWinRates.{t,ct}`, `pistolSideWinRates.{t,ct}`, `economyVsFullWinRates.{eco,semi,force}`, `ecoSemiUpsetWinRate`, and `manAdvantageWinRates.{"5v4","4v5","5v3","3v5"}`—is `ratioSample(bucket.wins, bucket.opportunities)`.

### 3.3 Common Derived Metrics (Computable Directly from Existing v1 Facts)

Consumers do not need new Projection v1 fields or extra TypeScript APIs to compute these common CS2 community metrics:

| Metric                  | Formula from Existing v1 Facts                                                 | Notes                                                                |
| ----------------------- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------- |
| K/D Ratio               | `kills / deaths`                                                               | `null` when `deaths === 0`                                           |
| Net Kills per 24 Rounds | `(kills - deaths) / rounds * 24`                                               | Normalized to MR12 regulation length (matches HLTV's per-24 scaling) |
| Trade Kill %            | `tradeKills / kills`                                                           | `null` when `kills === 0`                                            |
| Opening Deaths Traded % | `tradedOpeningDeaths / firstDeaths`                                            | Valid when upstream emits at most 1 death per opening-lost round     |
| Multi-Kill Round %      | `(twoKillRounds + threeKillRounds + fourKillRounds + fiveKillRounds) / rounds` | Exact `2K` + `3K` + `4K` + `5K+` rounds                              |
| 3K+ Round %             | `(threeKillRounds + fourKillRounds + fiveKillRounds) / rounds`                 | `>= 3` kill rounds                                                   |
| AWP Kill Share          | `weapons["awp"].kills / sum(weapons[*].kills)`                                 | Matches `weapon.killShare` for `awp`                                 |

---

## 4. Interoperability & Metric Comparability

CS2 has no single industry-wide standard for derived statistics. `@cs2-toolkit/stats` intentionally separates deterministic aggregation from upstream event semantics (`semanticProfile`) and does **not** claim numerical equivalence with third-party platforms (HLTV, Awpy, Leetify, SCOPE.GG, FACEIT):

| Concept / Metric            | Known Cross-Ecosystem Differences                                                                                                                                                              |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **KAST**                    | Traditional KAST counts any survival (`deaths === 0`, e.g., Awpy and `dak-stable/3`), whereas HLTV Rating 2.1+ restricts Survival in KAST to **won rounds only** to discount low-impact saves. |
| **Trade**                   | Time windows and pairing rules vary (e.g., HLTV 5s, Awpy 5.25s, CS2DF/DAK 6s; single-attribution vs. multi-attribution).                                                                       |
| **ADR & Round Denominator** | Toolkit uses observed sample rounds (`roundKeys`), whereas some tools (e.g., Awpy default player summaries) divide by full map rounds.                                                         |
| **Headshot Rate**           | Toolkit reports headshot **kills** divided by total kills (`headshots / kills`), not headshot hits per bullet/shot.                                                                            |
| **Opening Duel**            | Represents the first valid enemy kill of a round—not equivalent to a tactical "entry fragger" role.                                                                                            |
| **Multi-Kill**              | `twoKillRounds`/`threeKillRounds`/`fourKillRounds` are exact counts; `fiveKillRounds` is `>= 5` kills.                                                                                         |
| **Economy Tiering**         | Frozen `eco`/`semi`/`force`/`full`/`pistol` labels are owned by the upstream producer and do not universally match raw team equipment value thresholds across tools.                           |
| **Composite Ratings**       | HLTV Rating 2.1/3.0, Rival Rating (RR), Leetify Rating, and FACEIT Elo are distinct calibrated models and are not interchangeable.                                                             |

Reference methodology pages for verifying external definitions over time: [HLTV Stats](https://www.hltv.org/stats), [Awpy Documentation](https://awpy.readthedocs.io/en/latest/), [Leetify](https://leetify.com/), [SCOPE.GG](https://scope.gg/), and [FACEIT Data API](https://docs.faceit.com/).

---

## 5. Scope, Ownership & Non-Goals

To keep `@cs2-toolkit/stats` minimal and stable across the CS2 ecosystem:

1. **Sufficient accumulator, not lossless demo**: `PerformanceProjection` v1 stores additive totals for defined statistics; it intentionally omits per-round event timelines, spatial coordinates, and round-level joint distributions.
2. **Structure ≠ upstream data quality**: Passing JSON Schema guarantees wire shape, not that upstream event extraction was bug-free or that all rounds/players were observed.
3. **Upstream semantic ownership**: Definitions of frozen input facts (KAST, trade windows, clutch detection, economy tiering) belong to the producer identified by `semanticProfile`, not Toolkit.
4. **No product policy**: Toolkit does not decide historical demo sampling trustworthiness, Steam identity merging, roster eligibility, or tournament inclusion rules.
5. **Research features stay upstream**: Model-specific features (such as rating weights, spatial control, or round-level covariance for PRISM/RR research) should be derived from upstream event/round facts rather than expanding `PerformanceProjection` v1.
