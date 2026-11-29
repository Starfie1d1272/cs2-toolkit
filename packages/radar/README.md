# @cs2-toolkit/radar

Framework-agnostic WebGL 2 Counter-Strike 2 radar renderer, real-time presenter, deterministic replay sampler, and coordinate geometry.

## Entrypoints

- `@cs2-toolkit/radar`: `createRadarRenderer`, `RealtimePresenter`, `ReplaySampler` / `sampleReplayState`, `cleanTheme` / `broadcastTheme`, and core types. Zero React dependency, zero binary assets.
- `@cs2-toolkit/radar/geometry`: Forward world/canvas projection, configurable multi-floor/crop layouts (`clean`, `broadcast`, `canonical`), and inverse pointer picking (`clientPointToNormalized`).
- `@cs2-toolkit/radar/react`: Optional lightweight `<RadarView>` React wrapper (`react >= 18` optional peer dependency).

## Quick Start

> For static web deployment, sync radar assets to `public/assets/cs2` first via `npx cs2-assets sync --profile radar --target public/assets/cs2 --clean`. When using the trimmed `radar` profile, fetch the generated `manifest.json` and pass it to `createAssetProvider({ manifest, baseUrl: '/assets/cs2' })`.

```ts
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  checkMapAssetCompatibility,
  createAssetProvider,
  type AssetsManifest,
} from '@cs2-toolkit/assets';
import {
  RealtimePresenter,
  cleanTheme,
  createRadarMapInfo,
  createRadarRenderer,
} from '@cs2-toolkit/radar';

const snapshot = getLatestSnapshot();
const nuke = getMap(snapshot, 'de_nuke')!;

const manifest = (await fetch('/assets/cs2/manifest.json').then((r) => r.json())) as AssetsManifest;
const provider = createAssetProvider({ manifest, baseUrl: '/assets/cs2' });
const compat = checkMapAssetCompatibility(nuke, provider);
if (!compat.compatible) {
  throw new Error(`Incompatible radar assets: ${compat.reason}`);
}

const presenter = new RealtimePresenter({
  resolveMap: (mapId) => (mapId === 'de_nuke' ? createRadarMapInfo(nuke) : null),
});

let rafId = 0;
const scheduleDraw = () => {
  if (rafId !== 0) return;
  rafId = requestAnimationFrame((now) => {
    rafId = 0;
    presenter.tick(now, false);
    renderer.render(presenter.getRenderState(now));
  });
};

const canvas = document.querySelector('canvas')!;
const renderer = createRadarRenderer(canvas, {
  assetProvider: provider,
  verifiedAssets: compat.verifiedAssets,
  theme: cleanTheme,
  onNeedsRender: scheduleDraw,
  onStatusChange: (status) => {
    console.log('Radar status:', status);
  },
  onDiagnostic: (diag) => {
    console.warn('Radar diagnostic:', diag.code, diag.message);
  },
});

// Feed live frames and trigger a redraw:
presenter.accept(
  {
    boundary: 'match-1:round-1',
    sequence: 1,
    mapId: 'de_nuke',
    layers: ['default', 'lower'],
    activeLayer: 'default',
    payload: { players: [], bomb: null, grenades: [] },
  },
  performance.now(),
);
scheduleDraw();

// On map change, atomically bind new verified resources:
// renderer.setMapResources(provider, nextCompat.verifiedAssets);

// On unmount:
// if (rafId !== 0) cancelAnimationFrame(rafId);
// renderer.dispose();
```

For React apps, use `<RadarView>` from `@cs2-toolkit/radar/react`:

```tsx
import { RadarView } from '@cs2-toolkit/radar/react';

<RadarView
  source={radarSource}
  assetProvider={provider}
  verifiedAssets={compat.verifiedAssets}
  theme={cleanTheme}
  onStatusChange={(status) => console.log(status)}
/>;
```

## License

Dual-licensed under `MIT OR Apache-2.0`. See [LICENSE-MIT](./LICENSE-MIT), [LICENSE-APACHE](./LICENSE-APACHE), and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
