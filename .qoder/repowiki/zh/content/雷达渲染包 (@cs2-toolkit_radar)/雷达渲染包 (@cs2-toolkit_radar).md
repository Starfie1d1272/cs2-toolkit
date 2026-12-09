# 雷达渲染包 (@cs2-toolkit/radar)

<cite>
**本文档引用的文件**   
- [index.ts](file://packages/radar/src/index.ts)
- [renderer.ts](file://packages/radar/src/renderer.ts)
- [webgl-renderer.ts](file://packages/radar/src/webgl-renderer.ts)
- [types.ts](file://packages/radar/src/types.ts)
- [realtime-presenter.ts](file://packages/radar/src/realtime-presenter.ts)
- [geometry.ts](file://packages/radar/src/geometry.ts)
- [effect-geometry.ts](file://packages/radar/src/effect-geometry.ts)
- [texture-cache.ts](file://packages/radar/src/texture-cache.ts)
- [theme.ts](file://packages/radar/src/theme.ts)
- [replay-sampler.ts](file://packages/radar/src/replay-sampler.ts)
- [react.tsx](file://packages/radar/src/react.tsx)
- [assets.ts](file://packages/radar/src/assets.ts)
- [package.json](file://packages/radar/package.json)
- [README.md](file://packages/radar/README.md)
- [smoke-radar.mjs](file://scripts/smoke-radar.mjs)
</cite>

## 目录

1. [包职责与导出边界](#包职责与导出边界)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能与采样特征](#性能与采样特征)
8. [故障排查](#故障排查)
9. [完整代码示例：create 与 render](#完整代码示例create-与-render)
10. [结论](#结论)

## 包职责与导出边界

`@cs2-toolkit/radar` 是一个面向 CS2 小地图的**无框架 WebGL 2 渲染包**。它的核心职责是：

| 职责 | 主要实现 | 是否可选 |
| --- | --- | --- |
| 零依赖 WebGL 2 小地图渲染器 | `createRadarRenderer`、`WebGL2RadarRenderer` | 必需 |
| 实时帧到可绘制状态的转换 | `RealtimePresenter`、去抖与外推 | 必需 |
| 确定性回放采样 | `ReplaySampler`、`sampleReplayState` | 必需 |
| 世界坐标归一化像素映射 | `geometry.ts` | 必需 |
| 烟雾轨迹与爆炸几何 | `effect-geometry.ts` | 必需 |
| 主题覆盖与展示模式 | `theme.ts`、`RADAR_PRESENTATION` | 必需 |
| 纹理缓存与程序化绘图 | `texture-cache.ts`、着色器 | 必需 |
| React wrapper | `react.tsx` | 可选，peer 依赖 `react >= 18` |
| 自定义资源绑定 | `assets.ts`、`createUrlRadarAssetBinding` | 必需 |

包的描述明确声明其为“framework-agnostic WebGL 2 Counter-Strike 2 radar renderer”。它不持有游戏画面，也不包含任何 PNG、SVG 或字体二进制；真正的底图与图标由 `@cs2-toolkit/assets` 提供，但雷达包通过 `RadarAssetProvider` 接口解耦。

```mermaid
graph TB
    GameData["@cs2-toolkit/game-data<br/>MapDefinition / MapCalibration"] --> Geometry["geometry.ts"]
    GameData --> Presenter["realtime-presenter.ts"]
    Assets["@cs2-toolkit/assets<br/>可选 peer"] --> Renderer["renderer.ts"]
    Assets --> Provider["assets.ts"]
    Provider --> Renderer
    Presenter --> Renderer
    Types["types.ts"] --> Presenter
    Types --> Renderer
    Theme["theme.ts"] --> Renderer
    Renderer --> WebGL["webgl-renderer.ts"]
    Texture["texture-cache.ts"] --> WebGL
    Effects["effect-geometry.ts"] --> WebGL
    ReactWrapper["react.tsx<br/>可选 React wrapper"] --> Renderer
    ReactWrapper --> Presenter
    Replay["replay-sampler.ts"] --> Presenter
```

**图表来源**
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [renderer.ts:1-24](file://packages/radar/src/renderer.ts#L1-L24)
- [package.json:20-81](file://packages/radar/package.json#L20-L81)

### 导出清单

从主入口导出的类型与函数包括：

- **资产与 URL 绑定**：`createUrlRadarAssetBinding`、`RADAR_CORE_ICON_IDS`，以及 `RadarAssetFloor`、`RadarAssetProvider`、`RadarImageSource`、`RadarVerifiedMapAssets`、`UrlRadarAssetBinding` 等类型。
- **渲染模型类型**：`RadarRenderState`、`RadarPlayer`、`RadarBomb`、`RadarUtility`、`RadarTrailPoint`、`RadarDiagnostic` 等。
- **地图信息构造**：`createRadarMapInfo`。
- **主题系统**：`cleanTheme`、`broadcastTheme`、`resolveTheme` 以及全部 `RadarTheme*` 类型。
- **实时展示引擎**：`RealtimePresenter`、`RadarMapResolver`、`RealtimePresenterOptions`。
- **回放系统**：`ReplaySampler`、`sampleReplayState` 及回放时间线类型。
- **渲染器抽象**：`createRadarRenderer` 与 `RadarRenderer`、`RadarRendererOptions`。

同时提供独立子路径导出：

- `@cs2-toolkit/radar/geometry`
- `@cs2-toolkit/radar/react`

**本节来源**
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [package.json:29-47](file://packages/radar/package.json#L29-L47)

## 项目结构

radar 包采用按模块职责划分的单目录结构，所有源码位于 `packages/radar/src`。

| 文件 | 角色 |
| --- | --- |
| `index.ts` | 对外统一出口 |
| `renderer.ts` | `createRadarRenderer`、状态清理、资源校验、纹理上传、玩家/子弹/投掷物最终绘制 |
| `webgl-renderer.ts` | 顶点与片段着色器、实例 Quad 缓冲、Canvas/WebGL 混合绘制 |
| `realtime-presenter.ts` | 帧历史、运动插值、位移跳变判定、效果生命周期与常量 |
| `replay-sampler.ts` | 二分查找样本、确定性回放状态构建 |
| `geometry.ts` | 世界→归一化→画布矩形、布局预设、点位放置 |
| `effect-geometry.ts` | 烟雾瓣、轮廓、质心 |
| `texture-cache.ts` | LRU 纹理缓存、艺术滤镜、Glyph 网格 |
| `theme.ts` | 主题基线与运行时合并 |
| `assets.ts` | 资产描述、URL 资源绑定 |
| `react.tsx` | React hook 与 canvas 组件 |
| `types.ts` | 渲染输入模型、诊断码、渲染输出 |

```mermaid
graph TB
    Index["index.ts<br/>对外导出"] --> AssetsMod["assets.ts"]
    Index --> TypesMod["types.ts"]
    Index --> ThemeMod["theme.ts"]
    Index --> PresenterMod["realtime-presenter.ts"]
    Index --> ReplayMod["replay-sampler.ts"]
    Index --> RendererMod["renderer.ts"]
    Index --> ReactMod["react.tsx"]
    RendererMod --> WebglMod["webgl-renderer.ts"]
    RendererMod --> TextureMod["texture-cache.ts"]
    RendererMod --> EffectGeo["effect-geometry.ts"]
    RendererMod --> GeoMod["geometry.ts"]
    RendererMod --> ThemeMod
    ReactMod --> PresenterMod
    RendererMod --> PresenterMod
    WebglMod --> TextureMod
```

**图表来源**
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [renderer.ts:1-24](file://packages/radar/src/renderer.ts#L1-L24)

**本节来源**
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [package.json:20-81](file://packages/radar/package.json#L20-L81)

## 核心组件

### RadarRenderer：框架无关的 WebGL 2 渲染执行器

`RadarRenderer` 是同步调用式渲染接口，不包含任何 `requestAnimationFrame` 调度责任。其方法如下：

| 方法 | 作用 |
| --- | --- |
| `render(state)` | 将最新 `RadarRenderState` 转为 WebGL 绘制调用 |
| `clear()` | 清空当前 canvas 并重置视口 |
| `setTheme(theme)` | 替换主题并进行下一次需渲染通知 |
| `setMapResources(provider, verifiedAssets)` | 更换底图提供者与地图校验对象 |
| `resize()` | 重新计算 backingSize，并在下次渲染中调整 canvas |
| `getStatus()` | 返回 `loading`、`ready`、`recovering`、`unavailable` |
| `dispose()` | 停止加载、删除上下文监听、标记不再渲染 |

`RadarRendererOptions` 接收以下配置：

| 选项 | 类型 | 含义 |
| --- | --- | --- |
| `assetProvider` | `RadarAssetProvider \| null` | 资源下载与图标解析来源 |
| `verifiedAssets` | `RadarVerifiedMapAssets \| null` | 已校验的底图文本哈希、楼层与校验 SHA |
| `theme` | `RadarTheme \| RadarThemeInput \| null` | 初始主题或运行时覆盖 |
| `devicePixelRatioCap` | `number` | 默认 `2`，避免高分屏导致过大的纹理 |
| `onStatusChange` | `(status) => void` | 状态变更回调 |
| `onDiagnostic` | `(diagnostic) => void` | 诊断事件，去重后触发 |
| `onNeedsRender` | `() => void` | 需要重新调度的通知 |
| `onFrameRendered` | `(info) => void` | 每帧绘制完成回调 |

内部维护了资源 epoch、挂起请求、失败 URL、已激活图片引用、最后状态、地图身份、游戏边界和贴图上传标志。当 `checkBinding` 校验失败时，渲染不会进入 GL 流水线，而是直接清空画布、记录诊断、更新状态。

**本节来源**
- [renderer.ts:25-57](file://packages/radar/src/renderer.ts#L25-L57)
- [renderer.ts:150-260](file://packages/radar/src/renderer.ts#L150-L260)

### WebGL2RadarRenderer：着色器、纹理缓存与 Quad 绘制

`webgl-renderer.ts` 维护一个 WebGL 2 上下文、属性绑定、Uniform 位置与共享缓冲区，并通过 `WebGLTextureCache` 管理所有纹理。

关键能力：

- 使用 `in vec4 a_rect`、`a_rotAlpha`、`a_uvRect`、`a_color1`、`a_color2`、`a_params` 一次提交多个 Quad。
- 顶点着色器支持旋转变换、逻辑坐标缩放与标准化设备坐标映射。
- 片段着色器根据 `mode` 分支处理纹理矩形、圆环描边、扇形进度条、弧段、三角形、虚线框等。
- 提供 `beginFrame(size, x, y, scale)`、`endFrame()`。
- 提供 `drawTexturedQuad`、`drawCircle`、`drawLine`、`drawRect`、`drawFacingArrow`、`drawFlameGlow`、`drawSmokeTimer` 等高层绘图命令。
- 纹理由 `uploadTexture(canvas)` 创建，`deleteTexture(texture)` 销毁，所有权集中在一个渲染器实例中。

**本节来源**
- [webgl-renderer.ts:1-11](file://packages/radar/src/webgl-renderer.ts#L1-L11)
- [webgl-renderer.ts:11-130](file://packages/radar/src/webgl-renderer.ts#L11-L130)

### RealtimePresenter：去抖、外推与 teleport 判定

`RealtimePresenter` 是帧历史管理器。每次 `accept(frame, now)` 或 `tick(now, autoZoom, reducedMotion)` 后，可由 `getRenderState(now, reducedMotion)` 获取最新的 `RadarRenderState`。

主要策略：

| 概念 | 行为 |
| --- | --- |
| 插值与回弹 | `correctionSmoothingMs` 为 `80 ms` |
| 最大外推 | `maxExtrapolationMs` 为 `100 ms` |
| Teleport 判定 | 平面距离超过 `teleportBaseWorld + speed × dt` 视为跳变 |
| 水平范围基准 | `unitRadius = 1 / (scale × referenceSize)` |
| Z 轴跳变容差 | 与平面容差共用同一速度阈值 |
| 轨迹压缩 | `compressTrail`，最多 `trailPoints` |
| 烟雾固定展示时长 | `SMOKE_PRESENTATION_DURATION_SECONDS = 20` |
| 烟雾寿命抖动 | `SMOKE_LIFETIME_JITTER_SECONDS = 1 / 64` |
| 连续点判定 | `isPointsContinuous` |
| 图层透明度 | `layerOpacity` |
| 玩家射击判断 | 基于 `activeWeapon.name`、`ammoClip` 减小量、`firearm` |

此外还提供：

- `defaultEffectDurationSeconds(kind)`
- `resolveEffectDurationSeconds(grenade)`
- `resolvePlayerFlash(player, elapsedExtraSec)`
- `smokeRemaining(effectTimeSeconds, durationSeconds)`
- `resolveExplicitMapInfo(mapId, explicitInfo?, calibrationRevision?, resolver?)`
- `radarUtilityPhase(g)`
- `isActiveSmoke(g)`
- `grenadeIconItemId(kind, side)`

**本节来源**
- [realtime-presenter.ts:11-50](file://packages/radar/src/realtime-presenter.ts#L11-L50)
- [realtime-presenter.ts:137-215](file://packages/radar/src/realtime-presenter.ts#L137-L215)
- [realtime-presenter.ts:275-400](file://packages/radar/src/realtime-presenter.ts#L275-L400)
- [realtime-presenter.ts:432-549](file://packages/radar/src/realtime-presenter.ts#L432-L549)

### ReplaySampler：确定性回放采样

`ReplaySampler` 把排序后的 `RadarReplaySample[]` 转换为任意 `presentationTimeMs` 下的 `RadarRenderState`。

其确定性保证体现在：

- 使用二分查找定位 `< presentationTimeMs` 的最近样本。
- 播放器位置不进行未来外推。
- 活动时间（如闪光剩余时间、投掷物 effect）仍随时间推进。
- `sampleGapMs` 与边界信息仅用于视觉不连续性检测。
- 若无法解析有效 map 信息，则返回含 `unsupported-map` 诊断的状态。

```mermaid
flowchart TD
    Start(["开始 sampling"]) --> ResolveMap["解析 RadarMapInfo"]
    ResolveMap --> Valid{"mapInfo 可用?"}
    Valid -->|否| ReturnUnsupported["返回 unsupported-map 诊断状态"]
    Valid -->|是| FindBracket["二分查找最近样本索引"]
    FindBracket --> HasPrev{"存在前序样本?"}
    HasPrev -->|否| ReturnEmpty["返回仅含 map 元数据的基础状态"]
    HasPrev -->|是| BuildPlayers["投影 player 位置"]
    BuildPlayers --> BuildGrenades["构建 grenades / exits"]
    BuildGrenades --> BuildBomb["推导炸弹状态"]
    BuildBomb --> SetZoom["设置 zoom 与 activeLayer"]
    SetZoom --> ReturnState["返回 RadarRenderState"]
```

**图表来源**
- [replay-sampler.ts:1-120](file://packages/radar/src/replay-sampler.ts#L1-L120)
- [replay-sampler.ts:121-220](file://packages/radar/src/replay-sampler.ts#L121-L220)

**本节来源**
- [replay-sampler.ts:1-120](file://packages/radar/src/replay-sampler.ts#L1-L120)

### TextureCache：受控纹理缓存

`RadarTextureCache` 使用带 key 的 Map 实现有界 LRU 缓存：

- `MAX_TEXTURE_CACHE_ENTRIES` 为 `64`。
- `artwork(cacheId, image, placement, size, filterMode)` 生成地图底图区域。
- `glyph(label, font, color)` 复用字符网格。
- `smoke(seed)` 生成程序化烟雾扩散区。
- `image(cacheId, image, tintColor)` 用于图标与嵌入图片。
- 提供 `clearArtwork()`、`clearGlyphs()`、`clearSmokes()`、`clear()`。

纹理始终由外部 WebGL 上下文的 `uploadTexture` 创建，纹理删除也委托给删除回调，从而让 WebGL state 保持唯一所有者。

```mermaid
flowchart TD
    Request["纹理访问"] --> Hit{"命中键?"}
    Hit -->|是| MoveToTail["移动到 Map 尾部作为最近使用"]
    MoveToTail --> ReturnEntry["返回 TextureRegion"]
    Hit -->|否| ComputeSize["计算 rasterWidth / rasterHeight"]
    ComputeSize --> CreateCtx["清空 scratchCanvas"]
    CreateCtx --> Draw["运行 draw(ctx, w, h)"]
    Draw --> Upload["uploadTexture(scratchCanvas)"]
    Upload --> Success{"纹理创建成功?"}
    Success -->|否| Fail["返回 null"]
    Success -->|是| SetRegion["写入 TextureRegion"]
    SetRegion --> Evict["超出 64 项则淘汰最旧项"]
    Evict --> ReturnEntry
```

**图表来源**
- [texture-cache.ts:1-42](file://packages/radar/src/texture-cache.ts#L1-L42)
- [texture-cache.ts:72-174](file://packages/radar/src/texture-cache.ts#L72-L174)

**本节来源**
- [texture-cache.ts:1-42](file://packages/radar/src/texture-cache.ts#L1-L42)
- [texture-cache.ts:72-174](file://packages/radar/src/texture-cache.ts#L72-L174)

### Assets：RadarAssetProvider 与自定义 URL 绑定

`RadarAssetProvider` 定义了两项最小契约：

- `getItemIconAsset(itemId): RadarIconAssetDescriptor | null`
- `loadImage(url, signal?): Promise<RadarImageSource>`

`createUrlRadarAssetBinding(options)` 可在不安装 `@cs2-toolkit/assets` 的情况下注入自定义地图与图标资源。它接受：

- `mapInfo`
- `defaultUrl`
- `lowerUrl?`
- `crossOrigin`，默认 `'anonymous'`，可为 `null` 以省略 `crossOrigin`

当双层地图没有提供 `lowerUrl` 时，绑定会把 `requiredFloors` 收敛为 `['default']`，并把 `layers` 收敛为 `['single']`。这样可以保证 asset binding、sampler、WebGL 和 SVG overlay 面对一致的单层语义。

`loadImage` 实现了完整的生命周期：

1. 如果 AbortSignal 已中止则立即拒绝。
2. 新建 `Image` 并按选项设置 `crossOrigin`。
3. `onload` 成功后放入 `activeImages`。
4. `onerror` 向失败集合加入 URL，并派发 `asset-load-failed` 诊断。
5. 监听 AbortSignal，取消后移除 `src` 并拒绝 Promise。

**本节来源**
- [assets.ts:1-42](file://packages/radar/src/assets.ts#L1-L42)
- [assets.ts:58-157](file://packages/radar/src/assets.ts#L58-L157)

## 架构总览

雷达数据流分为四层：数据源、表现转换、渲染执行、呈现输出。

```mermaid
sequenceDiagram
    participant Host as "宿主应用"
    participant Gsi as "GSI 或回放数据源"
    participant Presenter as "RealtimePresenter"
    participant Sampler as "ReplaySampler"
    participant Renderer as "RadarRenderer"
    participant WebGL as "WebGL2RadarRenderer"
    participant Cache as "RadarTextureCache"

    Host->>Presenter: accept(snapshot, now)
    Presenter->>Presenter: 运动插值 / 跳变判定 / 效果推进
    Presenter-->>Host: getRenderState(now)

    Host->>Sampler: sample(presentationTimeMs)
    Sampler->>Sampler: 二分查找样本
    Sampler-->>Host: RadarRenderState

    Host->>Renderer: render(state)
    Renderer->>Renderer: checkBinding()
    Renderer->>Cache: artwork / glyph / smoke
    Cache-->>Renderer: TextureRegion
    Renderer->>WebGL: beginFrame / draw* / endFrame
    WebGL->>Cache: uploadTexture
    WebGL-->>Renderer: 已绘制帧
    Renderer-->>Host: onNeedsRender / onFrameRendered / onStatusChange
```

**图表来源**
- [realtime-presenter.ts:500-549](file://packages/radar/src/realtime-presenter.ts#L500-L549)
- [replay-sampler.ts:119-220](file://packages/radar/src/replay-sampler.ts#L119-L220)
- [renderer.ts:600-740](file://packages/radar/src/renderer.ts#L600-L740)

## 详细组件分析

### geometry.ts：三层坐标映射

`geometry.ts` 负责把 `@cs2-toolkit/game-data` 的世界坐标变换到 Canvas/WebGL 屏幕坐标系。

| 名称 | 作用 |
| --- | --- |
| `RADAR_CANVAS_GEOMETRY` | 逻辑尺寸、内边距和艺术画布尺寸 |
| `normalizedToReferencePixel` | 归一化坐标转参考像素 |
| `worldToNormalized` | 世界坐标转归一化 `[0, 1]` |
| `classifyMapLayer` | 分类 MapLayer |
| `radarCanvasPoint(point, viewport, rect)` | 归一化点转 Canvas/WebGL 点 |
| `radarCanvasRadius(normalizedRadius, viewport, rect)` | 半径投影 |
| `radarPointInsideViewport(point, viewport)` | 视口裁剪判断 |
| `resolveRadarCanvasPlacement(mapId, layer, layout, customPlacements, calibrationSha256)` | 根据已知地图布局或自定义覆盖确定矩形 |
| `resolveRadarSiteBadges(mapId, calibrationSha256)` | 站点标记位 |

`RADAR_CANVAS_GEOMETRY.logicalSize` 固定为 `1000`，artwork 使用 `980` 作为默认逻辑尺寸，留出 `inset`。已知地图布局只对精确匹配的 `calibrationSha256` 生效；未知或历史校准退回到全图布局。

```mermaid
flowchart LR
    World["世界坐标 x,y,z"] --> Normalized["归一化坐标<br/>worldToNormalized"]
    Normalized --> LayerClass["classifyMapLayer"]
    LayerClass --> Placement["resolveRadarCanvasPlacement"]
    Placement --> CanvasPoint["radarCanvasPoint<br/>归一化 → Canvas"]
    Placement --> Radius["radarCanvasRadius<br/>单位半径 → 像素"]
    CanvasPoint --> Clip["radarPointInsideViewport"]
```

**图表来源**
- [geometry.ts:1-37](file://packages/radar/src/geometry.ts#L1-L37)
- [geometry.ts:38-88](file://packages/radar/src/geometry.ts#L38-L88)
- [geometry.ts:126-199](file://packages/radar/src/geometry.ts#L126-L199)

**本节来源**
- [geometry.ts:1-88](file://packages/radar/src/geometry.ts#L1-L88)
- [geometry.ts:126-199](file://packages/radar/src/geometry.ts#L126-L199)

### effect-geometry.ts：效果几何

该模块仅提供确定性程序几何，没有随机种子依赖 `Date` 或 Math.random：

- `seedValue(seed)`：字符串种子转非负数值。
- `unit(seed, salt)`：稳定浮点分布。
- `smokeLobes(seed, radius)`：中心瓣加 8 个扰动外围瓣。
- `smokeContour(seed, radius, segments)`：环形轮廓点序列。
- `effectCentroid(points)`：点集算术平均。

这使得同一 `sourceEntityId` 或 seed 生成的烟雾形状在回放中可重复。

```mermaid
flowchart TD
    Seed["seed 字符串"] --> Unit["unit 稳定浮点"]
    Unit --> Center["中心瓣"]
    Unit --> Lobes["8 个偏移外围瓣"]
    Seed --> Contour["环形轮廓"]
    Center --> Result["SmokeLobe 数组"]
    Lobes --> Result
    Points["RadarEffectPoint 列表"] --> Centroid["算术平均"]
```

**图表来源**
- [effect-geometry.ts:1-63](file://packages/radar/src/effect-geometry.ts#L1-L63)

**本节来源**
- [effect-geometry.ts:1-63](file://packages/radar/src/effect-geometry.ts#L1-L63)

### theme.ts：RadarTheme 运行时覆盖

`RadarThemeInput` 允许只覆盖需要的字段：`id`、`layout`、`customPlacements`、`siteBadges`、`colors`、`typography`、`artwork`、`presentation`。

`resolveTheme(input, base)` 会：

- 空输入时返回基线主题。
- 对 `presentation.playerScale` 做数值合法性校验，并用 `Math.max(0.25, ...)` 限制下界。
- 逐字段对颜色和排版对象做浅合并。
- 保留未覆盖字段来自基线主题。

内置主题为 `cleanTheme` 与 `broadcastTheme`，二者颜色、排版和基础呈现相同，差异主要在 `artwork.filter` 与 `layout`。

**本节来源**
- [theme.ts:1-88](file://packages/radar/src/theme.ts#L1-L88)
- [theme.ts:156-181](file://packages/radar/src/theme.ts#L156-L181)

### types.ts：渲染协议与诊断码

`types.ts` 定义了雷达包的核心契约：

- 团队与生命态：`RadarSide`、`RadarLifeState`
- 地图信息：`RadarMapInfo`
- 帧载荷：`RadarFramePayload`
- 视图帧：`RadarViewFrame`、`RadarViewSource`
- 诊断：`RadarDiagnostic`、`RadarDiagnosticCode`
- 渲染结果：`RadarRenderState`、`RadarRenderPlayer`、`RadarRenderGrenade`、`RadarRenderExit`、`RadarRenderBomb`
- 轨迹：`RadarTrailPoint`
- 状态：`RadarStatus`
- 渲染输出：`RadarFrameRenderedInfo`

诊断码包括：

| 诊断码 | 场景 |
| --- | --- |
| `webgl-unavailable` | 无法取得 WebGL 2 上下文 |
| `webgl-init-failed` | 初始化着色器失败、贴图上传失败或上下文恢复失败 |
| `webgl-context-lost` | WebGL 上下文丢失 |
| `unsupported-map` | 地图无有效校准或缺少必需楼层 |
| `map-calibration-mismatch` | 绑定资源与当前 `calibrationSha256` 不一致 |
| `asset-load-failed` | 指定 URL 的图片加载失败 |

**本节来源**
- [types.ts:1-62](file://packages/radar/src/types.ts#L1-L62)
- [types.ts:180-220](file://packages/radar/src/types.ts#L180-L220)

### react.tsx：React Wrapper 与事件回调

React 模块暴露两个重点 API：

- `useRealtimeRadarSource(options)`
- `RadarView(props)`

`useRealtimeRadarSource` 接收：

| 选项 | 说明 |
| --- | --- |
| `source` | `RadarViewSource`，包含 `getSnapshot()` 与 `subscribe()` |
| `frame` | 直传单帧，替代 `source` |
| `autoZoom` | 控制 `RealtimePresenter` 自动缩放 |
| `paused` | 冻结展示时间但不阻塞新帧接入 |
| `revision` | 变化时重置 presenter 历史 |
| `eventAuthority` | 事件归属策略 |
| `resolveMap` | 地图解析器 |
| `now` | 可选时钟 |

`RadarViewProps` 中与健康相关的事件回调如下：

| 回调 | 参数 | 用途 |
| --- | --- | --- |
| `onStatusChange` | `RadarStatus` | 观察 `loading`、`ready`、`recovering`、`unavailable` |
| `onDiagnostic` | `RadarDiagnostic` | 渲染失败原因 |
| `onFrameRendered` | `RadarFrameRenderedInfo` | 每帧渲染元信息 |
| `onNeedsRender` | 内部触发 rAF | 由 `createRadarRenderer` 回调驱动 |

组件卸载时会释放 presenter 和历史监听。

**本节来源**
- [react.tsx:1-95](file://packages/radar/src/react.tsx#L1-L95)
- [react.tsx:96-198](file://packages/radar/src/react.tsx#L96-L198)
- [react.tsx:199-260](file://packages/radar/src/react.tsx#L199-L260)

## 依赖关系分析

radar 包对 `@cs2-toolkit/game-data` 有硬性运行时依赖，因为地图校准、MapLayer 类型与坐标变换均来源于该包。React 则是通过 `peerDependenciesMeta.optional` 声明的可选依赖。发布脚本还会校验打包产物中没有引入 React。

```mermaid
graph LR
    Radar["@cs2-toolkit/radar"] --> GameData["@cs2-toolkit/game-data"]
    Radar -. optional .-> React["react >= 18"]
    Radar --> Renderer["renderer.ts"]
    Renderer --> Presenter["realtime-presenter.ts"]
    Renderer --> WebGL["webgl-renderer.ts"]
    Renderer --> Geo["geometry.ts"]
    WebGL --> Cache["texture-cache.ts"]
    Cache --> Effects["effect-geometry.ts"]
    Renderer --> Assets["assets.ts"]
```

**图表来源**
- [package.json:49-66](file://packages/radar/package.json#L49-L66)
- [renderer.ts:1-11](file://packages/radar/src/renderer.ts#L1-L11)

### 渲染生命周期时序

`render(state)` 的内部流程可以归纳为：

```mermaid
flowchart TD
    Enter(["render(state)"]) --> Record["记录 lastState"]
    Record --> MapIdentity{"地图身份变化?"}
    MapIdentity -->|是| Reset["资源 epoch + 1<br/>清空图像与纹理"]
    MapIdentity -->|否| CheckDiag
    Reset --> CheckDiag{"state.diagnostic?"}
    CheckDiag -->|是| EmitDiag["派发诊断<br/>清空画布"]
    CheckDiag -->|否| Binding["checkBinding()"]
    Binding --> Ok{"绑定有效?"}
    Ok -->|否| ClearAndFail["清画布并发布诊断"]
    Ok -->|是| LoadFloors["加载 requiredFloors"]
    LoadFloors --> AllLoaded{"全部加载完成?"}
    AllLoaded -->|否| Waiting["等待 onNeedsRender"]
    AllLoaded -->|是| Upload["artwork() 上传纹理"]
    Upload --> Ready{"纹理就绪且 WebGL 可用?"}
    Ready -->|否| MarkUploadFailed["标记纹理上传失败"]
    Ready -->|是| DrawArtwork["绘制多层地图"]
    DrawArtwork --> DrawEffects["烟雾 / 火焰 / 投掷物"]
    DrawEffects --> DrawPlayers["绘制玩家、追踪器与枪口闪烁"]
    DrawPlayers --> EndFrame["endFrame()"]
    Sync["syncStatus()"] --> Done(["结束"])
```

**图表来源**
- [renderer.ts:600-740](file://packages/radar/src/renderer.ts#L600-L740)
- [renderer.ts:740-840](file://packages/radar/src/renderer.ts#L740-L840)

**本节来源**
- [renderer.ts:150-260](file://packages/radar/src/renderer.ts#L150-L260)
- [renderer.ts:600-840](file://packages/radar/src/renderer.ts#L600-L840)

## 性能与采样特征

radar 包在多处采用恒定代价或小规模局部算法：

| 模块 | 性能特征 |
| --- | --- |
| `compressTrail` | 每次扫描轨迹并移除几何误差最小的中间点，最多保留 `trailPoints` |
| `isPointsContinuous` | 用平面距离与 Z 容差做线性判断 |
| `discontinuous` | 使用当前 `sampledAt` 与传入 `now` 计算区间 |
| `RetargetMotion` | 基于 `max(RADAR_PRESENTATION.correctionSmoothingMs, sampleIntervalMs)` |
| `RadarTextureCache` | 有界 LRU，最多 64 个纹理 |
| `createRadarRenderer` | `devicePixelRatioCap` 控制 backingSize |
| `smoke-lifespan` | 固定展示 20 秒，避免无限膨胀 |
| `inferno flames` | 上限 `RADAR_PRESENTATION.maxFlames` |
| `players` | 上限 `RADAR_PRESENTATION.maxPlayers` |
| `exits` | 上限 `RADAR_PRESENTATION.maxGrenades` |

确定性回放还通过“不使用未来位置”的策略降低不确定性开销：位置来自过去最近样本，而 effect 时间本身随 `presentationTimeMs` 自然推进。

**本节来源**
- [realtime-presenter.ts:11-50](file://packages/radar/src/realtime-presenter.ts#L11-L50)
- [realtime-presenter.ts:50-86](file://packages/radar/src/realtime-presenter.ts#L50-L86)
- [texture-cache.ts:43-72](file://packages/radar/src/texture-cache.ts#L43-L72)
- [replay-sampler.ts:110-132](file://packages/radar/src/replay-sampler.ts#L110-L132)

## 故障排查

### WebGL 不支持

**现象**

- `getStatus()` 立即返回 `unavailable`。
- `onStatusChange('unavailable')`。
- `onDiagnostic` 出现 `webgl-unavailable`。
- 渲染器和 `setTheme`、`setMapResources`、`resize`、`dispose` 仍存在，但实际绘制为空操作。

**处理方式**

- 在 `onStatusChange === 'unavailable'` 时显示降级 UI。
- 不要在无 WebGL 上下文时继续发送重型纹理数据。
- 如果是 WebGL 上下文丢失，状态应变为 `recovering`。

### 纹理加载失败

**原因**

- `RadarAssetProvider.loadImage` 拒绝。
- `failedUrls` 中保留了 URL。
- `checkBinding` 失败或 `hasFailedRequiredFloor` 返回 true。
- 状态变为 `unavailable`。

**处理方式**

- 关注 `onDiagnostic` 中的 `asset-load-failed`、`mapId`、`url`、`detail`。
- `createUrlRadarAssetBinding` 的 `loadImage` 会在错误时带上 URL。
- 资源 epoch 变化会清理挂起的 `pendingLoads`，跨地图切换时应重新请求。

### 诊断输出解析

`RadarDiagnostic` 至少包含 `code` 与 `message`，部分诊断包含 `mapId`、`url`、`detail`。`RadarRenderer.createRadarRenderer` 会对同一 key 的去重日志：

```text
${diag.code}:${diag.mapId ?? ''}:${diag.url ?? ''}
```

因此同一地图和资源 URL 的重复错误只会派发一次，直到 `lastEmittedDiagKey` 被下一次地图或资源变更清除。

### 性能瓶颈

常见优化方向：

| 问题 | 建议 |
| --- | --- |
| 纹理过大 | 降低 `devicePixelRatioCap` |
| 多张大图频繁重建 | 复用 `assetProvider` 与 `verifiedAssets`，避免重复 `setMapResources` |
| 高频 rAF | 只在 `onNeedsRender`、`onFrameRendered` 或播放器活动状态下调度 |
| 大量烟雾 | 使用稳定 seed，减少不必要纹理重建 |
| 轨迹过长 | 让 `RealtimePresenter.compressTrail` 裁剪至 `trailPoints` |
| 未知地图 | 尽早提供 `createRadarMapInfo`，避免持续 `unsupported-map` |

### 分辨率与 game-data 集成

雷达包本身不读取 JSON 文件，而是接收结构化对象。正确集成方式是：

1. 从 `@cs2-toolkit/game-data` 取得 `MapDefinition`。
2. 调用 `createRadarMapInfo(mapDef)` 得到 `RadarMapInfo`。
3. 将 `MapDefinition.calibration.scale` 与 `referenceSize` 传递给渲染层。
4. 将 `calibration.calibrationSha256` 作为地图版本标识参与资源校验。
5. 如果底层是 `@cs2-toolkit/assets`，使用 `checkMapAssetCompatibility` 得到兼容的 `RadarVerifiedMapAssets`。
6. 传给 `createRadarRenderer({ verifiedAssets, assetProvider, theme })`。
7. 把同一路径中的 `RadarMapInfo` 交给 `RealtimePresenter({ resolveMap })` 或直接放入 `snapshot.mapInfo`。
8. 回放模式下同样使用 `mapInfo` 保证 `requiredFloors`、`layers`、`unitRadius` 和 `calibrationSha256` 与真实地图一致。

**本节来源**
- [renderer.ts:184-260](file://packages/radar/src/renderer.ts#L184-L260)
- [renderer.ts:340-450](file://packages/radar/src/renderer.ts#L340-L450)
- [types.ts:20-40](file://packages/radar/src/types.ts#L20-L40)
- [assets.ts:132-157](file://packages/radar/src/assets.ts#L132-L157)

## 完整代码示例：create 与 render

以下示例聚焦 `createRadarRenderer` + `RealtimePresenter` 的非 React 用法。完整代码位于官方 README 的 vanilla WebGL 2 Integration 章节。

示例步骤：

1. 从 `@cs2-toolkit/game-data` 取得 `MapDefinition`。
2. 通过 `@cs2-toolkit/assets` 的 `loadAssetProvider()` 加载资源提供者。
3. 使用 `checkMapAssetCompatibility(nuke, provider)` 获得 `compatible` 与 `verifiedAssets`。
4. 用 `createRadarMapInfo(nuke)` 构造 `RadarMapInfo`。
5. 创建 `new RealtimePresenter({ resolveMap })`。
6. 创建 `document.querySelector('canvas')` 对应的 `HTMLCanvasElement`。
7. 调用 `createRadarRenderer(canvas, { assetProvider, verifiedAssets, theme, onNeedsRender, onDiagnostic })`。
8. 在新帧到达时调用 `presenter.accept(viewFrame, now)`。
9. 在 `requestAnimationFrame` 中依次调用 `presenter.tick(now, false)`、`presenter.getRenderState(now)` 与 `renderer.render(state)`。
10. 当 `renderer.getStatus() === 'ready' && state.activeMotion` 时继续 rAF。
11. 地图切换时调用 `renderer.setMapResources(provider, nextCompatible.verifiedAssets)`。
12. 应用卸载时取消 rAF 并调用 `renderer.dispose()`。

关键输入对象来自 `types.ts` 与 `realtime-presenter.ts`：

| 输入 | 位置 |
| --- | --- |
| `RadarViewFrame` | `types.ts` |
| `RadarRenderState` | `types.ts` |
| `RealtimePresenterOptions` | `realtime-presenter.ts` |
| `createRadarMapInfo` | `types.ts` |
| `RadarRendererOptions` | `renderer.ts` |
| `RadarAssetProvider` | `assets.ts` |
| `RadarVerifiedMapAssets` | `assets.ts` |
| `RadarDiagnostic` | `types.ts` |

**本节来源**
- [README.md:120-190](file://packages/radar/README.md#L120-L190)
- [index.ts:41-74](file://packages/radar/src/index.ts#L41-L74)
- [renderer.ts:25-57](file://packages/radar/src/renderer.ts#L25-L57)

## 结论

`@cs2-toolkit/radar` 把 CS2 小地图渲染拆分为清晰的数据、表现、纹理与绘制四层。它对 WebGL 2 做了显式可用性检查；对地图资源做了显式校验；对回放做了确定性约束；对主题与布局做了解耦覆盖；并通过 `RadarAssetProvider` 让业务方可以在不安装 `@cs2-toolkit/assets` 的前提下注入自己的底图与图标。

对于工程实践而言，最重要的三条约束是：

1. 必须从 `@cs2-toolkit/game-data` 取得 `MapDefinition`，再用 `createRadarMapInfo` 构造 `RadarMapInfo`，否则 `RadarVerifier`、纹理 key 和 `unitRadius` 都无法保持稳定。
2. 渲染应围绕 `onNeedsRender` 与 `onFrameRendered` 进行调度，不要在没有活跃运动或状态变化时盲目全帧循环。
3. 所有不可恢复失败都应通过 `onStatusChange` 与 `onDiagnostic` 上抛，而不是静默丢弃。

**本节来源**
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [package.json:20-66](file://packages/radar/package.json#L20-L66)
- [renderer.ts:184-260](file://packages/radar/src/renderer.ts#L184-L260)