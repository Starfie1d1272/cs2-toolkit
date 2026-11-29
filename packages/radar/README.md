# @cs2-toolkit/radar

Framework-agnostic WebGL 2 Counter-Strike 2 radar renderer, real-time presenter, deterministic replay sampler, and coordinate geometry.

## Entrypoints

- `@cs2-toolkit/radar`: `createRadarRenderer`, `RealtimePresenter`, `ReplaySampler` / `sampleReplayState`, `cleanTheme` / `broadcastTheme`, and core types. Zero React dependency, zero binary assets.
- `@cs2-toolkit/radar/geometry`: Forward world/canvas projection, configurable multi-floor/crop layouts (`clean`, `broadcast`, `canonical`), and inverse pointer picking (`clientPointToNormalized`).
- `@cs2-toolkit/radar/react`: Optional lightweight `<RadarView>` React wrapper and `useRealtimeRadarSource` hook (`react >= 18` optional peer dependency).

## Quick Start

> For static web deployment, sync radar assets to `public/assets/cs2` first via `npx cs2-assets sync --profile radar --target public/assets/cs2 --clean`, then load the deployed `manifest.json` via `loadAssetProvider({ baseUrl: '/assets/cs2' })`.

```ts
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { checkMapAssetCompatibility, loadAssetProvider } from '@cs2-toolkit/assets';
import {
  RealtimePresenter,
  cleanTheme,
  createRadarMapInfo,
  createRadarRenderer,
} from '@cs2-toolkit/radar';

const snapshot = getLatestSnapshot();
const nuke = getMap(snapshot, 'de_nuke')!;

const provider = await loadAssetProvider({ baseUrl: '/assets/cs2' });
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

For React apps, use `useRealtimeRadarSource` and `<RadarView>` from `@cs2-toolkit/radar/react`:

```tsx
import { RadarView, useRealtimeRadarSource } from '@cs2-toolkit/radar/react';

const radarSource = useRealtimeRadarSource({
  source: hostFeed, // or frame: latestFrame
  paused,
  revision: matchRevision,
});

<RadarView
  source={radarSource}
  assetProvider={provider}
  verifiedAssets={compat.verifiedAssets}
  theme={cleanTheme}
  paused={paused}
  onStatusChange={(status) => console.log(status)}
/>;
```

### `useRealtimeRadarSource` Input & Pause Semantics

- **`frame` prop behavior** (when not passing `source`):
  - `RadarViewFrame`: ingests and advances to the new frame.
  - `undefined`: preserves the current presenter state and presentation history (useful for brief stream gaps / freeze).
  - `null`: actively resets `RealtimePresenter` history (useful for prolonged disconnects or match switches).
- **External subscription (`source: RadarViewSource`) + `paused`**: `paused` only freezes presentation time (`frozenAt`) for rendering; it does **not** block the underlying `source.subscribe` from continuing to ingest incoming business data.
- **Custom `source` compatibility**: `<RadarView source={...} />` remains fully compatible with any custom `RadarRenderSource` (such as replay/seek sources).

## License

Dual-licensed under `MIT OR Apache-2.0`. See [LICENSE-MIT](./LICENSE-MIT), [LICENSE-APACHE](./LICENSE-APACHE), and [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
