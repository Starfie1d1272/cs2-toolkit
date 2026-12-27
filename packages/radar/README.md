# @cs2-toolkit/radar

[![npm version](https://img.shields.io/npm/v/@cs2-toolkit/radar)](https://www.npmjs.com/package/@cs2-toolkit/radar)
[![license](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT)
[![node](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org/)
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
- **Node.js**: `>=22.0.0` for headless geometry, replay sampling, and build tooling.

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
  - `ReplaySampler` & `sampleReplayState` — Deterministic, path-independent replay state sampler with zero extrapolation and configurable `ReplaySampleOptions`.
  - `createUrlRadarAssetBinding` — Self-contained custom-URL asset binding factory (`UrlRadarAssetBindingOptions` → `UrlRadarAssetBinding`) with `AbortSignal` support and single-floor fallback.
  - `cleanTheme`, `broadcastTheme`, `resolveTheme`, `RadarThemePresentation`, `createRadarMapInfo`, and `RADAR_CORE_ICON_IDS`.
- `@cs2-toolkit/radar/react` — Optional React wrapper (`<RadarView>`) and `useRealtimeRadarSource` hook (`react >= 18`).
- `@cs2-toolkit/radar/geometry` — Forward projection (`worldToCanvasPoint`, `radarCanvasPoint`, `radarCanvasRadius`), layout presets (`resolveRadarCanvasPlacement`, `resolveRadarSiteBadges`), inverse pointer picking (`clientPointToNormalized`), and re-exported `@cs2-toolkit/game-data` math helpers.

## Realtime Integration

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

## Deterministic Demo Replay

`ReplaySampler` produces identical `RadarRenderState` whether played sequentially or seeked directly to any timestamp, with zero extrapolation of player positions while advancing active timed effects and flashes naturally:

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

## Custom URL Assets

When hosting your own radar map images without `@cs2-toolkit/assets`, use `createUrlRadarAssetBinding()` to construct a self-contained `{ mapInfo, provider, verifiedAssets }` binding with `AbortSignal`-aware image loading:

```ts
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  ReplaySampler,
  createRadarMapInfo,
  createRadarRenderer,
  createUrlRadarAssetBinding,
  type RadarReplayTimeline,
} from '@cs2-toolkit/radar';

const nuke = getMap(getLatestSnapshot(), 'de_nuke')!;
const binding = createUrlRadarAssetBinding({
  mapInfo: createRadarMapInfo(nuke),
  defaultUrl: '/maps/de_nuke_radar.png',
  // Omit `lowerUrl` (or pass null) to converge cleanly to single-floor mode:
  lowerUrl: '/maps/de_nuke_lower_radar.png',
  // Defaults to 'anonymous' for WebGL texture uploads; pass null to omit crossOrigin:
  crossOrigin: 'anonymous',
});

const timeline: RadarReplayTimeline = {
  mapId: binding.mapInfo.mapId,
  mapInfo: binding.mapInfo,
  samples: [],
};

const sampler = new ReplaySampler(timeline);
const state = sampler.sample(0);
const canvas = document.querySelector('canvas')!;
const renderer = createRadarRenderer(canvas, {
  assetProvider: binding.provider,
  verifiedAssets: binding.verifiedAssets,
  // Re-render once async map artwork finishes loading (or call your rAF scheduleDraw):
  onNeedsRender: () => renderer.render(state),
});

renderer.render(state);
// On teardown: renderer.dispose();
```

- **Single-floor fallback contract**: If a dual-floor map (`mapInfo.requiredFloors` includes `'lower'`) omits `lowerUrl` (or passes `null`), `createUrlRadarAssetBinding()` converges the returned `binding.mapInfo.requiredFloors` to `['default']` and `binding.mapInfo.layers` to `['single']` (mirrored in `binding.verifiedAssets.requiredFloors`). In `0.2.1+`, `resolveRadarCanvasPlacement()` resolves `'single'` on multi-floor placement tables without a dedicated `single` entry to `null` (canonical full-map framing rather than the dual-floor `default` crop), so WebGL and external SVG overlays share the same unclipped projection. Always pass `binding.mapInfo` to your `ReplaySampler`, `RealtimePresenter`, or `RadarViewFrame` so all layers stay aligned.
- **Procedural icon fallback**: The generated `binding.provider.getItemIconAsset()` returns `null`, so the renderer draws built-in procedural fallbacks for utility and C4 markers unless you wrap or supply a custom `RadarAssetProvider`.

## Presentation Configuration

`RadarTheme.presentation` (`RadarThemePresentation`) controls visual density and indicator styles without changing geometry or data semantics. Pass partial overrides via `resolveTheme({ presentation: { ... } })`:

| Option                | Allowed Values                      | Default    | Behavior                                                                                                                                                             |
| --------------------- | ----------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `playerScale`         | Positive number (clamped `>= 0.25`) | `1`        | Scales player markers, facing arrows, death `X`, observed ring, muzzle flash, damage arc, and labels                                                                 |
| `entityFloorEmphasis` | `'active' \| 'equal'`               | `'active'` | `'active'` dims off-floor entities on dual-floor maps; `'equal'` renders all known-floor entities at uniform `0.88` opacity (`unknown`-floor entities remain `0.76`) |
| `defuseKitStyle`      | `'none' \| 'text' \| 'icon'`        | `'none'`   | Renders a kit badge on players with `hasDefuseKit: true` (`'icon'` uses `item_defuser`, falls back to `'kit'` pill)                                                  |
| `smokeTimerStyle`     | `'ring' \| 'seconds' \| 'both'`     | `'ring'`   | Displays smoke remaining duration as a radial ring, rounded-up seconds counter, or both                                                                              |
| `bombStyle`           | `'icon' \| 'badge'`                 | `'icon'`   | `'icon'` draws a dark-backed state ring + `weapon_c4` icon; `'badge'` draws state pills (`C4`, `✓ C4`, `BOOM`, `C4✕`)                                                |
| `projectileOutline`   | `'none' \| 'subtle' \| 'medium'`    | `'none'`   | Adds a colored backing ring around in-flight grenade icons for readability on bright radar backgrounds                                                               |

Example configuring an analysis/replay theme with equal dual-floor brightness:

```ts
import { resolveTheme } from '@cs2-toolkit/radar';

const replayTheme = resolveTheme({
  layout: 'clean',
  siteBadges: false,
  artwork: {
    activeFloorAlpha: 0.86,
    inactiveFloorAlpha: 0.86,
    unknownFloorAlpha: 0.86,
  },
  presentation: {
    playerScale: 0.72,
    entityFloorEmphasis: 'equal',
    defuseKitStyle: 'text',
    smokeTimerStyle: 'seconds',
    bombStyle: 'badge',
    projectileOutline: 'subtle',
  },
});
```

> **Dual-floor equal brightness**: To keep both floors equally bright on multi-layer maps (such as `de_nuke` or `de_vertigo`), configure **both** `artwork` floor alphas (`activeFloorAlpha`, `inactiveFloorAlpha`, `unknownFloorAlpha`) **and** `presentation.entityFloorEmphasis: 'equal'`. Setting only one leaves either the background map or the entities dimmed on the inactive floor.

## Replay Sampling Options

`sampleReplayState(timeline, presentationTimeMs, options)` and `new ReplaySampler(timeline, defaultOptions)` accept `ReplaySampleOptions`:

| Option                | Type                        | Default     | Behavior                                                                                                    |
| --------------------- | --------------------------- | ----------- | ----------------------------------------------------------------------------------------------------------- |
| `autoZoom`            | `boolean`                   | `false`     | Fits the viewport around alive players (up to `2.5x` zoom)                                                  |
| `reducedMotion`       | `boolean`                   | `false`     | Disables inter-sample interpolation, pulse animations, smoke enter fade, and `grenade-detonate` exit bursts |
| `resolveMap`          | `RadarMapResolver`          | `undefined` | Resolves `RadarMapInfo` when `timeline.mapInfo` is omitted                                                  |
| `activeLayerOverride` | `MapLayer \| null`          | `undefined` | Overrides `sample.activeLayer` for floor emphasis and active-layer output                                   |
| `showGrenades`        | `boolean`                   | `true`      | Set to `false` to omit grenades and `grenade-detonate` exit effects from the sampled `RadarRenderState`     |
| `grenadeTrailMode`    | `'short' \| 'full-history'` | `'short'`   | `'short'` simplifies trails to at most 64 points; `'full-history'` keeps every continuous trajectory point  |

## Player, Utility & Bomb Input Semantics

### Player Colors, Defuse Kits & Flash Precedence

- **Custom player color (`RadarPlayer.color`)**: Optional Hex/RGB override for player markers, facing arrows, death `X`, and owned utility trails/outlines/timers. Bomb carriers still render their marker fill with `theme.colors.bombCarrier`.
- **Defuse kit (`RadarPlayer.hasDefuseKit`)**: Rendered when `true` and `theme.presentation.defuseKitStyle !== 'none'`.
- **Flash state resolution** (strict precedence order):
  1. `flashAmount` (`0`–`255`): normalized to `flashRatio = clamp(flashAmount / 255, 0, 1)`, `flashed = flashRatio > 0`. Linearly interpolated between continuous samples in `ReplaySampler`.
  2. `flashRemainingSeconds`: used when `flashAmount` is absent. In `ReplaySampler`, elapsed time since the bracketing sample is subtracted automatically; `flashed = remaining > 0`, with `flashRatio = flashed ? 0.78 : 0` (a fixed visual fallback rather than a measured flash intensity).
  3. `flashed` (`boolean`): fallback when both numeric fields are absent (same `0.78` visual fallback when `true`).

### Utility Duration, Color Override & Approximate Inferno

- **Actual effect duration (`RadarUtility.effectDurationSeconds`)**: When provided as a finite positive number, overrides the default duration for smoke countdowns (`smokeRemainingRatio` / `smokeRemainingSeconds`), implicit-phase live smoke expiration in `RealtimePresenter`, and active effect expiration in `ReplaySampler`. Explicit host `phase` values always take precedence, and live `inferno` lifecycle remains driven by `flames` or explicit `phase`. Defaults when omitted: `smoke` / `smokegrenade` = `20s`, `molotov` / `inferno` = `7s`, `incgrenade` / `incendiary` = `5.5s`, `decoy` = `15s`.
- **Color override (`RadarUtility.color`)**: Optional Hex/RGB override for projectile trails, `projectileOutline`, smoke timers, and inferno owner dots. Falls back to the owner's `RadarPlayer.color`, then the side theme color.
- **Approximate inferno fallback**: When an `inferno` has `flames: []` and a non-null `position`, it is treated as `'terminal'` by default (so ended live fires are never rendered as active). If a host explicitly sets `phase: 'effect'` with `flames: []` and a valid `position`, `infernoApproximate` is set to `true` and the renderer draws an approximate circular flame zone at `position`.

### C4 (`RadarBomb`) `stateSinceMs` & Realtime vs. Replay Lifecycle

- **Rendered states**: `'dropped'`, `'planted'`, `'defusing'`, `'defused'`, and `'exploded'` render a bomb marker on the radar (`'carried'` and `'planting'` highlight the carrying player via `sourcePlayerId`).
- **Deterministic replay (`ReplaySampler`)**: Set `RadarBomb.stateSinceMs` to the playback timestamp (in the same millisecond domain as `presentationTimeMs`) when `'exploded'` began. The sampler sets `exploding: true` while `0 <= presentationTimeMs - stateSinceMs < 2000`, then transitions to the extinguished `'exploded'` appearance (or immediately if `stateSinceMs` is omitted).
- **Live stream (`RealtimePresenter`)**: Tracks terminal-state entry time internally when `bomb.state` transitions into `'defused'` or `'exploded'` (preserving it across sampling discontinuities within the same boundary). Both `'defused'` and `'exploded'` remain visible until the host clears or changes the bomb state, with a `2000ms` `exploding: true` burst window upon entering `'exploded'`.

## Migrating from 0.1.x to 0.2.x

Most consumers using `resolveTheme()`, `ReplaySampler`, and `RealtimePresenter` can upgrade without code changes because all new fields on `RadarPlayer`, `RadarUtility`, `RadarBomb`, `RadarThemeInput`, and `ReplaySampleOptions` are optional.

### TypeScript Breaking Changes (Manual Object Constructors)

If your code constructs full theme or render-state objects directly instead of using `resolveTheme()`, `ReplaySampler`, or `RealtimePresenter`, update them for these newly required fields:

- `RadarTheme`: added required `presentation: RadarThemePresentation`.
- `RadarThemeColors`: added required `bombDefused`, `bombExploded`, `bombExploding`, `bombDropped`, `defuseKitBg`, `defuseKitText`, and `defuseKitStroke` (default `bombPlanted` also changed from `#f06f6f` to `#ff2d20`).
- `RadarRenderPlayer`: added required `color: string | null`, `hasDefuseKit: boolean`, and `flashed: boolean`.
- `RadarRenderGrenade` & `RadarRenderExit`: added required `color: string | null`, `smokeRemainingSeconds: number | null`, and `infernoApproximate: boolean`.
- `RadarRenderBomb`: added optional `pulsePhase?: number` and `exploding?: boolean`.

### Intentional Visual & Behavioral Changes

- **Default C4 rendering (`bombStyle: 'icon'`)**: Now renders a dark high-contrast circular backing with a state-colored ring (and an animated pulse ring for `planted`, `defusing`, and `exploding`) around the `weapon_c4` icon or procedural fallback rather than an unbacked icon.
- **Realtime C4 terminal lifecycle**: `RealtimePresenter` keeps `'defused'` and `'exploded'` bomb markers visible until the host clears or changes the bomb state (instead of fading them out after `180ms`), with a `2000ms` `exploding` highlight window when entering `'exploded'`.
- **Layered `customPlacements` in single-floor mode (`0.2.1+`)**: When a per-layer placement object (e.g. `{ default, lower }`) is resolved with `layer: 'single'` and omits a `single` key, `resolveRadarCanvasPlacement()` now falls back to canonical full-map framing (`null`) rather than `default`. Supply an explicit `single` entry if you want custom cropping in single-floor mode.

## Coordinate Projection & Pointer Picking (`@cs2-toolkit/radar/geometry`)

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

## Resource Lifecycle & Diagnostics

- **GPU texture ownership**: Each `createRadarRenderer` instance owns a private WebGL 2 texture cache; call `renderer.dispose()` on teardown.
- **Graceful WebGL 2 degradation**: Monitor `onStatusChange` (`'loading' | 'ready' | 'recovering' | 'unavailable'`) and `onDiagnostic` (`'webgl-unavailable'`, `'webgl-init-failed'`, `'webgl-context-lost'`, `'unsupported-map'`, `'map-calibration-mismatch'`, `'asset-load-failed'`) to fall back cleanly in environments without WebGL 2.

## Scope & Compatibility

- **Dependencies**: Depends only on `@cs2-toolkit/game-data`; `react >= 18.0.0` is an optional peer dependency; `@cs2-toolkit/assets` is optional.
- **Zero binary assets**: Ships pure TypeScript/WebGL 2 rendering code only. Hosts inject official or custom artwork via `RadarAssetProvider` or `createUrlRadarAssetBinding()`.
- **Host-owned concerns**: Network transport, replay playback controls, match lifecycle, and tactical analytics stay in the host application.

## License

Dual-licensed under [MIT](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-MIT) OR [Apache-2.0](https://github.com/Starfie1d1272/cs2-toolkit/blob/main/LICENSE-APACHE). Third-party MIT attributions are recorded in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).

### Sub-sample replay events (1.1)

A replay sample may include ordered `bombTransitions` with absolute timeline `atMs` and a new `bomb` payload (or null to clear it). Only transitions on the current real sample apply. They preserve exact detonation and defuse timing through the playback tail without changing the sampling grid, positions or projectile trails. Existing timelines keep their sample-based behavior.

Optional `effectStarts` carry an effect starting after a sample with an absolute `atMs` and its initial utility payload. These apply only until the next real sample, or through the playback tail. The ordinary effect duration controls expiry.
