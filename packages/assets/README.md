# @cs2-toolkit/assets

Competitive Counter-Strike 2 radar maps and equipment SVG icons with build provenance, semantic compatibility checks, shared image loading, and `cs2-assets` CLI tooling.

## License & Asset Isolation

- **Code License**: All TypeScript/JavaScript code in `@cs2-toolkit/assets` is dual-licensed under `MIT OR Apache-2.0`.
- **Valve-Extracted Assets**: Radar PNGs and weapon/equipment SVGs in `files/` are **excluded** from `MIT OR Apache-2.0` (`coveredByToolkitCodeLicense: false`). All rights to Counter-Strike 2 game assets belong to **Valve Corporation and applicable licensors**. See [ASSETS-NOTICE.md](./ASSETS-NOTICE.md) for full provenance and redistribution boundaries.

## Usage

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

> **Important**: Images returned by `provider.loadImage(url, signal)` are owned by the provider's bounded LRU cache. Renderers only borrow the returned `HTMLImageElement | ImageBitmap` and must **never** destroy or mutate it.

## CLI (`cs2-assets`)

```bash
# Sync only the 13 competitive radar PNGs + 7 core radar icons (~1.8 MB)
npx cs2-assets sync --profile radar --target public/assets/cs2

# Sync all 13 competitive radar PNGs + 70 competitive weapon/item icons (~2.5 MB)
npx cs2-assets sync --profile competitive --target public/assets/cs2

# Extract from local CS2 VPKs using pinned Source2Viewer-CLI
npx cs2-assets extract --cs2-root "/path/to/Counter-Strike Global Offensive" --output ./extracted
```
