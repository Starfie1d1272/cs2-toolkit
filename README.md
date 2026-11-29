简体中文 | [English](./README.en.md)

# cs2-toolkit

面向 Counter-Strike 2 开发者的模块化、语言中立基础设施 Monorepo。

## 定位与生态关联

`cs2-toolkit` 用于收敛跨产品共享的 CS2 基础能力，避免地图校准、武器与经济常数、雷达绘制、GSI 接收等事实与底座在不同仓库间漂移。主要服务以下生态项目及第三方开发者：

- **Mizar**：实时观战与赛事制播
- **cs2-demo-analysis-kit（DAK）**：赛后 Demo 分析与战术研究
- **cs2-roundsense**：玩家局内经济助手
- **RivalHub**：赛事运营与数据平台
- **cs2df / cs2-headless-observer**：保持独立原生运行时仓库，按需消费 `game-data` 契约与快照

架构边界、版本模型与路线图以 [SPEC.md](./SPEC.md) 为准。

## 模块状态与安装

> `@cs2-toolkit/game-data` 已正式发布至 npm；`@cs2-toolkit/assets` 与 `@cs2-toolkit/radar`（Track 2B / 2C 候选包）已在仓库内就绪，待 Task 2D（Mizar + RivalHub 实机集成验收）完成后正式发布 `0.1.0`。其余模块按真实下游需求分阶段落地，不提前创建空包。

```bash
npm install @cs2-toolkit/game-data
# or
pnpm add @cs2-toolkit/game-data
```

| 模块                                             | 定位                                                | 当前状态                                                              |
| ------------------------------------------------ | --------------------------------------------------- | --------------------------------------------------------------------- |
| [`@cs2-toolkit/game-data`](./packages/game-data) | 版本化地图校准、武器与经济常数快照（JSON + Schema） | 已发布（[npm](https://www.npmjs.com/package/@cs2-toolkit/game-data)） |
| [`@cs2-toolkit/assets`](./packages/assets)       | 独立可选的雷达底图/图标与本地 VPK 提取工具          | 候选包已就绪（待 2D 实机验收后发版 `0.1.0`）                          |
| [`@cs2-toolkit/radar`](./packages/radar)         | 数据源无关的 WebGL 2 雷达渲染核、回放采样与坐标投影 | 候选包已就绪（待 2D 实机验收后发版 `0.1.0`）                          |
| `@cs2-toolkit/gsi`                               | GSI 协议校验、接收器与录制底座                      | 规划中（未发布）                                                      |
| `@cs2-toolkit/economy`                           | 确定性经济规则与下回合现金预测纯函数                | 规划中（未发布）                                                      |
| `crates/spatial` / `crates/desktop`              | 经基准与边界审计验证后的 Rust 原生扩展（按需）      | 待评估（未立项）                                                      |

## 开发与轻量检查

- 环境要求：Node.js `>=24.0.0`（CI 使用 Node 26 LTS），`pnpm@12.23.0`。
- 安装依赖：`pnpm install`
- 格式化与检查：`pnpm format`、`pnpm check`

## 许可证与素材边界

- **自有代码**：采用 `MIT OR Apache-2.0` 双许可（见 [LICENSE-MIT](./LICENSE-MIT) 与 [LICENSE-APACHE](./LICENSE-APACHE)）。
- **Valve / CS2 提取素材**：不属于代码许可范围，权利归 Valve Corporation，详见 [ASSETS-NOTICE.md](./ASSETS-NOTICE.md)。
- **第三方声明**：宽松许可第三方代码与资源署名记录于 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
