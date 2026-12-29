简体中文 | [English](./README.en.md)

# cs2-toolkit

[![CI](https://github.com/Starfie1d1272/cs2-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/Starfie1d1272/cs2-toolkit/actions/workflows/ci.yml)
[![License](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](./LICENSE-MIT)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org/)
[![pnpm](https://img.shields.io/badge/pnpm-12.25.1-F69220.svg)](https://pnpm.io/)

面向 Counter-Strike 2 开发者的共享基础设施，提供版本化游戏数据、官方雷达与装备素材、WebGL 2 实时/回放雷达渲染、零依赖 GSI 协议解析与接收器，以及赛事回合、经济和选手表现统计。

## 包架构

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/architecture-dark.svg" />
    <img src="./docs/architecture-light.svg" width="100%" alt="cs2-toolkit Package Architecture" />
  </picture>
</p>

## 公共包

五个稳定包已发布至 npm，独立的回放候选包可通过下方文档中的 tarball 安装。

| 包                                               | 职责                                                                                   | 版本                                                                                                                | 文档                                     |
| ------------------------------------------------ | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| [`@cs2-toolkit/game-data`](./packages/game-data) | 版本化地图校准、武器/道具元数据与竞技经济常数（零依赖）                                | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/game-data)](https://www.npmjs.com/package/@cs2-toolkit/game-data) | [README](./packages/game-data/README.md) |
| [`@cs2-toolkit/assets`](./packages/assets)       | 竞技雷达底图与装备 SVG 图标、兼容校验、图像加载器与 CLI                                | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/assets)](https://www.npmjs.com/package/@cs2-toolkit/assets)       | [README](./packages/assets/README.md)    |
| [`@cs2-toolkit/radar`](./packages/radar)         | 无框架 WebGL 2 雷达渲染核、实时呈现、回放采样、表现配置、自定义 URL 素材绑定与坐标几何 | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/radar)](https://www.npmjs.com/package/@cs2-toolkit/radar)         | [README](./packages/radar/README.md)     |
| [`@cs2-toolkit/gsi`](./packages/gsi)             | 零依赖 GSI 容错解析、玩家视角过滤、CFG 生成与 Node 接收器                              | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/gsi)](https://www.npmjs.com/package/@cs2-toolkit/gsi)             | [README](./packages/gsi/README.md)       |
| [`@cs2-toolkit/stats`](./packages/stats)         | 冻结比赛事实上的回合/经济统计、选手表现聚合与 v1 Projection                            | [![npm](https://img.shields.io/npm/v/@cs2-toolkit/stats)](https://www.npmjs.com/package/@cs2-toolkit/stats)         | [README](./packages/stats/README.md)     |
| [`@cs2-toolkit/replay`](./packages/replay)       | 无框架播放时钟、单回合雷达适配、Canvas 热图（依赖 game-data 与 radar）                 | 候选                                                                                                                | [README](./packages/replay/README.md)    |

> `@cs2-toolkit/game-data`、`@cs2-toolkit/gsi` 与 `@cs2-toolkit/stats` 为零运行时依赖；`@cs2-toolkit/radar` 与 `@cs2-toolkit/assets` 仅依赖 `@cs2-toolkit/game-data`，`radar` 不强制依赖 `assets`（可注入自定义底图与图标）。

**稳定版兼容承诺**：各公共包独立遵循 SemVer；npm 1.x 保持现有公开 API 与文档化数据契约兼容，游戏版本、快照修订和 stats 投影格式仍独立演进。详见 [SPEC.md §4.1](./SPEC.md)。

## 按需安装与快速接入

### 按开发任务选包

| 我想做什么                                                             | 推荐入口                                                                          |
| ---------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| 查询 CS2 武器价格、击杀奖励、经济常数或中英文官方名称                  | `@cs2-toolkit/game-data`                                                          |
| 将世界坐标转换为雷达坐标，或判断双层地图（Nuke / Train / Vertigo）楼层 | `@cs2-toolkit/game-data`                                                          |
| 使用官方竞技雷达底图、装备 SVG 图标，或从本地 CS2 客户端提取雷达底图   | `@cs2-toolkit/assets`                                                             |
| 构建 WebGL 2 实时观战小地图或浏览器端 2D Demo 回放                     | `@cs2-toolkit/radar`（使用自定义底图与图标时可不装 `@cs2-toolkit/assets`）        |
| 解析 CS2 GSI 数据、运行 Node.js HTTP 接收器或生成 `.cfg` 配置          | `@cs2-toolkit/gsi`                                                                |
| 汇总冻结比赛事实中的回合/经济统计、选手表现或 v1 Projection            | `@cs2-toolkit/stats`                                                              |
| 在 Python / Rust / Go 等非 JS 环境中直接消费版本化游戏数据             | [静态 JSON 快照](./packages/game-data/README.md#language-independent-json-access) |

### 安装命令

按场景仅安装所需的包，避免引入不必要的二进制素材或框架依赖：

- **查询地图校准、武器价格与经济常数**（无需素材或雷达）：

  ```bash
  npm install @cs2-toolkit/game-data
  ```

- **解析与接收 CS2 Game State Integration（GSI）**（完全独立，零外部依赖）：

  ```bash
  npm install @cs2-toolkit/gsi
  ```

- **聚合冻结比赛事实的回合、经济与选手表现统计**（零运行时依赖）：

  ```bash
  npm install @cs2-toolkit/stats
  ```

- **构建实时或回放 2D 雷达**（`@cs2-toolkit/assets` 可选，支持改用自定义素材）：

  ```bash
  npm install @cs2-toolkit/radar @cs2-toolkit/game-data @cs2-toolkit/assets
  ```

  同步精简雷达底图与核心图标至静态目录：

  ```bash
  npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
  ```

各包的完整接入示例与 API 说明请查阅对应 README：[`game-data`](./packages/game-data/README.md) · [`assets`](./packages/assets/README.md) · [`radar`](./packages/radar/README.md) · [`gsi`](./packages/gsi/README.md) · [`stats`](./packages/stats/README.md)。

## 生态项目

| 产品                                                                           | 定位                            | 已接入包                                   |
| ------------------------------------------------------------------------------ | ------------------------------- | ------------------------------------------ |
| [**Mizar**](https://github.com/Starfie1d1272/Mizar)                            | CS2 实时观战与赛事制播系统      | `game-data` · `assets` · `radar` · `gsi`   |
| [**RivalHub**](https://github.com/Starfie1d1272/RivalHub)                      | 高校电竞赛事运营与数据平台      | `game-data` · `assets` · `radar` · `stats` |
| [**RoundSense**](https://github.com/Starfie1d1272/cs2-roundsense)              | 基于只读 GSI 的玩家局内经济助手 | `game-data` · `gsi`                        |
| [**DAK Studio / DAK**](https://github.com/Starfie1d1272/cs2-demo-analysis-kit) | 赛后 Demo 分析 SDK 与本地工作台 | `game-data` · `assets` · `radar` · `stats` |

其他配套领域库与原生运行时：[**rival-rating**](https://github.com/Starfie1d1272/rival-rating)（RR 评分与 PRISM 画像）· [**cs2-demo-format**](https://github.com/Starfie1d1272/cs2-demo-format)（离线 Demo 导出契约）· [**cs2-headless-observer**](https://github.com/Starfie1d1272/cs2-headless-observer)（无头 GOTV 采集客户端）。

## 开发与检查

- 开发环境：Node.js `26.14.0`，`pnpm@12.25.1`。
- 安装依赖：`pnpm install`
- 格式化与全量检查：`pnpm format`、`pnpm check`

包发布与过期构件恢复见 [发布说明](./docs/release.md)。

## 架构与文档

- [SPEC.md](./SPEC.md)：架构边界、版本模型、合规红线与里程碑状态
- [AGENTS.md](./AGENTS.md)：工程执行约束与检查流程
- [llms.txt](./llms.txt)：面向 AI Coding Agent 的极简包目录、安装命令与静态 JSON 入口
- [docs/](./docs/)：历史跨仓设计、审计决策记录与 [Build 26879581 原始数据核验报告](./docs/evidence/build-26879581/REPORT.md)

## 许可证与素材边界

- **自有代码**：采用 `MIT OR Apache-2.0` 双许可（见 [LICENSE-MIT](./LICENSE-MIT) 与 [LICENSE-APACHE](./LICENSE-APACHE)）。
- **Valve / CS2 提取素材**：不属于代码许可范围，权利归 Valve Corporation 及适用权利人所有，详见 [ASSETS-NOTICE.md](./ASSETS-NOTICE.md)。
- **第三方声明**：宽松许可第三方代码署名记录于 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
