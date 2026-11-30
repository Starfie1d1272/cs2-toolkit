[简体中文](./README.md) | English

# cs2-toolkit

[![CI](https://github.com/Starfie1d1272/cs2-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/Starfie1d1272/cs2-toolkit/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](./LICENSE-MIT)
[![Node.js](https://img.shields.io/badge/node-%3E%3D24.0.0-brightgreen.svg)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-12.23.0-F69220.svg)](https://pnpm.io/)

Shared developer infrastructure for Counter-Strike 2: versioned game data, official radar and equipment assets, framework-agnostic WebGL 2 live/replay radar rendering, and a zero-dependency GSI parser and receiver.

## Ecosystem architecture

Arrows show the direction of data flow or dependency supply; the dashed line denotes optional assets.

```mermaid
flowchart TB
  subgraph Products["Products"]
    Mizar["Mizar"]
    RivalHub["RivalHub"]
    RoundSense["RoundSense"]
    Studio["DAK Studio"]
  end
  subgraph Domain["Analysis SDK & native runtimes"]
    DAK["cs2-demo-analysis-kit"]
    Rating["rival-rating"]
    CS2DF["cs2-demo-format"]
    Observer["cs2-headless-observer"]
  end
  subgraph Toolkit["cs2-toolkit"]
    Data["game-data"] --> Assets["assets"]
    Data --> Radar["radar"]
    Assets -. "optional" .-> Radar
    GSI["gsi"]
  end
  CS2DF --> DAK
  Rating --> DAK
  DAK --> Studio
  DAK --> RivalHub
  Observer --> Mizar
  Mizar -->|"live feed"| RivalHub
  Data --> Mizar
  Radar --> Mizar
  GSI --> Mizar
  Radar --> RivalHub
  Data --> RoundSense
  GSI --> RoundSense
  Data --> DAK
  Assets --> Studio
```

## Packages

All four packages are published on npm and designed to be installed independently on demand:

| Package                                          | Scope                                                                                    | Version                                                                                                             | Docs                                     |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| [`@cs2-toolkit/game-data`](./packages/game-data) | Versioned map calibrations, weapon/item metadata, and competitive economy constants      | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/game-data)](https://www.npmjs.com/package/@cs2-toolkit/game-data) | [README](./packages/game-data/README.md) |
| [`@cs2-toolkit/assets`](./packages/assets)       | Competitive radar maps, equipment SVG icons, compatibility checks, image loader, and CLI | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/assets)](https://www.npmjs.com/package/@cs2-toolkit/assets)       | [README](./packages/assets/README.md)    |
| [`@cs2-toolkit/radar`](./packages/radar)         | Framework-agnostic WebGL 2 radar renderer, realtime presenter, replay sampler & geometry | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/radar)](https://www.npmjs.com/package/@cs2-toolkit/radar)         | [README](./packages/radar/README.md)     |
| [`@cs2-toolkit/gsi`](./packages/gsi)             | Zero-dependency GSI parser, player-view filter, CFG generator, and Node.js HTTP receiver | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/gsi)](https://www.npmjs.com/package/@cs2-toolkit/gsi)             | [README](./packages/gsi/README.md)       |

> `@cs2-toolkit/game-data` and `@cs2-toolkit/gsi` have zero runtime dependencies. `@cs2-toolkit/radar` and `@cs2-toolkit/assets` depend only on `@cs2-toolkit/game-data`; `radar` does not require `assets` if you supply custom artwork.

## Quick Start

Install only the packages your project needs:

- **Query map calibrations, weapon prices, and economy constants**:

  ```bash
  npm install @cs2-toolkit/game-data
  ```

- **Parse and receive CS2 Game State Integration (GSI)** (standalone, zero dependencies):

  ```bash
  npm install @cs2-toolkit/gsi
  ```

- **Build a live or replay 2D radar** (`@cs2-toolkit/assets` is optional if supplying custom maps/icons):

  ```bash
  npm install @cs2-toolkit/radar @cs2-toolkit/game-data @cs2-toolkit/assets
  ```

  Sync trimmed radar PNGs and core icons to your static directory:

  ```bash
  npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
  ```

See each package's README for complete integration examples and API details: [`game-data`](./packages/game-data/README.md) · [`assets`](./packages/assets/README.md) · [`radar`](./packages/radar/README.md) · [`gsi`](./packages/gsi/README.md).

## Ecosystem

- [**Mizar**](https://github.com/Starfie1d1272/Mizar): Live broadcast and spectator HUD suite
- [**cs2-demo-analysis-kit (DAK)**](https://github.com/Starfie1d1272/cs2-demo-analysis-kit): Post-match demo analysis SDK and DAK Studio workbench
- [**cs2-roundsense**](https://github.com/Starfie1d1272/cs2-roundsense): In-game economy assistant built on read-only GSI
- [**RivalHub**](https://github.com/Starfie1d1272/RivalHub): Collegiate esports tournament operations and statistics platform
- [**rival-rating**](https://github.com/Starfie1d1272/rival-rating): RR rating and PRISM style profile library
- [**cs2-demo-format (cs2df)**](https://github.com/Starfie1d1272/cs2-demo-format) / [**cs2-headless-observer**](https://github.com/Starfie1d1272/cs2-headless-observer): Native runtimes for offline demo export and headless GOTV capture

## Development

- Requirements: Node.js `>=24.0.0` (CI runs Node 26 LTS), `pnpm@12.23.0`.
- Install dependencies: `pnpm install`
- Format and verify: `pnpm format`, `pnpm check`

## Architecture & Documentation

- [SPEC.md](./SPEC.md): Architecture boundaries, versioning model, compliance rules, and current status
- [AGENTS.md](./AGENTS.md): Engineering guidelines and verification workflow
- [docs/](./docs/): Historical cross-repository design/audit records and [Build 26879581 verification report](./docs/evidence/build-26879581/REPORT.md)

## License & Asset Boundaries

- **Original code**: Dual-licensed under `MIT OR Apache-2.0` ([LICENSE-MIT](./LICENSE-MIT) / [LICENSE-APACHE](./LICENSE-APACHE)).
- **Valve / CS2 extracted assets**: Excluded from code licenses; all rights belong to Valve Corporation and applicable licensors. See [ASSETS-NOTICE.md](./ASSETS-NOTICE.md).
- **Third-party notices**: Permissive third-party code attributions are recorded in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
