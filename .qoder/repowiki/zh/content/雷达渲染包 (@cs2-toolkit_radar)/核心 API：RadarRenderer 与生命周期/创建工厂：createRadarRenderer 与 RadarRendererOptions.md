# 创建工厂：createRadarRenderer 与 RadarRendererOptions

<cite>
**本文档引用的文件**
- [renderer.ts](file://packages/radar/src/renderer.ts)
- [types.ts](file://packages/radar/src/types.ts)
- [assets.ts](file://packages/radar/src/assets.ts)
- [theme.ts](file://packages/radar/src/theme.ts)
- [index.ts](file://packages/radar/src/index.ts)
- [webgl-renderer.ts](file://packages/radar/src/webgl-renderer.ts)
- [radar-webgl.test.ts](file://packages/radar/test/radar-webgl.test.ts)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心类型与选项接口](#核心类型与选项接口)
4. [工厂函数语义](#工厂函数语义)
5. [架构总览](#架构总览)
6. [组件详细分析](#组件详细分析)
7. [依赖关系分析](#依赖关系分析)
8. [性能与资源模型](#性能与资源模型)
9. [可用性示例与状态流转](#可用性示例与状态流转)
10. [地图分辨率与校准 SHA 的边界](#地图分辨率与校准-sha-的边界)
11. [故障排查](#故障排查)
12. [结论](#结论)

## 简介

`createRadarRenderer(canvas, options)` 是雷达渲染层的工厂入口。它负责把一张 HTML `<canvas>`、一个可选的主题配置、一个可选的资产提供者以及一份已验证的地图资源绑定为统一的 `RadarRenderer`。调用方随后通过 `render(state)` 传入经过实时演示层或回放适配层规整后的雷达渲染状态。

该接口有两条明确职责分离路径：

- **正常 WebGL 2 路径**：使用 `WebGL2RadarRenderer` 完成纹理缓存、着色器缓冲、投影变换和逐帧绘制。
- **回退 stub 路径**：当底层 WebGL 上下文不可用，或 `WebGL2RadarRenderer.isReady()` 返回失败时，返回一组空操作 `render` / `clear` / `resize` 和一个固定状态 `'unavailable'` 的实现。即使处于回退状态，主题、地图资源和诊断记录仍继续生效，从而保证上层恢复后可直接重新触发渲染。

## 项目结构

本仓库采用按包划分的 monorepo 组织。雷达功能位于 `packages/radar` 中，其渲染相关源码集中在 `src` 目录下。

```mermaid
graph TB
  Consumer["应用宿主代码"] --> Index["radar/index.ts 再导出"]
  Index --> Renderer["renderer.ts<br/>createRadarRenderer 工厂"]
  Renderer --> Types["types.ts<br/>RadarRenderState、RadarStatus、RadarDiagnostic"]
  Renderer --> Assets["assets.ts<br/>RadarAssetProvider、RadarVerifiedMapAssets"]
  Renderer --> Theme["theme.ts<br/>resolveTheme、cleanTheme"]
  Renderer --> Geometry["geometry.js"]
  Renderer --> Presenter["realtime-presenter.js"]
  Renderer --> Gl["webgl-renderer.ts<br/>WebGL2RadarRenderer"]
  Gl --> TextureCache["texture-cache.ts"]
  Geometry --> Geometry
  Theme --> Theme
  Assets --> Assets
```

**图表来源**
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [renderer.ts:1-70](file://packages/radar/src/renderer.ts#L1-L70)
- [assets.ts:1-157](file://packages/radar/src/assets.ts#L1-L157)
- [theme.ts:1-181](file://packages/radar/src/theme.ts#L1-L181)

本节仅描述组织方式，不直接分析实现逻辑。

**Section sources**
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)

## 核心类型与选项接口

### createRadarRenderer 签名

工厂接受两个参数：

| 参数 | 类型 | 默认值 | 行为说明 |
|---|---|---|---|
| `canvas` | `HTMLCanvasElement` | 无默认值 | 必须是真实 DOM Canvas。若缺少 `getContext`，WebGL 获取会失败，渲染器进入不可用 stub。 |
| `options` | `RadarRendererOptions` | `{}` | 全部字段均可省略。未提供的 `assetProvider`、`verifiedAssets`、`theme` 分别被视为 `null`，由初始化逻辑归一化处理。 |

工厂返回 `RadarRenderer` 对象。返回对象在内部通过闭包持有状态；同一实例可被重复调用。

### RadarRendererOptions 字段

| 字段 | 类型 | 是否必需 | 设计含义 |
|---|---|---|---|
| `assetProvider` | `RadarAssetProvider \| null \| undefined` | 否 | 提供雷达地图图像与图标资源的异步加载能力。为 `null` 时，地图纹理无法请求；资源表不会启动图片加载流程，但 `onNeedsRender` 仍可被其他原因触发。 |
| `verifiedAssets` | `RadarVerifiedMapAssets \| null \| undefined` | 否 | 携带地图 ID、校准 SHA、必填层级及每个层级对应的资源描述。它是 `checkBinding` 合法性检查的核心输入。为 `null` 时，`render` 会判定为不支持的地图并记录诊断。 |
| `theme` | `RadarTheme \| RadarThemeInput \| null \| undefined` | 否 | 经 `resolveTheme(options.theme, cleanTheme)` 归一化。`null`、`undefined` 或未传入时，直接复用干净的默认主题对象。 |
| `devicePixelRatioCap` | `number \| undefined` | 否 | 用于限制 Canvas 实际像素尺寸增长，避免高分屏设备产生过大 WebGL 上下文。初始化为 `Math.max(1, options.devicePixelRatioCap ?? 2)`。计算 backingSize 时取 `Math.min(window.devicePixelRatio, dprCap)`。 |
| `onStatusChange` | `(status: RadarStatus) => void` | 否 | 每次推导出的渲染状态变化时同步调用。未提供时被安全跳过。 |
| `onDiagnostic` | `(diagnostic: RadarDiagnostic) => void` | 否 | 输出 WebGL 不可用、校验失败、资源加载失败等诊断事件。诊断消息以 `code:url:mapId` 键去重，避免高频重复上报。 |
| `onNeedsRender` | `() => void` | 否 | 标记渲染管线「脏」后通知宿主重新调度。这是除最终帧绘制之外多数副作用动作的统一回调入口。 |
| `onFrameRendered` | `(info: RadarFrameRenderedInfo) => void` | 否 | 仅在有效帧成功执行并仍处于可用上下文时回调，返回当前序列、采样序列和地图标识。 |

### RadarRenderer 方法契约

| 方法 | 返回值 | 关键行为 |
|---|---|---|
| `render(state)` | `void` | 主渲染入口。解析地图身份、校验绑定、等待楼层纹理、清除画布、绘制纹理、玩家、投掷物和 C4，并在成功时切换 `floorsUploadedForState`、更新状态并可能触发 `onFrameRendered`。 |
| `clear()` | `void` | 重置最后状态、清理上传标记、清空画布并同步状态。 |
| `setTheme(next)` | `void` | 重新归一化主题；若 artwork filter 或字体发生变化则清理对应缓存；始终触发 `onNeedsRender`。 |
| `setMapResources(provider, verifiedMapAssets)` | `void` | 资源引用相等时无操作；否则递增 `resourceEpoch`、清理图片、清理诊断去重键、清理纹理缓存、同步状态并触发 `onNeedsRender`。 |
| `resize()` | `void` | 根据 `clientWidth`、`devicePixelRatioCap` 重新计算 backingSize 并触发重绘。 |
| `getStatus()` | `RadarStatus` | 返回当前可见状态。 |
| `dispose()` | `void` | 将 `disposed` 置为真、递增 epoch 清理待处理负载、移除 canvas 监听、释放 GPU 资源并把最后状态清为 `null`。 |

**Section sources**
- [renderer.ts:24-70](file://packages/radar/src/renderer.ts#L24-L70)
- [renderer.ts:1319-1360](file://packages/radar/src/renderer.ts#L1319-L1360)
- [types.ts:180-227](file://packages/radar/src/types.ts#L180-L227)

## 工厂函数语义

### 参数约束与早期分支

工厂首先对主题进行归一化，读取 asset provider、verified assets 和设备像素比上限，然后建立初始内部状态。

主题归一化遵循以下顺序规则：

1. `null`、`undefined` 或未传 → 直接使用 `cleanTheme`。
2. 顶层字段未覆盖 → 继承基础主题值。
3. `colors`、`typography`、`artwork`、`presentation` 未提供 → 不合并子对象。
4. `presentation.playerScale` 必须为有限正值；非法值回退到基础主题比例，最小值保底为 `0.25`。

设备像素比上限会被 `Math.max(1, value ?? 2)` 强制转为大于等于 `1` 的数字。这意味着即使传入负数、零、`NaN` 或极大值，也不会让 backingSize 缩小至小于 1。

### WebGL 上下文检测

```mermaid
flowchart TD
  Start(["createRadarRenderer(canvas, options)"]) --> GetContext["调用 canvas.getContext('webgl2', options)"]
  GetContext --> HasGl{"能否取得 WebGL 2 上下文?"}
  HasGl -->|否| StubA["构造 stub RadarRenderer"]
  StubA --> StatusUnavailA["status = 'unavailable'"]
  StatusUnavailA --> DiagUnavailable["emitDiagnostic(webgl-unavailable)"]
  HasGl -->|是| CreateRenderer["new WebGL2RadarRenderer(gl)"]
  CreateRenderer --> IsReady{"glRenderer.isReady()"}
  IsReady -->|否| DisposeGl["释放 WebGL 资源"]
  DisposeGl --> StatusUnavailB["status = 'unavailable'"]
  StatusUnavailB --> DiagInitFailed["emitDiagnostic(webgl-init-failed)"]
  IsReady -->|是| Active["进入活跃渲染管线"]
```

**图表来源**
- [renderer.ts:197-285](file://packages/radar/src/renderer.ts#L197-L285)

两种失败分支都返回同一个形状的空实现：

- `render`、`clear`、`resize` 为空函数。
- `setTheme` 继续归一化主题并触发 `onNeedsRender`。
- `setMapResources` 继续更新绑定并触发 `onNeedsRender`。
- `getStatus` 固定返回 `'unavailable'`。
- `dispose` 只更新本地 `disposed` 标记，不对应任何 GPU 资源。

这符合文档目标中对 stub 行为的约定：视觉渲染不可用时，系统仍保持「可恢复」的资源订阅语义，使后续真实上下文就绪后不需要重建整个宿主编排逻辑。

### 活跃路径的内部布局

当 WebGL 2 初始化成功后，工厂建立三张资源管理表、三个生命周期标志、一个资源纪元计数以及若干最后一次观测值缓存：

| 变量 | 作用 |
|---|---|
| `activeImages` | 保存当前资源绑定下已加载的图像引用。这些引用由验证过的资产描述共享，工厂本身不调用 `close()`，交由外层资源生命周期管理。 |
| `pendingLoads` | 记录正在进行中的异步图片加载，包含 `AbortController` 和 `epoch`。用于取消过期绑定下的残留加载。 |
| `failedUrls` | 记录已知失败的 URL，避免在后续帧中反复发起相同失败请求。 |
| `resourceEpoch` | 资源绑定或 map identity 变更时递增；新旧 epoch 差异用来丢弃旧异步任务的结果。 |
| `disposed` | 全局销毁标志。所有后续图片结果、失败回调、context lost/restored、render 都会快速退出。 |
| `contextLost` | 浏览器报告 WebGL 上下文丢失时为真。此时 status 应为 `'recovering'`。 |
| `glRestoreFailed` | `handleContextRestored` 中 `glRenderer.handleContextRestored()` 返回假时为真，使状态回到 `'unavailable'`。 |
| `textureUploadFailed` | WebGL 已成功准备但本次纹理上传失败时为真，也会把状态推入 `'unavailable'`。 |
| `lastState` / `lastMapIdentity` / `lastGameBoundary` | 最后一次渲染状态、地图标识三元组、游戏边界标识。用于判断是否需要清零纹理和重新排队纹理。 |
| `floorsUploadedForState` | 上一次成功完成绘制所使用的地图层级贴图上传标志。它决定渲染态从 `'loading'` 切换到 `'ready'`。 |
| `lastEmittedDiagKey` | 诊断事件去重键，避免连续帧重复输出相同的 webgl、map 或资源错误。 |

**Section sources**
- [renderer.ts:140-190](file://packages/radar/src/renderer.ts#L140-L190)
- [renderer.ts:296-376](file://packages/radar/src/renderer.ts#L296-L376)
- [renderer.ts:377-410](file://packages/radar/src/renderer.ts#L377-L410)

## 架构总览

```mermaid
sequenceDiagram
  participant Host as "应用宿主"
  participant Factory as "createRadarRenderer"
  participant Impl as "RadarRenderer 实现"
  participant WebGlimpl as "WebGL2RadarRenderer"
  participant Provider as "RadarAssetProvider"
  participant Cache as "纹理与字模缓存"

  Host->>Factory: "createRadarRenderer(canvas, options)"
  Factory->>Impl: "构建 theme / resourceEpoch / activeImages"
  alt "webgl2 不可用"
    Factory-->>Host: "stub 实现"
  else "webgl2 初始化成功"
    Factory->>WebGlimpl: "isReady()"
    Factory-->>Host: "完整 RadarRenderer"
  end

  Host->>Impl: "setMapResources(provider, verifiedAssets)"
  Impl->>Impl: "resourceEpoch++、clearImageState()"
  Impl->>Cache: "clear()"
  Impl->>Host: "onNeedsRender()"

  Host->>Impl: "render(state)"
  Impl->>Impl: "checkBinding(state, boundProvider, boundVerifiedAssets)"
  loop "requiredFloors"
    Impl->>Provider: "loadImage(url, signal)"
    Provider-->>Impl: "image | reject"
    Impl->>Impl: "activeImages | failedUrls"
  end
  Impl->>WebGlimpl: "beginFrame / drawArtwork / endFrame"
  WebGlimpl->>Cache: "artwork(smoke, glyph, region)"
  alt "纹理上传成功"
    Impl->>Host: "onFrameRendered(info)"
  else "纹理上传失败"
    Impl->>Host: "onNeedsRender()"
  end
```

**图表来源**
- [renderer.ts:197-376](file://packages/radar/src/renderer.ts#L197-L376)
- [renderer.ts:412-537](file://packages/radar/src/renderer.ts#L412-L537)
- [renderer.ts:1288-1350](file://packages/radar/src/renderer.ts#L1288-L1350)
- [assets.ts:52-77](file://packages/radar/src/assets.ts#L52-L77)

## 组件详细分析

### 资源校验与诊断

`checkBinding` 是 `render` 提前短路的核心守卫。它按以下顺序判定：

```mermaid
flowchart TD
  Entry(["checkBinding(state, provider, verified)"]) --> CheckMapId{"mapId 与 requiredFloors<br/>与 calibrationSha256 齐全?"}
  CheckMapId -->|否| DiagUnsupported1["unsupported-map<br/>缺少校准或必填层级"]
  CheckMapId -->|是| CheckBound{"provider 与 verified 都已提供?"}
  CheckBound -->|否| DiagUnsupported2["unsupported-map<br/>未绑定已验证资源"]
  CheckBound -->|是| CheckMatch{"verified.mapId 与<br/>calibrationSha256 匹配 state?"}
  CheckMatch -->|否| DiagMismatch["map-calibration-mismatch"]
  CheckMatch -->|是| CheckFloors{"state.requiredFloors<br/>全部存在于 verified.floors?"}
  CheckFloors -->|否| DiagFloorMissing["unsupported-map<br/>缺失某一层级描述符"]
  CheckFloors -->|是| Ok["{ ok: true }"]
```

**图表来源**
- [renderer.ts:91-138](file://packages/radar/src/renderer.ts#L91-L138)

诊断事件的 key 是 `code:mapId:url`。同一诊断键在下次发出前会被忽略；当地图身份、资源绑定或渲染成功清理后再恢复允许发送。这样做的目的是避免每秒 `render` 调用持续刷屏同一个失败码。

### 资源表的生命周期

#### pendingLoads

`requestImage` 在以下条件下才会真正发起网络请求：

- `activeImages` 中没有该 URL。
- `failedUrls` 中没有该 URL。
- 没有同名待处理加载。
- 渲染器尚未 `dispose`。

随后创建一个新的 `AbortController`，并将其连同 `resourceEpoch` 一起存入 `pendingLoads`。图片完成或失败回调都会先校验：

1. 该 URL 是否仍在 `pendingLoads`。
2. `entry.epoch` 是否与当前 `resourceEpoch` 一致。
3. `controller` 引用是否仍是同一个实例。
4. `disposed` 是否为假。
5. `controller.signal.aborted` 是否为真。

只有全部满足才写入 `activeImages` 或 `failedUrls`，并触发 `onNeedsRender`。若任意一项不满足，说明旧绑定已被替换、渲染器已销毁或异步任务已被取消，因此静默丢弃结果。

#### aborted 语义

取消由三处触发：

1. 资源绑定切换：`setMapResources` 递增 `resourceEpoch` 并调用 `clearImageState`，后者对所有 `pendingLoads` 调用 `abort()`。
2. 地图标识变化：`render` 检测到 `${mapId}:${calibrationSha256}` 改变，同样重置 epoch 并清空图片表。
3. 销毁：`dispose` 递增 epoch 并清空 `pendingLoads`。

#### activeImages

该 Map 的键是 URL，值是 `HTMLImageElement` 或 `ImageBitmap`。它只在回调成功且 epoch 仍然有效后才写入。因为 `clearImageState` 会在地图/资源变更后立即清空，所以不再需要手动关闭图像资源：旧引用会被新 epoch 产生的新引用取代，同时避免跨地图泄漏图像对象。

#### failedUrls

该 Set 一旦加入便保留在当前资源绑定生命周期内。只要 URL 仍出现在失败集合中，下一次渲染就会把对应 floor 视为失败，从而保持 `loading` 或 `unavailable`，而不会重试网络。

#### clearImageState

该方法集中释放 pending 控制器并清空三张数据表，同时重置纹理上传失败标志和 `floorsUploadedForState`。它的调用位置包括：

- 地图身份变化。
- `setMapResources`。
- `render` 中的早期失败分支。
- `dispose`。

**Section sources**
- [renderer.ts:321-376](file://packages/radar/src/renderer.ts#L321-L376)
- [renderer.ts:435-446](file://packages/radar/src/renderer.ts#L435-L446)
- [renderer.ts:1326-1340](file://packages/radar/src/renderer.ts#L1326-L1340)

### 纹理上传与 textureUploadFailed

纹理上传发生在 `drawArtwork` 返回的 region 可用之后。如果某一帧中至少有一个楼层未能提交纹理，工厂设置 `allFloorsUploaded = false`，并在非 context lost 的情况下把 `textureUploadFailed` 置为真，记录一条带有 `mapId` 的 `webgl-init-failed` 诊断。

这条诊断名称虽沿用 `webgl-init-failed`，但语义上表示“GPU 端纹理上传失败”。它在 `endFrame` 前后均有保护：只有 `glRenderer.isReady()` 且 `!contextLost` 时才把 `textureUploadFailed` 归位。

### 渲染主循环

```mermaid
flowchart TD
  RenderStart(["render(state)"]) --> DisposedCheck{"disposed?"}
  DisposedCheck -->|是| ReturnEarly["直接返回"]
  DisposedCheck -->|否| UpdateLast["更新 lastState 与 lastMapIdentity"]
  UpdateLast --> IdentityChanged{"mapId 或<br/>calibrationSha256 变化?"}
  IdentityChanged -->|是| EpochInc["resourceEpoch++、清空图片/诊断/纹理艺术缓存"]
  IdentityChanged -->|否| DiagnosticCheck
  EpochInc --> DiagnosticCheck{"state.diagnostic 存在?"}
  DiagnosticCheck -->|是| EmitClear["emitDiagnostic、clearCanvas、syncStatus、返回"]
  DiagnosticCheck -->|否| GlReadyCheck{"glRenderer.isReady()?"}
  GlReadyCheck -->|否| ClearFlag["floorsUploadedForState=false、syncStatus、返回"]
  GlReadyCheck -->|是| BindCheck["checkBinding()"]
  BindCheck --> BindingOk{"绑定有效?"}
  BindingOk -->|否| ClearFlag
  BindingOk -->|是| LoadFloors["逐个 requestImage(requiredFloors)"]
  LoadFloors --> AnyFailed{"任一 URL 已在 failedUrls?"}
  AnyFailed -->|是| ClearFlag
  AnyFailed -->|否| AllLoaded{"所有楼层都已就绪?"}
  AllLoaded -->|否| ClearFlag
  AllLoaded -->|是| DrawArtwork["上传地图纹理并绘制"]
  DrawArtwork --> UploadOk{"纹理上传成功?"}
  UploadOk -->|是| EndFrame["endFrame、onFrameRendered"]
  UploadOk -->|否| UploadFail["textureUploadFailed=true<br/>onNeedsRender"]
```

**图表来源**
- [renderer.ts:412-537](file://packages/radar/src/renderer.ts#L412-L537)
- [renderer.ts:1288-1312](file://packages/radar/src/renderer.ts#L1288-L1312)

关键点在于：只要有一个所需楼层没有准备好，渲染流程就立即清空画布、放弃本次绘制并调 `syncStatus`。这保证了状态机在 `'loading'`、`'ready'`、`'unavailable'` 之间具有一致的前台视图。

### 状态机

|RadarStatus|何时稳定|
|---|---|
|`'loading'`| `lastState` 为空；或已有有效 `lastState` 但纹理尚未全部上传成功。 |
|`'ready'`| 上次渲染已完成、`glRenderer.isReady()` 为真、未 context lost、已通过 `checkBinding` 且所有必需楼层上传成功。 |
|`'recovering'`| `contextLost` 为真且 `glRestoreFailed` 为假。 |
|`'unavailable'`| WebGL 上下文不存在、`WebGL2RadarRenderer` 初始化失败、`glRestoreFailed` 为真、`lastState.diagnostic` 存在、`checkBinding` 失败、某个必需楼层图片下载失败或纹理上传失败。 |

`deriveStatus` 的检查顺序决定了最终可见状态：

1. GPU 永久不可用优先级最高。
2. 其次判断 context lost。
3. 其次判断 `loading`。
4. 再判断 diagnostic 导致的不可用。
5. 再判断地图绑定和资源合法性。
6. 再判断地板纹理失败。
7. 最后依据 `floorsUploadedForState` 区分 `loading` 与 `ready`。

`syncStatus` 保证同一个状态不会被重复调用 `onStatusChange`。因此宿主可以依靠该回调做唯一一次 UI 面板、错误横幅或自动重试初始化。

### 上下文丢失与恢复

```mermaid
stateDiagram-v2
  [*] --> Loading : "初始 lastState 为空"
  Loading --> Ready : "纹理上传完成"
  Loading --> Unavailable : "校验失败或资源加载失败"
  Ready --> Recovering : "webglcontextlost"
  Recovering --> Ready : "handleContextRestored 成功"
  Recovering --> Unavailable : "restore 后 isReady 为假"
  Unavailable --> Ready : "新 render 成功"
  Unavailable --> Loading : "新 render 尚未上传完成"
  Ready --> Loading : "map identity 或 setMapResources 变更"
```

**图表来源**
- [renderer.ts:306-318](file://packages/radar/src/renderer.ts#L306-L318)
- [renderer.ts:377-410](file://packages/radar/src/renderer.ts#L377-L410)

上下文丢失处理优先调用 `event.preventDefault()`，防止浏览器显示默认的错误对话框。它还会关闭上一次楼层上传状态、转发给 `glRenderer`、同步状态并输出 diagnostic。

上下文恢复时，会依次清除 `contextLost`、`glRestoreFailed`、`textureUploadFailed`、`floorsUploadedForState`。若底层 WebGL 初始化失败，则只置 `glRestoreFailed` 并保持 `unavailable`。恢复成功会清理上次诊断去重键、同步状态并再次触发 `onNeedsRender`。

**Section sources**
- [renderer.ts:306-318](file://packages/radar/src/renderer.ts#L306-L318)
- [renderer.ts:377-410](file://packages/radar/src/renderer.ts#L377-L410)
- [types.ts:180-227](file://packages/radar/src/types.ts#L180-L227)

## 依赖关系分析

```mermaid
graph LR
  R["renderer.ts"] --> T["types.ts"]
  R --> A["assets.ts"]
  R --> Th["theme.ts"]
  R --> W["webgl-renderer.ts"]
  R --> G["geometry.js"]
  R --> P["realtime-presenter.js"]
  I["index.ts"] --> R
  Th --> G
  W --> G
  A --> T
  I --> T
  I --> A
  I --> Th
```

**图表来源**
- [renderer.ts:1-21](file://packages/radar/src/renderer.ts#L1-L21)
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)

主要耦合点：

- `types.ts` 定义 `RadarRenderState`、`RadarStatus`、`RadarDiagnostic`、`RadarFrameRenderedInfo`，属于渲染层对外契约。
- `assets.ts` 提供 `RadarAssetProvider.loadImage` 与 `RadarVerifiedMapAssets`。后者结构与 `@cs2-toolkit/assets` 的兼容检查接口兼容。
- `theme.ts` 提供主题合并算法和默认主题常量。
- `webgl-renderer.ts` 暴露 `isReady()`、`dispose()`、`handleContextLost()`、`handleContextRestored()`，但不向外暴露完整的 Shader 或 Buffer 状态。

外部间接依赖还包括：

- `@cs2-toolkit/game-data`：通过 `MapLayer` 类型进入 `RadarRenderState.layers`、`activeLayer`、`requiredFloors`，并由调用方在调用 `render` 前解析。
- 运行时 `window.devicePixelRatio`、`HTMLCanvasElement.addEventListener` 等浏览器 API，均以防御式 typeof 检查。

**Section sources**
- [index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [renderer.ts:1-21](file://packages/radar/src/renderer.ts#L1-L21)
- [types.ts:1-18](file://packages/radar/src/types.ts#L1-L18)

## 性能与资源模型

工厂的性能设计围绕三个目标：

1. **避免双份 GPU 纹理**：纹理通过 `webgl-renderer` 内部 `TextureRegion` 缓存，并以 `${mapId}:${floor}:{outputSha256或url}` 作为 art cache key。只有地图 ID、层级和资产哈希变化时才重建区域。
2. **避免重复网络请求**：`activeImages` 与 `failedUrls` 在当前资源绑定有效期内屏蔽重复请求。
3. **避免陈旧异步任务干扰**：每次 `setMapResources`、地图身份变更和 `dispose` 都会递增 `resourceEpoch`。只有在 `epoch` 相同时才接受图片结果。

设备像素比上限进一步避免了全屏高 DPI 场景下生成过大的 WebGL 缓冲区：

- `computeBackingSize` 优先读取 `canvas.clientWidth`。
- DPR 取 `Math.min(window.devicePixelRatio, dprCap)`。
- backingSize 最少为 `1`。
- `clearCanvas` 只在 `canvas.width` 或 `canvas.height` 不等于 backingSize 时才调整画布。

`setTheme` 在检测到 artwork filter 或字体变化时会主动清理纹理艺术缓存或字模缓存，避免不同样式混用缓存。

## 可用性示例与状态流转

下面的示例展示最小可用流程。示例只描述调用顺序，不重复源文件内容。

### 步骤一：准备 Canvas 与地图信息

宿主需要提供一个真实的 `HTMLCanvasElement`。地图的分辨率、层级结构和 `calibrationSha256` 应由调用方从 game-data 的 `MapDefinition.calibration`、`radarAssets.lower` 和 `id` 构造 `RadarMapInfo`，再通过 `createRadarMapInfo` 转换为雷达可用的地图描述。

`RadarMapInfo` 需要提供：

| 字段 | 来源 |
|---|---|
| `mapId` | `MapDefinition.id` |
| `requiredFloors` | 存在下层时使用 `['default', 'lower']`，否则 `['default']` |
| `layers` | 存在下层时使用 `['default', 'lower']`，否则 `['single']` |
| `calibration.posX / posY / scale / referenceSize` | `MapDefinition.calibration` |
| `calibrationSha256` | `MapDefinition.calibration.calibrationSha256` |

工厂自身不读取 game-data。

### 步骤二：创建渲染器并注册回调

工厂调用形式为：

```text
createRadarRenderer(canvas, { assetProvider, verifiedAssets, theme, devicePixelRatioCap })
```

可选的 `theme` 可以是完整 `RadarTheme`、部分字段对象 `RadarThemeInput`，也可以是 `null`。

### 步骤三：观察四态变化

宿主可以在 `onStatusChange` 中捕获如下状态演进：

| 阶段 | 预期状态 |
|---|---|
| 构造后立即查询 | `'loading'` |
| 首次 `render` 已开始但纹理仍在下载 | `'loading'` |
| 纹理上传完成且状态校验通过 | `'ready'` |
| WebGL 不可用、校验失败或纹理上传失败 | `'unavailable'` |
| 浏览器上报上下文丢失 | `'recovering'` |
| 上下文恢复后再次完成渲染 | `'ready'` |

### 步骤四：资源切换

调用 `setMapResources(newProvider, newVerifiedAssets)` 会使：

- `resourceEpoch` 自增。
- `pendingLoads`、`activeImages`、`failedUrls` 全部清空。
- WebGL 纹理缓存全部清空。
- `syncStatus()` 运行一次。
- `onNeedsRender()` 通知主机再次排帧。

### 步骤五：释放

`dispose()` 会：

- 把 `disposed` 置为真。
- 递增 `resourceEpoch`。
- 中止所有待处理图片加载。
- 移除 `webglcontextlost` 与 `webglcontextrestored` 监听。
- 调用 `glRenderer.dispose()`。
- 把 `lastState` 置为 `null`。

此后 `render`、`clear` 中的 `lastState = null`、`clearCanvas()` 与 `syncStatus()` 均不会造成意外副作用；但要注意 dispose 之后的 `getStatus()` 仍会读取现有 `status` 字段。

[本节为使用方法说明，具体实现细节以对应 Section sources 为准。]

## 地图分辨率与校准 SHA 的边界

`createRadarRenderer` 与 `RadarRendererOptions` 只负责**资源绑定抽象**：

- `assetProvider` 提供 `loadImage(url, signal?)`。
- `verifiedAssets` 提供 `mapId`、`calibrationSha256`、`requiredFloors`、`floors[floor]`。

地图分辨率、图层结构和校准 SHA 由调用方从 game-data 组装为 `RadarMapInfo`，再以 `RadarVerifiedMapAssets.floors[x].calibrationSha256` 的形式交给渲染器。

在 `render(state)` 中，真正的校验来自三个层面：

1. **渲染参数校验**：`state.mapId` 是否存在、`state.requiredFloors` 是否为非空数组、`state.calibrationSha256` 是否存在。
2. **资源绑定校验**：`checkBinding` 确认已绑定资源的 mapId 与校准 SHA 与 state 一致，并且所有 `requiredFloors` 都能在 `boundVerifiedAssets.floors` 中找到描述符。
3. **纹理可用性校验**：任一楼层未能通过 `requestImage` 或 WebGL 纹理上传失败时，进入 `unavailable`。

因此，game-data 中的地图分辨率、层级数量和校准 SHA 的变化，应当由上层驱动 `verifyAssets` 的构造、`requiredFloors` 的枚举和 `setMapResources` 的调用，而不是由 `createRadarRenderer` 内部探测。

`RadarMapInfo` 的结构定义了这种责任划分。它把 `MapCalibration` 中的平移、缩放和参考尺寸投影进 `RadarMapInfo.calibration`，把 `MapCalibration.calibrationSha256` 作为资源一致性指纹。`createRadarMapInfo` 则把 `calibration.splitZ` 和 `radarAssets.lower` 映射为雷达的楼层与层级数组。

**Section sources**
- [types.ts:13-39](file://packages/radar/src/types.ts#L13-L39)
- [renderer.ts:91-138](file://packages/radar/src/renderer.ts#L91-L138)
- [renderer.ts:435-537](file://packages/radar/src/renderer.ts#L435-L537)

## 故障排查

### 浏览器不支持 WebGL 2

**现象**：`getStatus()` 立即返回 `'unavailable'`；`onStatusChange` 立即触发；`onDiagnostic` 收到 `webgl-unavailable`。

**排查顺序**：

1. 确认传给工厂的是真实 `HTMLCanvasElement`，而非测试桩或 SVGCanvas。
2. 检查 `canvas.getContext('webgl2', options)` 是否能返回 WebGL 上下文。
3. 在受控环境下可通过测试夹具模拟 `getContext` 返回 `null`，以复现 stub 分支。
4. 若业务确实需要离线或 Node 环境测试，应以空实现包装工厂结果，或继续使用 `setStatus` / `onStatusChange` 观察统一的状态界面。

### WebGL 初始化失败

**现象**：能获取 `webgl2` 上下文，但 `WebGL2RadarRenderer.isReady()` 返回假；`getStatus()` 仍为 `'unavailable'`；`onDiagnostic` 得到 `webgl-init-failed`。

**原因**：shader 编译、program link、VAO/buffer 分配或 GPU driver 初始化失败。

**处理建议**：

- 释放刚创建的 `WebGL2RadarRenderer`。
- 提示宿主尝试降级到其他渲染方案。
- 不要误以为 context lost 已经发生；此时仍可能是初始建缓冲阶段失败。

### onStatusChange 未触发 onNeedsRender

**典型场景**：

- 宿主设置了 `onStatusChange`，但未监听 `onNeedsRender`。
- 或者 `setTheme` / `setMapResources` / `resize` 被调用后，宿主没有进入新的渲染循环。

**机制说明**：`onStatusChange` 只表达“渲染器可见状态变了”，不保证立刻出现画面。画面需要宿主响应 `onNeedsRender`，再次调用 `render`。stub 实现也遵循这一约定：stub 的 `setTheme` 和 `setMapResources` 只会写内部主题与资源引用，并不会自行合成图像。

### 资源加载后一直停留在 loading

**常见原因**：

- `assetProvider` 为 `null`，`requestImage` 在发现无 provider 时直接删除 `pendingLoads` entry 并返回 `failed: false`。
- 同 URL 已被放入 `failedUrls`，后续不再重试。
- `resolvedAssets` 的 `calibrationSha256` 与 `render` 中的 `state.calibrationSha256` 不一致，`checkBinding` 直接拒绝。
- `requiredFloors` 不在 `verifiedAssets.floors` 中。

**处理方法**：

- 检查 `onDiagnostic` 中的 `asset-load-failed`，其中携带 `url` 和 `detail`。
- 检查 `map-calibration-mismatch`。
- 使用 `setMapResources` 重新绑定，使 `resourceEpoch` 递增并刷新图片表。

### 地图变化后出现残影或错位

地图 ID 或 `calibrationSha256` 不同时，`render` 会递增 epoch、清空图片和诊断键、并清理 `glRenderer.cache.clearArtwork()`。若宿主持有自己的旧地图绑定，应在切换地图前先调用 `setMapResources(null, null)` 或 `setMapResources(previousProvider, previousVerified)`，让工厂走一遍 `clearImageState` + `clear()` + `syncStatus()`。

### 上下文丢失后界面无法恢复

`handleContextRestored` 中若 `glRenderer.handleContextRestored()` 返回假，`glRestoreFailed` 会被置为真，状态退回 `unavailable`。此时不应无限重试 `render`，而应向用户提供明确的不可用提示。

**Section sources**
- [renderer.ts:197-285](file://packages/radar/src/renderer.ts#L197-L285)
- [renderer.ts:377-410](file://packages/radar/src/renderer.ts#L377-L410)
- [renderer.ts:412-537](file://packages/radar/src/renderer.ts#L412-L537)
- [renderer.ts:1319-1360](file://packages/radar/src/renderer.ts#L1319-L1360)

## 结论

`createRadarRenderer(canvas, options)` 把 Canvas、主题、资产提供者与已验证地图资源封装为一个确定性的渲染控制面。它的价值体现在三个设计上：

1. **显式的 stub 语义**。WebGL 不可用或初始化失败时，工厂仍返回一致的 `RadarRenderer`。`render`、`clear`、`resize` 成为空操作，`getStatus` 固定返回 `'unavailable'`，但 `setTheme`、`setMapResources` 仍继续生效并触发 `onNeedsRender`。这让上层可以在浏览器升级、驱动热插拔、权限恢复后无缝重建渲染能力。

2. **明确的资源生命周期**。`pendingLoads` 借助 `AbortController` 和 `resourceEpoch` 保证旧绑定图片结果不会污染新绑定；`activeImages` 负责当前绑定内的已载入图像；`failedUrls` 阻止短时间内对同一失败 URL 的重复请求。三者共同服务于“切换地图、切换资源、销毁渲染器”三大边界场景。

3. **清晰的渲染契约**。地图分辨率、图层结构和 `calibrationSha256` 由调用方负责，从 game-data 构造 `RadarMapInfo` 和 `RadarVerifiedMapAssets` 后传入；工厂只做校验、纹理上传调度、状态机驱动和渲染事件通知。这种分层使得 radar 包不需要理解 CS2 game-data 的数据格式，只需遵守 `RadarRenderState` 契约。

对于使用者而言，最稳妥的流程是：

- 在构造函数中捕获 `'loading'`。
- 在 `onNeedsRender` 中调度下一次 `render`。
- 在 `'ready'` 中启用可视化面板。
- 在 `'unavailable'` 中记录诊断并考虑降级。
- 在 `'recovering'` 中等待 `webglcontextrestored` 并保留现有 `render` 调用队列。

**Section sources**
- [renderer.ts:140-285](file://packages/radar/src/renderer.ts#L140-L285)
- [renderer.ts:306-537](file://packages/radar/src/renderer.ts#L306-L537)
- [renderer.ts:1288-1360](file://packages/radar/src/renderer.ts#L1288-L1360)
- [types.ts:13-39](file://packages/radar/src/types.ts#L13-L39)
- [index.ts:60-74](file://packages/radar/src/index.ts#L60-L74)