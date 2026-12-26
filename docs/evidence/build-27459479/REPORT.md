# December 2026 build compatibility

Audit date: 2026-12-26. Baseline: [Build 26879581](../build-26879581/REPORT.md), Steam App 730.

| Steam build | Client / Server version | Patch version | Source revision |
| ----------- | ----------------------- | ------------- | --------------- |
| 26879581    | 2000950                 | 1.42.0.1      | 11268945        |
| 27045800    | 2000951                 | 1.42.0.1      | 11288028        |
| 27215354    | 2000952                 | 1.42.0.1      | 11314713        |
| 27425232    | 2000954                 | 1.42.0.2      | 11344699        |
| 27459479    | 2000955                 | 1.42.0.2      | 11349698        |

Fixed GameTracking commits are recorded in [the verified alias registry](../verified-build-aliases.json). The Windows installed app manifest and steam.inf both confirmed the latest listed build. [Full upstream comparison](https://github.com/SteamTracking/GameTracking-CS2/compare/10495120218488f938b2ad7b574b314f87b6e10c...980913a311f4f425dc4fdd2f01571d135aa04472); [Valve update notes](https://www.counter-strike.net/news/CS2?l=english).

## Domain evidence

- Five fixed public commits have identical path, CRC and byte length for all 24 primary VPK overview files, 48 radar textures and 101 equipment SVG entries. The Pool Day and three community addon source archives retain their Steam depot hashes, covering the other four overviews and nine radar textures. The three changed map archives (Cache, Mirage, Inferno) concern map geometry; the Toolkit calibration and radar inputs are unchanged.
- Compiled weapons VData CRC and decompiled text match. Game modes, competitive/TMM/offline/rush and server default CFGs match. All five ConVar dump blobs match. Gameinfo changes affect interpolation and shader compression, not the exported economic constants.
- The complete items_game patch (+477/-1 lines, 23 hunks) concerns service medals, armory/shop pricing, tournament standings and champion stickers/capsules; the exported equipment IDs, loadout and prefab fields are unchanged.
- English resource changes concern stickers, medals, shop and data-center strings. The simplified Chinese container changed; its full localized text was not available in this tracking mirror, so exact localization parity is unverified. The independent SDK display catalog remains unchanged and outside the historical snapshot hash.

The four verified aliases point to the same frozen snapshot and content hash. This covers only the explicitly listed public builds; later builds, beta branches and unrelated Workshop content require separate evidence.
