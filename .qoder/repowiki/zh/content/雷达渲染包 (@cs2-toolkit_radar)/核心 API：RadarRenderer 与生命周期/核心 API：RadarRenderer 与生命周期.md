# 核心 API：RadarRenderer 与生命周期

<cite>
**本文引用的文件**
- [packages/radar/src/renderer.ts](file://packages/radar/src/renderer.ts)
- [packages/radar/src/types.ts](file://packages/radar/src/types.ts)
- [packages/radar/src/index.ts](file://packages/radar/src/index.ts)
- [packages/radar/src/webgl-renderer.ts](file://packages/radar/src/webgl-renderer.ts)
- [packages/radar/README.md](file://packages/radar/README.md)
</cite>

## 目录

1. [介绍](#介绍)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [组件详解](#组件详解)
6. [依赖分析](#依赖分析)
7. [性能考虑](#性能考虑)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)

## 介绍

`RadarRenderer` 是 `@cs2-toolkit/radar` 提供的框架无关 WebGL 2 雷达渲染门面。它的职责不是持有游戏状态，而是把传入的 `RadarRenderState` 同步渲染到指定 `<canvas>`；资源加载、状态检测、WebGL 上下文恢复、主题归一化、尺寸计算和诊断回调均由该实现管理，对外只暴露稳定的 `RadarRenderer` 接口。

核心入口为 `createRadarRenderer(canvas, options)`。它在构造时立即尝试获取 WebGL 2 上下文并初始化内部 GPU 缓冲，随后把实例方法返回给调用方。渲染由调用者显式驱动，避免被动双缓冲重复绘制。

关键设计要点包括：

- 所有异步资源加载通过 `AbortController` 进行生命周期管理；地图切换或销毁时会统一中止未完成请求。
- 纹理上传失败会设置 `textureUploadFailed` 标记，使 `getStatus()` 在后续帧中稳定返回不可用状态，直到成功完成一次完整渲染。
- 设备像素比通过 `devicePixelRatioCap` 上限，防止高分屏导致像素缓冲异常膨胀。
- 四态状态机根据 WebGL 可用性、地图绑定正确性、地板纹理可用性和帧完成情况动态推导。

## 项目结构

本次文档聚焦 `packages/radar/src/renderer.ts`。其余相关文件提供辅助类型、导出表和底层 GPU 渲染器。

```mermaid
graph TB
  A["radar 包出口<br/>index.ts"] --> B["RadarRenderer 门面<br/>renderer.ts"]
  B --> C["WebGL 渲染实现<br/>webgl-renderer.ts"]
  B --> D["类型定义与地图信息转换<br/>types.ts"]
  A --> D
  E["官方使用示例<br/>README.md"] --> B
```

图表来源
- [packages/radar/src/index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [packages/radar/src/renderer.ts:1-200](file://packages/radar/src/renderer.ts#L1-L200)
- [packages/radar/src/types.ts:1-120](file://packages/radar/src/types.ts#L1-L120)
- [packages/radar/README.md:60-140](file://packages/radar/README.md#L60-L140)

本节不直接分析具体函数体，因此不添加章节来源。

## 核心组件

### RadarRendererOptions

`createRadarRenderer(canvas, options)` 接受以下可选配置。除 `assetProvider` 与 `verifiedAssets` 外，全部字段均为可选。

| 选项名 | 是否必填 | 说明 |
|---|---:|---|
| `assetProvider` | 否 | 初始资源提供者；可设为 `null`。未提供时仍会创建渲染对象，但资源请求会在运行时判定失败。 |
| `verifiedAssets` | 否 | 已验证的地图资产绑定；可设为 `null`。仅凭 `assetProvider` 不足以通过校验，必须与地图校准一致。 |
| `theme` | 否 | 原始主题输入、已清洗主题或 `null`。内部会通过 `resolveTheme(theme, cleanTheme)` 归一化为完整 `RadarTheme`。 |
| `devicePixelRatioCap` | 否 | 设备像素比封顶值，下限为 `1`，默认 `2`。实际像素缓存尺寸为 `Math.round(clientWidth × min(devicePixelRatio, devicePixelRatioCap))`。 |
| `onStatusChange` | 否 | 状态变化回调，参数为 `RadarStatus`。 |
| `onDiagnostic` | 非重复触发 | 接收诊断；相同 `code + mapId + url` 键只会发出一次，地图切换后才会清空去重键。 |
| `onNeedsRender` | 否 | 需要重新入队绘制时的通知回调。它是外部动画循环的主要触发源之一。 |
| `onFrameRendered` | 否 | 一次完整的成功帧结束后收到；包含帧序列、采样序列和当前 `mapId`。 |

### RadarStatus 四态

| 状态 | 含义 | 典型触发条件 |
|---|---|---|
| `loading` | 正在建立 WebGL、加载资源或等待首帧完成。 | 尚未保存有效渲染状态；`lastState` 为空；纹理已全部提交但 `floorsUploadedForState` 仍为假。 |
| `ready` | WebGL 就绪且上一帧纹理成功上传。 | 成功进入 `endFrame()`、GPU 就绪且无上下文丢失；`floorsUploadedForState` 置为真。 |
| `recovering` | WebGL 2 上下文刚丢失，正在等待恢复。 | 触发 `webglcontextlost` 事件后立即进入；一旦上下文恢复成功即离开此状态。 |
| `unavailable` | 渲染不可用。 | WebGL 上下文不可获；WebGL 初始化失败；地图缺少校准或缺少地板描述符；绑定提供者或缺失；校准 SHA 不匹配；必需地板资源加载失败；纹理上传失败；诊断消息覆盖当前帧。 |

状态由 `deriveStatus()` 按固定优先级推导，并由 `syncStatus()` 比较旧值后才回调 `onStatusChange`，避免同一状态重复广播。

### createRadarRenderer 返回值

```mermaid
flowchart TD
  Start(["创建 Renderer"]) --> GetContext["请求 WebGL 2 上下文"]
  GetContext --> ContextOk{"上下文是否存在？"}
  ContextOk -->|"否"| Unavailable["状态设为 unavailable"]
  Unavailable --> ReturnStub["返回空操作包装对象"]
  ContextOk -->|"是"| InitGl["初始化 WebGL2RadarRenderer"]
  InitGl --> GlReady{"GPU 初始化成功？"}
  GlReady -->|"否"| DestroyAndUnavailable["释放 GPU 资源并返回 unavailable"]
  GlReady -->|"是"| BuildAPI["构建 render / clear / setTheme / setMapResources / resize / getStatus / dispose"]
  BuildAPI --> Ready(["返回 RadarRenderer"])
```

图表来源
- [packages/radar/src/renderer.ts:200-290](file://packages/radar/src/renderer.ts#L200-L290)
- [packages/radar/src/renderer.ts:1300-1361](file://packages/radar/src/renderer.ts#L1300-L1361)

#### Canvas 约束与 WebGK 不可用的诊断

`createRadarRenderer` 的第一个参数应传入真正的浏览器 `<canvas>` DOM 元素。实现使用其 `getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: 'high-performance' })` 结果判断可用性。

若返回值为空，则不会抛出错误，而是：

- 将内部状态设置为 `unavailable`。
- 调用 `options.onStatusChange('unavailable')`。
- 发送代码为 `webgl-unavailable` 的诊断，提示该 canvas 上不可用 WebGL 2 渲染上下文。
- 返回一套语义正确的占位对象：`render`、`resize`、`dispose` 成为空操作，`setTheme` 和 `setMapResources` 仍允许更新内部主题或资源引用并调用 `onNeedsRender`。

如果 WebGL 上下文获取成功，但 `WebGL2RadarRenderer.isReady()` 返回假，则会先释放该底层渲染器，再把状态置为 `unavailable`，发出 `webgl-init-failed` 诊断，并返回同样的空操作包装。这保证消费者即使环境异常也能安全继续执行后续清理逻辑。

#### 最小可用入口流程

```mermaid
sequenceDiagram
  participant Host as "调用方"
  participant Renderer as "createRadarRenderer"
  participant GL as "WebGL2RadarRenderer"
  participant Assets as "RadarAssetProvider"

  Host->>Renderer: createRadarRenderer(canvas, options)
  Renderer->>Renderer: resolveTheme 与 dprCap 归一化
  Renderer->>GL: new WebGL2RadarRenderer(gl)
  GL-->>Renderer: isReady()
  alt WebGL 就绪
    Renderer->>Host: 返回 RadarRenderer
    Host->>Renderer: setMapResources(provider, verifiedAssets)
    Renderer->>Assets: loadImage(url)
    Assets-->>Renderer: image 或 load 失败
    Renderer->>Host: onNeedsRender() 与可能的 onStatusChange()
  else WebGL 不可用
    Renderer->>Host: onStatusChange(unavailable)
    Renderer->>Host: onDiagnostic(webgl-unavailable 或 webgl-init-failed)
  end
```

图表来源
- [packages/radar/src/renderer.ts:200-290](file://packages/radar/src/renderer.ts#L200-L290)
- [packages/radar/src/renderer.ts:376-460](file://packages/radar/src/renderer.ts#L376-L460)
- [packages/radar/README.md:100-160](file://packages/radar/README.md#L100-L160)

## 架构总览

`createRadarRenderer` 本身不承载大量绘图算法；它维护主题、资源绑定、纹理缓存生命周期、诊断去重、背景像素缓冲尺寸，以及调用者与底层 `WebGL2RadarRenderer` 之间的协调层。

```mermaid
graph TB
  subgraph "调用方"
    GameData["game-data 地图与快照"]
    Presentation["RealtimePresenter 或 ReplaySampler"]
  end

  subgraph "Radar 门面"
    Options["RadarRendererOptions"]
    Status["状态与诊断"]
    Images["activeImages / pendingLoads / failedUrls"]
    CacheOps["主题、图片、字形与烟雾缓存操作"]
  end

  subgraph "GPU 层"
    WebGLRenderer["WebGL2RadarRenderer"]
    Shader["顶点与片段着色器"]
  end

  GameData --> Presentation
  Presentation --> Options
  Options --> Renderer["createRadarRenderer"]
  Renderer --> Status
  Renderer --> Images
  Renderer --> CacheOps
  Renderer --> WebGLRenderer
  WebGLRenderer --> Shader
```

图表来源
- [packages/radar/src/renderer.ts:1-60](file://packages/radar/src/renderer.ts#L1-L60)
- [packages/radar/src/renderer.ts:290-460](file://packages/radar/src/renderer.ts#L290-L460)
- [packages/radar/src/webgl-renderer.ts:1-200](file://packages/radar/src/webgl-renderer.ts#L1-L200)
- [packages/radar/src/index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)

## 组件详解

### render(state)

`render(state)` 是单帧主过程，参数必须符合 `RadarRenderState` 类型定义。它不会自动创建绘制循环，也不会读取外部队列，因而适合嵌入 `requestAnimationFrame`、GSI 推送管线或回放寻址流程。

#### 状态去重策略

每次调用都会把新状态保存到 `lastState`，并按以下顺序做去重与短路：

1. 已销毁：直接返回。
2. 计算 `mapIdentity = mapId:calibrationSha256`。当它与 `lastMapIdentity` 不同时：
   - 更新 `lastMapIdentity`。
   - 递增 `resourceEpoch`。
   - 中止挂起的 `pendingLoads`。
   - 清空 `activeImages` 与 `failedUrls`。
   - 清空上次诊断去重键。
   - 清除艺术贴图缓存。
3. 若 `state.diagnostic` 存在：
   - 复位 `floorsUploadedForState`。
   - 发送诊断。
   - 清屏并更新状态。
   - 不继续绘制玩家、投掷物、手雷或计时器。
4. 若底层 GPU 不可就绪：复位标志并同步状态。
5. 通过 `checkBinding()` 校验地图、提供者、校准和地板描述符；失败时输出诊断并提前退出。

这个机制确保同一张地图只保留一组活跃资源句柄，而地图变更会主动断开旧资产的请求及缓存内容。

#### 纹理上传失败与 ready 恢复

渲染过程会为每个必需地板发起图片加载。只要任一必需地板尚未加载完成，渲染就返回 `loading`；若任意必需地板曾上报加载失败，则返回 `unavailable`。

当全部地板进入 `glRenderer.cache.artwork(...)` 并完成 `drawTexturedQuad()` 后，实现检查：

- 若任何地板未能上传，或 GPU 已结束准备，会将 `floorsUploadedForState` 置回假，并根据条件设置 `textureUploadFailed`。
- 只有真正到达 `glRenderer.endFrame()` 且 `isReady()` 与没有上下文丢失时，才会把 `floorsUploadedForState` 置为真，清除 `textureUploadFailed`，更新状态并发布 `onFrameRendered`。

这意味着一次成功的关键帧是“`ready`”状态的必要条件，而不是纹理请求完成的充分条件。

#### 帧结束信号

在最终阶段，若 GPU 仍然就绪且无上下文丢失：

- 清除本次纹理上传失败的临时标记。
- 标记当前状态的地板已成功上传。
- 调用 `syncStatus()` 生成新的状态广播。
- 调用 `onFrameRendered({ sequence, sampleSequence, mapId })`，让外部统计或 UI 感知真实渲染完成的帧。

否则只复位 `floorsUploadedForState` 并同步状态，不提供 `onFrameRendered`。

### checkBinding() 四类校验

`checkBinding(state, provider, verified)` 返回 `{ ok: true }` 或带 `diagnostic` 的错误分支。四种主要失败路径如下：

| 场景 | 诊断码 | 原因 |
|---|---|---|
| 缺少校准或必需地板元数据 | `unsupported-map` | `mapId` 为空，`requiredFloors` 为空数组，或 `calibrationSha256` 不存在。 |
| 未绑定资源 | `unsupported-map` | 缺少 `provider` 或缺少 `verifiedAssets`。 |
| 地图或校准版本不一致 | `map-calibration-mismatch` | `verified.mapId` 或 `verified.calibrationSha256` 与当前渲染状态的 `mapId`、`calibrationSha256` 不一致。 |
| 缺失地板描述符 | `unsupported-map` | `verified.floors[state.requiredFloors]` 中存在未声明地图所需的地面层。 |

此外，在 `render()` 中还会结合运行时图像状态做补充判断：

- 必需地板中任意 URL 命中 `failedUrls`，返回不可用。
- 必需地板仍存在 `pendingLoads`，返回加载中。
- `drawArtwork` 返回假，意味着无法从纹理缓存取得贴图区域，进而设置 `textureUploadFailed`。

这些检查共同保证“地图描述符必须与已验证资产一致，且资源必须能完整进入 GPU 缓存”。

### setMapResources(provider, verifiedAssets)

该方法用于在同一段渲染生命周期内切换地图资源。它的行为为：

- 若传入的 `provider` 和 `verifiedMapAssets` 两个引用都与当前绑定完全相同，直接返回，不做额外清理。
- 否则递增 `resourceEpoch`。
- 更新内部 `boundProvider` 与 `boundVerifiedAssets`。
- 调用 `clearImageState()`，中止挂起请求并清空 `activeImages`、`failedUrls` 和本次纹理上传标记。
- 清空上一次诊断去重键。
- 清空底层纹理、字形及 artwork 相关缓存。
- 同步状态并通知外部需要重新绘制。

配合 game-data 使用时，应在地图切换到具有不同 `id` 或 `calibrationSha256` 的新 `MapDefinition` 之后调用该方法。

### setTheme(theme)

`setTheme()` 接受完整 `RadarTheme`、原始 `RadarThemeInput` 或 `null | undefined`，并委托 `resolveTheme(next, cleanTheme)` 得到清洗后的完整主题。随后判断两个可能影响缓存的部分：

- 若 `artwork.filter` 改变，清空 artwork 缓存。
- 若 `typography.playerFont` 或 `typography.siteBadgeFont` 改变，清空字形缓存。

最后总是调用 `onNeedsRender()`。注意它不会自动清屏，也无需显式重置 `floorsUploadedForState`，因为下一帧的 `clearCanvas()` 会在绘制前调整视口并完成背景清除。

### clear()

`clear()` 表示本次雷达视图的显式重置：

- 把 `lastState` 置为 `null`。
- 把 `floorsUploadedForState` 置为假。
- 调用 `clearCanvas()` 更新像素缓冲大小、`viewport` 并清除颜色缓冲区。
- 调用 `syncStatus()`。

由于 `lastState` 变为 `null`，再次查询状态会回到 `loading`，而不是继续持有上一帧的 `ready` 语义。它适合在比赛暂停、对局断开、地图切出或调试工具重置时使用。

### resize() 与 backingSize

`resize()` 的职责是重新读取画布客户区宽度并通知重绘：

1. 调用 `computeBackingSize()`。
2. 调用 `onNeedsRender()`。

像素缓冲尺寸的计算规则为：

- 优先读取 `canvas.clientWidth`，且仅在大于 0 时使用。
- 在浏览器环境中取 `min(window.devicePixelRatio ?? 1, dprCap)`。
- 在非浏览器环境退化为 `1`。
- 最终尺寸为 `max(1, round(clientWidth × effectiveDpr))`。
- 若客户端宽度无效，则回退到 `canvas.width`。

实际的宽高赋值发生在 `clearCanvas()` 与 `render()` 中，以便保持幂等；若已有其他逻辑先于渲染写入 canvas 尺寸，`computeBackingSize()` 会在下次 `render()` 中被修正为目标尺寸。

### getStatus() 与 dispose()

`getStatus()` 直接返回内部最新状态。调用方不应自行解析 `lastState`，因为诊断、加载阶段和上下文丢失都由该实现封装处理。

`dispose()` 负责完整资源释放：

- 若已销毁则直接返回。
- 设置 `disposed = true`。
- 递增 `resourceEpoch`，使 `requestImage` 中基于 epoch 的守卫跳过残留 Promise。
- 调用 `clearImageState()`，终止 `pendingLoads`、清空 `activeImages`、`failedUrls` 和 `textureUploadFailed`。
- 解绑 `webglcontextlost` 与 `webglcontextrestored` 监听。
- 调用 `glRenderer.dispose()`。
- 把 `lastState` 置空。

需要注意的是，WebGL 自身持有的资源必须由 `glRenderer.dispose()` 负责；`RadarRenderer` 主要负责 JS 侧状态机、URL 映射、纹理缓存访问控制和事件监听清理。

### 资源与状态流转

```mermaid
flowchart LR
  A["调用 render(state)"] --> B{"已销毁？"}
  B -->|"是"| Z["直接返回"]
  B -->|"否"| C{"mapIdentity 变化？"}
  C -->|"是"| E["递增 resourceEpoch<br/>清空图片与诊断键"]
  C -->|"否"| D{"存在 frame diagnostic？"}
  E --> D
  D -->|"是"| H["输出诊断并提前返回"]
  D -->|"否"| F{"binding 通过？"}
  F -->|"否"| H
  F -->|"是"| G{"必需地板全部进入纹理缓存？"}
  G -->|"否"| I["loading 或 unavailable"]
  G -->|"是"| J["endFrame 成功后<br/>ready + onFrameRendered"]
```

图表来源
- [packages/radar/src/renderer.ts:470-690](file://packages/radar/src/renderer.ts#L470-L690)
- [packages/radar/src/renderer.ts:980-1100](file://packages/radar/src/renderer.ts#L980-L1100)
- [packages/radar/src/renderer.ts:1180-1240](file://packages/radar/src/renderer.ts#L1180-L1240)

### 创建、切换资源、渲染与调整尺寸的协作时序

```mermaid
sequenceDiagram
  participant App as "应用"
  participant Renderer as "RadarRenderer"
  participant Provider as "RadarAssetProvider"
  participant WebGL as "WebGL2RadarRenderer"

  App->>Renderer: createRadarRenderer(canvas, options)
  Renderer->>WebGL: new 初始化
  Note over Renderer: status = loading
  App->>Renderer: setMapResources(provider, verifiedAssets)
  Renderer->>Provider: loadImage(地图地板 URL)
  Provider-->>Renderer: image 或加载失败
  App->>Renderer: render(state)
  Renderer->>Renderer: checkBinding 与去重
  Renderer->>WebGL: drawTexturedQuad(cacheId, image, ...)
  WebGL-->>Renderer: endFrame
  Renderer-->>App: onFrameRendered() 与 onStatusChange(ready)
  App->>Renderer: resize()
  Renderer->>App: onNeedsRender()
  App->>Renderer: dispose()
  Renderer->>Provider: abort pending loads
  Renderer->>WebGL: dispose()
```

图表来源
- [packages/radar/src/renderer.ts:200-290](file://packages/radar/src/renderer.ts#L200-L290)
- [packages/radar/src/renderer.ts:720-860](file://packages/radar/src/renderer.ts#L720-L860)
- [packages/radar/src/renderer.ts:1300-1361](file://packages/radar/src/renderer.ts#L1300-L1361)
- [packages/radar/README.md:120-160](file://packages/radar/README.md#L120-L160)

## 依赖分析

### 类型依赖

`renderer.ts` 不导出全部雷达类型，类型主要通过 `@cs2-toolkit/game-data` 与本地 `types.ts`、`assets.ts`、`theme.ts`、`geometry.ts`、`realtime-presenter.ts` 组织。

| 依赖模块 | 用途 |
|---|---|
| `@cs2-toolkit/game-data` | 引入 `MapLayer`，供地板与图层类型表达。 |
| `./assets.js` | 引入地板枚举、资产提供者、地图资产描述和已验证地图资源。 |
| `./geometry.js` | 引入画布几何、放置位置、圆点投影与站点徽标等布局数据。 |
| `./realtime-presenter.js` | 引入呈现配置和楼层透明度插值常量。 |
| `./theme.js` | 清洗和归一化主题输入。 |
| `./types.js` | 引入渲染状态、状态枚举、诊断和帧完成信息。 |
| `./webgl-renderer.js` | 获得 GPU 抽象、缓存和图形基元能力。 |

### 导出契约

`packages/radar/src/index.ts` 明确把 `RadarRenderer` 和 `createRadarRenderer` 重新导出，同时暴露 `createRadarMapInfo`。这意味着上层只需依赖 `@cs2-toolkit/radar` 包即可接入核心渲染和地图信息转换。

```mermaid
graph LR
  A["index.ts"] --> B["createRadarRenderer"]
  A --> C["createRadarMapInfo"]
  A --> D["cleanTheme / resolveTheme"]
  A --> E["RealtimePresenter"]
  B --> F["renderer.ts"]
  C --> G["types.ts"]
```

图表来源
- [packages/radar/src/index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [packages/radar/src/renderer.ts:1-60](file://packages/radar/src/renderer.ts#L1-L60)
- [packages/radar/src/types.ts:1-40](file://packages/radar/src/types.ts#L1-L40)

## 性能考虑

RadarRenderer 的性能特征主要来自以下几点：

| 方面 | 设计选择 | 影响 |
|---|---|---|
| 显式渲染驱动 | 不提供隐藏帧循环 | 避免不必要的绘制开销。 |
| `dprCap` | 默认 `2`，最小 `1` | 控制高分辨率画布的像素总量，防止极端 DPR 造成内存爆炸。 |
| 异步资源加载 | `pendingLoads` 配合 `AbortController` | 地图切换后停止旧 URL 下载并减少 CPU 和带宽浪费。 |
| 图片活跃引用 | `activeImages` 按 URL 记录句柄 | 同一个 URL 多次渲染不走网络，且不在内部调用 `.close()`，由提供者统一管理图像资源。 |
| 纹理缓存 | `glRenderer.cache` | artwork、glyph、smoke、image 区域复用减少重复上传。 |
| 帧完成判定 | `floorsUploadedForState` | 避免因中间帧或上传失败频繁抖动 `ready` 状态。 |
| `powerPreference` | `'high-performance'` | 向浏览器 GPU 调度器建议优先性能路径。 |

建议调用方只在 `onNeedsRender()`、运动状态变化、地图切换或手动 `resize()` 后重新安排渲染任务。对于静态画面，应避免每帧调用 `render()`。

[本节提供通用性能指导，不直接分析具体函数实现，因此不添加章节来源。]

## 故障排查指南

### WebGL 不可用

若创建时立即进入 `unavailable`，请先确认：

- 运行环境确实是现代浏览器。
- 目标 `<canvas>` 支持 `webgl2`。
- `canvas.getContext('webgl2', ...)` 不是 `null`。
- 未提前被其他库污染 `getContext` 实现。

诊断回调会发送 `webgl-unavailable`；若 WebGL 可获取但渲染器初始化失败，则发送 `webgl-init-failed`。

### 地图资源不匹配

最常见原因是 `verifiedAssets.mapId` 或 `verifiedAssets.calibrationSha256` 与 `RadarRenderState` 中的对应字段不一致。排查顺序如下：

1. 确认地图 ID 是否与当前对局的 `state.mapId` 严格一致。
2. 打印 `verified.calibrationSha256` 与 `state.calibrationSha256`。
3. 确认 `state.requiredFloors` 中的每一个地板都存在于 `verified.floors`。
4. 地图切换后务必调用 `setMapResources(provider, nextVerifiedAssets)`，不要只修改主题。

### 必需地板加载失败

当某个地板 URL 请求被拒绝、超时或跨域失败时，实现会把 URL 加入 `failedUrls`，发送 `asset-load-failed` 诊断，并把 `status` 推到 `unavailable`。此时应检查：

- 资源服务器地址是否正确。
- `baseUrl` 与 manifest 中的相对路径能否拼接。
- 是否需要预先生成雷达图集或启动静态服务器。
- 控制台是否有跨域响应头问题。

### 纹理上传失败

即使图片已下载到内存，也可能在写入 WebGL 纹理时失败。此时：

- `floorsUploadedForState` 保持假。
- 若不存在上下文丢失，`textureUploadFailed` 会被置为真。
- `getStatus()` 长期返回 `unavailable`，并在 `endFrame()` 完成后重新测试。
- 诊断中包含地图 ID。

常见诱因包括 WebGL 上下文损坏、纹理尺寸超过设备限制、GPU 内存不足或被系统回收。

### 上下文丢失与恢复

Canvas 触发 `webglcontextlost` 时，内部会：

- 阻止默认行为。
- 标记 `contextLost`。
- 复位 `floorsUploadedForState`。
- 调用 `glRenderer.handleContextLost()`。
- 状态变回 `recovering` 并发送 `webgl-context-lost` 诊断。

若随后恢复成功，会重置 `glRestoreFailed`、`textureUploadFailed` 和 `floorsUploadedForState`，调用 `handleContextRestored()`，清空诊断键并请求重绘。若恢复失败，则设置 `glRestoreFailed = true`，状态回到 `unavailable` 并发送 `webgl-init-failed`。

### 快速回归流程

```mermaid
stateDiagram-v2
  [*] --> Loading
  Loading --> Ready : "完整上传帧且 GPU 就绪"
  Loading --> Unavailable : "diagnostic、校验失败或必需地板失败"
  Ready --> Loading : "clear()"
  Ready --> Recovering : "webglcontextlost"
  Recovering --> Ready : "restore 成功且端帧成功"
  Recovering --> Unavailable : "restore 失败"
  Unavailable --> Loading : "new state 进入渲染流程"
  Loading --> Unavailable : "upload 失败"
```

图表来源
- [packages/radar/src/renderer.ts:260-330](file://packages/radar/src/renderer.ts#L260-L330)
- [packages/radar/src/renderer.ts:440-520](file://packages/radar/src/renderer.ts#L440-L520)
- [packages/radar/src/renderer.ts:1180-1240](file://packages/radar/src/renderer.ts#L1180-L1240)

## 结论

`createRadarRenderer` 是一个清晰的最小可用界面：它把 HTML canvas、主题、资源提供者、地图校准与 WebGL 2 生命周期封装在一起，同时坚持同步渲染、异步加载、事件通知和诊断去重的组合策略。

使用建议如下：

- 始终使用 `createRadarMapInfo(mapDef)` 生成 `RadarMapInfo`，并把 `mapId`、`requiredFloors`、`layers`、`calibration` 和 `calibrationSha256` 注入渲染状态。
- 资源切换必须成对传入 provider 与已验证地图资产，并在地图变更后调用 `setMapResources`。
- 用 `getStatus()` 驱动外部 UI 指示器，用 `onNeedsRender()` 驱动绘制循环，用 `onFrameRendered()` 追踪真实完成的帧。
- 分辨率变化时调用 `resize()`，不要用手动改变 canvas 宽高替代这一流程。
- 组件卸载时必须调用 `dispose()`，确保挂起请求中止、事件监听移除和底层 GPU 资源释放。
- 排查问题时按“上下文 → 校准 → 资源 → 纹理上传 → 帧结束”的顺序定位，并参考四个诊断类别确定是环境问题、地图绑定问题还是资源负载问题。

[本节总结本仓库公开 API 的使用建议，不新增文件级分析，因此不添加章节来源。]