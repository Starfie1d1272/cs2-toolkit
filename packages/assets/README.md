# @cs2-toolkit/assets

Competitive Counter-Strike 2 radar maps and equipment SVG icons with build provenance, semantic compatibility checks, shared image loading, and `cs2-assets` CLI tooling.

## License & Asset Isolation

- **Code License**: All TypeScript/JavaScript code in `@cs2-toolkit/assets` is dual-licensed under `MIT OR Apache-2.0`.
- **Valve-Extracted Assets**: Radar PNGs and weapon/equipment SVGs in `files/` are **excluded** from `MIT OR Apache-2.0` (`coveredByToolkitCodeLicense: false`). All rights to Counter-Strike 2 game assets belong to **Valve Corporation and applicable licensors**. See [ASSETS-NOTICE.md](./ASSETS-NOTICE.md) for full provenance and redistribution boundaries.

## Usage

### Default (Full Competitive Profile)

```ts
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  createAssetProvider,
  checkMapAssetCompatibility,
  preloadMapAssets,
} from '@cs2-toolkit/assets';

const provider = createAssetProvider({ baseUrl: '/assets/cs2' });
const snapshot = getLatestSnapshot();
const nuke = getMap(snapshot, 'de_nuke')!;

const compat = checkMapAssetCompatibility(nuke, provider);
if (compat.compatible) {
  await preloadMapAssets(provider, nuke);
}
```

### Deployed / Trimmed Profile (`sync --profile radar`)

When deploying a trimmed `radar` profile to `public/assets/cs2`, use `loadAssetProvider({ baseUrl })` to fetch and validate `manifest.json` with in-flight Promise deduplication by normalized `baseUrl` (failed fetches or invalid manifests are evicted immediately so subsequent retries succeed):

```ts
import { loadAssetProvider } from '@cs2-toolkit/assets';

const provider = await loadAssetProvider({ baseUrl: '/assets/cs2' });
```

If you already have a preloaded or custom `AssetsManifest` in memory, you can still instantiate directly via `createAssetProvider({ manifest, baseUrl: '/assets/cs2' })`.

> **Important**: Images returned by `provider.loadImage(url, signal)` are owned by the provider's bounded LRU cache. Renderers only borrow the returned `HTMLImageElement | ImageBitmap` and must **never** destroy or mutate it.

## CLI (`cs2-assets`)

```bash
# Sync only the 13 competitive radar PNGs + 7 core radar icons (~1.8 MB)
npx cs2-assets sync --profile radar --target public/assets/cs2 --clean

# Sync all 13 competitive radar PNGs + 70 competitive weapon/item icons (~2.5 MB)
npx cs2-assets sync --profile competitive --target public/assets/cs2 --clean

# Sync from a local extract output directory
npx cs2-assets sync --source ./extracted --profile radar --target public/assets/cs2 --clean

# Extract radar overview PNGs only from local CS2 VPKs using pinned Source2Viewer-CLI
npx cs2-assets extract --cs2-root "/path/to/Counter-Strike Global Offensive" --output ./extracted
```

> **Note on `cs2-assets extract`**: `extract` currently extracts **radar overview PNGs only** (it does not extract the 7 official item/grenade SVG icons). Downstream consumers using locally extracted assets should rely on procedural icon fallbacks or provide item icons separately.
