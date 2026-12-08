# @cs2-toolkit/game-data

[![npm version](https://img.shields.io/npm/v/@cs2-toolkit/game-data)](https://www.npmjs.com/package/@cs2-toolkit/game-data)
[![license](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT)
[![node](https://img.shields.io/badge/node-%3E%3D24.0.0-brightgreen.svg)](https://nodejs.org/)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@cs2-toolkit/game-data)

Versioned, zero-dependency Counter-Strike 2 game data snapshots—map calibrations, weapon and item metadata, and competitive economy constants—with build-aware resolution for Node.js and modern browsers.

## Installation

```bash
npm install @cs2-toolkit/game-data
```

```bash
pnpm add @cs2-toolkit/game-data
```

Requires Node.js `>=24.0.0` or a modern ES module browser environment.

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

## Entry Points & API

`@cs2-toolkit/game-data` exposes a single universal ESM entry point (`.`):

- **Snapshot resolution**: `resolveSnapshot`, `getLatestSnapshot`, `getSnapshotIndex`, `SnapshotConflictError`, `SnapshotNotFoundError`.
- **Maps & pure geometry**: `resolveMapId`, `getMap`, `getMapPools`, `worldToNormalized`, `normalizedToReferencePixel`, `classifyMapLayer`, `isMapRadarCompatible`.
- **Items & aliases**: `resolveItemId`, `getItem`, `getItemDisplayName` (Valve native IDs, numeric `itemDefinitionId`, GSI/Demo/short aliases, canonical English display names, Competitive `buyable`, `price`, `killAward`, `carryLimit`, `buyTeams`, and mutual exclusion rules).
- **Competitive economy**: `getCompetitiveRules`, `getLossBonus`.

All snapshots are inlined and deeply frozen at module initialization with zero filesystem (`node:fs`) or network access at runtime.

## Usage & Behavior

### Snapshot Coverage

| Metric                   | Value                                |
| ------------------------ | ------------------------------------ |
| Latest bundled CS2 build | `26879581`                           |
| Patch version            | `1.42.0.1` (Client `2000950`)        |
| Snapshot revision        | `2026-11-23-build-26879581`          |
| Maps                     | 19 maps (including 4 dual-layer)     |
| Items                    | 73 concrete weapons, grenades & gear |

### 4-State Version Resolution

`resolveSnapshot(context)` separates **realtime** and **historical** lookup semantics so callers never silently mix rules from the wrong CS2 build:

- **Historical mode** (`mode: 'historical'`): Matches an explicit `revision` or `gameBuild` against bundled snapshots. Returns `'exact'` (`matchedBy: 'revision' | 'gameBuild'`) when found, `'known-build-missing'` for recognized builds without a bundled snapshot, or `'unknown'` when unrecognized. Passing both `revision` and `gameBuild` when they disagree throws `SnapshotConflictError`.
- **Realtime mode** (`mode: 'realtime'`): Attempts exact matching first; only falls back to the latest bundled snapshot (`'realtime-fallback'`) when `allowRealtimeFallback: true` is explicitly passed (defaults to `false`).

### Item Display Names (`getItemDisplayName`)

```ts
import { getItemDisplayName, getLatestSnapshot } from '@cs2-toolkit/game-data';

const snapshot = getLatestSnapshot();
getItemDisplayName(snapshot, 'm4a1_silencer'); // 'M4A1-S'
getItemDisplayName(snapshot, 'deagle', 'auto', 'zh-CN'); // '沙漠之鹰'
getItemDisplayName(snapshot, 'molotov', 'auto', 'zh-CN'); // '燃烧瓶'
getItemDisplayName(snapshot, 'incgrenade', 'auto', 'zh-CN'); // '燃烧弹'
getItemDisplayName(snapshot, 'weapon_knife_css', 'valve', 'zh-CN'); // '海豹短刀'
getItemDisplayName(snapshot, 'deserteagle', 'demo'); // 'Desert Eagle'
getItemDisplayName(snapshot, 7, 'itemDefinitionId'); // 'AK-47'
getItemDisplayName(snapshot, 'unknown_weapon'); // null
```

- **Parameters**: `(snapshot: GameDataSnapshot, id: string | number, source?: ItemAliasSource, locale?: ItemDisplayLocale)` (`source` defaults to `'auto'`, `locale` defaults to `'en'`, supports `'en' | 'zh-CN'`).
- **Return contract**: Returns the canonical display name (`string`) for the requested locale, or `null` if `id` does not resolve to an item in `snapshot` or has no maintained display name (product-specific abbreviations, grouping, and unknown fallbacks stay in the host).
- **Version semantics**: `snapshot` governs whether an item exists and how aliases/IDs resolve; the `'en'` (verified against Valve `items_game.txt` and `csgo_english.txt` for Build `26879581`) and `'zh-CN'` (official Valve `csgo_schinese` tokens, with descriptive fallbacks for `item_nvg` and `weapon_knife_twinblade`) catalogs are maintained at the SDK level rather than covered by historical snapshot `contentSha256`.

### Map Geometry & Radar Compatibility Hashes

- Pure math helpers (`worldToNormalized`, `normalizedToReferencePixel`, `classifyMapLayer`) accept minimal calibration fields as well as full `map.calibration`. `worldToNormalized` returns unclamped `0–1` coordinates so hosts can apply their own bounds policies.
- `MapDefinition` exposes three radar compatibility hashes:
  - `radarAssets.<layer>.vtexSha256` (**source texture identity**): SHA-256 of the compiled Valve `.vtex_c` source texture, invariant across PNG re-encoding.
  - `radarAssets.<layer>.pngSha256` (**encoded PNG byte identity**): SHA-256 of the encoded PNG bytes, sensitive to encoder settings.
  - `compatibilitySha256` / `isMapRadarCompatible(mapA, mapB)`: Hashes `calibrationSha256` together with `radarAssets` metadata (dimensions, `pngSha256`, and `vtexSha256`), requiring all required layers (`default`, plus `lower` when `splitZ !== null`).

## Scope & Compatibility

- **Dependencies**: Zero runtime dependencies (`sideEffects: false`, ESM-only).
- **Objective facts only**: Contains verified Valve map calibrations, weapon/item metadata, canonical English item names, and official Competitive Bomb Defusal constants. Product-specific strategy thresholds, localized/product-specific UI labels, and buy heuristics are intentionally excluded.
- **No Valve image assets**: Contains pure structured data only; compiled radar textures, PNGs, and SVG icons are not bundled.
- **Historical fidelity**: Historical demos are never silently re-evaluated against newer patch rules—missing builds are reported explicitly instead of fabricating or back-porting rules.

## License

Dual-licensed under [MIT](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT) OR [Apache-2.0](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-APACHE).
