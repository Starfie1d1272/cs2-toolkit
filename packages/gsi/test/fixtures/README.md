# GSI Golden Fixtures

All fixtures in this directory are authored by the repository maintainer (re-licensed under `MIT OR Apache-2.0`) and contain zero proprietary tournament or user-identifying data.

- **Synthetic protocol fixtures**:
  - `spectator-full.json` — Observer full-block frame (including `round_totaldmg`, `timeouts_remaining`, `timeouts_used`, `previously`, `added: true`).
  - `bot-short-id.json` — Bot short numeric string ID (`"309"`) and `defusekit`.
  - `health-c4-preview-zero.json` — Lethal `health_c4_preview: 0` preservation.
  - `main-menu-empty.json` — Empty root object (`{}`) when in main menu.
  - `degraded-fields.json` — Partial field/enum errors for L2 block-level degradation.
  - `over-64-diagnostics.json` — >64 diagnostics truncation with post-cap degraded blocks.
  - `player-view.json` — Normal player frame without spectator-only blocks.
- **Minimal real-world reproduction fixture**:
  - `rc25-holstered-c4.json` — Minimal reproduction of a real CS2 GSI frame where `bomb.state` is `"dropped"` while a T player still carries `weapon_c4` with `state: "holstered"` (migrated from Mizar `telemetry-gsi` under maintainer authorship).
