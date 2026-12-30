# @cs2-toolkit/game-data

[![npm version](https://img.shields.io/npm/v/@cs2-toolkit/game-data)](https://www.npmjs.com/package/@cs2-toolkit/game-data)
[![license](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT)
[![node](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org/)
[![dependencies](https://img.shields.io/badge/dependencies-0-brightgreen.svg)](https://www.npmjs.com/package/@cs2-toolkit/game-data)

Versioned, zero-dependency Counter-Strike 2 game data snapshots—map calibrations, weapon and item metadata, and competitive economy constants—with build-aware resolution for Node.js and modern browsers.

## Installation

```bash
npm install @cs2-toolkit/game-data
```

```bash
pnpm add @cs2-toolkit/game-data
```

Requires Node.js `>=22.0.0` or a modern ES module browser environment.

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
- **Maps & pure geometry**: `resolveMapId`, `getMap`, `getMapDisplayName`, `getMapPools`, `worldToNormalized`, `normalizedToReferencePixel`, `classifyMapLayer`, `isMapRadarCompatible`.
- **Items & aliases**: `resolveItemId`, `getItem`, `getItemDisplayName` (Valve native IDs, numeric `itemDefinitionId`, GSI/Demo/short aliases, official localized display names for `'en' | 'zh-CN'`, Competitive `buyable`, `price`, `killAward`, `carryLimit`, `buyTeams`, and mutual exclusion rules). SDK-level Demo aliases include the exact observed 5E spellings `5e_smlz_ak47`, `5e_smlz_awp`, `5e_smlz_deagle`, and `5e_smlz_p90`; other 5E names are not inferred.
- **Competitive economy**: `getCompetitiveRules`, `getLossBonus`.

All snapshots are inlined and deeply frozen at module initialization with zero filesystem (`node:fs`) or network access at runtime.

## Usage & Behavior

### Snapshot Coverage

| Metric                    | Value                                |
| ------------------------- | ------------------------------------ |
| Latest verified CS2 build | `27459479`                           |
| Snapshot extraction build | `26879581`                           |
| Snapshot revision         | `2026-11-23-build-26879581`          |
| Maps                      | 19 maps (including 4 dual-layer)     |
| Items                     | 73 concrete weapons, grenades & gear |

The December Steam builds `27045800`, `27215354`, `27425232`, and `27459479` resolve to the original frozen snapshot. See the [compatibility evidence](../../docs/evidence/build-27459479/REPORT.md). The snapshot manifest retains its original extraction metadata.

### 4-State Version Resolution

`resolveSnapshot(context)` separates **realtime** and **historical** lookup semantics so callers never silently mix rules from the wrong CS2 build:

- **Historical mode** (`mode: 'historical'`): Matches an explicit `revision` or `gameBuild` against bundled snapshots. Returns `'exact'` (`matchedBy: 'revision' | 'gameBuild'`) when found, `'known-build-missing'` for recognized builds without a bundled snapshot, or `'unknown'` when unrecognized. Passing both `revision` and `gameBuild` when they disagree throws `SnapshotConflictError`.
- **Realtime mode** (`mode: 'realtime'`): Attempts exact matching first; only falls back to the latest bundled snapshot (`'realtime-fallback'`) when `allowRealtimeFallback: true` is explicitly passed (defaults to `false`).

### Item & Map Display Names (`getItemDisplayName`, `getMapDisplayName`)

```ts
import { getItemDisplayName, getLatestSnapshot, getMapDisplayName } from '@cs2-toolkit/game-data';

const snapshot = getLatestSnapshot();
getItemDisplayName(snapshot, 'm4a1_silencer'); // 'M4A1-S'
getItemDisplayName(snapshot, 'deagle', 'auto', 'zh-CN'); // '沙漠之鹰'
getItemDisplayName(snapshot, 'weapon_knife_css', 'valve', 'zh-CN'); // '海豹短刀'
getItemDisplayName(snapshot, 'unknown_weapon', 'auto', 'zh-CN'); // null

getMapDisplayName(snapshot, 'd2'); // 'Dust II'
getMapDisplayName(snapshot, 'd2', 'zh-CN'); // '炙热沙城 II'
getMapDisplayName(snapshot, 'de_ancient_night', 'zh-CN'); // '远古雨迹'
getMapDisplayName(snapshot, 'unknown_map', 'zh-CN'); // null
```

- **Shared `DisplayLocale`**: Both helpers accept `locale?: DisplayLocale` (`'en' | 'zh-CN'`, defaulting to `'en'`).
- **Return contract**: Returns the official display name (`string`) for the requested locale, or `null` if the ID does not resolve in `snapshot`, has no maintained name, or `locale` is unsupported. Product-specific abbreviations, grouping, and unknown fallbacks stay in the host.
- **Version semantics**: `snapshot` governs item/map existence, aliases, and English `map.name`; the item `'en'`/`'zh-CN'` and map `'zh-CN'` catalogs (sourced from Valve `csgo_english` / `csgo_schinese` localization tokens, with descriptive fallbacks for `item_nvg` and `weapon_knife_twinblade`) are maintained at the SDK level rather than covered by historical snapshot `contentSha256`.

### Map Geometry & Radar Compatibility Hashes

- Pure math helpers (`worldToNormalized`, `normalizedToReferencePixel`, `classifyMapLayer`) accept minimal calibration fields as well as full `map.calibration`. `worldToNormalized` returns unclamped `0–1` coordinates so hosts can apply their own bounds policies.
- `MapDefinition` exposes three radar compatibility hashes:
  - `radarAssets.<layer>.vtexSha256` (**source texture identity**): SHA-256 of the compiled Valve `.vtex_c` source texture, invariant across PNG re-encoding.
  - `radarAssets.<layer>.pngSha256` (**encoded PNG byte identity**): SHA-256 of the encoded PNG bytes, sensitive to encoder settings.
  - `compatibilitySha256` / `isMapRadarCompatible(mapA, mapB)`: Hashes `calibrationSha256` together with `radarAssets` metadata (dimensions, `pngSha256`, and `vtexSha256`), requiring all required layers (`default`, plus `lower` when `splitZ !== null`).

## Language-Independent JSON Access

The underlying snapshots are pure JSON validated against JSON Schemas (`schemas/*.schema.json`), so Python, Rust, Go, or other non-JavaScript projects can consume the same source of truth without installing npm packages:

- **Discover the latest snapshot (`main`)**:
  - `https://raw.githubusercontent.com/Starfie1d1272/cs2-toolkit/main/data/index.json`
- **Pin reproducible snapshot files** (use a release tag such as `game-data-v0.2.1` or an immutable commit SHA instead of `main`):
  - `https://raw.githubusercontent.com/Starfie1d1272/cs2-toolkit/<tag-or-sha>/data/snapshots/<revision>/manifest.json`
  - `https://raw.githubusercontent.com/Starfie1d1272/cs2-toolkit/<tag-or-sha>/data/snapshots/<revision>/maps.json`
  - `https://raw.githubusercontent.com/Starfie1d1272/cs2-toolkit/<tag-or-sha>/data/snapshots/<revision>/items.json`
  - `https://raw.githubusercontent.com/Starfie1d1272/cs2-toolkit/<tag-or-sha>/data/snapshots/<revision>/competitive.json`
- **Concrete pinned example**: [`maps.json` for Build `26879581` (`game-data-v0.2.1`)](https://raw.githubusercontent.com/Starfie1d1272/cs2-toolkit/game-data-v0.2.1/data/snapshots/2026-11-23-build-26879581/maps.json)
- **CDN mirror**: Replace the GitHub Raw prefix with `https://cdn.jsdelivr.net/gh/Starfie1d1272/cs2-toolkit@<tag-or-sha>/...` for cached static delivery.

> **Version boundary note**: `maps.json`, `items.json`, and `competitive.json` are covered by each snapshot's immutable `contentSha256`. Localized display-name catalogs (`en` / `zh-CN`) exposed by `getItemDisplayName` and `getMapDisplayName` are maintained at the TypeScript SDK level and are not embedded in the raw snapshot JSON files.

## Scope & Compatibility

- **Dependencies**: Zero runtime dependencies (`sideEffects: false`, ESM-only).
- **Objective facts only**: Contains verified Valve map calibrations, weapon/item metadata, official Valve localized display names (`en` / `zh-CN`), and official Competitive Bomb Defusal constants. Product-specific strategy thresholds, custom abbreviations/translations, display policies, and buy heuristics are intentionally excluded.
- **No Valve image assets**: Contains pure structured data only; compiled radar textures, PNGs, and SVG icons are not bundled.
- **Historical fidelity**: Historical demos are never silently re-evaluated against newer patch rules—missing builds are reported explicitly instead of fabricating or back-porting rules.

## License

Dual-licensed under [MIT](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT) OR [Apache-2.0](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-APACHE).
