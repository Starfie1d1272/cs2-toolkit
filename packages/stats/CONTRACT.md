# `@cs2-toolkit/stats` Language-Neutral Wire & Metrics Contract

This document is the authoritative cross-language specification for consuming persisted `@cs2-toolkit/stats` payloads (such as Python, Rust, SQL/DuckDB pipelines, or AI agents) without reading the TypeScript implementation.

Machine-readable JSON Schemas (Draft 2020-12):

- [`schemas/performance-projection-v1.schema.json`](./schemas/performance-projection-v1.schema.json)
- [`schemas/map-round-facts.schema.json`](./schemas/map-round-facts.schema.json)

Both schemas and every positional index below are enforced by `test/contract.test.ts`.

---

## 1. `PerformanceProjection` v1 Wire Format

A persisted `PerformanceProjection` is a single-map, JSON-safe sufficient accumulator with `version: 1`.

### 1.1 Envelope Containers

Inside `projection.data`, JavaScript `Map` and `Set` structures are serialized as single-key wrapper objects:

| Wrapper Object                        | Meaning                                                                                                                                     |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `{ "entries": [[key, value], ...] }`  | Keyed map (`players`, `teams`, `teamOpenings`, `weapons`, `weapon.players`). Keys are unique non-empty strings.                             |
| `{ "set": ["id1", ...] }`             | Unique string set (`teamEntityKeys`).                                                                                                       |
| `{ "rounds": [1, 2, ...] }`           | Unique positive integer local round sequence numbers (`roundKeys`, `roundsWithOpening`). Sample round count is `len(rounds)`.               |
| `{ "q": [schemaIndex, v0, v1, ...] }` | Compact positional quantity block. `q[0]` identifies which schema applies; `q[1:]` holds the non-negative finite quantities in fixed order. |

### 1.2 Positional `QUANTITY_SCHEMAS` (Persisted v1 Format)

The order below is frozen for `version: 1`. Reordering or inserting fields requires bumping `PERFORMANCE_PROJECTION_VERSION`.

| `q[0]` | Block Name  | Length of `q` | Positional Fields (`q[1]` .. `q[n]`)                                                                                                                                                               | Types / Units                                     |
| ------ | ----------- | ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- |
| `0`    | `combat`    | 10            | `kills`, `deaths`, `assists`, `damage`, `headshots`, `twoKillRounds`, `threeKillRounds`, `fourKillRounds`, `fiveKillRounds`                                                                        | `damage`: float ≥ 0; all others: int ≥ 0          |
| `1`    | `opening`   | 5             | `firstKills`, `firstDeaths`, `roundWinsAfterWinningOpeningDuel`, `roundWinsAfterLosingOpeningDuel`                                                                                                 | all int ≥ 0                                       |
| `2`    | `trade`     | 5             | `tradeKills`, `tradedDeaths`, `tradedOpeningDeaths`, `deaths`                                                                                                                                      | all int ≥ 0                                       |
| `3`    | `utility`   | 13            | `flashesThrown`, `enemyBlindSeconds`, `teamBlindSeconds`, `enemyBlindVictims`, `flashAssists`, `heThrows`, `heDamage`, `fireThrows`, `fireDamage`, `smokesThrown`, `utilityKills`, `utilityDamage` | `*Seconds`, `*Damage`: float ≥ 0; counts: int ≥ 0 |
| `4`    | `objective` | 5             | `plants`, `defuses`, `plantsConverted`, `knownPlantOpportunities`                                                                                                                                  | all int ≥ 0                                       |
| `5`    | `clutch`    | 13            | `attempts`, `wins`, `1v1.wins`, `1v1.attempts`, `1v2.wins`, `1v2.attempts`, `1v3.wins`, `1v3.attempts`, `1v4.wins`, `1v4.attempts`, `1v5.wins`, `1v5.attempts`                                     | all int ≥ 0                                       |

### 1.3 Slices & Invariants

- Every player in `data.players.entries` has `slices.overall`, `slices.t`, and `slices.ct`. Each player slice contains `roundKeys`, `combat`, `kastRounds`, `survivalRounds`, `opening`, `trade`, `clutch`, `utility`, and `objective`.
- Every team in `data.teams.entries` has `slices.overall`, `slices.t`, and `slices.ct`, containing the same blocks except `combat`, `kastRounds`, and `survivalRounds`.
- Additive merge across maps: sum every numeric quantity in `q[1:]`, `kastRounds`, `survivalRounds`, `openingWinnerTeamRoundWins`, and `openingLoserTeamComebacks`; count distinct `(mapKey, roundSeq)` pairs for `roundKeys` and `roundsWithOpening`. Only merge projections that share the same `semanticProfile`.
- `scopePerformanceProjectionToTeam` produces a lossy single-team projection (the opponent remains as a zero-sample team identity).

### 1.4 Minimal Cross-Language Decoder (Python Example)

```python
import json

schema = json.load(open("schemas/stats-performance-projection-v1.schema.json"))
Q_SCHEMAS = {int(k): v["fields"] for k, v in schema["x-quantitySchemas"].items()}

def decode_q(block: dict) -> dict[str, float | int]:
    q = block["q"]
    fields = Q_SCHEMAS[q[0]]
    assert len(q) - 1 == len(fields)
    return dict(zip(fields, q[1:]))
```

---

## 2. `MapRoundFacts` & Round Conversion Semantics

`collectRoundStats()` and `aggregateMapStats()` consume frozen `RoundFact` rows and never infer economy labels from round numbers.

### 2.1 Side Inference

Each `RoundFact` carries `winnerTeamKey` (`"teamA" | "teamB"`) and `winnerSide` (`"t" | "ct"`). The winning team is credited with playing `winnerSide`; the losing team is credited with playing the opposite side.

### 2.2 Pistol & Round-2 Conversion / Break

- A round is counted as a pistol round **only when both teams have economy `"pistol"`** (`teamAEconomy === "pistol" && teamBEconomy === "pistol"`).
- After sorting rounds by `roundNumber` ascending, if a pistol round at `roundNumber = r` is immediately followed by a row with `roundNumber = r + 1`:
  - The pistol winner receives 1 `round2.conversion` opportunity (win if they also win `r + 1`).
  - The pistol loser receives 1 `round2.break` opportunity (win if they win `r + 1`).

### 2.3 Economy vs. Full Buy & Upset

- `economyVsFull` (`eco`, `semi`, `force`) is recorded **only when one team is `"full"` and the opponent is `"eco" | "semi" | "force"`**. The lower-economy team receives 1 opportunity under its economy bucket (win if it wins the round).
- `ecoSemiUpset` is the exact sum of `economyVsFull.eco` and `economyVsFull.semi` (`opportunities` and `wins` summed independently before dividing).

### 2.4 Man-Advantage Symmetry Invariant

When `MapRoundFacts.manAdvantage` is supplied for `teamA` and `teamB` across `"5v4" | "4v5" | "5v3" | "3v5"`:

- `wins <= opportunities` for every bucket.
- Across `teamA + teamB`, total `"5v4"` opportunities must equal total `"4v5"` opportunities, and total `"5v4"` wins plus `"4v5"` wins must equal those opportunities. The same holds for `"5v3"` and `"3v5"`.

---

## 3. Units, Ratios, and Denominators

- **`RatioSample`**: `{ numerator, denominator, value }`. `value` is a raw ratio (`0.5`, not `50`), or `null` when `denominator === 0`. Always aggregate by summing `numerator` and `denominator` across maps before dividing—never average map-level rates.
- **`netBlindSeconds`**: `enemyBlindSeconds - teamBlindSeconds` (may be negative). `netBlindSecondsPerFlash` retains negative numerators.
- **Opening denominators**:
  - Player/team `winRateAfterWinningOpeningDuel` divides by `firstKills`; `comebackRateAfterLosingOpeningDuel` divides by `firstDeaths`.
  - Global/map `opening.conversionRate` and `opening.comebackRate` divide by `roundsWithOpening` (each round with a validated opening duel counted once).
- **Plant conversion**: divides `plantsConverted` by `knownPlantOpportunities` (plants where `teamWonRound !== null`).
