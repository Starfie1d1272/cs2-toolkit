# Track 2（Radar & Assets）跨仓库调研收敛与设计基线

> **状态**：Track 2B/2C 已正式发布（`@cs2-toolkit/assets@0.1.0`、`@cs2-toolkit/radar@0.1.0`），Track 2D（Mizar #1069、RivalHub #1606）已完成闭环；Track 2E 已并入 DAK 专项独立推进。
> **文档性质**：历史跨仓调研与架构决策记录，保留原始候选接口与实施计划作为决策依据；当前公开 API 与接入方式以 [assets README](../packages/assets/README.md) 与 [radar README](../packages/radar/README.md) 为准。
> **规范依据**：[SPEC.md](../SPEC.md)（v1.0 冻结基线）、[AGENTS.md](../AGENTS.md) 与 [ASSETS-NOTICE.md](../ASSETS-NOTICE.md)  
> **上游前置状态**：Track 1（M1）已全部闭环（`@cs2-toolkit/game-data@0.1.1` 已正式发布，Mizar PR #1068 与 RoundSense PR #25 均已合入）。  
> **更新日期**：2026-11-30

---

## 1. 核心结论与架构原则

Track 1 解决的是多产品重复维护**客观游戏事实**的问题；Track 2 解决的是多产品重复维护**官方视觉素材与 2D 雷达呈现能力**的问题。

经过跨 6 个仓库的源码实查与三轮对抗性评审，核心结论高度收敛：**不从零重写雷达渲染核，不引入重型第三方引擎（PixiJS / Konva / WebGPU / Rust GPU），也不将公共雷达膨胀为通用地图可视化框架**。最佳路径是继承 Mizar 在 PR #1044 已落地的 WebGL 2 渲染与展示底座，剥离 React、赛事品牌素材与宿主时钟耦合，拆分为 `@cs2-toolkit/assets` 与 `@cs2-toolkit/radar` 两个边界清晰的公共包，并按「Mizar + RivalHub 实时首闭环 → DAK 回放与静态几何第二闭环」推进。

### 1.1 六条不可动摇的架构原则

1. **唯一游戏事实源**：坐标校准、楼层阈值与物品标准身份全部消费 `@cs2-toolkit/game-data`，不在 Assets 或 Radar 中重复维护。
2. **唯一官方素材生产链**：一套固定工具链提取、一次哈希校验、多产品消费，消除跨仓库冗余与字节漂移。
3. **唯一动态雷达渲染核**：继承 Mizar WebGL 2 主渲染路径，不提前建设第二套完整绘制后端。
4. **时间域与信息质量显式分离**：实时流插值/外推与离线回放确定性 Seek 在渲染输入层解耦；显式保留 `unknown` 与覆盖范围语义，不将缺失信息误判为实体消失。
5. **产品策略与分析模型留在宿主**：赛事品牌、直播连接/水位线、回放 UI/控制条、DAK 热力图统计与空间分析算法严禁迁入 Toolkit。
6. **真实消费者驱动抽象**：没有两处以上真实重复，不提前建设插件系统、通用图层框架或全局上下文管理。

### 1.2 Track 2 成功与否的三个朴素衡量指标

- Valve 更新地图或武器图标后，是否只需在 Toolkit 维护一次？
- Mizar 优化雷达渲染或特效后，RivalHub 与 DAK 是否都能直接受益？
- 迁移闭环后，Mizar、RivalHub、DAK 三仓合计维护的代码与素材是否净减少？

---

## 2. 跨仓库现状盘点与已证实证据

### 2.1 六仓现状与复用边界

| 仓库                        | 调研基线                                   | 当前雷达 / 地图现状                                                                                                                                                                                             | Track 2 定位与边界                                                                                      |
| --------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| **`cs2-toolkit`**           | `bbc9807`（Track 1 闭环）                  | `@cs2-toolkit/game-data@0.1.1` 已提供 10 图校准、`worldToNormalized`、`classifyMapLayer` 及三类底图哈希锚点                                                                                                     | 承接 `@cs2-toolkit/assets` 与 `@cs2-toolkit/radar`                                                      |
| **`Mizar`**                 | `8ccb7cb5` / #1068 已合入                  | `@mizar-hud/radar-view` 已完成 WebGL 2 实例化重构（`webgl-renderer.ts` 815 行、`texture-cache.ts` 252 行、`presentation.ts` 864 行），但与 React 19、ESL 权利不明素材、静态资源表及祖先 `MutationObserver` 耦合 | **首要代码来源 + 首个闭环消费者**；保留 `packages/radar` 业务投影、OBS 诊断与 ESL 宿主主题              |
| **`RivalHub`**              | `8f85c522`                                 | `MatchRadar.tsx` 精确锁版消费 `@mizar-hud/radar-view@0.1.0`，通过 `prepare-radar-assets.mjs` 复制素材至 `public/vendor/radar/0.1.0/` 并硬编码路径；地图统计页无独立 2D 画布                                     | **首个闭环消费者**；保留 `live-viewer-state` 水位线与 3s/10s 新鲜度策略，消除版本路径硬编码与手写预加载 |
| **`DAK`**                   | `37fad9ec` / `625cd10`                     | `ReplayViewer.tsx` 用 8 Hz `setInterval` + DOM/SVG 驱动回放；`HeatmapCanvas` 与 `RadarFieldCanvas` 用 Canvas 2D；`MapAnnotationCanvas` 用 DOM 拾取；仓库内存在两份重复 1.8 MB 漂移底图                          | **第二闭环消费者**；回放舞台升级至共享渲染核，热力图/覆盖场/标注复用底图与几何，保留统计与空间算法      |
| **`cs2-demo-format`**       | `095b2994`（包 v5.0.0 / 数据 Schema v3.1） | 提供列式 8 Hz 回放采样、投射物轨迹、`grenades.json`（含 `firePoints`）、`shots.json` 等显式事件；已知缺口：`manifest.json` 未透传 `patch_version`                                                               | 独立仓库；为 DAK 确定性回放与显式事件提供上游输入                                                       |
| **`cs2-headless-observer`** | `293fbd90`                                 | `managed-json/3` 严格隔离 `committedTick`、`eventTick`、`residenceUs` 与 `discontinuity`；暂停语义存在 `unknown`                                                                                                | 独立仓库；宿主完成时间对齐后，再将结果交给雷达                                                          |

### 2.2 已证实的跨仓重复、漂移与性能事实

1. **底图冗余与字节漂移（已实证）**：
   - Mizar 与 DAK 各自维护 13 张 1024×1024 雷达底图 PNG（约 1.8 MB/份），其中 DAK 在 `apps/dak-studio/public/maps/radars/` 与 `python/src/cs2dak/studio_web/maps/radars/` 甚至存了两份重复副本。
   - 交叉比对显示：Mizar 与 DAK 的 13 张底图中仅 5 张 PNG 字节一致，其余 8 张不同，且 DAK 缺少 `buildId` / `vtexSha256` 来源记录。
2. **源纹理一致但 PNG 编码漂移（双仓独立复核已实证）**：
   - 对比 `cs2-toolkit`（Build `26879581`）`maps.json` 与 Mizar（Build `25218825`）`radar-maps.json` 的 10 张标准地图（13 个图层）：**Valve 源纹理 `vtexSha256` 13/13 完全一致，但转换后的 `pngSha256` 0/13 一致**。
   - 结论：不能仅依赖包含 `pngSha256` 的严格字节哈希作为唯一渲染兼容判据，否则升级编码器或重压缩 PNG 会引发大面积假性不兼容。
3. **Mizar 成熟展示与渲染细节（不可丢失）**：
   - 烟雾 9-lobe 程序化云团 + 正 `effectTimeSeconds` 展开确认 + `1/64s` 寿命抖动容忍；
   - 燃烧弹投射物 → 火焰交接抑制重复退出动画；
   - 64 点有损轨迹简化（注意：**仅作视觉绘制压缩，绝不可覆盖 DAK 原始分析轨迹**）；
   - 有界状态（64 玩家 / 128 道具 / 512 火焰 / 64 条 LRU 纹理缓存）与 `0-9AB` 共享字形图集；
   - `hasActiveMotion()` 静止零空转、`visibilitychange` 停帧、`webglcontextlost/restored` 与完整 `dispose()` 生命周期。
4. **隐藏宿主性能隐患（双仓源码复核已实证）**：
   - Mizar `packages/radar-view/src/Radar.tsx` 在挂载时遍历从 `<canvas>` 到 `<html>` 的所有祖先节点注册 `MutationObserver`，任意祖先属性变动均触发 `invalidateSurface()` 与 `getComputedStyle()` 重绘。迁入复杂 DOM 页面（RivalHub Next.js / DAK Studio）时存在破坏“静止零空转”的风险，公共包必须移除。
5. **性能证据分级（反过度乐观红线）**：
   - **已证实**：Mizar Issue #149 记录旧 Canvas 2D 路线在 Windows 下存在 633.4 ms / 912 ms 回调长间隔与 207.53 ms GPU readback span；PR #1044 已合入 WebGL 2 实例化批处理、字形共享与静止停帧并通过 Chromium + SwiftShader 验证。
   - **尚未证实**：WebGL 2 在真实 Windows + OBS 长时间直播下的 GPU/CPU 改善幅度、RivalHub 线上 `0.1.0` 制品实际运行状态、移动端 Safari 稳定性与 DAK 迁移后的实测帧率。上述均列为 Task 2D/2E 的实机验收项，不预先宣称结论。

---

## 3. 三轮对抗讨论的核心收敛与架构裁剪

为避免后续实施重新发散，下表冻结三轮评审的最终取舍：

| 议题                       | 最终裁决                                                                               | 决策依据                                                                                                                                                                                                                                 |
| -------------------------- | -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **渲染引擎路线**           | **继承 Mizar WebGL 2，不迁 PixiJS / WebGPU / Rust GPU**                                | 已有 815 行成熟实例化批处理核；对 ~60 实体场景迁移重引擎收益为负                                                                                                                                                                         |
| **Canvas 2D 第二后端**     | **第一版不做完整双后端；必做 L0 显式降级信号**                                         | 当前三产品均为单实例动态雷达；同一 `<canvas>` 不能切换 context 类型，双后端意味着双倍维护债。初始化失败或不可恢复丢失时通过明确诊断回调通知宿主降级，待移动端实测确有必要再评估                                                          |
| **静态图层与插件框架**     | **第一版不做 `/layers`（Heatmap / GridField）与 `RadarLayerPlugin`**                   | 热力图与控图覆盖场目前仅 DAK 使用；只共享 `geometry`（正向投影、视口变换、`clientPointToNormalized` 反向拾取）与官方底图                                                                                                                 |
| **时间与回放模型**         | **拆分 Realtime Presenter 与 Replay Sampler，共享 `RadarRenderState`**                 | 单帧 `setFrame()` 无法实现确定性双向 Seek；严禁混用递送序号 `sequence` 与逻辑时间 `timeMs`                                                                                                                                               |
| **显式事件 vs 状态推断**   | **按视觉效果单一权威生产者，不做渲染器内跨源去重机**                                   | 跨源时间窗去重会把时间域对齐逻辑偷渡回渲染层；全局单一布尔开关在 GSI + Observer 混合源下又过粗                                                                                                                                           |
| **地图兼容哈希**           | **保留 `game-data` 严格哈希，补充结构化语义兼容校验**                                  | 摒弃无类型 `calibrationKey: string`；语义兼容需同时核验 `calibrationSha256` + 全部必需楼层 `vtexSha256` + 尺寸/图层/无几何变形转换，支持显式 `custom` 声明                                                                               |
| **官方素材纳入与隔离边界** | **官方提取素材直接放入本仓库与 `@cs2-toolkit/assets`（开箱即用），与代码许可严格隔离** | RivalHub 等公网产品与外部消费者无法要求访客本地装 CS2，素材必须随仓库/独立资产包开箱可用；通过 `ASSETS-NOTICE.md` 与 `coveredByToolkitCodeLicense: false` 明确排除出 `MIT OR Apache-2.0`，核心 `game-data` 与 `radar` 包保持零二进制素材 |
| **第三方素材与许可迁移**   | **清出 3 项 ESL 素材；Mizar 代码重新授权已确认**                                       | `playerBg.png`、`shootFire.png`、`legend-bold.woff2` 全部剔除出公共包；已确认 `Mizar/packages/radar-view` 与提取脚本待迁代码可按 `MIT OR Apache-2.0` 重新授权（保留 `M3MONs/CS2-HUD` MIT 署名）                                          |
| **主题与宿主 DOM 监听**    | **删除祖先 `MutationObserver`，改用显式结构化 `setTheme()`**                           | 隔离尺寸变化、主题变化与数据变化三条生命周期                                                                                                                                                                                             |
| **性能验收标准**           | **改为实测基线驱动与 A/B 对比，废除拍脑袋硬门槛**                                      | 不把无基线支撑的 `25 KB` / `16 ms` / `SSIM >= 0.995` 写成僵化阻塞条件                                                                                                                                                                    |

---

## 4. 公共包架构与核心契约（候选基线）

> 注：本节接口为 Task 2B/2C 的候选设计基线，具体字段命名与导出细节允许在真实消费者验证后微调，不写入 `SPEC.md` 锁死。

### 4.1 包拓扑与单向依赖

```text
@cs2-toolkit/game-data          (已发布：纯 JSON + 投影/楼层/哈希纯函数，零依赖)
        ▲
        ├────────────────────────────────────┐
        │                                    │
@cs2-toolkit/assets                  @cs2-toolkit/radar
(官方素材包 + 清单/校验/Provider/CLI) (无框架 WebGL 2 核心，零二进制素材)
 ├── .          (契约、校验、Provider)  ├── .          (Renderer、Presenter、Sampler 契约、Theme)
 ├── ./manifest (构建工具元数据)        ├── ./react    (轻量 React 封装 <RadarView>)
 ├── files      (已提取官方 PNG / SVG)  └── ./geometry (视口变换、多楼层裁剪、clientPointToNormalized)
 └── CLI        (extract / sync)
        ▲                                    │
        └────────── 可选资源注入 ─────────────┘
```

- **严禁反向依赖**：`game-data` 不依赖任何渲染或素材包；`assets` 不依赖 `radar`；`radar` 与 `assets` 均严禁依赖任何下游产品包。
- **按需生长**：不提前建空包或多余子入口；内部渲染实现先保持私有，避免过早冻结过多公共 API。

### 4.2 资源生命周期分层：Assets Loader ≠ GPU Texture Cache

- **可跨实例共享层（`@cs2-toolkit/assets` / `AssetProvider`）**：资源 manifest、飞行中（in-flight）下载 Promise、已解码图像（`HTMLImageElement` / `ImageBitmap`）、加载状态与 URL 解析。
- **单上下文私有层（`WebGL2RadarRenderer` 内部 `RadarTextureCache`）**：`WebGLTexture` 严格归属于单个 `WebGL2RenderingContext`，绝不跨上下文共享，由各自渲染器实例独立管理有界 LRU 淘汰与 `dispose()` 释放。

### 4.3 时间域分离与确定性渲染管线

将“历史状态累积”与“给定状态的像素绘制”彻底解耦：

```text
[Mizar / RivalHub 实时流] ──► RealtimePresenter（有界历史、线性插值、<=100ms 外推、断层重置）──┐
                                                                                                ├──► RadarRenderState ──► RadarRenderer（WebGL 2 绘制）
[DAK 离线 Demo 回放]     ──► ReplaySampler（目标 tick、前后采样 + 事件历史窗口、零外推重建）  ──┘
```

核心约束：

1. **三时间域与序号隔离**：严格区分递送序号 `sequence`、真实游戏采样序号 `sampleSequence`、原始数据时间 `sourceTimeMs`、当前展示时间 `presentationTimeMs` 与连续性边界 `boundary`，禁止混用。
2. **路径无关的画面语义**：`RadarRenderer` 仍维护 GPU 缓冲区、纹理缓存与画布尺寸，但**不依赖历史播放路径来决定当前游戏画面**。给定相同的 `RadarRenderState` 与视口配置，正常播放到时刻 `T` 与直接 Seek 到时刻 `T` 必须产生语义一致的画面。
3. **不把 `unknown` 当 `absent`**：帧与展示契约必须完整保留 `playersComplete`、`retainEffectAnchors`、覆盖范围（coverage）、`lifeState: 'unknown'` 与可空字段（`null`），防止公开直播不完整帧或心跳帧误触发实体消失与重置动画。
4. **楼层语义统一**：公共核心统一采用 `@cs2-toolkit/game-data` 的 `MapLayer`（`default` / `lower` / `single` / `unknown`）；Mizar 与 DAK 历史代码中的 `upper` 在各自宿主 Adapter 中映射。

### 4.4 显式事件与单权威生产者原则

- 第一版支持最小集合的显式视觉事件（如 `shot`、`damage`、`death`、`flash`、`grenade-detonate`、`bomb-*`），按消费者真实需求演进，不建设通用事件总线。
- **每种视觉效果只允许一个权威生产者**：纯 GSI 路径由 `RealtimePresenter` 保留现有状态差异推断；Demo 回放路径由 `ReplaySampler` 直接消费真实事件生成视觉状态；未来 Mizar 接入已对齐的 Observer 事件时，按单类效果逐项切至显式来源，**绝不在渲染器内部编写跨时间域的事件-状态去重机**。

### 4.5 地图兼容性判定与历史修订号过渡

- **保留严格兼容**：`@cs2-toolkit/game-data` 现有的 `isMapRadarCompatible()` 保持严格语义不变（校验包含 `pngSha256` 的完整 `compatibilitySha256`）。
- **新增语义兼容校验（`@cs2-toolkit/assets`）**：
  - 官方同源跨编码资源：同时核验 `calibrationSha256` + 全部必需楼层 `vtexSha256` + 宽高/图层完整 + 提取记录未施加几何裁剪/旋转，才判定为语义兼容；`pngSha256` 仅作文件完整性校验与静态缓存指纹。
  - 自定义底图（如 Simple Radar / 赛事定制图）：必须显式声明绑定的校准哈希并标记为 `custom`，严禁静默绕过校验。
  - 历史 Demo 保真：延续 Track 1 规则，遇到 `unknown` 或 `known-build-missing` 时不得静默套用最新底图。
- **消除旧修订号永久绑定**：Mizar `RADAR_CALIBRATION_REVISION = 'cs2-overview/2026-09-16'` 仅作为已核实具体地图版本的显式兼容映射，禁止永久映射到 `latest`。

### 4.6 WebGL 2 生命周期、L0 降级与主题系统

- **显式降级信号（L0）**：`createRadarRenderer()` 在 WebGL 2 初始化失败或上下文不可恢复丢失时，必须通过明确的返回状态与 `onDiagnostic` 回调通知宿主（而非静默写 DOM 属性后白屏），让 RivalHub 等宿主可平滑切至静态底图或兜底提示。
- **结构化数据驱动主题**：通过显式 `theme` 配置与 `renderer.setTheme(theme)` 驱动阵营色、C4 颜色、底图滤镜、多楼层布局（如 Nuke 分离裁剪）、字形字体与标记样式；内置纯原创的 `clean` 与 `broadcast` 预设，移除祖先 `MutationObserver`。

---

## 5. 官方素材体系与许可证合规红线

### 5.1 `@cs2-toolkit/assets` 边界（全量归档 + 分级分发 + 许可隔离）

- **三层分流（兼顾开箱即用与体积控制）**：
  1. **仓库全量归档（`assets/cs2/build-<id>/`）**：衔接 Draft PR #3（57 张雷达底图 PNG + 101 个装备/图标 SVG）与 [assets-manifest.json](../assets/cs2/build-26879581/assets-manifest.json)，在本仓库统一维护全量已提取官方素材，避免未来扩展地图时重复解包。
  2. **npm 分级分发**：
     - **`@cs2-toolkit/assets`（默认精简竞技版，预计 ~2.5 MB）**：收录 `game-data` 已校准的 **10 张竞技地图（13 张 `main` 底图 PNG，~1.8 MB）** + **全部竞技局内核心武器/匕首/道具/装备图标（~65 个 SVG，~750 KB）**；剔除 31 张 `alternate` 备用纹理、无校准的非竞技/调试图及约 35 个 Danger Zone/引擎杂项图标。
     - **`@cs2-toolkit/assets-full`（完整归档版，可选）**：收录仓库全量 57 张雷达底图 + 101 个图标，与精简版共享完全一致的 manifest schema 与 `AssetProvider` 接口。（历史候选方案，未独立发包；实际通过仓库全量归档 `assets/cs2/`、单一 `@cs2-toolkit/assets` 竞技包及 `cs2-assets sync --profile radar|competitive` 满足资源分级需求。）
  3. **产品部署裁剪（`cs2-assets sync --profile ...`）**：下游产品安装 `@cs2-toolkit/assets` 后，可按场景一键同步至自身 `public/` 目录（如 `--profile radar` 仅同步 13 张底图 + 7 个雷达道具/C4 图标约 1.85 MB；`--profile competitive` 同步全部竞技底图与武器图标约 2.5 MB），彻底取代手写复制脚本。
- **代码与素材许可严格隔离**：`cs2-toolkit` 所有自有代码采用 `MIT OR Apache-2.0`；`@cs2-toolkit/game-data`（纯 JSON）与 `@cs2-toolkit/radar`（纯 TS 渲染核）保持**零二进制素材**；所有 Valve 提取素材仅存在于 `assets/cs2/` 及素材包中，在 `assets-manifest.json` 中显式标记 `coveredByToolkitCodeLicense: false` 与 `rightsHolder: "Valve Corporation and applicable licensors"`，并在 [ASSETS-NOTICE.md](../ASSETS-NOTICE.md) 逐项登记 `buildId`、VPK 源路径与 SHA-256 provenance，明确排除出代码开源许可。
- **统一命名与身份**：
  - 底图路径规范：`maps/{mapId}/{layer}.{outputHash12}.png`（`layer` 与 `game-data` 的 `default` / `lower` 1:1 对齐）。
  - 物品图标主键直接采用 `game-data` 的 Valve 原生规范 ID（`weapon_ak47`、`weapon_smokegrenade`、`weapon_c4` 等）；非可购世界视觉元素（如燃烧区、死亡标记、准星方向）使用独立原创/程序化绘制语义，不强行塞入武器 ID。
- **提取工具链**：复用 Mizar 已验证的 `scripts/cs2-assets/radar.mjs` 流程提供 `cs2-assets extract`；Source2Viewer-CLI 固定版本在 Task 2B 落地时结合 PR #3 产物实测核定并锁版（后续升级另提独立 PR）。

### 5.2 必须执行的合规清理（P0 前置门禁）

1. **严禁迁入的三项 ESL / 权利不明素材**：
   - `brand/hud/esl/playerBg.png`（来源 LexoRadar `overlay4.zip`，无独立许可）
   - `brand/hud/esl/shootFire.png`（来源 LexoRadar `overlay4.zip`，无独立许可）
   - `brand/fonts/esl/legend-bold.woff2`（`sources.json` 已明确标注无开放再分发许可）
   - 以上全部留在 Mizar 宿主自有边界内（通过主题/资源注入），公共包全部使用程序化绘制与系统/OFL 字体。
2. **AGPL-3.0 → `MIT OR Apache-2.0` 重新授权确认（已确认）**：
   - 已确认待迁入的 Mizar `packages/radar-view` 与 `scripts/cs2-assets` 代码满足 `SPEC.md §5.1` 重新授权条件，迁入时在 `THIRD-PARTY-NOTICES.md` 保留 `M3MONs/CS2-HUD` 的 MIT 署名。

---

## 6. 跨仓库迁移路径、文件级减法清单与公开包策略

### 6.1 三大消费者迁移与减法清单

| 消费者                    | 迁入 / 接入动作                                                                                                                  | 删除 / 瘦身的旧代码与素材                                                                                                                                                                                  | 必须保留的产品代码与回归测试                                                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Mizar**（首闭环）    | 接入 `@cs2-toolkit/radar` + `@cs2-toolkit/assets`；迁出核心渲染与提取脚本                                                        | 删除 `packages/radar-view/src/{webgl-renderer,texture-cache,presentation,canvas-geometry,effect-geometry,assets,assets.generated}.ts` 与 `scripts/assets.mjs`；瘦身 `packages/cs2-assets` 地图提取重复流程 | 保留 `packages/radar/src/{project-frame,public-projection}.ts`、`hud-view` ESL 自定义主题与字体注入、`radar-view-source.ts`、`performance-journal.ts`、`RadarVisualFixturePage` 及视觉/直播回归测试 |
| **2. RivalHub**（首闭环） | 从 `@mizar-hud/radar-view@0.1.0` 切至 `@cs2-toolkit/radar` + `@cs2-toolkit/assets`                                               | 删除 `scripts/prepare-radar-assets.mjs` 中对 Mizar 内部结构的耦合解析；删除 `MatchRadar.tsx` 中的硬编码 `/vendor/radar/0.1.0` 与手写 40 行图像预加载状态机                                                 | 保留 `src/lib/mizar/{protocol,live-projection,live-viewer,live-viewer-state}.ts`（水位线与 3s/10s 新鲜度策略）、`tests/fixtures/contracts/mizar-live-snapshot-v1.radar.json` 与移动端降级展示       |
| **3. DAK**（第二闭环）    | `@cs2dak/maps/calibration` 切至 `game-data`；`ReplayViewer` 舞台切至 `@cs2-toolkit/radar/react`；静态画布复用 `/geometry` 与底图 | 删除 `apps/dak-studio/public/maps/radars/` 与 `python/src/cs2dak/studio_web/maps/radars/` 两份共 ~3.6 MB 漂移底图；删除 `ReplayViewer.tsx` 中的重复 DOM/SVG 实体绘制逻辑                                   | 保留 `@cs2dak/maps` 空间分析（`nav` / `visibility` / `radar-grid` / `pad = 96px`）、`replay-clock.ts`、`HeatmapCanvas` 与 `RadarFieldCanvas` 统计算法、Roster/KillFeed UI 与回放回归测试            |

### 6.2 现有公开 npm 包退场策略

- **`@mizar-hud/radar-view`**：保留历史发布版本（不删包）；在 Task 2D 闭环后**直接冻结并退役**（不维护薄转发壳，在 README 与 npm `deprecate` 指向 `@cs2-toolkit/radar`），**绝不永久维护两套渲染器**。
- **`@cs2dak/maps`**：继续独立存在（承载 NAV、报点、战术区域与可见性等产品空间分析能力），仅将其 `./calibration` 改为委托 `@cs2-toolkit/game-data` 的薄适配入口。

---

## 7. 四阶段实施计划（Task 2B–2E）与验收标准

```text
Track 2A（本文档冻结）
        │
        ├────────────────────────┐
        ▼                        ▼
  Task 2B · Assets        Task 2C · Radar Core   （接口冻结后并行推进）
        │                        │
        └───────────┬────────────┘
                    ▼
          Task 2D · Mizar + RivalHub 迁移（首个跨产品闭环 + 正式发版）
                    │
                    ▼
          Task 2E · DAK 回放与静态几何集成（实时 + 离线双时间域闭环）
```

| 阶段                           | 核心交付                                                                                                                                                                                                             | 验收与退出标准（实测与基线驱动）                                                                                                                                                 |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Task 2B · Assets**           | 仓库 `assets/cs2/` 官方提取素材 + `@cs2-toolkit/assets`（随包交付官方底图/图标、清单契约、语义兼容校验、`AssetProvider`、`cs2-assets extract/sync` CLI）、复用 Mizar VPK 提取工具链、更新 `ASSETS-NOTICE.md`         | 官方底图与核心道具图标随 `@cs2-toolkit/assets` 开箱可用且与代码许可显式隔离；`vtexSha256` 与 `game-data@0.1.1` 100% 对齐；`cs2-assets extract/sync` 与 `pnpm pack` 冒烟通过      |
| **Task 2C · Radar Core**       | `@cs2-toolkit/radar`（无框架 WebGL 2 核心 + `/react` + `/geometry`）、`RealtimePresenter` 与 `RadarRenderState` 解耦、显式 `setTheme()`（移除祖先 `MutationObserver`）、L0 失败诊断、纯原创基础主题、Golden Fixtures | AGPL 迁入权利核查完成且零 ESL 权利不明素材；静止场景无无效 rAF、上下文丢失/恢复与资源释放测试通过；**提前用 1 份真实 DAK cs2df Demo 验证确定性 Seek 契约**；`pnpm pack` 冒烟通过 |
| **Task 2D · Mizar + RivalHub** | 两仓基于同一候选 tarball 完成迁移与实机验证 → 正式发布 npm 版本并锁定精确版本 → 删除旧重复实现与资源脚本 → 处理 `@mizar-hud/radar-view` 退场                                                                         | 同设备同输入 A/B 性能对比不劣于旧基线；Windows + OBS 长时间直播验证无新增掉帧与内存/纹理单调增长；RivalHub 桌面与移动端验证通过（含 WebGL 不可用降级）；旧直播协议兼容零回归     |
| **Task 2E · DAK**              | `@cs2dak/maps` 校准切至 `game-data`；`ReplayViewer` 切换至共享渲染核（确定性 Seek、倍速、跨回合）；热力图/覆盖场/标注复用底图与 `/geometry`；删除 ~3.6 MB 冗余底图                                                   | 真实 cs2df v5 Demo 回放正常播放与任意 Seek 语义一致、无跨回合污染；历史未知版本不静默错配最新底图；既有热力图、覆盖场与空间分析测试全部通过                                      |

---

## 8. 对 `SPEC.md` 的建议小幅修订范围

遵循 `SPEC.md` “只约束长期架构边界与红线，不提前锁死实现细节”的原则，仅建议在进入 Task 2B/2C 时做以下 4 处小幅同步（不把候选 API 或内部实现细节写入 SPEC）：

1. **§3 雷达渲染层边界**：明确优先继承已验证的 WebGL 2 主渲染核、要求 WebGL 不可用时的显式降级信号，并明确区分实时展示状态与确定性回放采样。
2. **§4.1 地图底图兼容语义**：补充说明跨编码器的底图兼容应区分源纹理 `vtexSha256` 与输出制品 `pngSha256`，并支持显式 `custom` 声明。
3. **§5.2 素材合规清单**：在严禁迁入清单中补充审计确认的 ESL `legend-bold.woff2` 字体，并明确 `@cs2-toolkit/assets` 成为 Track 2 正式交付包（承载官方提取素材并与 `MIT OR Apache-2.0` 代码许可显式隔离，而 `game-data` 与 `radar` 保持零二进制素材）。
4. **§8 路线图 Track 2 描述**：同步为 2B–2E 四任务结构与“Mizar + RivalHub 首闭环 → DAK 第二闭环”的验收口径，并顺带更新 Track 0 / Track 1 的已完成状态。

---

## 9. 决策确认记录

1. **官方素材全量入仓 + 分级分发（已拍板）**：官方提取素材（衔接 Draft PR #3）全量归档入本仓库 `assets/cs2/`；npm 分发拆分为默认精简竞技版 `@cs2-toolkit/assets`（10 张已校准竞技图 13 张 `main` 底图 + ~65 个竞技核心武器/道具图标，约 2.5 MB）与可选完整归档版 `@cs2-toolkit/assets-full`（57 图 + 101 图标），并支持 `cs2-assets sync --profile radar|competitive` 按产品裁剪同步。代码许可与 Valve 素材许可通过 `ASSETS-NOTICE.md` 与 `coveredByToolkitCodeLicense: false` 严格隔离，`game-data` 与 `radar` 保持零二进制素材。（历史候选方案，未独立发包；实际通过仓库全量归档 `assets/cs2/`、单一 `@cs2-toolkit/assets` 竞技包及 `cs2-assets sync --profile radar|competitive` 满足资源分级需求。）
2. **Mizar 代码重新授权（已拍板）**：待迁入的 `packages/radar-view` 与提取脚本确认可按 `MIT OR Apache-2.0` 重新授权，并在 `THIRD-PARTY-NOTICES.md` 保留 `M3MONs/CS2-HUD` MIT 署名。
3. **`@mizar-hud/radar-view` 退场方式（已拍板）**：Task 2D 闭环后直接冻结并退役，不维护薄转发过渡壳。
4. **Source2Viewer-CLI 固定版本（Task 2B 实测核定）**：落地 Task 2B 时结合 Draft PR #3 产物实测确定固定工具链版本并锁版，后续升级独立评估。
