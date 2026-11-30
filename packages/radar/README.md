# @cs2-toolkit/radar

[![npm version](https://img.shields.io/npm/v/@cs2-toolkit/radar)](https://www.npmjs.com/package/@cs2-toolkit/radar)
[![license](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT)
[![node](https://img.shields.io/badge/node-%3E%3D24.0.0-brightgreen.svg)](https://nodejs.org/)
[![dependencies](<https://img.shields.io/badge/dependencies-1%20(game--data)-blue.svg>)](https://www.npmjs.com/package/@cs2-toolkit/radar)

Framework-agnostic WebGL 2 Counter-Strike 2 radar renderer, real-time presenter, deterministic replay sampler, and coordinate geometry.

## Installation

```bash
npm install @cs2-toolkit/radar @cs2-toolkit/game-data
# Optional: official radar PNGs & core icons
npm install @cs2-toolkit/assets
```

```bash
pnpm add @cs2-toolkit/radar @cs2-toolkit/game-data
# Optional: official radar PNGs & core icons
pnpm add @cs2-toolkit/assets
```

- **Rendering runtime**: Modern browser with **WebGL 2** support (emits explicit `unavailable` status and diagnostic callbacks when WebGL 2 is absent or unrecoverably lost).
- **React wrapper**: Optional `react >= 18.0.0` peer dependency for `@cs2-toolkit/radar/react`.
- **Node.js**: `>=24.0.0` for headless geometry, replay sampling, and build tooling.

## Quick Start

For React applications, sync radar assets (`npx cs2-assets sync --profile radar --target public/assets/cs2 --clean`), load the deployed manifest via `loadAssetProvider()`, and connect a live feed with `useRealtimeRadarSource()` and `<RadarView>`:

```tsx
import { useEffect, useState } from 'react';
import type { MapDefinition } from '@cs2-toolkit/game-data';
import {
  checkMapAssetCompatibility,
  loadAssetProvider,
  type RadarAssetProvider,
} from '@cs2-toolkit/assets';
import { cleanTheme, type RadarViewSource } from '@cs2-toolkit/radar';
import { RadarView, useRealtimeRadarSource } from '@cs2-toolkit/radar/react';

export function LiveRadar({
  feed,
  mapDef,
  paused,
}: {
  feed: RadarViewSource;
  mapDef: MapDefinition;
  paused?: boolean;
}) {
  const [provider, setProvider] = useState<RadarAssetProvider | null>(null);

  useEffect(() => {
    void loadAssetProvider({ baseUrl: '/assets/cs2' }).then(setProvider);
  }, []);

  const radarSource = useRealtimeRadarSource({ source: feed, paused });
  const compat = provider ? checkMapAssetCompatibility(mapDef, provider) : null;

  return (
    <RadarView
      source={radarSource}
      assetProvider={provider}
      verifiedAssets={compat?.verifiedAssets ?? null}
      theme={cleanTheme}
      paused={paused}
      onStatusChange={(status) => console.log('Radar status:', status)}
    />
  );
}
```

## Entry Points & API

- `@cs2-toolkit/radar` — Core WebGL 2 renderer and state engines (zero React dependency, zero binary assets):
  - `createRadarRenderer` — Instanced WebGL 2 renderer with explicit `render`, `resize`, `setMapResources`, `setTheme`, `clear`, `getStatus`, and `dispose`.
  - `RealtimePresenter` — Bounded live-stream presentation engine (linear interpolation, bounded extrapolation, discontinuity resets).
  - `ReplaySampler` & `sampleReplayState` — Deterministic, path-independent replay state sampler with zero extrapolation.
  - `cleanTheme`, `broadcastTheme`, `resolveTheme`, `createRadarMapInfo`, and `RADAR_CORE_ICON_IDS`.
- `@cs2-toolkit/radar/react` — Optional React wrapper (`<RadarView>`) and `useRealtimeRadarSource` hook (`react >= 18`).
- `@cs2-toolkit/radar/geometry` — Forward projection (`worldToCanvasPoint`, `radarCanvasPoint`, `radarCanvasRadius`), layout presets (`resolveRadarCanvasPlacement`, `resolveRadarSiteBadges`), inverse pointer picking (`clientPointToNormalized`), and re-exported `@cs2-toolkit/game-data` math helpers.

## Usage & Behavior

### React `useRealtimeRadarSource` Input & Pause Semantics

- **`frame` prop behavior** (when passing direct frames instead of `source`):
  - `RadarViewFrame`: ingests and advances to the new frame.
  - `undefined`: preserves the current presenter state and history (useful for brief stream gaps).
  - `null`: resets `RealtimePresenter` history (useful for disconnects or match switches).
- **External `source` + `paused`**: `paused` freezes presentation time (`frozenAt`) for rendering without blocking `source.subscribe` from ingesting incoming data.
- **Custom `source`**: `<RadarView source={...} />` accepts any `RadarRenderSource` (including replay/seek sources backed by `ReplaySampler`).

### Vanilla WebGL 2 Integration

Use `createRadarRenderer` and `RealtimePresenter` directly without React:

```ts
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import { checkMapAssetCompatibility, loadAssetProvider } from '@cs2-toolkit/assets';
import {
  RealtimePresenter,
  cleanTheme,
  createRadarMapInfo,
  createRadarRenderer,
} from '@cs2-toolkit/radar';

const nuke = getMap(getLatestSnapshot(), 'de_nuke')!;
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
    const state = presenter.getRenderState(now);
    renderer.render(state);
    if (renderer.getStatus() === 'ready' && state.activeMotion) {
      scheduleDraw();
    }
  });
};

const canvas = document.querySelector('canvas')!;
const renderer = createRadarRenderer(canvas, {
  assetProvider: provider,
  verifiedAssets: compat.verifiedAssets,
  theme: cleanTheme,
  onNeedsRender: scheduleDraw,
  onDiagnostic: (diag) => console.warn(diag.code, diag.message),
});

// Call `presenter.accept(...)` and `scheduleDraw()` whenever a new live frame arrives:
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

// On map change: renderer.setMapResources(provider, nextCompat.verifiedAssets);
// On teardown: if (rafId !== 0) cancelAnimationFrame(rafId); renderer.dispose();
```

### Deterministic Demo Replay (`ReplaySampler`)

`ReplaySampler` produces identical `RadarRenderState` whether played sequentially or seeked directly to any timestamp, with zero extrapolation:

```ts
import { getMap, resolveSnapshot } from '@cs2-toolkit/game-data';
import { ReplaySampler, createRadarMapInfo, type RadarReplayTimeline } from '@cs2-toolkit/radar';

const resolved = resolveSnapshot({ mode: 'historical', gameBuild: '26879581' });
if (resolved.status !== 'exact') throw new Error(`Snapshot status: ${resolved.status}`);

const mirage = getMap(resolved.snapshot, 'de_mirage')!;
const timeline: RadarReplayTimeline = {
  mapId: mirage.id,
  mapInfo: createRadarMapInfo(mirage),
  samples: [
    {
      boundary: 'demo-1:round-1',
      sequence: 1,
      sourceTimeMs: 0,
      activeLayer: 'single',
      payload: { players: [], bomb: null, grenades: [] },
    },
    {
      boundary: 'demo-1:round-1',
      sequence: 2,
      sourceTimeMs: 125,
      activeLayer: 'single',
      payload: { players: [], bomb: null, grenades: [] },
    },
  ],
};

const sampler = new ReplaySampler(timeline);
const renderState = sampler.sample(62.5);
// Pass `renderState` directly to `renderer.render(renderState)` or `<RadarView state={renderState} />`
```

### Coordinate Projection & Pointer Picking (`@cs2-toolkit/radar/geometry`)

```ts
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  clientPointToNormalized,
  resolveRadarCanvasPlacement,
  worldToCanvasPoint,
} from '@cs2-toolkit/radar/geometry';

const nuke = getMap(getLatestSnapshot(), 'de_nuke')!;
const placement = resolveRadarCanvasPlacement(
  nuke.id,
  'default',
  'clean',
  undefined,
  nuke.calibration.calibrationSha256,
);

const canvasPt = worldToCanvasPoint({ x: 131, y: -697 }, nuke.calibration, placement);
const picked = clientPointToNormalized(
  { x: 240, y: 180 },
  { left: 0, top: 0, width: 500, height: 500 },
  placement,
);
```

### Resource Lifecycle & Diagnostics

- **GPU texture ownership**: Each `createRadarRenderer` instance owns a private WebGL 2 texture cache; call `renderer.dispose()` on teardown.
- **Graceful WebGL 2 degradation**: Monitor `onStatusChange` (`'loading' | 'ready' | 'recovering' | 'unavailable'`) and `onDiagnostic` (`'webgl-unavailable'`, `'webgl-init-failed'`, `'webgl-context-lost'`, `'unsupported-map'`, `'map-calibration-mismatch'`, `'asset-load-failed'`) to fall back cleanly in environments without WebGL 2.

## Scope & Compatibility

- **Dependencies**: Depends only on `@cs2-toolkit/game-data`; `react >= 18.0.0` is an optional peer dependency; `@cs2-toolkit/assets` is optional.
- **Zero binary assets**: Ships pure TypeScript/WebGL 2 rendering code only. Hosts inject official or custom artwork via `RadarAssetProvider`.
- **Host-owned concerns**: Network transport, replay playback controls, match lifecycle, and tactical analytics stay in the host application.

## License

Dual-licensed under [MIT](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT) OR [Apache-2.0](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-APACHE). Third-party MIT attributions are recorded in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
