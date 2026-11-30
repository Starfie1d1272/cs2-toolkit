简体中文 | [English](./README.en.md)

# cs2-toolkit

[![](https://github.com/Starfie1d1272/cs2-toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/Starfie1d1272/cs2-toolkit/actions/workflows/ci.yml)
[![](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue.svg)](./LICENSE-MIT)
[![](https://img.shields.io/badge/node-%3E%3D24.0.0-brightgreen.svg)](https://nodejs.org/)
[![](https://img.shields.io/badge/pnpm-12.23.0-F69220.svg)](https://pnpm.io/)

面向 Counter-Strike 2 开发者的共享基础设施，提供版本化游戏数据、官方雷达与装备素材、WebGL 2 实时/回放雷达渲染，以及零依赖 GSI 协议解析与接收器。

## 公共包

四个公共包均已正式发布至 npm，彼此低耦合，可按实际需求独立安装：

| 包                                               | 职责                                                      | 版本                                                                                                             | 文档                                     |
| ------------------------------------------------ | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| [`@cs2-toolkit/game-data`](./packages/game-data) | 版本化地图校准、武器/道具元数据与竞技经济常数（零依赖）   | [![](https://img.shields.io/npm/v/@cs2-toolkit/game-data)](https://www.npmjs.com/package/@cs2-toolkit/game-data) | [README](./packages/game-data/README.md) |
| [`@cs2-toolkit/assets`](./packages/assets)       | 竞技雷达底图与装备 SVG 图标、兼容校验、图像加载器与 CLI   | [![](https://img.shields.io/npm/v/@cs2-toolkit/assets)](https://www.npmjs.com/package/@cs2-toolkit/assets)       | [README](./packages/assets/README.md)    |
| [`@cs2-toolkit/radar`](./packages/radar)         | 无框架 WebGL 2 雷达渲染核、实时呈现、回放采样与坐标几何   | [![](https://img.shields.io/npm/v/@cs2-toolkit/radar)](https://www.npmjs.com/package/@cs2-toolkit/radar)         | [README](./packages/radar/README.md)     |
| [`@cs2-toolkit/gsi`](./packages/gsi)             | 零依赖 GSI 容错解析、玩家视角过滤、CFG 生成与 Node 接收器 | [![](https://img.shields.io/npm/v/@cs2-toolkit/gsi)](https://www.npmjs.com/package/@cs2-toolkit/gsi)             | [README](./packages/gsi/README.md)       |

> `@cs2-toolkit/game-data` 与 `@cs2-toolkit/gsi` 为零运行时依赖；`@cs2-toolkit/radar` 与 `@cs2-toolkit/assets` 仅依赖 `@cs2-toolkit/game-data`，`radar` 不强制依赖 `assets`（可注入自定义底图与图标）。

## 按需安装与快速接入

按场景仅安装所需的包，避免引入不必要的二进制素材或框架依赖：

- **查询地图校准、武器价格与经济常数**（无需素材或雷达）：

  ```bash
  npm install @cs2-toolkit/game-data
  ```

- **解析与接收 CS2 Game State Integration（GSI）**（完全独立，零外部依赖）：

  ```bash
  npm install @cs2-toolkit/gsi
  ```

- **构建实时或回放 2D 雷达**（`@cs2-toolkit/assets` 可选，支持改用自定义素材）：

  ```bash
  npm install @cs2-toolkit/radar @cs2-toolkit/game-data @cs2-toolkit/assets
  ```

  同步精简雷达底图与核心图标至静态目录：

  ```bash
  npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
  ```

各包的完整接入示例与 API 说明请查阅对应 README：[`game-data`](./packages/game-data/README.md) · [`assets`](./packages/assets/README.md) · [`radar`](./packages/radar/README.md) · [`gsi`](./packages/gsi/README.md)。

## 生态项目

- **Mizar**：实时观战与赛事制播
- **cs2-demo-analysis-kit（DAK）**：赛后 Demo 分析与战术研究
- **cs2-roundsense**：玩家局内经济助手
- **RivalHub**：赛事运营与数据平台
- **cs2df / cs2-headless-observer**：独立原生运行时仓库，按需消费 `game-data` 契约与快照

## 开发与检查

- 环境要求：Node.js `>=24.0.0`（CI 运行 Node 26 LTS），`pnpm@12.23.0`。
- 安装依赖：`pnpm install`
- 格式化与全量检查：`pnpm format`、`pnpm check`

## 架构与文档

- [SPEC.md](./SPEC.md)：架构边界、版本模型、合规红线与当前状态
- [AGENTS.md](./AGENTS.md)：工程执行约束与检查流程
- [docs/](./docs/)：历史跨仓设计、审计决策记录与 [Build 26879581 原始数据核验报告](./docs/evidence/build-26879581/REPORT.md)

## 许可证与素材边界

- **自有代码**：采用 `MIT OR Apache-2.0` 双许可（见 [LICENSE-MIT](./LICENSE-MIT) 与 [LICENSE-APACHE](./LICENSE-APACHE)）。
- **Valve / CS2 提取素材**：不属于代码许可范围，权利归 Valve Corporation 及适用权利人所有，详见 [ASSETS-NOTICE.md](./ASSETS-NOTICE.md)。
- **第三方声明**：宽松许可第三方代码署名记录于 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
