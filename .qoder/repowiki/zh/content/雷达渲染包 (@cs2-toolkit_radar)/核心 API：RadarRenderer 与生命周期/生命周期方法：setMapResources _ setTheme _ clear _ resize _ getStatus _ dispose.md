# 生命周期方法：setMapResources / setTheme / clear / resize / getStatus / dispose

<cite>
**本文引用的文件**   
- [renderer.ts](file://packages/radar/src/renderer.ts)
- [types.ts](file://packages/radar/src/types.ts)
- [assets.ts](file://packages/radar/src/assets.ts)
- [theme.ts](file://packages/radar/src/theme.ts)
- [webgl-renderer.ts](file://packages/radar/src/webgl-renderer.ts)
</cite>

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [关键生命周期方法详解](#关键生命周期方法详解)
6. [最小可用代码流程](#最小可用代码流程)
7. [状态迁移与 onStatusChange 协作](#状态迁移与-onstatuschange-协作)
8. [依赖关系分析](#依赖关系分析)
9. [性能注意事项](#性能注意事项)
10. [常见问题排查](#常见问题排查)
11. [结论](#结论)

## 简介

RadarRenderer 是一个框架无关的 WebGL 2 雷达渲染对象。它不主动持有 Canvas 所有者的生命周期，而是通过一组同步方法接收游戏数据、主题与资源，并在内部通过 `onNeedsRender` 回调通知宿主触发下一帧渲染；状态变更则通过 `onStatusChange` 回调通知调用方。

`createRadarRenderer` 返回的对象暴露以下生命周期能力：

- `setMapResources(provider, verifiedMapAssets)`
- `setTheme(theme)`
- `clear()`
- `resize()`
- `getStatus()`
- `dispose()`
- `render(state)`
- `onFrameRendered`、`onDiagnostic`、`onNeedsRender`、`onStatusChange`

这些方法的实现位于 [renderer.ts](file://packages/radar/src/renderer.ts)，并通过类型接口、资源绑定、主题归一化和 WebGL 渲染器协同工作。

**章节来源**
- [renderer.ts:28-46](file://packages/radar/src/renderer.ts#L28-L46)
- [renderer.ts:1-27](file://packages/radar/src/renderer.ts#L1-L27)

## 项目结构

雷达渲染相关的主要源文件如下：

| 文件 | 职责 |
|---|---|
| [renderer.ts](file://packages/radar/src/renderer.ts) | 创建 RadarRenderer 实例、状态机、纹理请求、Canvas 与渲染帧流程 |
| [webgl-renderer.ts](file://packages/radar/src/webgl-renderer.ts) | WebGL 2 顶点/片段着色器、绘图抽象和缓存基础操作 |
| [assets.ts](file://packages/radar/src/assets.ts) | 地图资源描述符、图标资源描述符、`RadarAssetProvider` 和 URL 绑定工具 |
| [theme.ts](file://packages/radar/src/theme.ts) | 主题输入到完整主题的归一化逻辑 |
| [types.ts](file://packages/radar/src/types.ts) | 诊断代码、状态类型、渲染状态、帧与玩家等数据结构 |

```mermaid
graph TB
  Renderer["RadarRenderer<br/>createRadarRenderer"]
  Theme["主题系统<br/>resolveTheme / cleanTheme"]
  Assets["资源描述与提供器<br/>RadarAssetProvider<br/>RadarVerifiedMapAssets"]
  WebGL["WebGL2 渲染器<br/>WebGL2RadarRenderer"]
  Types["数据模型<br/>RadarStatus<br/>RadarDiagnostic"]
  Geometry["几何与布局<br/>radarCanvasPlacement 等"]

  Renderer --> Theme
  Renderer --> Assets
  Renderer --> WebGL
  Renderer --> Types
  Renderer --> Geometry
  WebGL --> Geometry
```

**图表来源**
- [renderer.ts:28-46](file://packages/radar/src/renderer.ts#L28-L46)
- [renderer.ts:1-27](file://packages/radar/src/renderer.ts#L1-L27)
- [assets.ts:1-157](file://packages/radar/src/assets.ts#L1-L157)
- [theme.ts:125-181](file://packages/radar/src/theme.ts#L125-L181)
- [types.ts:1-275](file://packages/radar/src/types.ts#L1-L275)

**章节来源**
- [renderer.ts:28-46](file://packages/radar/src/renderer.ts#L28-L46)
- [assets.ts:1-157](file://packages/radar/src/assets.ts#L1-L157)
- [theme.ts:125-181](file://packages/radar/src/theme.ts#L125-L181)
- [types.ts:1-275](file://packages/radar/src/types.ts#L1-L275)

## 核心组件

### RadarRendererOptions

创建 RadarRenderer 时可传入选项：

| 选项 | 类型 | 作用 |
|---|---|---|
| `assetProvider` | `RadarAssetProvider \| null` | 初始资源提供器 |
| `verifiedAssets` | `RadarVerifiedMapAssets \| null` | 初始已验证地图资源 |
| `theme` | `RadarTheme \| RadarThemeInput \| null` | 初始主题或可归一化的主题输入 |
| `devicePixelRatioCap` | `number` | 控制 backing size 时使用的设备像素比上限 |
| `onStatusChange` | `(status) => void` | 状态变化回调 |
| `onDiagnostic` | `(diagnostic) => void` | 诊断信息回调 |
| `onNeedsRender` | `() => void` | 标记需要重新渲染 |
| `onFrameRendered` | `(info) => void` | 成功完成整帧后回调 |

**章节来源**
- [renderer.ts:28-46](file://packages/radar/src/renderer.ts#L28-L46)

### RadarRenderer 接口

RadarRenderer 暴露以下方法：

- `render(state)`
- `clear()`
- `setTheme(theme)`
- `setMapResources(provider, verifiedMapAssets)`
- `resize()`
- `getStatus()`
- `dispose()`

**章节来源**
- [renderer.ts:34-46](file://packages/radar/src/renderer.ts#L34-L46)

### 资源类型

| 类型 | 用途 |
|---|---|
| `RadarImageSource` | 实际图像，可以是 `HTMLImageElement` 或 `ImageBitmap` |
| `RadarAssetProvider` | 提供图标描述和图片加载 Promise |
| `RadarMapAssetDescriptor` | 单张地图层资源的尺寸、URL、校验哈希与校准哈希 |
| `RadarVerifiedMapAssets` | 已验证地图资产绑定，包含 mapId、校准哈希、必需楼层及楼层描述映射 |
| `RadarMapInfo` | 地图校准、必需楼层与层级元数据 |

**章节来源**
- [assets.ts:1-157](file://packages/radar/src/assets.ts#L1-L157)
- [types.ts:1-80](file://packages/radar/src/types.ts#L1-L80)

### 主题类型

`resolveTheme` 接受 `RadarTheme` 或 `RadarThemeInput`，并以 `cleanTheme` 作为默认基值进行字段合并。如果传入的 `playerScale` 不是有限正数，会回退为基主题值并限制为不小于 0.25。

**章节来源**
- [theme.ts:95-181](file://packages/radar/src/theme.ts#L95-L181)

## 架构总览

RadarRenderer 的职责边界很清晰：它不自行管理 Canvas 的销毁，而是把 `dispose()` 中需要清理的上下文监听器和 WebGPU/WebGL 资源交给实现者统一处理。真正的图形绘制委托给 `WebGL2RadarRenderer`，而资源与图片由 `RadarAssetProvider` 提供。

```mermaid
graph LR
  Host["宿主应用"] --> Create["createRadarRenderer(canvas, options)"]
  Create --> Instance["RadarRenderer 实例"]
  Host --> SetTheme["setTheme(theme)"]
  Host --> SetMapResources["setMapResources(provider, verifiedMapAssets)"]
  Host --> Resize["resize()"]
  Host --> Clear["clear()"]
  Host --> Render["render(RadarRenderState)"]
  Host --> Status["getStatus()"]
  Host --> Dispose["dispose()"]
  Instance --> OnNeedsRender["onNeedsRender()"]
  Instance --> OnStatusChange["onStatusChange(status)"]
  Instance --> OnDiagnostic["onDiagnostic(diagnostic)"]
  Instance --> OnFrameRendered["onFrameRendered(info)"]
```

[无图表来源说明：该图为概念性调用关系概览，不直接对应单个源码片段]

## 关键生命周期方法详解

### createRadarRenderer

构造过程按以下顺序执行：

1. 初始化内部 `theme`。若传入 `options.theme`，调用 `resolveTheme(options.theme, cleanTheme)`；否则直接使用 `cleanTheme`。
2. 记录 `boundProvider` 和 `boundVerifiedAssets`，取值来自 `options.assetProvider` 与 `options.verifiedAssets`，未提供时使用 `null`。
3. 计算 `dprCap`，取 `max(1, devicePixelRatioCap ?? 2)`。
4. 初始状态设为 `'loading'`，同时初始化 `disposed = false`、`contextLost`、`glRestoreFailed`、`textureUploadFailed`。
5. 保存上次渲染的 `lastState`、上次地图标识 `lastMapIdentity`、上次游戏边界 `lastGameBoundary`、已上传楼层标志 `floorsUploadedForState` 和最近一次发送的诊断键 `lastEmittedDiagKey`。
6. 通过 `canvas.width || 1` 计算初始 `backingSize`。
7. 创建资源周期集合：`activeImages`、`pendingLoads`、`failedUrls`。
8. 尝试获取 `canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, powerPreference: 'high-performance' })`。

如果未能获得 WebGL 2 上下文，或者 `WebGL2RadarRenderer` 初始化失败，实现会提前返回一个“降级接口”对象：状态改为 `'unavailable'`，触发 `onStatusChange` 和对应的 `webgl-unavailable`、`webgl-init-failed` 诊断。此时 setter 不会真正创建 WebGL 资源，也不会抛出异常。

当 WebGL 就绪时，还会挂接 `webglcontextlost` 和 `webglcontextrestored` 事件处理器，用于状态从 `ready` 迁移到 `recovering`，或在恢复失败后回到 `unavailable`。

**章节来源**
- [renderer.ts:130-320](file://packages/radar/src/renderer.ts#L130-L320)
- [theme.ts:125-181](file://packages/radar/src/theme.ts#L125-L181)
- [types.ts:200-275](file://packages/radar/src/types.ts#L200-L275)

### setMapResources(provider, verifiedMapAssets)

该方法在实现中有两个语义层：

1. **调用时立即执行的赋值**  
   - 如果当前参数与 `boundProvider`、`boundVerifiedAssets` 相同，则直接返回，不做重复工作。
   - 否则递增 `resourceEpoch`。
   - 更新 `boundProvider` 与 `boundVerifiedAssets`。
   - 调用 `clearImageState()`，中断所有待加载请求，清空 `activeImages`、`pendingLoads` 与 `failedUrls`。
   - 调用 `clearDiagnosticKey()`，避免旧地图的诊断被复用。
   - 调用 `glRenderer.cache.clear()`，清理 WebGL 侧缓存。
   - 调用 `syncStatus()`。
   - 最后调用 `options.onNeedsRender?.()`。

2. **纹理不会立即重新加载**  
   即使资源已改变，地图贴图也不会在 `setMapResources` 内再次下载。纹理请求发生在 `render` 流程中遍历 `state.requiredFloors` 时的 `requestImage(descriptor.url)`。因此切换资源后必须至少调用一次 `render(state)`，才能开始新的图像加载与纹理上传。

```mermaid
flowchart TD
  Start["setMapResources(provider, verifiedMapAssets)"] --> Compare{"provider 或 verifiedMapAssets 发生变化？"}
  Compare -->|否| End["直接返回"]
  Compare -->|是| Epoch["递增 resourceEpoch"]
  Epoch --> Assign["赋值 boundProvider / boundVerifiedAssets"]
  Assign --> ClearImages["clearImageState：<br/>中止 pendingLoads、清空 activeImages 与 failedUrls"]
  ClearImages --> ClearDiag["clearDiagnosticKey()"]
  ClearDiag --> ClearCache["glRenderer.cache.clear()"]
  ClearCache --> SyncStatus["deriveStatus 并可能触发 onStatusChange"]
  SyncStatus --> Notify["调用 onNeedsRender"]
  Notify --> End
```

**图表来源**
- [renderer.ts:1330-1346](file://packages/radar/src/renderer.ts#L1330-L1346)

**章节来源**
- [renderer.ts:1330-1346](file://packages/radar/src/renderer.ts#L1330-L1346)
- [renderer.ts:300-314](file://packages/radar/src/renderer.ts#L300-L314)

### setTheme(theme)

`setTheme(next)` 的执行顺序为：

1. 调用 `resolveTheme(next, cleanTheme)` 得到规范化主题。
2. 比较 artwork 的 `filter` 是否与当前 `theme.artwork.filter` 不同。
3. 比较新主题的 `typography.playerFont`、`typography.siteBadgeFont` 是否发生变化。
4. 用规范化结果覆盖内部 `theme`。
5. 若 artwork 过滤方式变化，则调用 `glRenderer.cache.clearArtwork()`。
6. 若字体变化，则调用 `glRenderer.cache.clearGlyphs()`。
7. 调用 `options.onNeedsRender?.()`。

需要注意：`setTheme` 只更新内部 `theme` 引用，并不会自动重绘。只有在下一次 `render(state)` 中才会使用新的排版、颜色或画面过滤策略。

**章节来源**
- [renderer.ts:812-835](file://packages/radar/src/renderer.ts#L812-L835)
- [theme.ts:125-181](file://packages/radar/src/theme.ts#L125-L181)

### clear()

`clear()` 的作用是清空上一次渲染输入，使渲染对象回到“无状态”可复用位置：

- 将 `lastState` 置为 `null`。
- 将 `floorsUploadedForState` 置为 `false`。
- 调用 `clearCanvas()`，清除 Canvas 内容并重置 WebGL viewport。
- 调用 `syncStatus()`。

`clear()` 不会销毁 WebGL 上下文，也不会终止外部资源。它只是告诉渲染器“没有有效的上一帧状态”，后续 `getStatus()` 通常会返回 `'loading'`。

`clearCanvas()` 还负责在当前 Canvas 尺寸与 `backingSize` 不一致时同步 `canvas.width` 和 `canvas.height`，然后设置 `gl.viewport(0, 0, backingSize, backingSize)`、关闭 `SCISSOR_TEST`、设置清屏颜色并执行 `gl.clear(gl.COLOR_BUFFER_BIT)`。

**章节来源**
- [renderer.ts:1348-1355](file://packages/radar/src/renderer.ts#L1348-L1355)
- [renderer.ts:343-353](file://packages/radar/src/renderer.ts#L343-L353)

### resize()

`resize()` 只做两件事：

1. 调用 `computeBackingSize()`。
2. 调用 `options.onNeedsRender?.()`。

`computeBackingSize()` 的推导规则如下：

- 读取 `canvas.clientWidth`。
- 若它是有效正数，则根据环境选择 `window.devicePixelRatio || 1`，再使用 `Math.min(..., dprCap)`。
- 最终 `backingSize = Math.max(1, Math.round(clientWidth * dpr))`。
- 如果无法得到有效的 `clientWidth`，则回退使用 `canvas.width`。
- 若 `typeof window !== 'undefined'`，才访问 `devicePixelRatio`；否则视为 1。

真正的 `canvas.width`、`canvas.height` 赋值通常发生在 `render` 路径中 `clearCanvas()` 或其等价尺寸判断分支。这种设计让 `resize()` 保持轻量，并把 Canvas 物理尺寸调整推迟到实际绘制阶段。

**章节来源**
- [renderer.ts:1336-1341](file://packages/radar/src/renderer.ts#L1336-L1341)
- [renderer.ts:327-342](file://packages/radar/src/renderer.ts#L327-L342)
- [renderer.ts:343-353](file://packages/radar/src/renderer.ts#L343-L353)

### getStatus()

`getStatus()` 返回当前快照 `status` 变量。真实的状态判定由 `deriveStatus()` 完成：

1. 如果 `glRestoreFailed` 为真，或者 WebGL 渲染器不可用且尚未发生 `contextLost`，状态为 `'unavailable'`。
2. 如果 `contextLost` 为真，状态为 `'recovering'`。
3. 如果 `lastState === null`，状态为 `'loading'`。
4. 如果最新状态携带 `diagnostic`，状态为 `'unavailable'`。
5. 如果 `checkBinding(lastState, boundProvider, boundVerifiedAssets).ok` 为假，状态为 `'unavailable'`。
6. 如果存在缺失的资源地板或 `textureUploadFailed` 为真，状态为 `'unavailable'`。
7. 如果 `floorsUploadedForState` 为真，状态为 `'ready'`。
8. 其他情况为 `'loading'`。

其中 `checkBinding` 会检查 mapId 是否为空、是否需要 floor 描述、是否有校准哈希；还会检查已绑定 provider 和 verifiedMapAssets 是否存在；以及 `mapId` 与 `calibrationSha256` 是否与当前 `state` 匹配；最后逐个检查所需 floor 是否在 `verified.floors` 中出现。

```mermaid
flowchart TD
  Start["deriveStatus()"] --> CheckRestore{"glRestoreFailed 或 WebGL 未就绪？"}
  CheckRestore -->|是| Unavailable["'unavailable'"]
  CheckRestore -->|否| CheckContext{"contextLost？"}
  CheckContext -->|是| Recovering["'recovering'"]
  CheckContext -->|否| CheckState{"lastState 是否为 null？"}
  CheckState -->|是| Loading["'loading'"]
  CheckState -->|否| CheckDiagnostic{"lastState.diagnostic 存在？"}
  CheckDiagnostic -->|是| Unavailable
  CheckDiagnostic -->|否| CheckBinding{"checkBinding 是否通过？"}
  CheckBinding -->|否| Unavailable
  CheckBinding -->|是| CheckFailed{"必需地板失败或 textureUploadFailed？"}
  CheckFailed -->|是| Unavailable
  CheckFailed -->|否| CheckUploaded{"floorsUploadedForState？"}
  CheckUploaded -->|是| Ready["'ready'"]
  CheckUploaded -->|否| Loading
```

**图表来源**
- [renderer.ts:284-311](file://packages/radar/src/renderer.ts#L284-L311)
- [renderer.ts:76-128](file://packages/radar/src/renderer.ts#L76-L128)

**章节来源**
- [renderer.ts:284-311](file://packages/radar/src/renderer.ts#L284-L311)
- [renderer.ts:76-128](file://packages/radar/src/renderer.ts#L76-L128)
- [renderer.ts:1338-1341](file://packages/radar/src/renderer.ts#L1338-L1341)

### dispose()

`dispose()` 是资源回收入口：

1. 如果已经 disposed，则直接返回。
2. 设置 `disposed = true`。
3. 递增 `resourceEpoch`。
4. 调用 `clearImageState()`，中止所有仍在进行的图片加载。
5. 如果 Canvas 支持 `removeEventListener`，移除 `webglcontextlost` 与 `webglcontextrestored` 监听器。
6. 调用 `glRenderer.dispose()`，释放底层 WebGL 缓存、Shader 和 Buffer。
7. 将 `lastState` 置为 `null`。

重要约束：`dispose()` 之后不得再继续调用 `render`、`setMapResources`、`setTheme`、`resize`、`clear` 或 `getStatus`。`render` 开头即检查 `if (disposed) return;`，多数异步回调也通过 `disposed` 或 `epoch` 提前退出；但 API 契约仍要求宿主在 dispose 后停止使用该实例。

`clearImageState()` 的行为包括：中止 `pendingLoads` 中每个 `AbortController`、清空 `pendingLoads`、清空 `activeImages`、清空 `failedUrls`、重置 `textureUploadFailed` 和 `floorsUploadedForState`。

**章节来源**
- [renderer.ts:1356-1360](file://packages/radar/src/renderer.ts#L1356-L1360)
- [renderer.ts:291-300](file://packages/radar/src/renderer.ts#L291-L300)

## 最小可用代码流程

以下以步骤形式说明最小可用的使用序列。此处不给出具体代码体，只提供可直接对照的路径：

| 步骤 | 动作 | 关键方法或回调 |
|---|---|---|
| 1 | 获取 Canvas 元素并创建渲染对象 | `createRadarRenderer(canvas, options)` |
| 2 | 配置初始主题 | `setTheme({ layout, colors, typography, presentation })` |
| 3 | 准备地图资源描述 | 使用 `createUrlRadarAssetBinding(mapInfo, defaultUrl, lowerUrl)` |
| 4 | 提交资源 | `setMapResources(provider, verifiedMapAssets)` |
| 5 | 响应尺寸变化 | `resize()` |
| 6 | 每帧提交渲染数据 | `render(state)` |
| 7 | 查询状态 | `getStatus()` |
| 8 | 销毁 | `dispose()` |

`onStatusChange` 推荐作为状态观测入口，而不是把业务逻辑放进 `onNeedsRender`。典型迁移路径为：

- 初始 `'loading'`
- 资源可用且地图校验通过、纹理上传成功后变为 `'ready'`
- WebGL context lost 变为 `'recovering'`
- WebGL 不可用或资源缺失变为 `'unavailable'`

**章节来源**
- [renderer.ts:130-320](file://packages/radar/src/renderer.ts#L130-L320)
- [assets.ts:90-157](file://packages/radar/src/assets.ts#L90-L157)
- [renderer.ts:1330-1360](file://packages/radar/src/renderer.ts#L1330-L1360)

## 状态迁移与 onStatusChange 协作

`onStatusChange` 只在 `status` 实际变化时才触发。`syncStatus()` 先调用 `deriveStatus()`，仅当新旧状态不同时才更新 `status` 并调用 `options.onStatusChange?.(next)`。

常见触发点：

| 触发场景 | 可能写入的诊断或状态 |
|---|---|
| 获取 `webgl2` 上下文失败 | `'unavailable'`、`webgl-unavailable` |
| `WebGL2RadarRenderer.isReady()` 为假 | `'unavailable'`、`webgl-init-failed` |
| 用户显式传入 `state.diagnostic` | `'unavailable'`、自定义诊断 |
| `checkBinding` 失败 | `'unavailable'`、`unsupported-map` 或 `map-calibration-mismatch` |
| 必需 floor 的 url 已失败 | `'unavailable'`、`asset-load-failed` |
| WebGL 贴图上传失败 | `'unavailable'`、`webgl-init-failed` |
| `webglcontextlost` | `'recovering'`、`webgl-context-lost` |
| `webglcontextrestored` 失败 | `'unavailable'`、`webgl-init-failed` |
| 单帧完成且渲染器就绪 | `'ready'`，`floorsUploadedForState = true` |

此外，每次诊断都会通过 `emitDiagnostic` 生成唯一 key。key 由 `code`、可选 `mapId` 和可选 `url` 拼接而成；若 key 与上次发送的 `lastEmittedDiagKey` 相同，则不再重复触发 `onDiagnostic`。资源切换到新地图时，会调用 `clearDiagnosticKey()`，允许同一诊断在新的上下文中再次发出。

**章节来源**
- [renderer.ts:154-172](file://packages/radar/src/renderer.ts#L154-L172)
- [renderer.ts:284-311](file://packages/radar/src/renderer.ts#L284-L311)
- [renderer.ts:225-250](file://packages/radar/src/renderer.ts#L225-L250)
- [renderer.ts:354-378](file://packages/radar/src/renderer.ts#L354-L378)
- [renderer.ts:380-410](file://packages/radar/src/renderer.ts#L380-L410)

## 依赖关系分析

RadarRenderer 的运行时依赖链如下：

```mermaid
classDiagram
  class RadarRenderer {
    +setMapResources(provider, verifiedMapAssets)
    +setTheme(theme)
    +clear()
    +resize()
    +getStatus()
    +dispose()
    +render(state)
  }

  class RadarAssetProvider {
    +getItemIconAsset(itemId)
    +loadImage(url, signal)
  }

  class RadarVerifiedMapAssets {
    +mapId
    +calibrationSha256
    +requiredFloors
    +floors
  }

  class WebGL2RadarRenderer {
    +beginFrame()
    +endFrame()
    +dispose()
    +handleContextLost()
    +handleContextRestored()
    +isReady()
  }

  class RadarTheme {
    +layout
    +colors
    +typography
    +artwork
    +presentation
  }

  class RadarStatus {
    <<enumeration>>
  }

  RadarRenderer --> RadarAssetProvider : "请求图片"
  RadarRenderer --> RadarVerifiedMapAssets : "校验地图资源"
  RadarRenderer --> WebGL2RadarRenderer : "绘制与缓存"
  RadarRenderer --> RadarTheme : "主题归一化与使用"
  RadarRenderer --> RadarStatus : "发布状态"
```

**图表来源**
- [renderer.ts:28-46](file://packages/radar/src/renderer.ts#L28-L46)
- [assets.ts:1-157](file://packages/radar/src/assets.ts#L1-L157)
- [theme.ts:125-181](file://packages/radar/src/theme.ts#L125-L181)
- [types.ts:1-275](file://packages/radar/src/types.ts#L1-L275)

## 性能注意事项

### 不要每帧重新 create

`createRadarRenderer` 会创建 WebGL 上下文、着色器、缓冲、缓存和多个 Map/Set。最安全的实践是：

- 整个应用或使用方生命周期内仅创建一个 `RadarRenderer`。
- 地图切换时调用 `setMapResources(provider, verifiedMapAssets)`。
- 主题切换时调用 `setTheme(next)`。
- DOM 尺寸变化时调用 `resize()`。
- 数据变化后调用 `render(state)`。

### dispose 后不能再调用其他方法

`dispose()` 会将 `disposed` 标记为 `true`，移除 Canvas 事件监听，并销毁底层渲染器。`render` 在入口处检查 `disposed` 并直接返回，但其余 setter 并未统一增加防御分支。因此 `dispose()` 后不应继续调用任何方法；宿主应改用新创建的渲染实例。

### setMapResources 不会立即加载纹理

切换资源只会重置资源 epoch、清理图片缓存、清理缓存并触发 `syncStatus()`。真正的 `Promise` 加载发生在 `render` 过程中。因此切换地图后仍需调用 `render(state)`。

### avoid 重复创建 WebGL 实例

WebGL 创建失败时，实现返回降级接口。虽然不会抛错，但降级接口无法真正绘制。应在 `onStatusChange` 中监测 `'unavailable'`，必要时重建 Canvas 或提示用户。

### 控制设备像素比开销

`dprCap` 的默认值是 2，并且 `computeBackingSize()` 使用 `Math.min(devicePixelRatio, dprCap)`。高 DPI 显示器上应避免无限放大 Canvas 的物理像素尺寸，从而降低 WebGL 贴图内存压力和绘制带宽。

### 利用 clear 与 resize

`clear()` 适合在赛事结束、切出页面、取消订阅或窗口卸载前使用。`resize()` 适合在容器尺寸变化后调用，例如 `ResizeObserver`、`window.resize` 或 React 渲染后。

[本节为通用性能指导，不包含特定源码行引用]

## 常见问题排查

| 现象 | 可能原因 | 建议处理方式 |
|---|---|---|
| 状态一直停留在 `'loading'` | 尚未调用 `render(state)`，或资源仍在加载 | 确保 `resize()` 后调用 `render(state)`；观察 `onStatusChange` 变化 |
| 状态始终为 `'unavailable'` | WebGL 不可用、校验失败、floor 缺失或图片上传失败 | 检查 `onDiagnostic` 的 `code` 和 `message`；确认 `checkedBinding` 条件满足 |
| 地图图空白 | `verifyMapAssets.mapId` 或 `calibrationSha256` 与 `state` 不匹配 | 使用 `createUrlRadarAssetBinding` 提供的 `verifiedAssets` 与 `mapInfo` |
| 切地图后没有刷新 | `setMapResources` 只更新 binding，不触发图片请求 | 调用 `render(state)` 才会走 `requestImage` 流程 |
| 状态频繁重复报诊断 | diagnostic key 去重已被实现 | 无需重复处理；只有 key 变化才会再次调用 `onDiagnostic` |
| 切页面无反应 | 未清理上下文监听和资源 | 在合适时机调用 `dispose()` |
| `context lost` 后显示卡顿 | 进入 `'recovering'`，等待 `webglcontextrestored` | 监听状态变化并阻止 UI 误判为永久不可用 |

**章节来源**
- [renderer.ts:225-250](file://packages/radar/src/renderer.ts#L225-L250)
- [renderer.ts:284-311](file://packages/radar/src/renderer.ts#L284-L311)
- [renderer.ts:354-378](file://packages/radar/src/renderer.ts#L354-L378)
- [renderer.ts:1330-1360](file://packages/radar/src/renderer.ts#L1330-L1360)

## 结论

RadarRenderer 的生命周期设计围绕三件事展开：资源绑定、主题规范和 WebGL 渲染状态。

- `setMapResources` 负责替换并重置资源绑定，但纹理下载延迟到下一次 `render`。
- `setTheme` 负责把用户主题归一化为完整主题，并根据变化清空对应缓存，但仍需 `render` 生效。
- `clear` 用于重置上一次渲染状态并保持 Canvas 与 WebGL viewport 整洁。
- `resize` 负责更新 `backingSize`，但不直接同步 Canvas 宽高；后者通常在绘制路径中同步。
- `getStatus` 提供稳定快照，真实判断由 `deriveStatus` 和 `checkBinding` 共同决定。
- `dispose` 是统一清理入口，必须在此之后停止使用该实例。

对外行为通过 `onNeedsRender`、`onStatusChange`、`onDiagnostic` 和 `onFrameRendered` 通知宿主，使框架使用者可以专注于事件驱动调度，而不必维护复杂的状态同步逻辑。

[本节为总结性内容，不包含特定源码行引用]