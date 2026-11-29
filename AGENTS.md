# AGENTS.md

Engineering constraints for `cs2-toolkit`. Canonical architecture, data contracts, and migration rules are defined in [SPEC.md](./SPEC.md).

## 1. Anti-Overengineering Red Lines

- **Grow on demand**: Do not create empty packages, empty Rust crates, empty `data/` or `schemas/` directories, or unused language bindings ahead of actual consumers.
- **No product business logic**: Never absorb product-specific orchestration, databases, tournament rules, or purchasing policies from `Mizar`, `cs2-demo-analysis-kit`, `cs2-roundsense`, or `RivalHub`.
- **No reverse dependencies**: `cs2-toolkit` must never depend on `@cs2dak/*`, `@mizar/*`, or any downstream product package.
- **No cross-product React UI monoliths**: Share pure data models and ViewModels, not opinionated product UI components.
- **Respect domain boundaries**: Keep visibility domains (spectator vs. player) and time domains (demo tick, GOTV time, GSI receive time, broadcast time) strictly separated.

## 2. License & Asset Compliance

- **Code license**: All original code in this repository is dual-licensed under `MIT OR Apache-2.0`.
- **Pre-migration check**: Before extracting code from `AGPL-3.0` repositories (e.g., `Mizar`), verify sole authorship or permissive-license provenance, and record any third-party permissive attributions in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
- **Asset isolation**: Valve-extracted assets (radar maps, `vsvg_c` icons) are never covered by `MIT OR Apache-2.0` and must record `buildId` and SHA-256 provenance in [ASSETS-NOTICE.md](./ASSETS-NOTICE.md). Tournament brand assets and unclear-rights third-party assets are strictly prohibited.

## 3. 7-Step Cross-Repository Migration Loop

A shared module is not complete until it closes the loop in real downstream consumers ([SPEC.md §7.3](./SPEC.md)):

1. Audit original implementation behavior, edge cases, and license/asset provenance.
2. Implement in `cs2-toolkit` with Golden Fixtures.
3. Build candidate artifacts (`pnpm pack` tarball / local crate) and run standalone consumer smoke tests.
4. Integrate and verify in real downstream repositories (`Mizar` / `DAK` / `RoundSense` / `RivalHub`).
5. Publish release and pin exact versions in downstream repositories.
6. **Delete** legacy duplicate implementations, stale assets, and redundant unit tests in downstream repositories while keeping product-level integration and regression tests.
7. Freeze or provide thin forwarding shims for superseded public npm packages without deleting historical versions.

## 4. Local Verification & CI Policy

- **Local (macOS)**: Run only lightweight formatting, lint, and structure checks (`pnpm format:check`, `pnpm check:structure`). Leave full builds, full test suites, and cross-platform checks to PR CI.
- **CI**: [ci.yml](./.github/workflows/ci.yml) is a single-entry gatekeeper. Do not add workflow-level `paths` filters that leave required checks stuck in `Pending`.
- **Toolchain**: Latest stable Node.js (CI runs Node 26 LTS; `engines.node >= 24.0.0`), `pnpm@12.23.0`, Prettier.
