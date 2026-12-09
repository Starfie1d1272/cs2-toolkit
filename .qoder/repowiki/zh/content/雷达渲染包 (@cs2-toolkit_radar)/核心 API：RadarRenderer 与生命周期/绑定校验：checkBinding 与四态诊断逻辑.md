# 绑定校验：checkBinding 与四态诊断逻辑

<cite>
**本文档引用的文件**
- [packages/radar/src/renderer.ts](file://packages/radar/src/renderer.ts)
- [packages/radar/src/assets.ts](file://packages/radar/src/assets.ts)
- [packages/radar/src/types.ts](file://packages/radar/src/types.ts)
- [packages/game-data/src/maps.ts](file://packages/game-data/src/maps.ts)
- [packages/radar/README.md](file://packages/radar/README.md)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构与职责划分](#项目结构与职责划分)
3. [核心组件：绑定校验函数](#核心组件绑定校验函数)
4. [架构总览：从 game-data 到雷达绘制](#架构总览从-game-data-到雷达绘制)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考量](#性能考量)
8. [故障排查清单](#故障排查清单)
9. [结论](#结论)

## 简介

`checkBinding(state, provider, verified)` 是 CS2 Toolkit 雷达渲染管线中的「守门函数」。它不绘制任何像素，只做一件事：在真正进入纹理上传和绘制阶段之前，判断当前帧的 `RadarRenderState`、注入的 `RadarAssetProvider`、以及经资产提供者校验后的 `RadarVerifiedMapAssets` 三者是否构成一张可合法绘制的地图。

这个函数的价值在于把「无法绘制」的原因收敛成结构化的诊断（`RadarDiagnostic`），由上层决定 UI 提示、状态机切换或降级展示。因此它是诊断体系的入口。

本文档逐条说明四种失败分支及其诊断语义，解释 `emitDiagnostic` 的去重机制，并给出从 `game-data` 构造 `RadarMapInfo`、注入验证资源、再传给 `setMapResources` 的完整流程示例。

**章节来源**
- [packages/radar/src/renderer.ts:100-170](file://packages/radar/src/renderer.ts#L100-L170)
- [packages/radar/src/types.ts:1-20](file://packages/radar/src/types.ts#L1-L20)

## 项目结构与职责划分

雷达包采用「数据层 + 渲染引擎 + 呈现引擎」的分层组织：

- `packages/game-data` 提供游戏快照与地图定义，包含 `MapCalibration.calibrationSha256`，用于确认底图与坐标映射的版本一致性。
- `packages/radar/src/types.ts` 定义 `RadarMapInfo`、`RadarDiagnostic`、`RadarRenderState` 等运行时数据结构。
- `packages/radar/src/assets.ts` 提供自定义 URL 资源绑定工厂 `createUrlRadarAssetBinding`，把用户给出的图片地址包装成 `RadarVerifiedMapAssets`。
- `packages/radar/src/renderer.ts` 是 WebGL 2 渲染器，持有 `checkBinding`、`emitDiagnostic`、`clearCanvas`、`syncStatus`、`setMapResources` 等全部驱动逻辑。

```mermaid
graph TB
    subgraph "数据层"
        GD["game-data<br/>MapDefinition / calibrationSha256"]
        MI["createRadarMapInfo"]
    end

    subgraph "资产层"
        CRAB["createUrlRadarAssetBinding"]
        VMA["RadarVerifiedMapAssets"]
    end

    subgraph "渲染层"
        REND["createRadarRenderer"]
        CHECK["checkBinding"]
        EMIT["emitDiagnostic"]
        CLEAR["clearCanvas"]
        SYNC["syncStatus"]
        RES["setMapResources"]
    end

    GD --> MI
    MI --> CRAB
    CRAB --> VMA
    VMA --> REND
    REND --> RES
    REND --> CHECK
    CHECK --> EMIT
    CHECK --> CLEAR
    CHECK --> SYNC
```

**图表来源**
- [packages/radar/src/renderer.ts:100-170](file://packages/radar/src/renderer.ts#L100-L170)
- [packages/radar/src/assets.ts:90-157](file://packages/radar/src/assets.ts#L90-L157)
- [packages/radar/src/types.ts:1-40](file://packages/radar/src/types.ts#L1-L40)

**章节来源**
- [packages/radar/src/renderer.ts:100-170](file://packages/radar/src/renderer.ts#L100-L170)
- [packages/radar/src/assets.ts:1-157](file://packages/radar/src/assets.ts#L1-L157)
- [packages/radar/src/types.ts:1-40](file://packages/radar/src/types.ts#L1-L40)

## 核心组件：绑定校验函数

### 函数签名与返回值

`checkBinding` 接受三个参数：

| 参数 | 类型 | 含义 |
| --- | --- | --- |
| `state` | `RadarRenderState` | 当前帧的渲染输入，含 `mapId`、`requiredFloors`、`calibrationSha256`、`diagnostic` |
| `provider` | `RadarAssetProvider \| null` | 图像加载实现，可能为 `null` |
| `verified` | `RadarVerifiedMapAssets \| null` | 经资产提供者校验过的地图资源 |

返回联合类型：成功时为 `{ ok: true }`，失败时为 `{ ok: false; diagnostic: RadarDiagnostic }`。这一设计让调用方只需判断 `binding.ok`，无需解构即可短路整个 render 分支。

### 四种失败分支详解

#### 分支一：缺少 mapId / requiredFloors.length === 0 / calibrationSha256 缺失

当 `state.mapId` 为空，或者 `state.requiredFloors` 长度为 0，或者 `state.calibrationSha256` 缺失时，函数判定该帧没有可渲染的地图身份。此时返回 `unsupported-map` 诊断，`message` 模板为 `Map "<mapId>" has no valid calibration or required floors.`；若存在 `mapId`，会把 `mapId` 一并填充进诊断对象。

这里的设计意图是把「完全无法识别地图」归为一类：上游 `RadarViewFrame` 未携带有效 `mapInfo`、snapshot 中地图缺少 `radarAssets` 导致 `requiredFloors` 被截断、或 `MapCalibration` 缺失 `calibrationSha256`，都会走到同一个错误面。

**章节来源**
- [packages/radar/src/renderer.ts:100-121](file://packages/radar/src/renderer.ts#L100-L121)
- [packages/radar/src/types.ts:1-40](file://packages/radar/src/types.ts#L1-L40)

#### 分支二：provider 或 verified 为空

当 `provider` 为 `null`，或 `verified` 为 `null` 时，函数无法进行后续的资源校验。此时同样返回 `unsupported-map`，但 message 不同：`No verified map resources bound for "<mapId>".`，并附带 `mapId`。

注意此处使用 `unsupported-map` 而非新增码值，是一种有意的收敛：对上层而言，「没有可用地图资源」与「地图不受支持」在 UI 上都是不可绘制状态，诊断码本身已足够区分语义差异。

**章节来源**
- [packages/radar/src/renderer.ts:122-133](file://packages/radar/src/renderer.ts#L122-L133)

#### 分支三：verified.mapId !== state.mapId 或 calibrated.sha256 不一致

当已绑定的资源中的 `mapId` 与当前帧不一致，或 `calibrationSha256` 不一致时，返回 `map-calibration-mismatch`，message 为 `Bound verified map resources do not match "<mapId>" calibration.`。

这是本函数唯一产生非 `unsupported-map` 诊断码的分支。`calibrationSha256` 来自 `MapCalibration.calibrationSha256`，一旦地图的校准参数变化（例如同图版更新、分辨率基准变更、`posX/posY/scale/referenceSize` 变化），就必须重新生成纹理并刷新资源绑定，否则旧纹理上的坐标映射会与新帧错位。

**章节来源**
- [packages/radar/src/renderer.ts:134-144](file://packages/radar/src/renderer.ts#L134-L144)
- [packages/game-data/src/maps.ts:140-174](file://packages/game-data/src/maps.ts#L140-L174)

#### 分支四：requiredFloors 任一 floor 不在 verified.floors 中

对 `state.requiredFloors` 中的每个 `floor`，检查 `verified.floors[floor]` 是否存在；若缺失，返回 `unsupported-map`，message 为 `Missing verified "<floor>" floor descriptor for map "<mapId>".`。

这一步确保双 floor 地图（如 `de_nuke`、`de_vertigo`）的双层底图都可用。当 host 只传了 `defaultUrl` 而未传 `lowerUrl` 时，`createUrlRadarAssetBinding` 会自动收敛 `requiredFloors` 为 `['default']`、`layers` 为 `['single']`，从而绕过此检查——这是一种保守兼容策略。

**章节来源**
- [packages/radar/src/renderer.ts:145-157](file://packages/radar/src/renderer.ts#L145-L157)
- [packages/radar/src/assets.ts:90-120](file://packages/radar/src/assets.ts#L90-L120)

### 成功分支

如果四个分支全部通过，直接返回 `{ ok: true }`。随后 render 流程才会按 floor 遍历 `boundVerifiedAssets.floors` 逐个请求纹理、上传 GPU 并绘制。

**章节来源**
- [packages/radar/src/renderer.ts:145-157](file://packages/radar/src/renderer.ts#L145-L157)

## 架构总览：从 game-data 到雷达绘制

下面这张时序图描述了从游戏快照到最终绘制的一条典型路径：host 用 `getMap` 拿到 `MapDefinition`，用 `createRadarMapInfo` 构造 `RadarMapInfo`，再用 `createUrlRadarAssetBinding` 注入 `verifiedAssets`，最后通过 `setMapResources` 交给渲染器。

```mermaid
sequenceDiagram
    participant Host as "Host 应用"
    participant GD as "@cs2-toolkit/game-data"
    participant CRAB as "createUrlRadarAssetBinding"
    participant R as "createRadarRenderer"
    participant CB as "checkBinding"
    participant EM as "emitDiagnostic"

    Host->>GD: getMap(snapshot, mapName)
    GD-->>Host: MapDefinition
    Host->>CRAB: createRadarMapInfo(mapDef)
    CRAB-->>Host: RadarMapInfo
    Host->>CRAB: UrlRadarAssetBindingOptions
    CRAB-->>Host: UrlRadarAssetBinding{ verifiedAssets }
    Host->>R: setMapResources(provider, verifiedAssets)
    R->>CB: checkBinding(state, boundProvider, boundVerifiedAssets)
    alt 校验失败
        CB-->>R: { ok: false, diagnostic }
        R->>EM: emitDiagnostic(diagnostic)
        R->>R: clearCanvas()
        R->>R: syncStatus()
    else 校验通过
        CB-->>R: { ok: true }
        R->>R: 请求纹理并绘制
    end
```

**图表来源**
- [packages/radar/src/renderer.ts:100-157](file://packages/radar/src/renderer.ts#L100-L157)
- [packages/radar/src/assets.ts:90-157](file://packages/radar/src/assets.ts#L90-L157)
- [packages/game-data/src/maps.ts:140-174](file://packages/game-data/src/maps.ts#L140-L174)

**章节来源**
- [packages/radar/src/renderer.ts:100-157](file://packages/radar/src/renderer.ts#L100-L157)
- [packages/radar/src/assets.ts:90-157](file://packages/radar/src/assets.ts#L90-L157)

## 详细组件分析

### 诊断去重机制 emitDiagnostic

在 `createRadarRenderer` 内部维护了一个 `lastEmittedDiagKey` 闭包变量，`emitDiagnostic` 按以下规则工作：

1. 计算 key = `${diag.code}:${diag.mapId ?? ''}:${diag.url ?? ''}`。
2. 若 key 等于上次发出的 key，则直接 return，不调用 `options.onDiagnostic`。
3. 否则写入 `lastEmittedDiagKey` 并转发给外部监听者。

key 的前缀取 `code`，中间取 `mapId`，尾部取 `url`。这样同一张地图在同一资源 URL 下的重复诊断会被静默合并；而只要 `code`、`mapId` 或 `url` 任意一项变化，就会视为新的诊断再次广播。

此外还提供了 `clearDiagnosticKey()`，在 WebGL context restored、map identity 变化后清空去重标记，避免旧的诊断 key 长期屏蔽新诊断。

```mermaid
flowchart TD
    Start(["emitDiagnostic(diagnostic)"]) --> Compute["计算 key = code : mapId : url"]
    Compute --> Compare{"key 等于 lastEmittedDiagKey ?"}
    Compare -->|是| Drop["跳过广播"]
    Compare -->|否| Record["更新 lastEmittedDiagKey"]
    Record --> Broadcast["调用 options.onDiagnostic(diagnostic)"]
    Drop --> End(["结束"])
    Broadcast --> End
```

**图表来源**
- [packages/radar/src/renderer.ts:240-260](file://packages/radar/src/renderer.ts#L240-L260)

**章节来源**
- [packages/radar/src/renderer.ts:240-260](file://packages/radar/src/renderer.ts#L240-L260)

### setMapResources 与资源注入

`setMapResources(provider, verifiedMapAssets)` 是外部更新资源绑定的唯一入口。渲染器创建初期会读取 `options.assetProvider` 和 `options.verifiedAssets` 作为初始值。

当 host 发生切图（地图切换、校准版本变化）时，应调用 `renderer.setMapResources(provider, nextCompat.verifiedAssets)`。此时 `render` 内部通过检测 `state.mapId` 与 `state.calibrationSha256` 拼接出的 `mapIdentity` 变化，触发 `resourceEpoch++`、`clearImageState()`、`clearDiagnosticKey()` 以及 `glRenderer.cache.clearArtwork()`，从而丢弃旧纹理缓存、释放 pending load 并重置诊断去重键。

```mermaid
classDiagram
    class RadarRenderer {
        -boundProvider
        -boundVerifiedAssets
        -resourceEpoch
        -floorsUploadedForState
        -lastEmittedDiagKey
        +render(state) void
        +clear() void
        +setTheme(theme) void
        +setMapResources(provider, verifiedMapAssets) void
        +resize() void
        +getStatus() RadarStatus
        +dispose() void
    }

    class RadarAssetProvider {
        <<interface>>
        +getItemIconAsset(itemId) RadarIconAssetDescriptor
        +loadImage(url, signal) Promise
    }

    class RadarVerifiedMapAssets {
        <<interface>>
        +mapId string
        +calibrationSha256 string
        +requiredFloors readonly Array
        +floors Partial~Record~~
    }

    RadarRenderer --> RadarAssetProvider : "持有引用"
    RadarRenderer --> RadarVerifiedMapAssets : "持有引用"
```

**图表来源**
- [packages/radar/src/renderer.ts:100-170](file://packages/radar/src/renderer.ts#L100-L170)
- [packages/radar/src/assets.ts:40-80](file://packages/radar/src/assets.ts#L40-L80)

**章节来源**
- [packages/radar/src/renderer.ts:100-170](file://packages/radar/src/renderer.ts#L100-L170)
- [packages/radar/src/assets.ts:40-80](file://packages/radar/src/assets.ts#L40-L80)

### render 路径中的失败处理链

在 `render(state)` 中，`checkBinding` 的失败分支会依次执行如下动作：

1. `floorsUploadedForState = false`：标记当前 state 尚未完成纹理上传，使 `deriveStatus()` 返回 `unavailable`。
2. `emitDiagnostic(binding.diagnostic)`：抛出诊断，受去重保护。
3. `clearCanvas()`：清空 canvas 缓冲区，避免残留上一张地图的画面。
4. `syncStatus()`：触发 `onStatusChange('unavailable')`。

同时，`state.diagnostic` 非空时会提前走相同链路（也设置 `floorsUploadedForState = false` 后再同步诊断与清理画布）。WebGL context lost 同样会清空 `floorsUploadedForState` 并触发恢复诊断。

```mermaid
flowchart TD
    Enter(["render(state)"]) --> CheckDiag{"state.diagnostic 非空 ?"}
    CheckDiag -->|是| SetFalse1["floorsUploadedForState = false"]
    SetFalse1 --> Emit1["emitDiagnostic(state.diagnostic)"]
    Emit1 --> Clear1["clearCanvas()"]
    Clear1 --> Sync1["syncStatus()"]
    Sync1 --> Exit(["返回"])

    CheckDiag -->|否| Ready{"glRenderer.isReady() ?"}
    Ready -->|否| SetFalse2["floorsUploadedForState = false"]
    SetFalse2 --> Sync2["syncStatus()"]
    Sync2 --> Exit

    Ready -->|是| Bind["checkBinding(state, boundProvider, boundVerifiedAssets)"]
    Bind --> BindingOk{"binding.ok ?"}
    BindingOk -->|否| SetFalse3["floorsUploadedForState = false"]
    SetFalse3 --> Emit3["emitDiagnostic(diagnostic)"]
    Emit3 --> Clear3["clearCanvas()"]
    Clear3 --> Sync3["syncStatus()"]
    Sync3 --> Exit

    BindingOk -->|是| Upload["按 floor 请求纹理并上传"]
    Upload --> Draw(["进入绘制"])
```

**图表来源**
- [packages/radar/src/renderer.ts:100-157](file://packages/radar/src/renderer.ts#L100-L157)
- [packages/radar/src/renderer.ts:360-420](file://packages/radar/src/renderer.ts#L360-L420)

**章节来源**
- [packages/radar/src/renderer.ts:100-157](file://packages/radar/src/renderer.ts#L100-L157)
- [packages/radar/src/renderer.ts:360-420](file://packages/radar/src/renderer.ts#L360-L420)

### 从 game-data 构造 RadarMapInfo 的完整示例

以下步骤展示了宿主端完整的资源装配顺序。所有类型均定义于 `packages/radar/src/types.ts`。

1. **获取地图定义**：通过 `@cs2-toolkit/game-data` 的 `getLatestSnapshot()` 或 `resolveSnapshot({ mode: 'historical', gameBuild })` 取得 snapshot，再用 `getMap(snapshot, idOrName)` 取出 `MapDefinition`。
2. **构造 RadarMapInfo**：调用 `createRadarMapInfo(mapDef)`。该函数会从 `mapDef.calibration.splitZ` 与 `mapDef.radarAssets.lower` 判断是否为双 floor 地图，并推导 `requiredFloors` 与 `layers`，同时把 `calibration.calibrationSha256` 填入 `calibrationSha256` 字段。
3. **加载资产提供者**：调用 `loadAssetProvider({ baseUrl: '/assets/cs2' })` 取得 `RadarAssetProvider`。
4. **校验并注入 verify assets**：调用 `checkMapAssetCompatibility(mapDef, provider)`，得到 `compat.compatible` 与 `compat.verifiedAssets`。只有 compatible 时才继续。
5. **传给渲染器**：创建 `createRadarRenderer(canvas, { assetProvider, verifiedAssets })`；地图切换时通过 `renderer.setMapResources(provider, nextCompat.verifiedAssets)` 更新。
6. **订阅诊断与状态**：配置 `onDiagnostic` 与 `onStatusChange`，并在其中做 UI 降级与日志记录。

官方文档中还提供了 React 与原生 WebGL 两条写法：React 侧通过 `<RadarView source={...} assetProvider={provider} verifiedAssets={compat?.verifiedAssets ?? null} />` 传入；原生侧直接调用 `presenter.tick(now, false)` 得到 `presenter.getRenderState(now)` 后送入 `renderer.render(state)`。

```mermaid
flowchart LR
    A["getLatestSnapshot()"] --> B["getMap(snapshot, id)"]
    B --> C["createRadarMapInfo(mapDef)"]
    A --> D["loadAssetProvider({ baseUrl })"]
    D --> E["checkMapAssetCompatibility(mapDef, provider)"]
    E -->|compatible| F["createRadarRenderer(...)"]
    F --> G["setMapResources(provider, verifiedAssets)"]
    C --> H["RadarMapInfo.calibrationSha256"]
    H --> G
```

**图表来源**
- [packages/radar/README.md:30-140](file://packages/radar/README.md#L30-L140)
- [packages/radar/src/types.ts:1-40](file://packages/radar/src/types.ts#L1-L40)

**章节来源**
- [packages/radar/README.md:30-140](file://packages/radar/README.md#L30-L140)
- [packages/radar/src/types.ts:1-40](file://packages/radar/src/types.ts#L1-L40)

### 校准 SHA 的来源与语义

`calibrationSha256` 来源于 `MapCalibration.calibrationSha256`，经由 `createRadarMapInfo` 透传到 `RadarMapInfo`，并最终参与 `mapIdentity` 拼接（`${state.mapId}:${state.calibrationSha256}`）。它的语义是「同一张地图的底图几何与像素坐标映射版本一致」。

与之相关的是 `MapDefinition.compatibilitySha256`（暴露于 `isMapRadarCompatible`），后者组合了 `calibrationSha256` 与 `radarAssets` 的元信息（尺寸、`pngSha256`、`vtexSha256`），用于跨地图版本比较。而 `checkBinding` 直接比对的是较细粒度的 `calibrationSha256`，因此即使 `compatibleSha256` 相同，只要校准哈希变化也会触发 `map-calibration-mismatch`。

**章节来源**
- [packages/radar/src/types.ts:1-40](file://packages/radar/src/types.ts#L1-L40)
- [packages/game-data/src/maps.ts:140-174](file://packages/game-data/src/maps.ts#L140-L174)

## 依赖关系分析

`checkBinding` 仅依赖运行时传入的三个对象，自身零依赖；但其产出会通过 `emitDiagnostic` 影响外层状态机。整体依赖方向是自上而下、单向的。

```mermaid
graph LR
    TYPES["types.ts<br/>RadarMapInfo / RadarDiagnostic"] --> RENDERER["renderer.ts<br/>checkBinding / emitDiagnostic"]
    ASSETS["assets.ts<br/>RadarVerifiedMapAssets"] --> RENDERER
    TYPES --> ASSETS
    RENDERER --> TYPES
```

**图表来源**
- [packages/radar/src/types.ts:1-40](file://packages/radar/src/types.ts#L1-L40)
- [packages/radar/src/renderer.ts:100-170](file://packages/radar/src/renderer.ts#L100-L170)
- [packages/radar/src/assets.ts:40-80](file://packages/radar/src/assets.ts#L40-L80)

**章节来源**
- [packages/radar/src/types.ts:1-40](file://packages/radar/src/types.ts#L1-L40)
- [packages/radar/src/renderer.ts:100-170](file://packages/radar/src/renderer.ts#L100-L170)

## 性能考量

- `checkBinding` 是纯同步 O(n) 函数（n 为 `requiredFloors` 长度，通常为 1–2），开销可忽略。
- 真正的重活位于其之后的纹理请求与上传阶段：`requestImage` 使用 `pendingLoads`、`failedUrls`、`activeImages` 三级缓存，并通过 `resourceEpoch` 在 map identity 变化时统一中断旧任务。
- `floorsUploadedForState` 是一个关键的惰性标志：仅在纹理全部上传成功后置为 `true`，这使 `deriveStatus()` 在首次请求后立即返回 `'loading'` 而不是 `ready`，避免抖动。
- `emitDiagnostic` 的去重机制防止了高频 re-render 导致的诊断风暴，降低 DOM 与日志通道的压力。

[本节为通用性能指导，不直接分析具体代码行，故不列出章节来源]

## 故障排查清单

| 现象 | 可能原因 | 诊断码 | 定位要点 |
| --- | --- | --- | --- |
| 底图与坐标偏移不一致 | 地图校准变更，纹理仍是旧版本 | `map-calibration-mismatch` | 核对 `state.calibrationSha256` 与 `verified.calibrationSha256` 是否一致 |
| 只显示 default 层，lower 层空白 | host 未提供 `lowerUrl`，导致缺少 floor descriptor | `unsupported-map` | 检查 `requiredFloors` 与 `verified.floors` 的 floor 集合 |
| 整屏无输出并提示无法加载地图 | `provider` 为 `null`，或 `verified` 未注入 | `unsupported-map` | 确认 `setMapResources` 是否带入了 `verifiedAssets` |
| 切图后仍显示旧地图 | 未重新 `setMapResources` | `unsupported-map` 或 `map-calibration-mismatch` | 地图切换时必须重新传入 new `verify assets` |
| WebGL 上下文丢失后卡住 | 未处理 `webglcontextlost` 事件 | `webgl-context-lost` | 监听 `onStatusChange` 的 `recovering` 分支并等待恢复 |
| 纹理上传反复失败 | `failedUrls` 命中 | `asset-load-failed` | 检查 `UrlRadarAssetProvider.loadImage` 的返回与 `AbortSignal` |

重点注意事项：

1. **校准不匹配**：只要 `calibrationSha256` 变化，必须重新生成资源并调用 `setMapResources`，否则一直停留在 `map-calibration-mismatch`。
2. **floor 描述缺失**：双 floor 地图必须同时提供 `default` 与 `lower` 两个 descriptor；单 floor 图则由 `createUrlRadarAssetBinding` 自动收敛 `requiredFloors` 至 `['default']`。
3. **unknown-build**：快照构建与本地资源目录不一致会导致兼容性检查失败，应确保 snapshot 的 build 与 `@cs2-toolkit/assets` 的资源目录严格对齐。
4. **mapId 变化导致重新上传纹理**：`render` 内部以 `${mapId}:${calibrationSha256}` 作为 `mapIdentity`，变化即重置 epoch、清理图片状态与绘图缓存，这是保证切图安全性的关键。

[本节为通用排障指导，不直接分析具体代码行，故不列出章节来源]

## 结论

`checkBinding` 虽然只有不到 60 行逻辑，却是整个雷达渲染管线的关键闸门。它把四类互斥的失败场景收敛到两个诊断码：`unsupported-map`（资源/地图身份不完整）与 `map-calibration-mismatch`（坐标映射版本不一致），并通过 `emitDiagnostic` 的 `${code}:${mapId}:${url}` 去重键避免诊断风暴。

理解这套逻辑后，可以明确地解决两类常见问题：其一，地图切换或校准变更后遗漏 `setMapResources` 导致的持续误报；其二，双 floor 地图漏传 `lowerUrl` 导致的 floor descriptor 缺失。配合 `floorsUploadedForState` 与 `resourceEpoch`，渲染器能够在状态、纹理生命周期与诊断信号之间保持一致性，从而稳定地输出 `ready` 或准确的降级状态。

[本节为总结性内容，不直接分析具体文件，故不列出章节来源]