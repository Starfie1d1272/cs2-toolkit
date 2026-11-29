[简体中文](./README.md) | English

# cs2-toolkit

Modular, language-neutral developer infrastructure monorepo for Counter-Strike 2.

## Purpose & Ecosystem

`cs2-toolkit` consolidates shared CS2 foundations—map calibrations, weapon and economy constants, 2D radar rendering, and GSI ingestion—so facts and core utilities do not drift across repositories. It primarily serves the following ecosystem projects and third-party CS2 developers:

- **Mizar**: Live broadcast and spectator HUD
- **cs2-demo-analysis-kit (DAK)**: Post-match demo analysis and tactical research
- **cs2-roundsense**: In-game player economy assistant
- **RivalHub**: Tournament operations and data platform
- **cs2df / cs2-headless-observer**: Independent native runtimes consuming `game-data` contracts and snapshots on demand

For frozen architecture boundaries, versioning rules, and the roadmap, see [SPEC.md](./SPEC.md).

## Modules & Installation

> `@cs2-toolkit/game-data`, `@cs2-toolkit/assets`, `@cs2-toolkit/radar`, and `@cs2-toolkit/gsi` are published on npm. Remaining modules will be introduced on demand when backed by real consumers.

```bash
npm install @cs2-toolkit/game-data @cs2-toolkit/assets @cs2-toolkit/radar @cs2-toolkit/gsi
# or
pnpm add @cs2-toolkit/game-data @cs2-toolkit/assets @cs2-toolkit/radar @cs2-toolkit/gsi
```

| Module                                           | Scope                                                                                 | Status                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [`@cs2-toolkit/game-data`](./packages/game-data) | Versioned map calibration, weapon, and economy snapshots (JSON + Schema)              | Published `0.1.1` ([npm](https://www.npmjs.com/package/@cs2-toolkit/game-data))  |
| [`@cs2-toolkit/assets`](./packages/assets)       | Optional radar/icon assets and local VPK extraction tooling                           | Published `0.1.0` ([npm](https://www.npmjs.com/package/@cs2-toolkit/assets))     |
| [`@cs2-toolkit/radar`](./packages/radar)         | Data-source-agnostic WebGL 2 radar renderer, replay sampler, geometry                 | Published `0.1.0` ([npm](https://www.npmjs.com/package/@cs2-toolkit/radar))      |
| [`@cs2-toolkit/gsi`](./packages/gsi)             | Zero-dependency GSI parser, player-view filter, CFG, & Node receiver (`.` / `./node`) | Published `0.1.0` ([npm](https://www.npmjs.com/package/@cs2-toolkit/gsi))        |
| `@cs2-toolkit/economy`                           | Deterministic economy rule primitives                                                 | Scoped down & deferred (awaiting 2nd consumer; decoupled in RoundSense first)    |
| `crates/spatial`                                 | Candidate Rust spatial crate (Track 4)                                                | Redirected to DAK baseline & TS optimization (Track 5 `crates/desktop` canceled) |

## Quick Start

Sync the trimmed radar PNGs and core icons to your static public directory:

```bash
npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
```

In React apps, use `loadAssetProvider()` and `useRealtimeRadarSource()` to handle manifest caching and `RealtimePresenter` wiring:

```tsx
import { useEffect, useState } from 'react';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  checkMapAssetCompatibility,
  loadAssetProvider,
  type RadarAssetProvider,
} from '@cs2-toolkit/assets';
import { cleanTheme, type RadarViewSource } from '@cs2-toolkit/radar';
import { RadarView, useRealtimeRadarSource } from '@cs2-toolkit/radar/react';

function LiveRadar({ feed, paused }: { feed: RadarViewSource; paused?: boolean }) {
  const [provider, setProvider] = useState<RadarAssetProvider | null>(null);

  useEffect(() => {
    void loadAssetProvider({ baseUrl: '/assets/cs2' }).then(setProvider);
  }, []);

  const radarSource = useRealtimeRadarSource({ source: feed, paused });
  const mapDef = getMap(getLatestSnapshot(), 'de_mirage')!;
  const compat = provider ? checkMapAssetCompatibility(mapDef, provider) : null;

  return (
    <RadarView
      source={radarSource}
      assetProvider={provider}
      verifiedAssets={compat?.verifiedAssets ?? null}
      theme={cleanTheme}
      paused={paused}
    />
  );
}
```

- **Headless / non-React usage**: `@cs2-toolkit/radar` exports `createRadarRenderer`, `RealtimePresenter`, and `ReplaySampler` with zero React dependency. See [packages/radar/README.md](./packages/radar/README.md).
- **GSI parsing & ingestion**: `@cs2-toolkit/gsi` provides universal pure-JS parsing, `toPlayerView`, and `renderGsiCfg`, while `@cs2-toolkit/gsi/node` provides `createGsiReceiver`, token verification, and dual-clock timestamps. See [packages/gsi/README.md](./packages/gsi/README.md).

## Development & Lightweight Checks

- Requirements: Node.js `>=24.0.0` (CI runs Node 26 LTS), `pnpm@12.23.0`.
- Install dependencies: `pnpm install`
- Format and check: `pnpm format`, `pnpm check`

## Licensing & Asset Boundaries

- **Original code**: Dual-licensed under `MIT OR Apache-2.0` ([LICENSE-MIT](./LICENSE-MIT) / [LICENSE-APACHE](./LICENSE-APACHE)).
- **Valve / CS2 extracted assets**: Excluded from code licenses; all rights belong to Valve Corporation. See [ASSETS-NOTICE.md](./ASSETS-NOTICE.md).
- **Third-party notices**: Permissive third-party attributions are tracked in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
