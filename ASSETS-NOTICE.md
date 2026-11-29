# Assets Notice

## 1. Separation of Code and Game Assets

- **Original code** in `cs2-toolkit` is dual-licensed under `MIT OR Apache-2.0` ([LICENSE-MIT](./LICENSE-MIT), [LICENSE-APACHE](./LICENSE-APACHE)).
- **Valve / Counter-Strike 2 extracted game assets** (such as radar map overview images and `vsvg_c` weapon/equipment icons) are **NOT** covered by `MIT OR Apache-2.0`.
- All intellectual property rights, trademarks, and copyrights in Counter-Strike 2 game assets belong to **Valve Corporation**.
- Inclusion or referencing of Valve-extracted assets does **not** constitute or imply any official endorsement, sponsorship, or affiliation with Valve Corporation.

## 2. Provenance Requirements

Any Valve / CS2 extracted asset bundled in future asset packages or generated via local VPK extraction scripts must record:

- **CS2 `buildId`** (and extraction date)
- **Source VPK path / asset identifier**
- **SHA-256 checksum**

## 3. Prohibited Assets

- Tournament brand assets (e.g., ESL fonts, team logos, broadcast music) must **never** be committed to `cs2-toolkit`.
- Third-party visual assets with unclear or unverified licensing must **never** be committed to `cs2-toolkit`.

## 4. Asset Provenance Registry

_(No Valve / CS2 assets are included in the repository yet. Entries will be recorded here when asset packages are introduced.)_
