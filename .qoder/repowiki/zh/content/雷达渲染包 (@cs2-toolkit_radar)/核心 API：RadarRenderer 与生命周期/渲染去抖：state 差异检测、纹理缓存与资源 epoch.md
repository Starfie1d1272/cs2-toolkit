# 渲染去抖：state 差异检测、纹理缓存与资源 epoch

<cite>
**本文引用的文件 **
- [renderer.ts](file://packages/radar/src/renderer.ts)
- [react.tsx](file://packages/radar/src/react.tsx)
- [assets.ts](file://packages/radar/src/assets.ts)
- [texture-cache.ts](file://packages/radar/src/texture-cache.ts)
- [webgl-renderer.ts](file://packages/radar/src/webgl-renderer.ts)
- [types.ts](file://packages/radar/src/types.ts)
</cite>

## 目录

1. [引言](#引言)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [关键机制详解](#关键机制详解)
6. [依赖关系分析](#依赖关系分析)
7. [性能注意事项](#性能注意事项)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)

## 引言

本文件面向雷达渲染器的状态差异检测与脏标记机制。目标是解释 `render(state)` 如何做到以下两点：

- 在异步素材加载中不重复渲染；
- 只在真正发生变化时通知宿主。

围绕这一目标，文档重点说明：

- `lastState` 缓存与基于 `mapId:calibrationSha256` 的地图标识比较；
- `resourceEpoch` 如何作为资源版本标志；
- `state.diagnostic` 直达分支的副作用边界；
- `floors` 收集循环中 `requestImage` 的三种结果；
- `allLoaded` 与 `anyFailed` 对 `loading` / `unavailable` 状态的影响；
- `requestImage` 内部复用、失败短路、`pendingLoads` 查重与 `AbortController` 绑定；
- `textureUploadFailed` 与 `floorsUploadedForState` 如何参与 `deriveStatus`；
- WebGL 纹理上传失败如何通过 `webgl-init-failed` 诊断暴露问题；
- 基于 `RadarViewSource` 订阅加 `setSnapshot` 的最小使用模式；
- 避免 `render` 内数组分配以及分层纹理缓存优化建议。

## 项目结构

雷达相关代码位于 `packages/radar`。与本次文档最相关的模块职责如下：

| 文件 | 职责 |
|---|---|
| `renderer.ts` | 创建框架无关的 WebGL 2 雷达渲染器，持有 `render`、资源状态、差异比较、状态机、图像请求与清理逻辑。 |
| `react.tsx` | 提供 React 渲染桥接、`useRealtimeRadarSource`，将 `RadarViewSource` 转换为可消费的 `RadarRenderSource`。 |
| `assets.ts` | 定义地图图层、素材提供者契约、URL 绑定工厂以及带 `AbortSignal` 的图片加载 Promise。 |
| `texture-cache.ts` | 实现按 key 分区的 LRU 纹理缓存，包含 artwork、smoke、glyph、image 等分区方法。 |
| `webgl-renderer.ts` | WebGL 2 着色器、图元绘制接口与上下文生命周期封装。 |
| `types.ts` | 帧数据、诊断码、视图源契约、状态码及渲染输入类型。 |

```mermaid
graph TB
    Host["宿主应用"] --> View["RadarView 或自定义调用方"]
    View --> Renderer["createRadarRenderer<br/>渲染器实例"]
    View --> Source["RadarViewSource"]
    Source --> Presenter["RealtimePresenter"]
    Renderer --> Provider["RadarAssetProvider"]
    Provider --> Images["HTMLImageElement / ImageBitmap"]
    Renderer --> Cache["RadarTextureCache"]
    Cache --> WebGl["WebGL2RadarRenderer"]
    WebGl --> Canvas["HTMLCanvasElement"]
```

该图展示的是仓库中的实际调用链：宿主通过视图层驱动渲染器，渲染器通过素材提供者异步获取图片，并通过纹理缓存委托 WebGL 执行最终绘制。

**图表来源**
- [renderer.ts:201-330](file://packages/radar/src/renderer.ts#L201-L330)
- [react.tsx:100-170](file://packages/radar/src/react.tsx#L100-L170)
- [assets.ts:80-145](file://packages/radar/src/assets.ts#L80-L145)
- [texture-cache.ts:100-200](file://packages/radar/src/texture-cache.ts#L100-L200)
- [webgl-renderer.ts:1-40](file://packages/radar/src/webgl-renderer.ts#L1-L40)

**章节来源**
- [renderer.ts:45-80](file://packages/radar/src/renderer.ts#L45-L80)
- [renderer.ts:201-330](file://packages/radar/src/renderer.ts#L201-L330)
- [react.tsx:1-110](file://packages/radar/src/react.tsx#L1-L110)
- [assets.ts:1-80](file://packages/radar/src/assets.ts#L1-L80)
- [types.ts:200-275](file://packages/radar/src/types.ts#L200-L275)

## 核心组件

### 渲染器外部契约

`createRadarRenderer` 返回的对象暴露了稳定的外部 API：

| 方法 | 作用 |
|---|---|
| `render(state)` | 接收同步快照，检测差异，请求所需地图图层图片，并只在变化时通知宿主。 |
| `clear()` | 清屏并进入干净背景，用于暂停或资源切换场景。 |
| `setTheme(theme)` | 更新主题；变更后立即触发重新绘制。 |
| `setMapResources(provider, verifiedAssets)` | 更新素材提供者与已校验地图资源；变更后立即触发重新绘制。 |
| `resize()` | 依据画布尺寸更新 backing size。 |
| `getStatus()` | 返回当前 `RadarStatus`。 |
| `dispose()` | 停止后续回调，并释放渲染器。 |

这些方法共同构成“纯绘制执行器”的外部边界：setter 与异步图像加载只标记脏状态并通过 `onNeedsRender` 通知宿主，而不直接驱动同步双份绘制。

**章节来源**
- [renderer.ts:45-80](file://packages/radar/src/renderer.ts#L45-L80)
- [renderer.ts:201-330](file://packages/radar/src/renderer.ts#L201-L330)

### 视图层桥接

React 侧通过 `useRealtimeRadarSource` 把 `RadarViewSource` 转换为 `RadarRenderSource`。它维护一个 `RealtimePresenter`，并在 `getSnapshot` 被读取时推进演示时间、生成渲染状态。当 host 调用 `source.subscribe(listener)` 后，每份新 frame 都应触发一次 listener；随后 React 调用渲染器的 `render`。

这意味着：**一次 frame 到来时，理论上只会产生一次 `onNeedsRender`。**

**章节来源**
- [react.tsx:35-170](file://packages/radar/src/react.tsx#L35-L170)
- [react.tsx:170-230](file://packages/radar/src/react.tsx#L170-L230)
- [types.ts:215-240](file://packages/radar/src/types.ts#L215-L240)

### 素材资产契约

`RadarAssetProvider.loadImage(url, signal?)` 承担异步图像获取。URL 绑定实现使用原生 `Image`，支持 `AbortSignal.abort(reason)`、`onload`、`onerror`，并在 abort 时移除事件监听并清空 `src`。

这个契约是 `requestImage` 中 `boundProvider.loadImage(signal)` 调用的底层依赖。

**章节来源**
- [assets.ts:40-55](file://packages/radar/src/assets.ts#L40-L55)
- [assets.ts:110-157](file://packages/radar/src/assets.ts#L110-L157)

### 纹理缓存分层

`RadarTextureCache` 是一个受 LRU 上限约束的 WebGL 纹理缓存，它按 key 前缀划分不同语义的缓存区，包括：

- `map:`：地图 artwork；
- `smoke:`：烟雾纹理；
- `grid:` 与 `lbl:`：字号网格与标签 glyph；
- `icon:` 或 image 通道：由上层函数决定键格式。

`artwork`、`smoke`、`glyph`、`image` 等方法对外提供只读纹理区域，具体上传委托给 WebGL 渲染器，使 WebGL 纹理状态只有一个所有者。

**章节来源**
- [texture-cache.ts:20-130](file://packages/radar/src/texture-cache.ts#L20-L130)
- [texture-cache.ts:130-200](file://packages/radar/src/texture-cache.ts#L130-L200)
- [webgl-renderer.ts:1-20](file://packages/radar/src/webgl-renderer.ts#L1-L20)

## 架构总览

```mermaid
sequenceDiagram
    participant Host as "宿主"
    participant View as "RadarView 或调用方"
    participant Src as "RadarViewSource"
    participant Pres as "RealtimePresenter"
    participant Rnd as "RadarRenderer"
    participant Prov as "RadarAssetProvider"
    participant Cache as "RadarTextureCache"

    Host->>Src: "订阅"
    Src-->>View: "listener()"
    View->>Pres: "getSnapshot()"
    Pres-->>View: "RadarRenderState"
    View->>Rnd: "render(state)"
    Rnd->>Prov: "loadImage(url, signal)"
    Prov-->>Rnd: "HTMLImageElement"
    Rnd->>Cache: "artwork(cacheId, image, placement, size)"
    Cache-->>Rnd: "TextureRegion"
    Rnd-->>Host: "onNeedsRender()"
```

该序列对应真实代码路径：`react.tsx` 从 `RadarViewSource` 获取快照，交给渲染器；渲染器负责资源对比、图像加载、缓存复用与最终绘制调用；纹理缓存仅持有 WebGL 纹理，上传动作委托给 WebGL 渲染器。

**图表来源**
- [react.tsx:85-140](file://packages/radar/src/react.tsx#L85-L140)
- [renderer.ts:300-360](file://packages/radar/src/renderer.ts#L300-L360)
- [renderer.ts:380-500](file://packages/radar/src/renderer.ts#L380-L500)
- [texture-cache.ts:170-200](file://packages/radar/src/texture-cache.ts#L170-L200)
- [webgl-renderer.ts:1-20](file://packages/radar/src/webgl-renderer.ts#L1-L20)

## 关键机制详解

### lastState 缓存与地图身份比较

渲染器内部维护：

- `lastState`：上一次收到的完整渲染状态；
- `lastMapIdentity`：`${mapId}:${calibrationSha256}`；
- `resourceEpoch`：资源版本号；
- `activeImages`：当前绑定的活动图片引用；
- `pendingLoads`：待加载请求及其 `AbortController` 和 epoch；
- `failedUrls`：已知失败的 url；
- `floorsUploadedForState`：当前 state 的所有图层是否已成功上传到 WebGL；
- `textureUploadFailed`：最近一次多图层的 WebGL 上传是否失败；
- `lastEmittedDiagKey`：上次发出的诊断键，防止重复广播。

每次 `render` 首先保存新 state，然后比较 map 身份。如果 `mapIdentity` 变化，则：

1. 递增 `resourceEpoch`；
2. 清理所有待加载请求、活动图片与失败 url；
3. 清除上次诊断广播键；
4. 清除地图 artwork 纹理缓存。

这样做的好处是：**只要地图 id 或校准摘要改变，旧的异步资源会被中止，旧图片引用会被丢弃，旧地图纹理会被清除，新渲染不会误用旧数据。**

```mermaid
flowchart TD
    Entry(["render 入口"]) --> Save["写入 lastState"]
    Save --> Compute["计算 mapIdentity<br/>mapId + calibrationSha256"]
    Compute --> Changed{"身份变化?"}
    Changed -->|是| Epoch["resourceEpoch 加一"]
    Epoch --> Clear["清空 pendingLoads、activeImages、failedUrls"]
    Clear --> Diag["清除上次诊断键"]
    Diag --> Artwork["清除地图 artwork 缓存"]
    Changed -->|否| DiagnosticCheck["检查 diagnostic 直达分支"]
    Artwork --> DiagnosticCheck
```

**图表来源**
- [renderer.ts:300-360](file://packages/radar/src/renderer.ts#L300-L360)
- [renderer.ts:360-420](file://packages/radar/src/renderer.ts#L360-L420)
- [types.ts:230-245](file://packages/radar/src/types.ts#L230-L245)

**章节来源**
- [renderer.ts:300-360](file://packages/radar/src/renderer.ts#L300-L360)

### state.diagnostic 直达分支

当 state 带有诊断信息时，渲染器进入直达分支：

1. 把 `floorsUploadedForState` 置为 false；
2. 发出诊断；
3. 清空画布；
4. 同步状态；
5. 立即 return。

此分支的作用是：**宿主可以把不可用原因以强诊断形式传递进来，渲染器不再继续尝试加载图片、构建 floors、进行绘图。**

同时需要注意，诊断输出由 `emitDiagnostic` 包裹。`emitDiagnostic` 按 `code`、`mapId`、`url` 拼接 key，若 key 未变则跳过二次上报。这保证了同一份诊断不会在连续渲染中被重复触发。

**章节来源**
- [renderer.ts:240-265](file://packages/radar/src/renderer.ts#L240-L265)
- [renderer.ts:360-400](file://packages/radar/src/renderer.ts#L360-L400)

### floors 收集循环与 requestImage 三种结果

对每个 `requiredFloor`，渲染器会调用 `requestImage(descriptor.url)`，并根据返回值归类：

| 返回值 | 含义 | 影响 |
|---|---|---|
| `res.failed = true` | 已知失败 url | 设置 `anyFailed = true` |
| `res.image != null` | 已命中活动图片或同步可用 | 放入 `floors` |
| 其他情况 | 已进入 `pendingLoads` 或无 provider | `allLoaded = false` |

随后判定：

- 若 `anyFailed`，清屏、恢复 `floorsUploadedForState` 为 false、同步状态，并 return；
- 若 `!allLoaded`，同样清屏、重置标记、同步状态，并 return。

也就是说，**只有在所有 required floor 都加载完成时，才继续进入真正的纹理绘制阶段。**

```mermaid
flowchart TD
    Start(["遍历 requiredFloors"]) --> NextFloor["取下一个地板描述符"]
    NextFloor --> Request["requestImage(url)"]
    Request --> Failed{"res.failed?"}
    Failed -->|是| AnyFail["设置 anyFailed"]
    Failed -->|否| HasImage{"res.image?"}
    HasImage -->|是| SetFloor["加入 floors Map"]
    HasImage -->|否| NotReady["设置 allLoaded = false"]
    AnyFail --> EarlyStop["清屏<br/>floorsUploadedForState = false<br/>syncStatus<br/>return"]
    NotReady --> CheckAll{"全部就绪?"}
    SetFloor --> CheckAll
    CheckAll -->|否| EarlyStop
    CheckAll -->|是| Upload["进入纹理上传与绘制流程"]
```

**图表来源**
- [renderer.ts:420-520](file://packages/radar/src/renderer.ts#L420-L520)

**章节来源**
- [renderer.ts:420-520](file://packages/radar/src/renderer.ts#L420-L520)

### allLoaded 与 anyFailed 的状态决策

`deriveStatus` 是当前渲染状态的权威推导函数。它依次判断：

1. 已销毁或 WebGL 初始化失败 → `unavailable`；
2. 上下文丢失 → `recovering`；
3. `lastState` 为空 → `loading`；
4. `lastState.diagnostic` 存在 → `unavailable`；
5. `checkBinding` 失败 → `unavailable`；
6. required floor 已失败或 `textureUploadFailed` → `unavailable`；
7. `floorsUploadedForState` 为真 → `ready`；
8. 否则 → `loading`。

因此：

- 素材仍在异步加载时，`floorsUploadedForState` 保持 false，状态为 `loading`；
- 任一 floor 图片失败时，状态变为 `unavailable`；
- WebGL 纹理上传失败后，`textureUploadFailed` 会使下一次渲染直接处于 `unavailable`。

`syncStatus` 仅在状态值变化时才调用宿主的 `onStatusChange`，避免抖动型重复通知。

```mermaid
stateDiagram-v2
    [*] --> Loading : "缺少 lastState"
    Loading --> Unavailable : "diagnostic 或 binding 失败"
    Loading --> Recovering : "webgl 上下文丢失"
    Loading --> Ready : "所有楼层纹理上传成功"
    Ready --> Unavailable : "纹理上传失败或缺少贴图"
    Recovering --> Loading : "上下文恢复"
    Unavailable --> Loading : "资源绑定恢复"
```

**图表来源**
- [renderer.ts:255-290](file://packages/radar/src/renderer.ts#L255-L290)

**章节来源**
- [renderer.ts:255-330](file://packages/radar/src/renderer.ts#L255-L330)

### resourceEpoch 作为 AbortController 过期标志

`resourceEpoch` 的更新点集中在地图身份变化处。它的主要作用是保护新旧资源生命周期：

- 每次 `requestImage` 创建 `AbortController` 时都会记录当前 `resourceEpoch`；
- 图片加载成功时，只有 `epoch === resourceEpoch` 且 controller 未 abort，才会写入 `activeImages` 并触发 `onNeedsRender`；
- 地图切换后，`resourceEpoch` 增加，`clearImageState` 又会 abort 所有 `pendingLoads`；
- 任何未完成请求在回调中检测到 `epoch !== resourceEpoch` 即被丢弃。

这样设计可以防止“上一轮地图的新图片覆盖下一轮地图的相同 url 图片”这类跨状态污染。

```mermaid
sequenceDiagram
    participant Render as "render"
    participant Req as "requestImage"
    participant Ctrl as "AbortController"
    participant Prov as "RadarAssetProvider"
    participant Active as "activeImages"

    Render->>Req: "需要 default 地板"
    Req->>Ctrl: "记录 epoch = resourceEpoch"
    Req->>Prov: "loadImage(url, signal)"
    Prov-->>Req: "图片完成"
    Req->>Req: "校验 epoch"
    alt "同一资源周期"
        Req->>Active: "写入活动图片"
        Req-->>Render: "标记 onNeedsRender"
    else "资源已过期的旧回调"
        Req->>Req: "丢弃回调"
    end
```

**图表来源**
- [renderer.ts:300-345](file://packages/radar/src/renderer.ts#L300-L345)
- [renderer.ts:380-420](file://packages/radar/src/renderer.ts#L380-L420)

**章节来源**
- [renderer.ts:300-345](file://packages/radar/src/renderer.ts#L300-L345)
- [renderer.ts:380-420](file://packages/radar/src/renderer.ts#L380-L420)

### requestImage 内部流程

`requestImage` 的执行顺序非常明确：

1. **命中活动图片**：直接从 `activeImages` 返回复用结果。
2. **快速失败**：若 url 已在 `failedUrls`，返回 `failed = true`。
3. **待加载查重**：若 url 已在 `pendingLoads` 或渲染器已 disposed，返回未失败但未完成结果。
4. **构造控制器**：新建 `AbortController`，记录 `resourceEpoch`。
5. **登记待加载**：存入 `pendingLoads`。
6. **委托加载**：调用 `boundProvider.loadImage(url, controller.signal)`。
7. **成功回调**：在 dispose、epoch 失效或信号 abort 条件下拒绝写入；否则删除待加载项、写入活动图片并触发 `onNeedsRender`。
8. **失败回调**：在无效生命周期条件下拒绝写入；否则记录失败 url、发送 `asset-load-failed` 诊断、同步状态并触发 `onNeedsRender`。

此外，如果当前没有 `boundProvider`，会立即删除 `pendingLoads` 中该项，并返回未失败但未完成的解构结果。

```mermaid
flowchart TD
    Call(["requestImage(url)"]) --> Active{"命中 activeImages?"}
    Active -->|是| ReturnActive["返回复用图片"]
    Active -->|否| Failed{"命中 failedUrls?"}
    Failed -->|是| ReturnFailed["返回失败结果"]
    Failed -->|否| Pending{"已在 pendingLoads 或已销毁?"}
    Pending -->|是| ReturnPending["返回未完成结果"]
    Pending -->|否| Controller["创建 AbortController<br/>记录 resourceEpoch"]
    Controller --> Register["登记 pendingLoads"]
    Register --> Load["调用 boundProvider.loadImage"]
    Load --> Done["返回未完成结果"]
```

**图表来源**
- [renderer.ts:380-420](file://packages/radar/src/renderer.ts#L380-L420)

**章节来源**
- [renderer.ts:380-420](file://packages/radar/src/renderer.ts#L380-L420)

### textureUploadFailed 与 floorsUploadedForState 的下一次渲染影响

这两个布尔标记共同描述“贴图是否真的进入了 GPU”。

- `floorsUploadedForState`：表示当前渲染 state 下的地图图层已全部写入 WebGL。若为 false，`deriveStatus` 返回 `loading`。
- `textureUploadFailed`：表示某次多图层的纹理上传失败，`deriveStatus` 返回 `unavailable`。

即使外层 `allLoaded` 已通过 `render` 前置判断，实际的纹理上传仍可能失败，例如 WebGL 纹理大小超出限制、GPU 内存不足或驱动异常。此时代码会在结束当前帧之后：

1. 把 `floorsUploadedForState` 置为 false；
2. 在非 context lost 情况下把 `textureUploadFailed` 置为 true；
3. 发出 `webgl-init-failed` 诊断；
4. 同步状态并 return。

下一次渲染会立刻落入 `unavailable` 分支，除非上下文恢复、绑定恢复或宿主再次进入正常渲染路径。

**章节来源**
- [renderer.ts:540-600](file://packages/radar/src/renderer.ts#L540-L600)
- [renderer.ts:255-290](file://packages/radar/src/renderer.ts#L255-L290)

### WebGL 纹理上传失败的诊断曝光

纹理上传失败路径使用诊断码 `webgl-init-failed`，消息中包含地图 id。这与 WebGL 初始化失败、上下文恢复失败共用了同一诊断命名空间，便于上层 UI 用统一提示呈现 GPU 能力、驱动兼容性和纹理上传能力三类问题。

与之相对，网络或协议返回的图片加载失败会使用 `asset-load-failed`，并携带 url 与错误详情。

**章节来源**
- [renderer.ts:540-600](file://packages/radar/src/renderer.ts#L540-L600)
- [types.ts:245-255](file://packages/radar/src/types.ts#L245-L255)

### 基于 RadarViewSource 订阅加 setSnapshot 的最小使用示例

以下为基于仓库现有类型的最小使用思路，不引入未定义代码：

1. 定义一个 `RadarViewSource`，保存最新 `RadarViewFrame`。
2. 在宿主收到新的 GSI 或 demo snapshot 时，替换 snapshot，并调用 `subscribe` 注册的 listener。
3. listener 中取得最新的 `snapshot` 或由 `RealtimePresenter.getRenderState` 生成的 `RadarRenderState`。
4. 调用渲染器 `render(renderState)`。
5. 渲染器只应通过 `onNeedsRender` 向宿主报告脏标记；宿主应只在该回调中安排一次绘制。
6. 若使用 React 包装层，可直接传入 `source`，由其内部完成 `RealtimePresenter.tick`、`getRenderState` 与 listener 派发。

这一模式的核心规则是：**frame 到来只触发一次订阅回调，从而让 `onNeedsRender` 成为唯一的脏通知出口。**

```mermaid
flowchart LR
    Source["RadarViewSource"] --> Snapshot["getSnapshot()"]
    Source --> Listener["subscribe(listener)"]
    Listener --> Update["setSnapshot(frame)"]
    Update --> Notify["listener()"]
    Notify --> GetState["getRenderState(now, options)"]
    GetState --> Render["renderer.render(state)"]
    Render --> OnRender["onNeedsRender()"]
    OnRender --> Draw["宿主只调度一次绘制"]
```

**图表来源**
- [react.tsx:85-170](file://packages/radar/src/react.tsx#L85-L170)
- [react.tsx:170-230](file://packages/radar/src/react.tsx#L170-L230)
- [types.ts:215-240](file://packages/radar/src/types.ts#L215-L240)

**章节来源**
- [react.tsx:85-170](file://packages/radar/src/react.tsx#L85-L170)
- [react.tsx:170-230](file://packages/radar/src/react.tsx#L170-L230)
- [types.ts:215-240](file://packages/radar/src/types.ts#L215-L240)

## 依赖关系分析

```mermaid
classDiagram
    class RadarRenderer {
        +render(state) void
        +clear() void
        +setTheme(theme) void
        +setMapResources(provider, verifiedAssets) void
        +resize() void
        +getStatus() string
        +dispose() void
        -lastState
        -lastMapIdentity
        -resourceEpoch
        -floorsUploadedForState
        -textureUploadFailed
    }

    class RadarAssetProvider {
        +getItemIconAsset(itemId) object
        +loadImage(url, signal) promise
    }

    class RadarTextureCache {
        +artwork(key, image, placement, size, mode) region
        +smoke(entityId) region
        +glyph(text, font, color) region
        +image(cacheId, image, tint) region
        +clearArtwork() void
        +clearSmokes() void
        +clearGlyphs() void
    }

    class WebGL2RadarRenderer {
        +beginFrame(size, x, y, scale) void
        +drawTexturedQuad(region, x, y, w, h, alpha) void
        +isReady() bool
        +dispose() void
    }

    RadarRenderer --> RadarAssetProvider : "异步请求图片"
    RadarRenderer --> RadarTextureCache : "纹理缓存"
    RadarRenderer --> WebGL2RadarRenderer : "绘制委托"
```

该图展示了渲染器对素材提供者、纹理缓存与 WebGL 渲染器的三个主要依赖方向。渲染器不直接管理 WebGL 纹理所有权，而是通过 `RadarTextureCache` 与 `WebGL2RadarRenderer` 完成上传与绘制。

**图表来源**
- [renderer.ts:201-330](file://packages/radar/src/renderer.ts#L201-L330)
- [assets.ts:40-80](file://packages/radar/src/assets.ts#L40-L80)
- [texture-cache.ts:100-200](file://packages/radar/src/texture-cache.ts#L100-L200)
- [webgl-renderer.ts:1-20](file://packages/radar/src/webgl-renderer.ts#L1-L20)

**章节来源**
- [renderer.ts:201-330](file://packages/radar/src/renderer.ts#L201-L330)
- [assets.ts:40-80](file://packages/radar/src/assets.ts#L40-L80)
- [texture-cache.ts:100-200](file://packages/radar/src/texture-cache.ts#L100-L200)

## 性能注意事项

### 避免 render 内的数组与对象重复分配

`render` 是高频调用路径。以下行为应尽量避免：

- 在循环外创建不必要的临时数组；
- 在每帧反复分配大型对象；
- 在条件分支外重复构造 `Map` 或其他复杂数据结构；
- 在无实际变化的 props 上频繁创建全新 theme 对象。

仓库中的 `render` 已经采用局部变量复用方式组织代码。例如，floors 使用 `Map` 收集，multi layer 下使用固定顺序的地板遍历，而不是在每次图标查找或烟雾绘制时重新解析全量列表。

### 利用 TextureCache 分层缓存

`RadarTextureCache` 的分层能力应当被充分利用：

| 层级 | 特点 |
|---|---|
| 地图 artwork | key 含地图 id、楼层、过滤模式与栅格尺寸，适合长生命周期的静态背景。 |
| smoke | key 通常为实体 id，适合随烟雾实体生命周期管理的半动态纹理。 |
| glyph | key 为文本与字体，适合数字倒计时等重复出现的文字贴图。 |
| image | 小图标或嵌入图标适合走 image 通道，避免与大地图共享缓存冲突。 |

配合 `clearArtwork`、`clearSmokes`、`clearGlyphs` 可在地图切换、游戏边界切换或配置切换时只清理必要子树，不必清空整个纹理池。

### 利用 resourceEpoch 减少无用加载

由于 `resourceEpoch` 能阻止过期回调改写 `activeImages`，应避免在 map 切换时重新创建大量相同 url 的负载。理想实践是：

- 优先复用 `verifiedAssets.floors`；
- 地图不变时不要重新构造 provider；
- 使用 URL 绑定工厂时保持 `defaultUrl` 和 `lowerUrl` 稳定；
- 只在真正变化时调用 `setMapResources`。

### 控制设备像素比缩放

渲染器使用 `devicePixelRatioCap` 限制 backing size。高 dpr 设备如果不加限制，会造成大量像素级重绘和更高纹理尺寸。建议根据显示密度选择合理上限。

**章节来源**
- [renderer.ts:201-240](file://packages/radar/src/renderer.ts#L201-L240)
- [renderer.ts:300-360](file://packages/radar/src/renderer.ts#L300-L360)
- [renderer.ts:420-600](file://packages/radar/src/renderer.ts#L420-L600)
- [texture-cache.ts:130-200](file://packages/radar/src/texture-cache.ts#L130-L200)

## 故障排查指南

| 现象 | 可能原因 | 排查建议 |
|---|---|---|
| 画面始终停留在 loading | required floor 正在异步加载，`floorsUploadedForState` 尚未设为 true | 确认 `provider` 是否已绑定、`loadImage` promise 是否 resolve。 |
| 一直显示 unavailable | required floor 失败、binding 不匹配、或 `textureUploadFailed` 为 true | 检查 `asset-load-failed` 与 `webgl-init-failed` 两个诊断。 |
| 地图切换后出现错图 | 旧 `activeImages` 覆盖了新地图图片 | 确认地图 id 或校准摘要变化时调用了 `setMapResources`。 |
| 相同诊断被多次上报 | 诊断 key 未正确重建 | 确认 `lastEmittedDiagKey` 在 map 切换或上下文恢复时被清除。 |
| WebGL 可用但无法显示地图 | 纹理上传失败 | 查看纹理尺寸、驱动兼容性、`webgl-init-failed` 的消息内容。 |
| 上下文丢失后画面卡住 | 未在 restored 中重置纹理缓存或状态 | 检查 `contextLost` 与 `handleContextRestored` 的副作用。 |

其中两个关键诊断值得特别关注：

- `webgl-init-failed`：可来自 WebGL 初始化失败，也可来自纹理上传失败或上下文恢复后的初始化失败。
- `asset-load-failed`：反映底层 `RadarAssetProvider.loadImage` reject 的具体 url 与错误信息。

**章节来源**
- [renderer.ts:255-330](file://packages/radar/src/renderer.ts#L255-L330)
- [renderer.ts:540-600](file://packages/radar/src/renderer.ts#L540-L600)
- [types.ts:245-255](file://packages/radar/src/types.ts#L245-L255)

## 结论

这套机制的核心思想可以概括为：

1. **差异检测先行**：先比较 `mapId` 与 `calibrationSha256`，再决定是否清理资源。
2. **异步加载与绘制分离**：`render` 负责发起加载与状态判断；`onNeedsRender` 是宿主唯一的通知入口。
3. **资源版本隔离**：`resourceEpoch` 保证过期的图片加载不会污染下一轮 map。
4. **结果分类清晰**：`anyFailed`、`allLoaded`、`floorsUploadedForState`、`textureUploadFailed` 四者组合出准确的状态机。
5. **纹理缓存有层次**：artwork、smoke、glyph、image 分别按语义清理与复用。
6. **诊断具备去重性**：`emitDiagnostic` 的 key 可以避免同来源诊断重复打扰宿主。

在实际工程中，最值得坚持的原则是：**数据帧到达时应只产生一次订阅回调，渲染器只响应真正变化，并把一切长期资源的生命周期交给 `resourceEpoch`、`activeImages`、`pendingLoads` 和纹理缓存共同约束。**