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

> `@cs2-toolkit/game-data`、`@cs2-toolkit/assets`、`@cs2-toolkit/radar` 与 `@cs2-toolkit/gsi` 均已正式发布至 npm。其余模块按真实下游需求分阶段落地，不提前创建空包。

```bash
npm install @cs2-toolkit/game-data @cs2-toolkit/assets @cs2-toolkit/radar @cs2-toolkit/gsi
# or
pnpm add @cs2-toolkit/game-data @cs2-toolkit/assets @cs2-toolkit/radar @cs2-toolkit/gsi
```

| 模块                                             | 定位                                                                    | 当前状态                                                                      |
| ------------------------------------------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| [`@cs2-toolkit/game-data`](./packages/game-data) | 版本化地图校准、武器与经济常数快照（JSON + Schema）                     | 已发布 `0.1.1`（[npm](https://www.npmjs.com/package/@cs2-toolkit/game-data)） |
| [`@cs2-toolkit/assets`](./packages/assets)       | 独立可选的雷达底图/图标与本地 VPK 提取工具                              | 已发布 `0.1.0`（[npm](https://www.npmjs.com/package/@cs2-toolkit/assets)）    |
| [`@cs2-toolkit/radar`](./packages/radar)         | 数据源无关的 WebGL 2 雷达渲染核、回放采样与坐标投影                     | 已发布 `0.1.0`（[npm](https://www.npmjs.com/package/@cs2-toolkit/radar)）     |
| [`@cs2-toolkit/gsi`](./packages/gsi)             | 零依赖 GSI 容错解析、视角隔离、CFG 生成与 Node 接收器（`.` / `./node`） | 已发布 `0.1.0`（[npm](https://www.npmjs.com/package/@cs2-toolkit/gsi)）       |
| `@cs2-toolkit/economy`                           | 确定性经济规则纯函数                                                    | 已收敛暂缓发包（等待第二消费者，先由 RoundSense 内部解耦）                    |
| `crates/spatial`                                 | DAK 空间算子 Rust 候选（Track 4）                                       | 改道 DAK 内部基线与纯 TS 优化（原 Track 5 `crates/desktop` 已审计取消）       |

## Quick Start（推荐接入方式）

先通过 CLI 将雷达底图与核心图标同步到静态资源目录：

```bash
npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
```

在 React 应用中推荐使用 `loadAssetProvider()` 与 `useRealtimeRadarSource()` 完成资源加载与实时帧接线：

```tsx
import { useEffect, useState } from 'react';
import { getLatestSnapshot, getMap } from '@cs2-toolkit/game-data';
import {
  checkMapAssetCompatibility,
  loadAssetProvider,
  type RadarAssetProvider,
} from '@cs2-toolkit/assets';
import { cleanTheme, type RadarViewSource } from '@cs2-toolkit/radar';
import { RadarView, useRealtimeRadarSource } from '@cs2-toolkit/radar/react';

function LiveRadar({ feed, paused }: { feed: RadarViewSource; paused?: boolean }) {
  const [provider, setProvider] = useState<RadarAssetProvider | null>(null);

  useEffect(() => {
    void loadAssetProvider({ baseUrl: '/assets/cs2' }).then(setProvider);
  }, []);

  const radarSource = useRealtimeRadarSource({ source: feed, paused });
  const mapDef = getMap(getLatestSnapshot(), 'de_mirage')!;
  const compat = provider ? checkMapAssetCompatibility(mapDef, provider) : null;

  return (
    <RadarView
      source={radarSource}
      assetProvider={provider}
      verifiedAssets={compat?.verifiedAssets ?? null}
      theme={cleanTheme}
      paused={paused}
    />
  );
}
```

- **无头 / 非 React 场景**：可直接使用 `@cs2-toolkit/radar` 的 `createRadarRenderer`、`RealtimePresenter` 与 `ReplaySampler`（零 React 依赖），详见 [packages/radar/README.md](./packages/radar/README.md)。
- **GSI 协议解析与接收**：`@cs2-toolkit/gsi` 根入口提供纯 JS 解析、`toPlayerView` 与 `renderGsiCfg`（浏览器 / Node 通用），`@cs2-toolkit/gsi/node` 提供 `createGsiReceiver`、Token 校验与双时钟采样，详见 [packages/gsi/README.md](./packages/gsi/README.md)。

## 开发与轻量检查

- 环境要求：Node.js `>=24.0.0`（CI 使用 Node 26 LTS），`pnpm@12.23.0`。
- 安装依赖：`pnpm install`
- 格式化与检查：`pnpm format`、`pnpm check`

## 许可证与素材边界

- **自有代码**：采用 `MIT OR Apache-2.0` 双许可（见 [LICENSE-MIT](./LICENSE-MIT) 与 [LICENSE-APACHE](./LICENSE-APACHE)）。
- **Valve / CS2 提取素材**：不属于代码许可范围，权利归 Valve Corporation，详见 [ASSETS-NOTICE.md](./ASSETS-NOTICE.md)。
- **第三方声明**：宽松许可第三方代码与资源署名记录于 [THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md)。
