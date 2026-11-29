# Assets Notice

## 1. 自有代码与游戏素材的许可隔离

- **自有代码**：`cs2-toolkit` 内的所有原创代码采用 `MIT OR Apache-2.0` 双许可（见 [LICENSE-MIT](./LICENSE-MIT) 与 [LICENSE-APACHE](./LICENSE-APACHE)）。
- **Valve / Counter-Strike 2 提取素材**：雷达底图、`vsvg_c` 武器与道具图标等游戏素材**不适用** `MIT OR Apache-2.0` 代码许可；相关知识产权、商标与版权归 **Valve Corporation** 所有。
- 本仓库对 Valve 提取素材的引用、工具支持或元数据记录，**不代表也不构成** Valve Corporation 的官方背书、赞助或关联关系。

## 2. 三类素材动作边界

1. **用户本地 VPK 提取**：保留本地提取脚本路线，由使用者在遵守 Valve 适用条款的前提下自行从本地 CS2 客户端提取。
2. **Toolkit 随包分发 Valve 提取底图/图标**：若后续独立素材包需随包分发 Valve 提取底图或图标，**须先核对适用授权与分发条件**；每份素材必须记录 CS2 `buildId`、提取来源路径与 SHA-256 provenance，并在本文件中明确排除出 `MIT OR Apache-2.0` 代码许可。
3. **第三方字体 / 图标 / 品牌资源**：未取得明确、可验证的兼容分发许可前，**严禁迁入 `cs2-toolkit`**（包括但不限于赛事品牌资产、队伍 Logo、未授权或权利不明的第三方图集）。

## 3. 素材 Provenance 登记表

| CS2 Build  | 素材目录                                                                                      | 来源和哈希                                                               |
| ---------- | --------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `26879581` | `assets/cs2/build-26879581/` 下的 `radar/` 收录 57 张雷达 PNG，`icons/` 收录 101 张装备 SVG。 | [assets-manifest.json](./assets/cs2/build-26879581/assets-manifest.json) |

本次素材来自 Windows 本机 CS2 的主 VPK、Pool Day 地图 VPK 和随 Steam Depot 下发的社区地图包。清单逐项登记底图、房间、变体、占位和装备图标的来源。相关权利归 Valve Corporation 及其许可方所有，排除在本仓库 `MIT OR Apache-2.0` 代码许可之外。
