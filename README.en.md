[简体中文](./README.md) | English

# cs2-toolkit

[![CI](https://github.com/Starfie1d1272/cs2-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/Starfie1d1272/cs2-toolkit/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](./LICENSE-MIT)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-12.25.1-F69220.svg)](https://pnpm.io/)

Shared developer infrastructure for Counter-Strike 2: versioned game data, official radar and equipment assets, framework-agnostic WebGL 2 live/replay radar rendering, a zero-dependency GSI parser and receiver, and round, economy, and player-performance statistics.

## Package Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/architecture-dark.svg" />
    <img src="./docs/architecture-light.svg" width="100%" alt="cs2-toolkit Package Architecture" />
  </picture>
</p>

## Packages

Five stable packages are available on npm. The replay candidate can be installed from its verified tarball.

| Package                                          | Scope                                                                                                                                   | Version                                                                                                             | Docs                                     |
| ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| [`@cs2-toolkit/game-data`](./packages/game-data) | Versioned map calibrations, weapon/item metadata, and competitive economy constants                                                     | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/game-data)](https://www.npmjs.com/package/@cs2-toolkit/game-data) | [README](./packages/game-data/README.md) |
| [`@cs2-toolkit/assets`](./packages/assets)       | Competitive radar maps, equipment SVG icons, compatibility checks, image loader, and CLI                                                | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/assets)](https://www.npmjs.com/package/@cs2-toolkit/assets)       | [README](./packages/assets/README.md)    |
| [`@cs2-toolkit/radar`](./packages/radar)         | Framework-agnostic WebGL 2 radar renderer, realtime presenter, replay sampler, presentation config, custom URL asset binding & geometry | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/radar)](https://www.npmjs.com/package/@cs2-toolkit/radar)         | [README](./packages/radar/README.md)     |
| [`@cs2-toolkit/gsi`](./packages/gsi)             | Zero-dependency GSI parser, player-view filter, CFG generator, and Node.js HTTP receiver                                                | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/gsi)](https://www.npmjs.com/package/@cs2-toolkit/gsi)             | [README](./packages/gsi/README.md)       |
| [`@cs2-toolkit/stats`](./packages/stats)         | Frozen round/economy analytics, player-performance aggregation, and v1 projections                                                      | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/stats)](https://www.npmjs.com/package/@cs2-toolkit/stats)         | [README](./packages/stats/README.md)     |
| [`@cs2-toolkit/replay`](./packages/replay)       | Framework-free playback clock, round-to-radar adapter and Canvas heatmaps. Depends on game-data and radar.                              | Candidate                                                                                                           | [README](./packages/replay/README.md)    |

> `@cs2-toolkit/game-data`, `@cs2-toolkit/gsi`, and `@cs2-toolkit/stats` have zero runtime dependencies. `@cs2-toolkit/radar` and `@cs2-toolkit/assets` depend only on `@cs2-toolkit/game-data`; `radar` does not require `assets` if you supply custom artwork.

**Stable API policy**: each package follows independent SemVer; npm 1.x preserves documented public APIs and data contracts. Game builds, snapshot revisions and the stats projection format retain independent version axes. See [SPEC.md §4.1](./SPEC.md).

## Quick Start

### Choose by Task

| I want to…                                                                                     | Use                                                                                      |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| Look up CS2 weapon prices, kill awards, economy rules, or localized names                      | `@cs2-toolkit/game-data`                                                                 |
| Convert world coordinates to radar pixels & resolve dual-layer map floors                      | `@cs2-toolkit/game-data`                                                                 |
| Use competitive radar maps and equipment icons, or extract radar maps from local CS2 VPK files | `@cs2-toolkit/assets`                                                                    |
| Render a WebGL 2 live spectator minimap or browser 2D demo replay                              | `@cs2-toolkit/radar` (`@cs2-toolkit/assets` optional for custom art)                     |
| Parse CS2 GSI payloads, run a Node.js HTTP receiver, or generate `.cfg`                        | `@cs2-toolkit/gsi`                                                                       |
| Aggregate frozen round/economy facts, player performance, or v1 projections                    | `@cs2-toolkit/stats`                                                                     |
| Consume versioned CS2 game data from Python, Rust, or Go without npm                           | [Static JSON snapshots](./packages/game-data/README.md#language-independent-json-access) |

### Install on Demand

Install only the packages your project needs:

- **Query map calibrations, weapon prices, and economy constants**:

  ```bash
  npm install @cs2-toolkit/game-data
  ```

- **Parse and receive CS2 Game State Integration (GSI)** (standalone, zero dependencies):

  ```bash
  npm install @cs2-toolkit/gsi
  ```

- **Aggregate frozen round, economy, and player-performance facts** (zero runtime dependencies):

  ```bash
  npm install @cs2-toolkit/stats
  ```

- **Build a live or replay 2D radar** (`@cs2-toolkit/assets` is optional if supplying custom maps/icons):

  ```bash
  npm install @cs2-toolkit/radar @cs2-toolkit/game-data @cs2-toolkit/assets
  ```

  Sync trimmed radar PNGs and core icons to your static directory:

  ```bash
  npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
  ```

See each package's README for complete integration examples and API details: [`game-data`](./packages/game-data/README.md) · [`assets`](./packages/assets/README.md) · [`radar`](./packages/radar/README.md) · [`gsi`](./packages/gsi/README.md) · [`stats`](./packages/stats/README.md).

## Ecosystem

| Product                                                                        | Scope                                                   | Packages Used                              |
| ------------------------------------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------ |
| [**Mizar**](https://github.com/Starfie1d1272/Mizar)                            | Live broadcast and spectator HUD suite                  | `game-data` · `assets` · `radar` · `gsi`   |
| [**RivalHub**](https://github.com/Starfie1d1272/RivalHub)                      | Collegiate esports tournament operations and statistics | `game-data` · `assets` · `radar` · `stats` |
| [**RoundSense**](https://github.com/Starfie1d1272/cs2-roundsense)              | In-game economy assistant built on read-only GSI        | `game-data` · `gsi`                        |
| [**DAK Studio / DAK**](https://github.com/Starfie1d1272/cs2-demo-analysis-kit) | Post-match demo analysis SDK and local workbench        | `game-data` · `assets` · `radar` · `stats` |

Companion domain libraries and native runtimes: [**rival-rating**](https://github.com/Starfie1d1272/rival-rating) (RR rating & PRISM profiles) · [**cs2-demo-format**](https://github.com/Starfie1d1272/cs2-demo-format) (offline demo export contract) · [**cs2-headless-observer**](https://github.com/Starfie1d1272/cs2-headless-observer) (headless GOTV client).

## Development

- Development: Node.js `26.14.0`, `pnpm@12.25.1`.
- Install dependencies: `pnpm install`
- Format and verify: `pnpm format`, `pnpm check`

For package publication and expired artifacts, see [release instructions](./docs/release.md).

## Architecture & Documentation

- [SPEC.md](./SPEC.md): Architecture boundaries, versioning model, compliance rules, and milestone status
- [AGENTS.md](./AGENTS.md): Engineering guidelines and verification workflow
- [llms.txt](./llms.txt): Concise index of packages, install commands, and static JSON endpoints for AI coding agents
- [docs/](./docs/): Historical cross-repository design/audit records and [Build 26879581 verification report](./docs/evidence/build-26879581/REPORT.md)

## License & Asset Boundaries

- **Original code**: Dual-licensed under `MIT OR Apache-2.0` ([LICENSE-MIT](./LICENSE-MIT) / [LICENSE-APACHE](./LICENSE-APACHE)).
- **Valve / CS2 extracted assets**: Excluded from code licenses; all rights belong to Valve Corporation and applicable licensors. See [ASSETS-NOTICE.md](./ASSETS-NOTICE.md).
- **Third-party notices**: Permissive third-party code attributions are recorded in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
