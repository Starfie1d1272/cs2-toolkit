# @cs2-toolkit/game-data

Zero-dependency, browser & Node.js universal CS2 game data snapshots with three-axis versioning (`packageVersion`, `schemaVersion`, immutable data `revision`).

## Features

- **Inlined immutable snapshots**: No filesystem (`node:fs`) or network access at runtime.
- **4-state version resolver** (`resolveSnapshot`): `exact`, `known-build-missing`, `realtime-fallback`, `unknown`, with explicit `revision`/`gameBuild` conflict detection.
- **Maps & calibrations**: Unclamped `0–1` normalized coordinate projection (`worldToNormalized`), reference pixel conversion (`normalizedToReferencePixel`), floor classification (`classifyMapLayer`), and radar compatibility hashing (`compatibilitySha256`).
- **Items**: Valve native IDs, `itemDefinitionId`, GSI/Demo/short aliases, Competitive `buyable`, `price`, `killAward`, `carryLimit`, and mutual exclusion rules.
- **Competitive economy constants**: Objective Bomb Defusal constants and pure `getLossBonus` table lookup.

## Usage

```ts
import {
  classifyMapLayer,
  getItem,
  getLossBonus,
  getMap,
  normalizedToReferencePixel,
  resolveSnapshot,
  worldToNormalized,
} from '@cs2-toolkit/game-data';

const res = resolveSnapshot({ mode: 'historical', gameBuild: '26879581' });
if (res.status === 'exact') {
  const nuke = getMap(res.snapshot, 'nuke')!;

  // Pass either full `nuke.calibration` or minimal calibration fields
  const norm = worldToNormalized({ x: 131, y: -697 }, nuke.calibration);
  const px = normalizedToReferencePixel(norm, { referenceSize: 1024 });
  const layer = classifyMapLayer(-500, { splitZ: nuke.calibration.splitZ });

  const ak = getItem(res.snapshot, 'ak47', 'short');
  const lossBonus = getLossBonus(res.snapshot, 2);
  void { px, layer, ak, lossBonus };
}
```

Pure map math helpers accept minimal calibration objects so callers do not need to construct a full `MapDefinition`:

```ts
const norm = worldToNormalized(
  { x: -670, y: -847 },
  { posX: -3230, posY: 1713, scale: 5, referenceSize: 1024 },
);
const px = normalizedToReferencePixel(norm, { referenceSize: 1024 });
const layer = classifyMapLayer(-500, { splitZ: -495 });
```

## Radar Hash Semantics

`MapDefinition` exposes two distinct radar asset hashes plus a combined compatibility hash:

- `radarAssets.<layer>.vtexSha256` (**source texture identity**): SHA-256 of the compiled Valve `.vtex_c` source texture. Use this when you need to confirm two radar assets originate from the same Valve texture regardless of PNG re-encoding.
- `radarAssets.<layer>.pngSha256` (**encoded PNG byte identity**): SHA-256 of the encoded PNG file bytes. This changes if the PNG is re-encoded or recompressed with different encoder settings.
- `compatibilitySha256` / `isMapRadarCompatible(mapA, mapB)`: Hashes `calibrationSha256` together with `radarAssets` metadata (dimensions, `pngSha256`, and `vtexSha256`), and requires all required radar layers (`default`, plus `lower` when `splitZ !== null`) to be present.
