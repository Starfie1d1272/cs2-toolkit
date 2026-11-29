# @cs2-toolkit/game-data

Zero-dependency, browser & Node.js universal CS2 game data snapshots with three-axis versioning (`packageVersion`, `schemaVersion`, immutable data `revision`).

## Features

- **Inlined immutable snapshots**: No filesystem (`node:fs`) or network access at runtime.
- **4-state version resolver** (`resolveSnapshot`): `exact`, `known-build-missing`, `realtime-fallback`, `unknown`, with explicit `revision`/`gameBuild` conflict detection.
- **Maps & calibrations**: Unclamped `0–1` normalized coordinate projection (`worldToNormalized`), reference pixel conversion (`normalizedToReferencePixel`), floor classification (`classifyMapLayer`), and radar compatibility hashing (`compatibilitySha256`).
- **Items**: Valve native IDs, `itemDefinitionId`, GSI/Demo/short aliases, Competitive `buyable`, `price`, `killAward`, `carryLimit`, and mutual exclusion rules.
- **Competitive economy constants**: Objective Bomb Defusal constants and pure `getLossBonus` table lookup.
