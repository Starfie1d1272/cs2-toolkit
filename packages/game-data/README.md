# @cs2-toolkit/game-data

[![npm version](https://img.shields.io/npm/v/@cs2-toolkit/game-data)](https://www.npmjs.com/package/@cs2-toolkit/game-data)
[![license](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@cs2-toolkit/game-data)

Versioned, zero-dependency Counter-Strike 2 game data snapshots (map calibrations, weapon/item metadata, and competitive economy constants) with build-aware resolution for Node.js and modern browsers.

## Installation

```bash
npm install @cs2-toolkit/game-data
```

```bash
pnpm add @cs2-toolkit/game-data
```

## Features

- **Inlined immutable snapshots**: Deeply frozen at module initialization; zero filesystem (`node:fs`) or network access at runtime.
- **4-state version resolver** (`resolveSnapshot`): `exact`, `known-build-missing`, `realtime-fallback`, and `unknown`, with explicit `revision`/`gameBuild` conflict detection.
- **Map calibrations & pure math**: Unclamped `0–1` normalized projection (`worldToNormalized`), reference pixel conversion (`normalizedToReferencePixel`), floor classification (`classifyMapLayer`), and radar compatibility checks (`isMapRadarCompatible`). Pure math helpers accept minimal calibration fields as well as full `map.calibration`.
- **Items & aliases**: Valve native IDs, numeric `itemDefinitionId`, GSI/Demo/short aliases, Competitive `buyable`, `price`, `killAward`, `carryLimit`, `buyTeams`, and mutual exclusion rules.
- **Competitive economy constants**: Objective Bomb Defusal constants and pure `getLossBonus` table lookup.

## Quick Start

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

const resolved = resolveSnapshot({ mode: 'historical', gameBuild: '26879581' });
if (resolved.status === 'exact') {
  const nuke = getMap(resolved.snapshot, 'nuke')!;

  // Pass either full `nuke.calibration` or minimal calibration fields
  const norm = worldToNormalized({ x: 131, y: -697 }, nuke.calibration);
  const px = normalizedToReferencePixel(norm, { referenceSize: 1024 });
  const layer = classifyMapLayer(-500, { splitZ: nuke.calibration.splitZ });

  const ak = getItem(resolved.snapshot, 'ak47', 'short');
  const lossBonus = getLossBonus(resolved.snapshot, 2);

  console.log({ norm, px, layer, akPrice: ak?.price, lossBonus });
}
```

## Snapshot Coverage

| Metric            | Value                                |
| ----------------- | ------------------------------------ |
| Latest CS2 Build  | `26879581`                           |
| Patch Version     | `1.42.0.1` (Client `2000950`)        |
| Snapshot Revision | `2026-11-23-build-26879581`          |
| Maps              | 19 maps (including 4 dual-layer)     |
| Items             | 73 concrete weapons, grenades & gear |
| Dependencies      | 0 runtime dependencies               |
| Runtime Support   | Node.js `>=24.0.0` & modern browsers |

## Version Resolution

`resolveSnapshot(context)` separates **realtime** and **historical** lookup semantics so callers never silently mix rules from the wrong CS2 build:

- **Historical mode** (`mode: 'historical'`): Matches an explicit `revision` or `gameBuild` against bundled snapshots. Returns `'exact'` (`matchedBy: 'revision' | 'gameBuild'`) when found, `'known-build-missing'` for recognized builds without a bundled snapshot, or `'unknown'` when unrecognized. Passing both `revision` and `gameBuild` when they disagree throws `SnapshotConflictError`.
- **Realtime mode** (`mode: 'realtime'`): Attempts exact matching first; only falls back to the latest snapshot (`'realtime-fallback'`) when `allowRealtimeFallback: true` is explicitly passed (defaults to `false`).

## Radar Compatibility

`MapDefinition` exposes two distinct radar asset hashes plus a combined compatibility hash:

- `radarAssets.<layer>.vtexSha256` (**source texture identity**): SHA-256 of the compiled Valve `.vtex_c` source texture. Use this when you need to confirm two radar assets originate from the same Valve texture regardless of PNG re-encoding.
- `radarAssets.<layer>.pngSha256` (**encoded PNG byte identity**): SHA-256 of the encoded PNG file bytes. This changes if the PNG is re-encoded or recompressed with different encoder settings.
- `compatibilitySha256` / `isMapRadarCompatible(mapA, mapB)`: Hashes `calibrationSha256` together with `radarAssets` metadata (dimensions, `pngSha256`, and `vtexSha256`), and requires all required radar layers (`default`, plus `lower` when `splitZ !== null`) to be present.

## Data Sources & Scope

- **Objective facts only**: Contains verified Valve map calibrations, weapon/item metadata, and official Competitive Bomb Defusal constants. Product-specific strategy thresholds, UI labels, and buy heuristics are intentionally excluded.
- **No Valve image assets**: Contains pure structured data only; compiled radar textures, PNGs, and `vsvg_c` icons are not bundled.
- **Historical fidelity**: Historical demos are never silently re-evaluated against newer patch rules—if a build is not bundled, `resolveSnapshot` reports the missing state explicitly instead of fabricating or back-porting rules.

## License

Dual-licensed under [MIT](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT) OR [Apache-2.0](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-APACHE).
