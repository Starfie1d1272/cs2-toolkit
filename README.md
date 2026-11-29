# cs2-toolkit

_Modular, language-neutral infrastructure for Counter-Strike 2 developers._

`cs2-toolkit` is the shared foundational monorepo for Counter-Strike 2 developer tooling and applications (including `Mizar`, `cs2-demo-analysis-kit`, `cs2-roundsense`, `RivalHub`, `cs2df`, and third-party consumers).

## Principles

- **Grow on demand**: Modules are added only when backed by real downstream consumers—no empty packages, empty crates, or speculative abstractions.
- **Language-neutral 4-tier ladder**:
  - **L1 Data-neutral**: Versioned JSON + JSON Schema for objective game facts.
  - **L2 Semantic-neutral**: Explicit specifications, cross-language Golden Fixtures, and lightweight TypeScript packages.
  - **L3 Implementation-neutral**: Rust crates for compute-heavy or OS-native workloads.
  - **L4 Process-neutral**: Standalone CLIs and JSONL streams.
- **Subtraction first**: Never duplicate official Valve data; downstream migrations are complete only when legacy duplicate code is removed.
- **Historical fidelity**: Immutable versioned snapshots prevent rule updates from silently altering historical demo analysis.

For the full frozen v1.0 architecture baseline, migration rules, and roadmap, see [SPEC.md](./SPEC.md). For contributor and agent engineering rules, see [AGENTS.md](./AGENTS.md).

## Licensing & Asset Boundaries

- **Own code**: Dual-licensed under `MIT OR Apache-2.0` ([LICENSE-MIT](./LICENSE-MIT) / [LICENSE-APACHE](./LICENSE-APACHE)).
- **Valve / CS2 extracted assets**: Strictly excluded from code licenses; rights belong to Valve Corporation. See [ASSETS-NOTICE.md](./ASSETS-NOTICE.md).
- **Third-party notices**: Attributions for permissive third-party code and assets are tracked in [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
