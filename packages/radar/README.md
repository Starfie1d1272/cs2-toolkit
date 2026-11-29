# @cs2-toolkit/radar

Framework-agnostic WebGL 2 Counter-Strike 2 radar renderer, real-time presenter, deterministic replay sampler, and coordinate geometry.

## Entrypoints

- `@cs2-toolkit/radar`: `createRadarRenderer`, `RealtimePresenter`, `ReplaySampler` / `sampleReplayState`, `cleanTheme` / `broadcastTheme`, and core types. Zero React dependency, zero binary assets.
- `@cs2-toolkit/radar/geometry`: Forward world/canvas projection, configurable multi-floor/crop layouts (`clean`, `broadcast`, `canonical`), and inverse pointer picking (`clientPointToNormalized`).
- `@cs2-toolkit/radar/react`: Optional lightweight `<RadarView>` React wrapper (`react >= 18` optional peer dependency).

## License

Dual-licensed under `MIT OR Apache-2.0`. See [LICENSE-MIT](./LICENSE-MIT), [LICENSE-APACHE](./LICENSE-APACHE), and [THIRD-PARTY-NOTICES.md](../../THIRD-PARTY-NOTICES.md).
