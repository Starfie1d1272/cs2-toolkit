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

> `@cs2-toolkit/game-data` is now published on npm; remaining modules will be introduced on demand when backed by real consumers.

```bash
npm install @cs2-toolkit/game-data
# or
pnpm add @cs2-toolkit/game-data
```

| Module                                           | Scope                                                                    | Status                                                                  |
| ------------------------------------------------ | ------------------------------------------------------------------------ | ----------------------------------------------------------------------- |
| [`@cs2-toolkit/game-data`](./packages/game-data) | Versioned map calibration, weapon, and economy snapshots (JSON + Schema) | Published ([npm](https://www.npmjs.com/package/@cs2-toolkit/game-data)) |
| `@cs2-toolkit/assets`                            | Optional radar/icon assets and local VPK extraction tooling              | Planned (unpublished)                                                   |
| `@cs2-toolkit/radar`                             | Data-source-agnostic 2D radar rendering core (Canvas / WebGL)            | Planned (unpublished)                                                   |
| `@cs2-toolkit/gsi`                               | GSI payload validation, receiver, and recording primitives               | Planned (unpublished)                                                   |
| `@cs2-toolkit/economy`                           | Deterministic economy rules and next-round cash prediction               | Planned (unpublished)                                                   |
| `crates/spatial` / `crates/desktop`              | Rust crates gated on benchmark and duplication audits                    | Pending evaluation                                                      |

## Development & Lightweight Checks

- Requirements: Node.js `>=24.0.0` (CI runs Node 26 LTS), `pnpm@12.23.0`.
- Install dependencies: `pnpm install`
- Format and check: `pnpm format`, `pnpm check`

## Licensing & Asset Boundaries

- **Original code**: Dual-licensed under `MIT OR Apache-2.0` ([LICENSE-MIT](./LICENSE-MIT) / [LICENSE-APACHE](./LICENSE-APACHE)).
- **Valve / CS2 extracted assets**: Excluded from code licenses; all rights belong to Valve Corporation. See [ASSETS-NOTICE.md](./ASSETS-NOTICE.md).
- **Third-party notices**: Permissive third-party attributions are tracked in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
