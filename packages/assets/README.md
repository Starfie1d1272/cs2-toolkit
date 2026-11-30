# @cs2-toolkit/assets

[![npm version](https://img.shields.io/npm/v/@cs2-toolkit/assets)](https://www.npmjs.com/package/@cs2-toolkit/assets)
[![code license](https://img.shields.io/badge/code%20license-MIT%20OR%20Apache--2.0-blue.svg)](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT)
[![node](https://img.shields.io/badge/node-%3E%3D24.0.0-brightgreen.svg)](https://nodejs.org/)
[![dependencies](<https://img.shields.io/badge/dependencies-1%20(game--data)-blue.svg>)](https://www.npmjs.com/package/@cs2-toolkit/assets)

Competitive Counter-Strike 2 radar maps and equipment SVG icons with build provenance, semantic compatibility checks, shared image loading, and the `cs2-assets` sync/extract CLI.

> **Asset License Boundary**: Only the TypeScript/JavaScript code in this package is dual-licensed under `MIT OR Apache-2.0`. Bundled Valve-extracted PNGs and SVGs in `files/` are excluded (`coveredByToolkitCodeLicense: false`); all rights belong to Valve Corporation and applicable licensors. See [ASSETS-NOTICE.md](./ASSETS-NOTICE.md).

## Installation

```bash
npm install @cs2-toolkit/assets @cs2-toolkit/game-data
```

```bash
pnpm add @cs2-toolkit/assets @cs2-toolkit/game-data
```

- **Runtime**: Modern browsers (for image decoding and `fetch`) and Node.js `>=24.0.0`.
- **CLI (`cs2-assets`)**: Requires Node.js `>=24.0.0`.

## Quick Start

For web deployments, sync the trimmed `radar` profile into your static public directory and load the deployed `manifest.json` with `loadAssetProvider()` (recommended default):

```bash
npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
```

```ts
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  checkMapAssetCompatibility,
  loadAssetProvider,
  preloadMapAssets,
} from '@cs2-toolkit/assets';

const provider = await loadAssetProvider({ baseUrl: '/assets/cs2' });
const nuke = getMap(getLatestSnapshot(), 'de_nuke')!;

const compat = checkMapAssetCompatibility(nuke, provider);
if (compat.compatible) {
  await preloadMapAssets(provider, nuke);
}
```

## Entry Points & API

- `@cs2-toolkit/assets` — Main runtime entry point:
  - `loadAssetProvider(options)` — Fetches and validates `<baseUrl>/manifest.json` with in-flight Promise deduplication by normalized `baseUrl` (failed fetches or invalid manifests are evicted immediately so subsequent retries succeed).
  - `createAssetProvider(options?)` — Synchronous provider backed by the bundled `COMPETITIVE_ASSETS_MANIFEST` or a custom in-memory `AssetsManifest`, with optional `mapOverrides` / `iconOverrides`.
  - `checkMapAssetCompatibility(mapDef, provider)` — Verifies semantic compatibility (`calibrationSha256`, required floor `vtexSha256`, dimensions, and `geometricTransform: 'none'`) and returns `verifiedAssets` for `@cs2-toolkit/radar`.
  - `preloadMapAssets(provider, mapDef, options?)` — Preloads required floor radar PNGs and core radar icons (`RADAR_CORE_ICON_IDS`).
  - Re-exports `BUILD_ID`, `COMPETITIVE_ASSETS_MANIFEST`, `COMPETITIVE_MAP_IDS`, and `COMPETITIVE_ICON_IDS`.
- `@cs2-toolkit/assets/manifest` — Lightweight metadata-only export (`BUILD_ID`, `COMPETITIVE_MAP_IDS`, `COMPETITIVE_ICON_IDS`, `COMPETITIVE_ASSETS_MANIFEST`) for build scripts and tooling.
- `@cs2-toolkit/assets/files/*` — Direct access to packaged static files (`manifest.json`, `maps/*`, `icons/*`, `ASSETS-NOTICE.md`).
- `cs2-assets` CLI (`bin`) — Static deployment sync and local VPK extraction tool.

## Usage & Behavior

### Deployed Trimmed Manifest vs. Bundled Competitive Manifest

- **Deployed / trimmed profile (recommended for web apps)**: Run `cs2-assets sync --profile radar --target public/assets/cs2 --clean` and call `loadAssetProvider({ baseUrl: '/assets/cs2' })`. This serves only the 13 competitive radar PNGs + 7 core radar icons (~1.8 MB) and validates the deployed `manifest.json` at runtime.
- **Bundled competitive manifest**: Call `createAssetProvider({ baseUrl: '/assets/cs2' })` when serving the full `competitive` profile (13 radar PNGs + 70 weapon/item SVGs, ~2.5 MB) with the bundled `COMPETITIVE_ASSETS_MANIFEST`.
- **Custom in-memory manifest**: Pass your validated `AssetsManifest` explicitly via `createAssetProvider({ manifest, baseUrl: '/assets/cs2' })` so it does not fall back to the bundled manifest.

### Shared Image Cache Ownership

Images returned by `provider.loadImage(url, signal)` are owned by the provider's bounded LRU cache. Renderers only borrow the returned `HTMLImageElement | ImageBitmap` and must **never** destroy or mutate it.

### CLI (`cs2-assets`)

```bash
# Sync 13 competitive radar PNGs + 7 core radar icons (~1.8 MB)
npx cs2-assets sync --profile radar --target public/assets/cs2 --clean

# Sync 13 competitive radar PNGs + 70 competitive weapon/item icons (~2.5 MB)
npx cs2-assets sync --profile competitive --target public/assets/cs2 --clean

# Sync from a local extract output directory
npx cs2-assets sync --source ./extracted --profile radar --target public/assets/cs2 --clean

# Extract radar overview PNGs only from local CS2 VPKs using pinned Source2Viewer-CLI
npx cs2-assets extract --cs2-root "/path/to/Counter-Strike Global Offensive" --output ./extracted
```

- **`--clean` behavior**: Removes any existing `maps/` and `icons/` directories inside `--target` before copying the selected profile, ensuring stale hashed files from previous builds do not accumulate.
- **`extract` limitation**: `cs2-assets extract` extracts **radar overview PNGs only** (it does not extract the 7 official item/grenade SVG icons). Consumers using locally extracted assets should rely on procedural icon fallbacks or supply item icons separately.

## Scope & Compatibility

- **Dependencies**: Depends only on `@cs2-toolkit/game-data`; zero UI framework dependencies.
- **Packaged scope**: Bundles the 10 calibrated competitive maps (13 `role: "main"` radar layers) and 70 competitive item icons aligned with `@cs2-toolkit/game-data`. Non-competitive maps, alternate textures, and third-party brand/HUD assets are excluded.
- **Optional for `@cs2-toolkit/radar`**: `@cs2-toolkit/radar` does not require `@cs2-toolkit/assets`; hosts may implement `RadarAssetProvider` with custom or locally extracted artwork.

## License

- **Code**: Dual-licensed under [MIT](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT) OR [Apache-2.0](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-APACHE).
- **Valve-extracted assets**: Excluded from the code license (`coveredByToolkitCodeLicense: false`). All rights to Counter-Strike 2 game assets belong to Valve Corporation and applicable licensors. See [ASSETS-NOTICE.md](./ASSETS-NOTICE.md) for full provenance and redistribution boundaries.
