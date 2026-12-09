# React Wrapper

<cite>
**本文引用的文件**
- [packages/radar/src/react.tsx](file://packages/radar/src/react.tsx)
- [packages/radar/src/renderer.ts](file://packages/radar/src/renderer.ts)
- [packages/radar/src/realtime-presenter.ts](file://packages/radar/src/realtime-presenter.ts)
- [packages/radar/src/types.ts](file://packages/radar/src/types.ts)
- [packages/radar/package.json](file://packages/radar/package.json)
- [packages/radar/README.md](file://packages/radar/README.md)
- [packages/radar/test/react-wrapper.test.ts](file://packages/radar/test/react-wrapper.test.ts)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考虑](#性能考虑)
8. [故障诊断指南](#故障诊断指南)
9. [结论](#结论)
10. [附录：最小接入示例与最佳实践](#附录最小接入示例与最佳实践)

## 简介

`@cs2-toolkit/radar` 提供零 React 依赖的 WebGL 2 雷达渲染引擎、实时演示引擎和回放采样器，并可选暴露 React 包装层。React 相关实现集中在 `react.tsx` 中，负责把业务数据源桥接为稳定的 `RadarRenderSource`，并把渲染调度、主题资源同步、画布尺寸变化和资源清理收敛到 `<RadarView>`。

本文件聚焦以下目标：

- 解释 `RadarRenderSource.getState` 与 `subscribe` 协议如何包装 `RealtimePresenter`。
- 详细说明 `UseRealtimeRadarSourceOptions` 的选项语义。
- 说明 `revision` 重置与 `paused` 时间冻结的区别。
- 说明 `useRealtimeRadarSource` 的生命周期。
- 列举 `RadarViewProps` 全部属性职责。
- 说明 `createRadarRenderer` 创建、`onNeedsRender` 调度、属性同步与卸载清理。
- 解释静态模式避免连续帧调度的设计。
- 说明 React peer dependency 版本兼容性。

## 项目结构

```mermaid
graph TB
    Consumer["外部 React 组件"] --> Hook["useRealtimeRadarSource"]
    Hook --> Source["RadarRenderSource<br/>getState / subscribe"]
    Source --> Presenter["RealtimePresenter"]
    Presenter --> Frames["RadarViewFrame 业务输入"]

    Consumer --> RadarView["RadarView"]
    RadarView --> Renderer["createRadarRenderer"]
    Renderer --> Canvas["HTMLCanvasElement"]
    Renderer --> Resources["地图资源与主题"]
    RadarView --> StateSlot["RadarRenderState 输出槽"]
    RadarView --> Callbacks["状态、诊断、绘制完成回调"]
```

**图表来源**
- [packages/radar/src/react.tsx:1-371](file://packages/radar/src/react.tsx#L1-L371)
- [packages/radar/src/renderer.ts:1-200](file://packages/radar/src/renderer.ts#L1-L200)
- [packages/radar/src/realtime-presenter.ts:1-200](file://packages/radar/src/realtime-presenter.ts#L1-L200)
- [packages/radar/src/types.ts:1-200](file://packages/radar/src/types.ts#L1-L200)

React 入口通过 `react.js` 导出包路径暴露，而核心类型由根索引统一重新导出，使非 React 消费者也能使用 `RadarViewFrame`、`RadarViewSource`、`RadarRenderState` 等类型。

**章节来源**
- [packages/radar/src/react.tsx:1-371](file://packages/radar/src/react.tsx#L1-L371)
- [packages/radar/src/index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)
- [packages/radar/package.json:1-81](file://packages/radar/package.json#L1-L81)

## 核心组件

### RadarRenderSource 协议

`RadarRenderSource` 是连接业务源与 `RadarView` 的稳定适配器：

- `getState(now, options?)` 返回当前可渲染状态或 `null`。当没有可用 snapshot 或 diagnostic 时返回 `null`，让渲染层调用 `clear()`。
- `subscribe(listener)` 可选择性返回取消订阅函数。若未实现，表示不使用持续流事件。

```mermaid
classDiagram
    class RadarRenderSource {
        +getState(now, options) RadarRenderState | null
        +subscribe(listener) Function
    }

    class RealtimePresenter {
        +accept(frame, now, reconnect) void
        +reset(mapInfoOrNull) void
        +tick(effectiveNow, autoZoom, reducedMotion) void
        +getRenderState(time, reducedMotion) RadarRenderState
        +snapshot any
        +diagnostic any
    }

    RadarRenderSource --> RealtimePresenter : "在 getState 中驱动"
```

`react.tsx` 通过闭包引用 `presenterRef.current`，在首次调用时构造渲染源对象，因此同一个 hook 实例只会产生一次渲染源实现。

**章节来源**
- [packages/radar/src/react.tsx:19-24](file://packages/radar/src/react.tsx#L19-L24)
- [packages/radar/src/react.tsx:46-118](file://packages/radar/src/react.tsx#L46-L118)

### useRealtimeRadarSource

该 hook 承担四件事：

1. 维护一个只初始化一次的 `RealtimePresenter`。
2. 维护 listener 集合与渲染源实例。
3. 通过 effect 订阅 `source.getSnapshot` 更新历史。
4. 处理 `revision` 与 `paused` 的行为变更，并在卸载时清理所有监听器和 presenter。

**章节来源**
- [packages/radar/src/react.tsx:46-198](file://packages/radar/src/react.tsx#L46-L198)
- [packages/radar/test/react-wrapper.test.ts:177-292](file://packages/radar/test/react-wrapper.test.ts#L177-L292)

### RadarView

`RadarView` 是轻量的 canvas 包裹组件。它不直接持有数据源；当 `state` 为 `null` 且提供了 `source` 时，会在每帧从 `source.getState` 获取渲染状态。渲染失败时调用 `renderer.clear()`。

```mermaid
flowchart TD
    Mount["挂载"] --> Create["创建 createRadarRenderer"]
    Create --> Observe["观察 ResizeObserver 与 visibilitychange"]
    Observe --> Schedule["启动 requestAnimationFrame"]
    Schedule --> GetState{"source 是否为空"}
    GetState -->|有 source| FromSource["source.getState(effectiveNow, reducedMotion)"]
    GetState -->|无 source| FromSlot["直接使用 props.state"]
    FromSource --> Ready{"渲染状态是否存在"}
    FromSlot --> Ready
    Ready -->|存在| Render["renderer.render(state)"]
    Ready -->|为空| Clear["renderer.clear()"]
    Render --> Next{"继续调度下一帧?"}
    Next -->|满足条件| Schedule
    Clear --> Schedule
    Unmount["卸载"] --> Dispose["renderer.dispose()"]
```

**图表来源**
- [packages/radar/src/react.tsx:201-371](file://packages/radar/src/react.tsx#L201-L371)

**章节来源**
- [packages/radar/src/react.tsx:201-371](file://packages/radar/src/react.tsx#L201-L371)
- [packages/radar/test/react-wrapper.test.ts:1-176](file://packages/radar/test/react-wrapper.test.ts#L1-L176)

## 架构总览

```mermaid
sequenceDiagram
    participant Host as "宿主组件"
    participant Hook as "useRealtimeRadarSource"
    participant Presenter as "RealtimePresenter"
    participant Source as "RadarViewSource 或业务源"
    participant View as "RadarView"
    participant Renderer as "WebGL2 渲染器"

    Host->>Hook: "传入 source/frame/revised/paused"
    Hook->>Presenter: "仅初始时 new RealtimePresenter"
    Host->>View: "source={...}"
    View->>Renderer: "createRadarRenderer"
    View->>Source: "subscribe"
    Source-->>Hook: "emit 新快照"
    Hook->>Presenter: "accept(snapshot, now, reconnect)"
    View->>View: "requestAnimationFrame(draw)"
    View->>Source: "getState(effectiveNow, reducedMotion)"
    Source->>Presenter: "tick(effectiveNow, autoZoom, reducedMotion)"
    Presenter-->>Source: "getRenderState(effectiveNow, reducedMotion)"
    View->>Renderer: "render(state)"
```

**图表来源**
- [packages/radar/src/react.tsx:46-198](file://packages/radar/src/react.tsx#L46-L198)
- [packages/radar/src/react.tsx:201-371](file://packages/radar/src/react.tsx#L201-L371)
- [packages/radar/src/realtime-presenter.ts:1-200](file://packages/radar/src/realtime-presenter.ts#L1-L200)

## 详细组件分析

### useRealtimeRadarSourceOptions 全部语义

| 选项 | 语义 | 默认行为 |
|---|---|---|
| `source` | 外部 `RadarViewSource`，需要 `getSnapshot` 与可选 `subscribe`。Effect 会订阅其变更事件并调用 `presenter.accept`。 | 未提供时不订阅。 |
| `frame` | 直输的单帧输入。Effect 会根据 `source` 是否存在决定立即 ingest 或不进行 source 订阅分支。 | 未定义时表示不使用直输帧。 |
| `autoZoom` | 传给 `presenter.tick`，用于开启展示自动缩放。 | 默认为 `false`。 |
| `paused` | 冻结 `frozenAtRef.current` 展示时间，但不阻止 `source.subscribe` 继续 ingest。 | 默认为 `false`。 |
| `revision` | 变更时清空冻结时间、调用 `presenter.reset(null)`，再根据 `frame` 或 `source.getSnapshot()` 重新 ingest。 | 不变则不执行重置。 |
| `eventAuthority` | 透传给 `RealtimePresenter`，控制 shot/damage/grenade-detonate 的事件权威。 | 不传则保持 presenter 默认。 |
| `resolveMap` | 透传给 `RealtimePresenter`，解析地图校准信息。 | 不传则由 presenter 按内部策略处理。 |
| `now` | 自定义时间函数，回退为浏览器 `performance.now` 或 `Date.now`。 | 默认使用内置 `defaultNow`。 |

**修订号重置流程：**

```mermaid
flowchart TD
    Enter["revision 变更"] --> ClearFrozen["清空 frozenAtRef"]
    ClearFrozen --> Reset["presenter.reset(null)"]
    Reset --> HasFrame{"是否显式传入 frame"}
    HasFrame -->|是| IngestFrame["accept(frame, now, true)"]
    HasFrame -->|否| GetSnapshot["source.getSnapshot() ?? null"]
    GetSnapshot --> SnapshotExists{"快照非空"}
    SnapshotExists -->|是| IngestSnapshot["accept(snapshot, now, true)"]
    SnapshotExists -->|否| NoIngest["保持 presenter 无有效历史"]
    IngestFrame --> Notify["notify 通知 listener"]
    IngestSnapshot --> Notify
    NoIngest --> Notify
    Notify --> Exit(["返回 RadarRenderSource"])
```

**图表来源**
- [packages/radar/src/react.tsx:46-155](file://packages/radar/src/react.tsx#L46-L155)

**暂停语义细节：**

- `getState` 内计算 `paused`。
- 处于暂停态时，将 `frozenAtRef.current` 赋值为进入暂停时的 `now`。
- 恢复后清空 `frozenAtRef.current`，使其重新使用真实 `now`。
- `paused` 改变时还会清除冻结值并触发 `notify`，使下一个渲染帧重新读取最新 presenter 快照。

这保证了视图时间被冻结，但业务层仍可通过 `source.subscribe` 推进 presenter 的历史。

**章节来源**
- [packages/radar/src/react.tsx:25-45](file://packages/radar/src/react.tsx#L25-L45)
- [packages/radar/src/react.tsx:89-155](file://packages/radar/src/react.tsx#L89-L155)
- [packages/radar/src/react.tsx:157-198](file://packages/radar/src/react.tsx#L157-L198)
- [packages/radar/test/react-wrapper.test.ts:201-292](file://packages/radar/test/react-wrapper.test.ts#L201-L292)

### RadarViewProps 完整属性

| 属性 | 类型 | 作用 |
|---|---|---|
| `state` | `RadarRenderState \| null` | 显式渲染状态。`null` 时由 `source.getState` 补充。 |
| `source` | `RadarRenderSource \| null` | 提供 `getState` 的数据源。effect 中会订阅其 `subscribe`。 |
| `assetProvider` | `RadarAssetProvider \| null` | 资产提供者，随 prop 同步至 renderer。 |
| `verifiedAssets` | `RadarVerifiedMapAssets \| null` | 已校验地图资产，随 prop 同步至 renderer。 |
| `theme` | `RadarTheme \| RadarThemeInput \| null` | 主题。`null` 时回退为 `cleanTheme`。 |
| `paused` | `boolean` | 暂停渲染前进时间，不影响业务 data ingestion。 |
| `reducedMotion` | `boolean` | 减少运动插值的偏好。 |
| `staticFrame` | `boolean` | 静态帧模式。即使 `activeMotion` 成立也不会连续调度 rAF。 |
| `className` | `string` | 传递给 canvas 的元素类名。 |
| `ariaLabel` | `string` | 无障碍标签，默认为 `Radar`。 |
| `onStatusChange` | `(status) => void` | 代理 renderer 的 `loading/ready/recovering/unavailable`。 |
| `onDiagnostic` | `(diagnostic) => void` | 代理 WebGL、地图不一致、资源加载等诊断事件。 |
| `onFrameRendered` | `(info) => void` | 代理每帧渲染完成信息。 |

**章节来源**
- [packages/radar/src/react.tsx:198-230](file://packages/radar/src/react.tsx#L198-L230)
- [packages/radar/src/types.ts:212-275](file://packages/radar/src/types.ts#L212-L275)

### RadarView 的渲染生命周期

#### 渲染器创建与 onNeedsRender

`RadarView` 在唯一初始化 effect 中调用 `createRadarRenderer`。渲染选项包括：

- `assetProvider`
- `verifiedAssets`
- `theme`
- `onStatusChange`
- `onDiagnostic`
- `onFrameRendered`
- `onNeedsRender`

`onNeedsRender` 被绑定到 `scheduleFrame`。渲染完成后，如果渲染器状态为 `ready`、未启用静态帧、未暂停、未启用降级动效、窗口可见且状态要求动效，则再次调度 rAF。

#### 资源与主题同步

| 依赖变化 | 副作用 |
|---|---|
| `source` | 先清除旧订阅，再 `subscribe(scheduleFrame)`，最后主动调度一次。 |
| `assetProvider` 或 `verifiedAssets` | 调用 `setMapResources`，并重新调度渲染。 |
| `theme` | 调用 `setTheme`，回退到 `cleanTheme`，并重新调度渲染。 |
| `state`、`paused`、`reducedMotion`、`staticFrame` | 直接重新调度 draw。 |

#### 卸载清理

卸载 effect 会：

- 设置 `disposed`。
- 取消待执行的 `rafId`。
- 断开 `ResizeObserver`。
- 移除 `resize` 与 `visibilitychange` 监听器。
- 调用 `renderer.dispose()`。

测试覆盖了撤销 `requestAnimationFrame` 后不会重复入队，也验证了卸载时只释放一次渲染器。

```mermaid
stateDiagram-v2
    [*] --> Idle
    Idle --> Rendering : "mounted + scheduleFrame"
    Rendering --> Clearing : "source 或 state 返回 null"
    Clearing --> Scheduling : "renderer.clear()"
    Rendering --> Scheduling : "nextFrame"
    Scheduling --> Rendering : "draw"
    Scheduling --> Canceled : "unmount or paused/static/reduced-motion/unvisible"
    Rendering --> Canceled : "unmount"
    Canceled --> Disposed : "dispose"
    Disposed --> [*]
```

**图表来源**
- [packages/radar/src/react.tsx:232-371](file://packages/radar/src/react.tsx#L232-L371)
- [packages/radar/test/react-wrapper.test.ts:1-176](file://packages/radar/test/react-wrapper.test.ts#L1-L176)

**章节来源**
- [packages/radar/src/react.tsx:232-371](file://packages/radar/src/react.tsx#L232-L371)

### createRadarRenderer 的职责边界

`createRadarRenderer` 不负责数据流管理，而是把“脏标记 → onNeedsRender”的反馈交给宿主。具体责任包括：

- 初始化 WebGL 2 上下文。
- 解析主题、保留设备像素比上限。
- 维持 status、诊断去重键、图像载入、上传失败与地板上传状态。
- 在 map identity 变更时清理图片缓存。
- 对无效地图、未绑定资源或资源与地图校准不一致发出诊断。
- 暴露 `render`、`clear`、`setTheme`、`setMapResources`、`resize`、`getStatus`、`dispose`。

由于 `onStatusChange`、`onDiagnostic`、`onFrameRendered`、`onNeedsRender` 均从组件 props 转发，React 的 ref 轮询方式可以保证异步回调总能拿到最新监听函数。

**章节来源**
- [packages/radar/src/renderer.ts:1-200](file://packages/radar/src/renderer.ts#L1-L200)

## 依赖关系分析

```mermaid
graph LR
    ReactWrapper["react.tsx"] --> Types["types.ts"]
    ReactWrapper --> Presenter["realtime-presenter.ts"]
    ReactWrapper --> Renderer["renderer.ts"]
    ReactWrapper --> Theme["theme.ts"]
    ReactWrapper --> Assets["assets.ts"]

    Renderer --> WebGL["webgl-renderer.ts"]
    Renderer --> Geometry["geometry.ts"]
    Renderer --> Types
    Renderer --> Theme

    Presenter --> Types
    Presenter --> Geometry

    Index["index.ts"] --> Types
    Index --> Presenter
    Index --> Theme
    Index --> Renderer
    Index --> Assets
```

**图表来源**
- [packages/radar/src/react.tsx:1-24](file://packages/radar/src/react.tsx#L1-L24)
- [packages/radar/src/renderer.ts:1-30](file://packages/radar/src/renderer.ts#L1-L30)
- [packages/radar/src/realtime-presenter.ts:1-22](file://packages/radar/src/realtime-presenter.ts#L1-L22)
- [packages/radar/src/index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)

对外发布形式为 ES module：

| 条目 | 类型 |
|---|---|
| `.` | 核心 API 与类型。 |
| `./geometry` | 几何、投影与布局辅助。 |
| `./react` | `RadarView` 与 `useRealtimeRadarSource`。 |

Node 运行环境要求为 `>=22.0.0`，React 作为可选 peer dependency，版本要求为 `>=18.0.0`。开发者依赖使用 React 19，但消费者只需满足 React 18 及以上即可。

**章节来源**
- [packages/radar/package.json:1-81](file://packages/radar/package.json#L1-L81)
- [packages/radar/README.md:1-30](file://packages/radar/README.md#L1-L30)

## 性能考虑

- **静态帧模式适合回放截图**。`RadarView` 在渲染循环中加入 `!staticFrame` 条件，即使 `RadarRenderState.activeMotion` 为真，也不会循环调度 rAF。
- **不可见页面自动降频**。组件会监听 `visibilitychange`，失去焦点后取消 rAF；恢复后重新调度。
- **禁用动效可减少连续渲染**。`reducedMotion` 会通过 `source.getState` 的第二个参数传递，并且会被渲染调度分支排除。
- **渲染器状态为不可用时避免空闲自旋**。测试断言当 `getStatus() !== 'ready'` 时，即使源报告动效也不应继续排队 rAF。
- **订阅粒度保持在事件驱动层级**。`useRealtimeRadarSource` 订阅的是高层 `RadarViewSource`，不是逐行位图，避免对底层渲染器产生高频同步压力。

[本节为通用指导，不直接分析具体代码文件，因此不提供章节来源。]

## 故障诊断指南

常见故障及处理建议如下：

| 症状 | 可能原因 | 处理方式 |
|---|---|---|
| 雷达始终处于 `loading` | WebGL 上下文未创建、画布尺寸为零或底层 WebGL 2 不可用。 | 确保 canvas 引用已在 effect 前挂载，并通过 `onStatusChange` 跟踪状态。 |
| `webgl-unavailable` / `webgl-init-failed` | WebGL 2 不支持或 context 丢失。 | 降级为静态提示，或等待恢复。 |
| `unsupported-map` | 缺少地图 ID、地图校准、图层或资源映射。 | 检查 `mapId`、`calibrationSha256`、图层描述与资源提供程序。 |
| `map-calibration-mismatch` | 提供的 `verifiedAssets` 与实际渲染状态中的地图校准不一致。 | 在切换地图时重新从 asset provider 生成已校验资产。 |
| `asset-load-failed` | 图片或资源加载失败。 | 记录 `onDiagnostic.detail` 与 `url`，重试或切换 fallback。 |
| 暂停后画面停住但数据陈旧 | 预期行为，并非 bug。 | 通过 `paused=false` 继续推进 `effectiveNow`。业务陈旧性应由 host 的 `source` 与 `revision` 控制。 |
| 频繁 re-render 资源 | `assetProvider` 或 `verifiedAssets` 引用不稳定。 | 使用 `useMemo` / `useState` 稳定化对象。 |

调试钩子优先级建议：

1. 优先观察 `onStatusChange`，判断 WebGL 与资源阶段。
2. 其次读取 `onDiagnostic`，按 code 分类处理网络、地图与上下文问题。
3. 最后才用 `onFrameRendered` 做性能统计，例如 `sequence`、`sampleSequence`、`mapId`。

**章节来源**
- [packages/radar/src/renderer.ts:1-200](file://packages/radar/src/renderer.ts#L1-L200)
- [packages/radar/src/types.ts:236-275](file://packages/radar/src/types.ts#L236-L275)
- [packages/radar/test/react-wrapper.test.ts:1-176](file://packages/radar/test/react-wrapper.test.ts#L1-L176)

## 结论

`react.tsx` 的设计目标是让 React 消费方以最小样板接入 CS2 雷达：

- `useRealtimeRadarSource` 负责数据桥接、presenter 生命周期、订阅管理与 `revision` 重置。
- `RadarRenderSource` 把 presenter 的线性插值与展示时间统一封装成同步 `getState`。
- `RadarView` 负责 WebGL 渲染器的创建、资源与主题同步、rAF 调度与卸载清理。
- `paused` 只做展示时间冻结，不阻止数据 ingeset。
- `staticFrame` 保证静态模式下不持续调度 rAF。
- React peer dependency 声明明确支持 React 18 以上。

这种分层使业务可以独立选择 GSI 实时源、回放源、seek 源或直输帧，同时把渲染器稳定性留给 radar 包维护。

[本节为总结性内容，不直接分析具体代码文件，因此不提供章节来源。]

## 附录：最小接入示例与最佳实践

### 接入 GSI 实时源的 React 组件结构

下面给出最小接入所需的组件职责，而不展开完整代码实现：

1. 使用 `loadAssetProvider` 创建 `RadarAssetProvider`，并放入状态。
2. 用 `checkMapAssetCompatibility` 校验当前地图对应的 `verifiedAssets`。
3. 用 `useRealtimeRadarSource({ source, paused })` 生成 `radarSource`。
4. 用 `<RadarView source={radarSource}, assetProvider, verifiedAssets, theme, paused, onStatusChange />` 显示雷达。
5. GSI 端在收到新帧时更新 `RadarViewSource.getSnapshot()`，供 `useRealtimeRadarSource` 的订阅分支推送给 presenter。

此结构与 README 中的 Quick Start 一致。

**章节来源**
- [packages/radar/README.md:31-82](file://packages/radar/README.md#L31-L82)

### 接入回放源的最小方式

使用回放时通常不需要 GSI：

- 由业务代码把回放样本转换成 `RadarViewFrame`。
- 将该帧作为 `frame` 传入 `useRealtimeRadarSource`，或使用自定义 `RadarRenderSource`。
- 回放 seek 场景可借助 `revision` 变化触发 `presenter.reset(null)`，然后 ingest 新时间点的帧。

这样可以在同一 `RadarView` 上复用同一个 WebGL 渲染器，而不重建上下文。

**章节来源**
- [packages/radar/src/react.tsx:46-198](file://packages/radar/src/react.tsx#L46-L198)
- [packages/radar/README.md:83-146](file://packages/radar/README.md#L83-L146)

### 推荐的最佳实践

| 实践 | 理由 |
|---|---|
| 把 `source`、`assetProvider`、`verifiedAssets`、`theme` 放在 `useMemo` 或 stable state 中 | 避免每次渲染重建 renderer、map resources 和主题。 |
| 地图切换时使用 `revision` 变化重置 presenter | 历史轨迹、插值缓冲区与边界信息会被正确清空。 |
| 使用 `paused=true` 只冻结显示时间 | 业务数据仍会随 `source.subscribe` 推进。 |
| 使用 `staticFrame=true` 生成截图 | 即使状态包含动效也不会形成连续帧队列。 |
| 使用 `reducedMotion=true` 降低低端设备负载 | 渲染分支不再因 `activeMotion` 无条件连续 rAF。 |
| 用 `onStatusChange` 做可用性兜底 | 无法显示 WebGL 雷达时及时降级。 |
| 用 `onDiagnostic.mapId/url/detail` 记录上下文 | 有助于区分网络、地图与 WebGL 上下文问题。 |
| 不自行反复 `new RealtimePresenter` | 由 hook 保证单实例；重复实例会泄漏内部 history 和监听器。 |

**章节来源**
- [packages/radar/src/react.tsx:46-198](file://packages/radar/src/react.tsx#L46-L198)
- [packages/radar/src/react.tsx:201-371](file://packages/radar/src/react.tsx#L201-L371)
- [packages/radar/test/react-wrapper.test.ts:177-292](file://packages/radar/test/react-wrapper.test.ts#L177-L292)