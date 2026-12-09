# 版本化游戏数据包 (@cs2-toolkit/game-data)

<cite>
**本文引用的文件**
- [packages/game-data/package.json](file://packages/game-data/package.json)
- [packages/game-data/src/index.ts](file://packages/game-data/src/index.ts)
- [packages/game-data/src/types.ts](file://packages/game-data/src/types.ts)
- [packages/game-data/src/resolve.ts](file://packages/game-data/src/resolve.ts)
- [packages/game-data/src/maps.ts](file://packages/game-data/src/maps.ts)
- [packages/game-data/src/items.ts](file://packages/game-data/src/items.ts)
- [packages/game-data/src/competitive.ts](file://packages/game-data/src/competitive.ts)
- [packages/game-data/src/generated-data.ts](file://packages/game-data/src/generated-data.ts)
- [data/index.json](file://data/index.json)
- [data/snapshots/2026-11-23-build-26879581/manifest.json](file://data/snapshots/2026-11-23-build-26879581/manifest.json)
- [schemas/index.schema.json](file://schemas/index.schema.json)
- [scripts/generate-game-data.mjs](file://scripts/generate-game-data.mjs)
- [packages/game-data/test/game-data.test.ts](file://packages/game-data/test/game-data.test.ts)
- [packages/game-data/test/isolation.test.ts](file://packages/game-data/test/isolation.test.ts)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心导出与职责边界](#核心导出与职责边界)
4. [快照模型与索引](#快照模型与索引)
5. [快照解析流程与四态返回](#快照解析流程与四态返回)
6. [快照注册表抽象与冻结语义](#快照注册表抽象与冻结语义)
7. [地图校准与坐标转换](#地图校准与坐标转换)
8. [武器与道具别名解析](#武器与道具别名解析)
9. [竞技经济与失败奖励规则](#竞技经济与失败奖励规则)
10. [非 JavaScript 环境访问方式](#非-javascript-环境访问方式)
11. [依赖关系分析](#依赖关系分析)
12. [性能与可重用性特征](#性能与可重用性特征)
13. [测试策略](#测试策略)
14. [故障排查](#故障排查)
15. [结论](#结论)

### 简介

`@cs2-toolkit/game-data` 是一个零运行时依赖的 Counter-Strike 2 版本化游戏数据工具包。它的核心职责不是“运行 CS2”，而是把从 Steam Build、VPK、游戏内配置、补丁公告和 GSI/Demo alias 中提取出的元数据，收敛为稳定类型、可校验 JSON 快照，以及一组纯函数 API：

- 按 revision、gameBuild、patchVersion 定位精确快照或回退快照。
- 将 2D 世界坐标归一化为 `0..1` 渲染坐标。
- 解析武器与道具的 GSI、Demo、short、itemDefinitionId 等别名。
- 查询竞技模式经济常数与连续失败奖励表。
- 区分本地活跃军备竞赛池与 Premier 当前赛季池。

运行时唯一可见的内部依赖是包自身暴露的类型文件；默认导出的 `resolveSnapshot()` 并不读取磁盘，它通过自动生成模块加载内置快照，并通过 `deepFreeze` 保证全局数据结构不可变。

**本节不直接分析具体源码片段，因此不提供章节来源。**

### 项目结构

该包位于 monorepo 的 `packages/game-data`，采用“一个功能源文件 + 一个公共入口 + 类型 + 测试”的组织方式：

| 路径 | 职责 |
|---|---|
| `src/index.ts` | 包导出中心，只重新导出类型与公开函数 |
| `src/types.ts` | 所有 JSON 结构与行为契约 |
| `src/generated-data.ts` | 由脚本生成的索引与快照常量，包含 `contentSha256` |
| `src/resolve.ts` | 快照发现、冲突检查、realtime 回退及两个错误类 |
| `src/maps.ts` | 地图 ID/name/alias、显示名、层级分类、世界坐标归一化、雷达资源兼容性 |
| `src/items.ts` | 物品别名解析、分类、购买列表查询、中英展示名 |
| `src/competitive.ts` | 竞技快照提取与 loss bonus 查表 |
| `test/game-data.test.ts` | golden fixture、冻结语义、回退与空值契约 |
| `test/isolation.test.ts` | 多快照隔离、生成管线 end-to-end 验证 |
| `package.json` | 仅声明 TypeScript 构建产物与 vitest 测试，无运行时依赖 |
| `data/index.json` | 离线发布形态中的索引，供外部消费或再生成使用 |
| `schemas/` | 发布物 JSON Schema，防止快照结构漂移 |

```mermaid
graph TB
    A["包导出<br/>src/index.ts"] --> B["快照解析<br/>src/resolve.ts"]
    A --> C["地图接口<br/>src/maps.ts"]
    A --> D["武器与道具接口<br/>src/items.ts"]
    A --> E["经济规则<br/>src/competitive.ts"]
    B --> F["生成数据<br/>src/generated-data.ts"]
    B --> G["类型定义<br/>src/types.ts"]
    C --> G
    D --> G
    E --> G
    F --> G
```

**图示来源**
- [packages/game-data/src/index.ts:1-51](file://packages/game-data/src/index.ts#L1-L51)
- [packages/game-data/src/resolve.ts:1-191](file://packages/game-data/src/resolve.ts#L1-L191)
- [packages/game-data/src/maps.ts:1-174](file://packages/game-data/src/maps.ts#L1-L174)
- [packages/game-data/src/items.ts:1-313](file://packages/game-data/src/items.ts#L1-L313)
- [packages/game-data/src/competitive.ts:1-20](file://packages/game-data/src/competitive.ts#L1-L20)
- [packages/game-data/src/generated-data.ts:1-20](file://packages/game-data/src/generated-data.ts#L1-L20)

**章节来源**
- [packages/game-data/package.json:1-57](file://packages/game-data/package.json#L1-L57)
- [packages/game-data/src/index.ts:1-51](file://packages/game-data/src/index.ts#L1-L51)

### 核心导出与职责边界

包的入口只暴露“对外稳定契约”：

| 导出 | 说明 |
|---|---|
| `SnapshotConflictError` / `SnapshotNotFoundError` | 快照选择冲突或不存在时抛出的运行时异常 |
| `getLatestSnapshot()` | 返回默认注册表中的最新快照 |
| `getSnapshotIndex()` | 返回冻结的 `GameDataIndex` |
| `resolveSnapshot(context)` | 面向调用方的统一快照解析入口 |
| `ResolveSnapshotContext` / `ResolveSnapshotResult` | 输入上下文与四态返回契约 |
| `resolveMapId()` / `getMap()` / `getMapDisplayName()` / `getMapPools()` | 地图名称到定义、层级与池信息的单向查询 |
| `worldToNormalized()` / `normalizedToReferencePixel()` | 世界坐标 ↔ 归一化坐标 ↔ 参考像素坐标 |
| `classifyMapLayer()` | 将 Z 值分类为 `default` / `lower` / `single` / `unknown` |
| `isMapRadarCompatible()` | 用 `compatibilitySha256` 判定两张地图的雷达资源是否同源 |
| `resolveItemId()` / `getItem()` / `getItemDisplayName()` | 多源物品 ID 解析与展示名查找 |
| `getCompetitiveRules()` / `getLossBonus()` | 竞技元数据与损失奖励查表 |

导出层本身非常薄：没有副作用、没有网络请求、没有文件系统访问、没有第三方库。这使包可以嵌入 Node、浏览器、GSI receiver、demo 回放、静态文档或其他 CLI 中。

```mermaid
flowchart TD
    Start(["调用方导入 @cs2-toolkit/game-data"]) --> Resolve["resolveSnapshot(context)"]
    Start --> MapFn["getMap() / classifyMapLayer() / worldToNormalized()"]
    Start --> ItemFn["getItem() / resolveItemId()"]
    Start --> CompFn["getLossBonus() / getCompetitiveRules()"]
    Resolve --> Exact{"状态为 exact<br/>还是 realtime-fallback"}
    Resolve --> Missing{"无法确定目标快照"}
    Exact --> UseSnapshot["获得 GameDataSnapshot"]
    Missing --> ReturnNull["snapshot 为空，调用方决定降级"]
```

**图示来源**
- [packages/game-data/src/index.ts:1-51](file://packages/game-data/src/index.ts#L1-L51)
- [packages/game-data/src/resolve.ts:77-191](file://packages/game-data/src/resolve.ts#L77-L191)
- [packages/game-data/src/maps.ts:63-174](file://packages/game-data/src/maps.ts#L63-L174)
- [packages/game-data/src/items.ts:201-313](file://packages/game-data/src/items.ts#L201-L313)
- [packages/game-data/src/competitive.ts:1-20](file://packages/game-data/src/competitive.ts#L1-L20)

**章节来源**
- [packages/game-data/src/index.ts:1-51](file://packages/game-data/src/index.ts#L1-L51)
- [packages/game-data/package.json:30-57](file://packages/game-data/package.json#L30-L57)

### 快照模型与索引

#### SnapshotManifest

`SnapshotManifest` 描述单个快照的一次“产出”：

| 字段 | 含义 |
|---|---|
| `schemaVersion` | 当前固定为 `1` |
| `revision` | 快照唯一修订 ID，例如 `2026-11-23-build-26879581` |
| `gameBuilds` | 映射到该快照的 Steam 服务端构建号数组 |
| `patchVersions` | 该快照对应的 patch version 集合 |
| `clientVersions` | 对应客户端版本集合 |
| `effectiveFrom` | 生效时间起点，可能为 `null` |
| `provenance.extractedOn` | 数据抽取日期 |
| `provenance.platform` | 平台，例如 `Windows` |
| `provenance.appid` | 应用 ID，CS2 为 `730` |
| `provenance.gameTracking.*` | 上游 Git 仓库、commit 与 URL |
| `provenance.sources` | 每项数据来源的 `tier`、描述、可选 VPK 路径、文件路径或哈希 |
| `contentSha256` | maps、items、competitive 内容的 SHA-256 |

`provenance.sources.tier` 有三种取值：

- `valve-extracted`：来自 Valve VPK、CFG、convars 等原始资源；
- `verified-mechanic`：通过机制验证或补丁公告确证的行为；
- `community-maintained`：社区维护的别名与展示名。

这种分层让下游知道“为什么某项数据可信”，而不仅仅是“是什么”。

**章节来源**
- [packages/game-data/src/types.ts:15-52](file://packages/game-data/src/types.ts#L15-L52)
- [data/snapshots/2026-11-23-build-26879581/manifest.json:1-92](file://data/snapshots/2026-11-23-build-26879581/manifest.json#L1-L92)

#### GameDataIndex

`GameDataIndex` 是发现机制的核心：

- `latestRevision`：当前最新修订；
- `revisions[]`：每个 revision 的摘要，包括 `revision`、`gameBuilds`、`patchVersions`、`clientVersions`、`effectiveFrom`、`contentSha256`；
- `buildMap`：将 gameBuild 映射到 revision。

JSON Schema `schemas/index.schema.json` 强制：

- `schemaVersion` 必须为整数 `1`；
- `revisions` 至少一条；
- `gameBuilds`、`clientVersions` 是数字字符串数组；
- `contentSha256` 必须是 64 位小写十六进制；
- `additionalProperties` 为 `false`，禁止扩展未知字段。

这意味着 `data/index.json` 不仅是人类可读的发现入口，也是发布流程和外部消费者的强约束契约。

**章节来源**
- [packages/game-data/src/types.ts:21-30](file://packages/game-data/src/types.ts#L21-L30)
- [data/index.json:1-17](file://data/index.json#L1-L17)
- [schemas/index.schema.json:1-80](file://schemas/index.schema.json#L1-L80)

#### data/index.json 的发现机制

在仓库发布的归档形态中，`data/index.json` 是唯一的入口指针。它可以被：

1. `generate-game-data.mjs` 读取，聚合多个 snapshot 目录并生成新的 index；
2. 发布包内的 `dist/generated-data.ts` 反向注入为 JS 常量；
3. 外部服务拉取 `https://raw.githubusercontent.com/<org>/<repo>/.../data/index.json`，再根据 `latestRevision` 或 `buildMap[gameBuild]` 下载对应快照 JSON。

当 `gameBuild` 在 `buildMap` 中不存在时，解析不会崩溃，而是进入 `known-build-missing`，并由调用者决定是否回退到 latest。这是“显式缺失优于隐式随机”的设计。

**章节来源**
- [data/index.json:1-17](file://data/index.json#L1-L17)
- [scripts/generate-game-data.mjs:1-80](file://scripts/generate-game-data.mjs#L1-L80)

### 快照解析流程与四态返回

`resolveSnapshot()` 的实际实现是 `resolveSnapshotWithRegistry()`。它对 `context` 的执行顺序非常重要：

1. 若传入了 `revision`，但 `registry.snapshots` 中不存在该键，抛出 `SnapshotNotFoundError`；
2. 若同时传入 `revision` 与 `gameBuild`，则通过 `index.buildMap` 计算 `gameBuild` 应归属的 revision；若不等于传入 `revision`，抛出 `SnapshotConflictError`；
3. 优先按 `revision` 精确返回；
4. 其次按 `gameBuild` → `buildMap` → revision 查找；
5. `gameBuild` 未知时的回退分支仅在 `mode === 'realtime' && allowRealtimeFallback` 时成立；
6. 无任何版本信息时也只在上述条件满足时返回 `realtime-fallback`；
7. 最终返回 `unknown`，其中 `reason` 能区分“仅提供 patchVersion”和“完全没有版本信息”。

```mermaid
sequenceDiagram
    participant Caller as "调用方"
    participant API as "resolveSnapshot()"
    participant Core as "resolveSnapshotWithRegistry()"
    participant Registry as "DEFAULT_REGISTRY"
    participant Result as "ResolveSnapshotResult"

    Caller->>API: "传入 mode、revision、gameBuild、patchVersion"
    API->>Core: "转发至带注册表的实现"
    Core->>Registry: "读取 latestRevision 与 snapshots"
    alt "revision 不在快照集合"
        Core-->>Caller: "抛出 SnapshotNotFoundError"
    else "revision 与 gameBuild 冲突"
        Core-->>Caller: "抛出 SnapshotConflictError"
    else "按 revision 精确匹配"
        Core-->>Result: "status = exact"
    else "按 gameBuild 映射"
        alt "buildMap 命中且快照存在"
            Core-->>Result: "status = exact"
        else "未命中"
            opt "realtime + allowRealtimeFallback"
                Core-->>Result: "status = realtime-fallback"
            else
                Core-->>Result: "status = known-build-missing"
            end
        end
    else "无可用版本"
        opt "realtime + allowRealtimeFallback"
            Core-->>Result: "status = realtime-fallback"
        else
            Core-->>Result: "status = unknown"
        end
    end
```

**图示来源**
- [packages/game-data/src/resolve.ts:77-191](file://packages/game-data/src/resolve.ts#L77-L191)

#### 四态返回值

| status | 典型场景 | snapshot | 推荐处理 |
|---|---|---|---|
| `exact` | revision 或 gameBuild 明确匹配 | 非空 | 直接使用；注意携带 `requestedBuild`、`requestedPatchVersion` 便于日志追踪 |
| `known-build-missing` | gameBuild 已知但没有该 build 的 snapshot | null | 视为“已知需要修正的版本” |
| `realtime-fallback` | realtime 模式下允许回退，但找不到指定版本 | 最新 snapshot | 提示上层“回退至最新版本”，仍可继续渲染或统计 |
| `unknown` | 只有 patchVersion，或完全缺少版本信息 | null | 通常应阻止关键逻辑运行 |

`ResolveSnapshotContext` 中的 `patchVersion` 不会参与 match 计算，而是以“透传元数据”的形式进入结果。这样 `patchVersion` 可以承载平衡性补丁标识，同时不影响底层由 revision 与 gameBuild 决定的确定性解析。

**章节来源**
- [packages/game-data/src/resolve.ts:12-76](file://packages/game-data/src/resolve.ts#L12-L76)
- [packages/game-data/src/resolve.ts:77-191](file://packages/game-data/src/resolve.ts#L77-L191)

#### patch 级修正与版本回退策略

当前 snapshot 的 `patchVersions` 为 `['1.42.0.1']`，表示该快照关联的游戏 patch。由于解析严格基于 `revision` 与 `gameBuild`，patch 变更不能改变已发布快照的内容：patch 修正应当新增一个 revision，或在构建阶段更新现有 revision 并重新生成 `contentSha256`、`buildMap` 与 `data/index.json`。

因此回退策略的实际含义是：

- **精确模式（默认）**：找不到 gameBuild 就不使用任何 snapshot，避免历史行为漂移；
- **实时模式 + `allowRealtimeFallback`**：可以用最新快照代替缺失版本，但返回状态仍是 `realtime-fallback`，上层必须区分；
- **无版本模式**：`patchVersion-only` 和 `missing-version` 都返回 `unknown`，不允许静默降级到“随便选一个”。

**章节来源**
- [data/index.json:1-17](file://data/index.json#L1-L17)
- [packages/game-data/src/resolve.ts:77-191](file://packages/game-data/src/resolve.ts#L77-L191)

### 快照注册表抽象与冻结语义

`SnapshotRegistry` 是快照数据的容器抽象：

| 字段 | 类型 | 说明 |
|---|---|---|
| `index` | `GameDataIndex` | 只读索引 |
| `snapshots` | `Readonly<Record<string, GameDataSnapshot>>` | 以 revision 为键的完整快照集合 |

`DEFAULT_REGISTRY` 使用自定义的 `deepFreeze` 递归冻结：

- 先对对象执行 `Object.freeze`；
- 再枚举自有属性，对嵌套对象重复冻结；
- 不改变值引用，只阻断原地修改；
- 顶层 `registry.index`、`registry.snapshots`、`maps.maps`、`calibration`、`lossBonusTable`、物品 `aliases.short` 等都受保护。

这对多进程、多线程模拟、并发 replay、测试并行都有意义：如果默认导出被污染，后续所有 `getLatestSnapshot()` 或 `resolveSnapshot()` 都会看到错误数据。

```mermaid
classDiagram
    class SnapshotRegistry {
        +index : GameDataIndex
        +snapshots : Readonly~Record~string, GameDataSnapshot~~
    }
    class GameDataIndex {
        +schemaVersion : 1
        +latestRevision : string
        +revisions : SnapshotRevisionSummary[]
        +buildMap : Record~string, string~
    }
    class GameDataSnapshot {
        +manifest : SnapshotManifest
        +maps : MapsSnapshot
        +items : ItemsSnapshot
        +competitive : CompetitiveSnapshot
    }
    class SnapshotMismatchError {
        +message : string
    }
    class SnapshotNotFoundError {
        +message : string
    }
    DEFAULT_REGISTRY : "deepFreeze"
    SnapshotRegistry --> GameDataIndex : "持有"
    SnapshotRegistry --> GameDataSnapshot : "多版本持有"
```

**图示来源**
- [packages/game-data/src/resolve.ts:1-76](file://packages/game-data/src/resolve.ts#L1-L76)
- [packages/game-data/src/types.ts:1-202](file://packages/game-data/src/types.ts#L1-L202)

**章节来源**
- [packages/game-data/src/resolve.ts:1-76](file://packages/game-data/src/resolve.ts#L1-L76)
- [packages/game-data/test/game-data.test.ts:23-42](file://packages/game-data/test/game-data.test.ts#L23-L42)

### 地图校准与坐标转换

#### 地图名称解析

`resolveMapId(snapshot, nameOrAlias)` 接受任意来源字符串：

1. `trim().toLowerCase()`；
2. 精确落在 `snapshot.maps.maps[id]`；
3. 遍历所有 map，比较 `map.id` 与 `map.name`；
4. 遍历 `map.aliases`；
5. 返回 `null`；
6. 测试中还断言 `constructor`、`toString` 等原型键不会造成误匹配。

`getMap()` 在此基础上做二次键保护，确保对象确实存在于 `maps.maps`。

#### 中英文显示名

`getMapDisplayName(snapshot, idOrName, locale)` 支持 `'en'` 和 `'zh-CN'`：

- `'en'`：直接返回 snapshot 中 `map.name`；
- `'zh-CN'`：从 SDK 层官方简体中文映射中查找；
- 其他 locale 返回 `null`；
- 未登录地图也返回 `null`，而不是 fallback 到英文。

中文命名来源注释指出：这些名称来自 Valve `csgo_schinese`，并且 `de_ancient_night`、`ar_shoots_night` 这类夜间变体有独立展示名。SDK 级别的中英映射不参与 `contentSha256`，因为它们是“用户界面文案”，不是游戏机制数据。

#### 层级与楼层分类

`MapCalibration.splitZ` 是双层地图的 Z 轴分界：

| splitZ | Z < splitZ | Z ≥ splitZ |
|---|---|---|
| `null` | — | 全部 `single` |
| 数字 | `lower` | `default` |

`classifyMapLayer(z, calibration)` 还会把 `null`、`undefined`、非有限数值归入 `unknown`。这一点很关键：雷达或 demo 回放中缺失或非法的 Z 值不应被误判为某一楼层。

#### 世界坐标 ↔ 归一化像素坐标

`worldToNormalized(pos, calibration)`：

- x：`(pos.x - posX) / scale / referenceSize`；
- y：`(posY - pos.y) / scale / referenceSize`；
- y 方向使用 `posY - pos.y`，符合屏幕坐标系中 Y 轴向下增长。

`normalizedToReferencePixel(pt, calibration)`：

- x/y 均为 `coordinate * referenceSize`；
- 对 1024 参考分辨率，`0.5` 对应 `512px`。

`isMapRadarCompatible(mapA, mapB)` 要求：

- 两张地图都有 `radarAssets.default`；
- 双层地图还必须同时拥有 `radarAssets.lower`；
- `compatibilitySha256` 非空且相等。

代码注释特别区分了两层 SHA-256：`vtexSha256` 表示“同一份 VTex 编译纹理来源”，`pngSha256` 敏感于编码参数；`compatibilitySha256` 则是维度、PNG hash 与 VTEX hash 的组合签名。

```mermaid
flowchart TD
    World(["worldToNormalized({x,y}, calibration)"]) --> Sub["x ← x - posX"]
    World --> SubY["y ← posY - y"]
    Sub --> Scale["除以 scale"]
    SubY --> Scale
    Scale --> Ref["除以 referenceSize"]
    Ref --> NormOut(["返回 [0,1] 区间坐标"])
    NormOut --> Pixel["normalizedToReferencePixel(pt, calibration)"]
    Pixel --> PxScale["x/y × referenceSize"]
    PxScale --> RefOut(["返回参考像素坐标"])
```

**图示来源**
- [packages/game-data/src/maps.ts:63-130](file://packages/game-data/src/maps.ts#L63-L130)

**章节来源**
- [packages/game-data/src/maps.ts:1-174](file://packages/game-data/src/maps.ts#L1-L174)
- [packages/game-data/test/game-data.test.ts:43-150](file://packages/game-data/test/game-data.test.ts#L43-L150)

### 武器与道具别名解析

物品系统最复杂的部分是“同一个东西在不同系统里叫什么”。

`ItemAliases` 包含三组：

- `gsi`：游戏状态接口中的标识符；
- `demo`：录像播放器的标识符；
- `short`：短名，常用于界面和经济器。

`resolveItemId(snapshot, id, source)` 的解析优先级随 `source` 变化：

| 输入形式 | source | 行为 |
|---|---|---|
| 数字 | `auto` / `itemDefinitionId` | 全表扫描 `item.itemDefinitionId`；其他 source 直接返回 null |
| 纯数字字符串 | `auto` | 当作 itemDefinitionId |
| 裸 item id | `valve` / `auto` | 匹配 `items[id]` 及 lowercase 形式 |
| GSI 别名 | `gsi` / `auto` | 逐条目遍历 `aliases.gsi` |
| Demo 别名 | `demo` / `auto` | 遍历 `aliases.demo`，并额外支持 `EXTRA_DEMO_ALIASES.deserteagle` |
| short 别名 | `short` / `auto` | 遍历 `aliases.short` |

`getItem()` 是在 `resolveItemId()` 之上加一次 `Object.hasOwn` 保护，再返回 `ItemDefinition`。`getItemDisplayName()` 再用 SDK 层的 `ITEM_DISPLAY_NAMES_BY_LOCALE` 查展示名。

值得注意的细节：

- 中文展示名与英文名称不完全一样，例如消音 M4A1、格洛克、双持贝瑞塔等在 zh-CN 中有专用名称；
- 某些物品（如 Night Vision Goggles、Twinblade）因为没有足够准确的官方 token，SDK 提供了描述性英文 fallback；
- `source !== 'auto' && source !== 'itemDefinitionId'` 时对数字输入直接拒绝，属于显式防御；
- 纯数字字符串在 auto 模式中会被当成 `itemDefinitionId`，因此 `resolveItemId('271', ...)` 不是走 item id 字典查找，而是走数值反查。

**章节来源**
- [packages/game-data/src/items.ts:1-313](file://packages/game-data/src/items.ts#L1-L313)

### 竞技经济与失败奖励规则

`competitive.ts` 只暴露两件事：

1. `getCompetitiveRules(snapshot)`：原样返回 `snapshot.competitive`；
2. `getLossBonus(snapshot, consecutiveLosses)`：查表返回失败奖励金额。

`getLossBonus` 的边界行为：

- 传入非整数或非负数时抛出 `RangeError`；
- 超过 `lossBonusTable` 长度时截断到最后一个元素；
- 返回值为具体金额数字。

这意味着即使客户端报告第 10 次连败，只要表中只有 5 个档位，也会安全返回最高档而非越界。这也是把经济学建模为“有序表格 + 上界裁剪”，而不是 `switch-case` 或硬编码公式的原因。

`CompetitiveConstants` 还包含 `startMoney`、`maxMoney`、`afterRoundMoney`、`teamEliminationBombMap`、`startingLosses`、`grenadeLimitTotal`、`playerKilledTeammate` 等用于还原开局资金与惩罚的系统常量。

**章节来源**
- [packages/game-data/src/competitive.ts:1-20](file://packages/game-data/src/competitive.ts#L1-L20)
- [packages/game-data/src/types.ts:115-152](file://packages/game-data/src/types.ts#L115-L152)

### 非 JavaScript 环境访问方式

虽然包的运行时实现是 TypeScript + ES Module，但它同样适合作为结构化静态数据发布：

| 资产 | 用途 |
|---|---|
| `data/index.json` | 版本发现入口；`latestRevision` 与 `buildMap[gameBuild]` |
| `data/snapshots/{revision}/manifest.json` | 快照元数据、来源 provenance 与 `contentSha256` |
| `data/snapshots/{revision}/maps.json` | 地图定义、校准与池 |
| `data/snapshots/{revision}/items.json` | 武器与道具元数据 |
| `data/snapshots/{revision}/competitive.json` | 竞技常数 |
| `schemas/*.schema.json` | JSON Schema 校验 |
| `generated-data.ts` | npm 包内嵌常量 |

远程访问时可遵循以下顺序：

1. 拉取 `data/index.json`；
2. 判断是否需要 `latestRevision`，还是需要 `buildMap[gameBuild]`；
3. 若 `buildMap[gameBuild]` 不存在，走 `known-build-missing`；
4. 拉取快照目录下的四个 JSON；
5. 校验 `manifest.contentSha256` 与 maps、items、competitive 内容的一致性；
6. 若只需要 JSON Schema 校验，可直接提交给 JSON Schema validator；
7. 若需要运行时行为，再通过 `@cs2-toolkit/game-data` 的 `resolveSnapshotWithRegistry()` 挂载到自定义 registry。

这种方式下，包本身仍然没有 HTTP 依赖：HTTP 调用应由消费者完成，而解析语义由本包提供。

**章节来源**
- [data/index.json:1-17](file://data/index.json#L1-L17)
- [schemas/index.schema.json:1-80](file://schemas/index.schema.json#L1-L80)
- [packages/game-data/src/resolve.ts:77-191](file://packages/game-data/src/resolve.ts#L77-L191)

### 依赖关系分析

内部依赖图非常简单，呈明显的单向结构：

```mermaid
graph LR
    Generated["generated-data.ts"] --> Types["types.ts"]
    Resolve["resolve.ts"] --> Generated
    Resolve --> Types
    Maps["maps.ts"] --> Types
    Items["items.ts"] --> Types
    Competitive["competitive.ts"] --> Types
    Index["index.ts"] --> Types
    Index --> Resolve
    Index --> Maps
    Index --> Items
    Index --> Competitive
```

**图示来源**
- [packages/game-data/src/index.ts:1-51](file://packages/game-data/src/index.ts#L1-L51)
- [packages/game-data/src/resolve.ts:1-10](file://packages/game-data/src/resolve.ts#L1-L10)
- [packages/game-data/src/maps.ts:1-9](file://packages/game-data/src/maps.ts#L1-L9)
- [packages/game-data/src/items.ts:1-1](file://packages/game-data/src/items.ts#L1-L1)
- [packages/game-data/src/competitive.ts:1-1](file://packages/game-data/src/competitive.ts#L1-L1)

外部依赖方面：

- 无运行时 npm 依赖；
- 构建期使用 TypeScript；
- 测试期使用 vitest；
- 数据生成期使用 Node `fs`、`path`、`url`；
- JSON Schema 校验由脚本或发布流程承担；
- 单元测试通过 `scripts/generate-game-data.mjs` 暴露的 `buildSingleSnapshotFiles` 与 `buildIndexAndEmbeddedOutputs` 做真实数据管线回归。

**章节来源**
- [packages/game-data/package.json:1-57](file://packages/game-data/package.json#L1-L57)
- [scripts/generate-game-data.mjs:1-200](file://scripts/generate-game-data.mjs#L1-L200)

### 性能与可重用性特征

该包的主要性能特征来自数据结构与算法形状：

| 操作 | 复杂度 | 说明 |
|---|---|---|
| `getMap` / `getMapDisplayName` | O(1) + O(m) | `resolveMapId` 可能线性扫描所有地图及其别名 |
| `resolveItemId` | O(1) 到 O(n) | 直接 id 是 O(1)，但 GSI、demo、short、itemDefinitionId 需要遍历 items |
| `getItemDisplayName` | O(n) | 解析 ID 后遍历 items，然后从展示名表 O(1) 查找 |
| `worldToNormalized` | O(1) | 一次算术变换 |
| `normalizedToReferencePixel` | O(1) | 缩放变换 |
| `classifyMapLayer` | O(1) | 常量大小区间判断 |
| `getLossBonus` | O(1) | 截断后直接数组索引 |
| `resolveSnapshotWithRegistry` | O(1) | 主要查 `buildMap` 与快照字典 |

由于 `DEFAULT_REGISTRY` 被全局 deep freeze，第一次 import 时会递归冻结整个快照树。对于单条大快照影响有限；但如果将来合并大量 revision，import 成本会随之增加。因此在极端高冷启动场景中，应考虑把快照懒加载或延迟注入。

此外，别名解析是全表扫描，适合预热缓存；如果调用频率很高，应在业务侧维护 `{ itemId, source } → canonicalId` 的 LRU 或简单 map，而不是每次从头扫描。

**本节为通用设计评估，不引用具体源码行。**

### 测试策略

#### Golden fixture 校验

`packages/game-data/test/game-data.test.ts` 主要覆盖：

- 最新 snapshot 的 manifest 字段；
- 深度冻结语义，尝试赋值和 push 都必须抛出 `TypeError`；
- 十张核心地图的 `posX`、`posY`、`scale`、`splitZ`；
- `worldToNormalized` 的 mid-point fixture 为 `{ x: 0.5, y: 0.5 }`；
- `normalizedToReferencePixel` 结果为 512；
- 地图池分离：`localActiveDuty` 不含 `de_cache`，Premier Season 5 含 `de_cache` 和 `de_anubis`；
- case-insensitive 名称、prototype 键防护、空映射；
- 对所有 `index.revisions` 分别 `resolveSnapshot({ mode: 'historical', revision })`，断言返回 `exact`；
- 展示名对 en/zh-CN 和 aliased 输入的处理。

Golden fixture 的意义在于：一旦开发者改动地图校准或生成脚本，原本稳定的坐标投影会直接失败，从而阻止“看起来正确但投影偏移”的数据进入发布。

#### 隔离与多快照修复

`packages/game-data/test/isolation.test.ts` 更偏向行为验证：

1. 用 `structuredClone(getLatestSnapshot())` 克隆最新快照，构造两个不同 revision 的合成快照 A 和 B；
2. 两者共享相同 gameBuild `1000001`，但价格、short alias、mirage 校准、lossBonusTable 不同；
3. 构建 registry，并把 `buildMap['1000001']` 指向 rev B，即“patch-level 修复接管”；
4. 断言：
   - 按 `revA` 只能拿到 A 的数据；
   - 按 `gameBuild='1000001'` 得到的是 rev B；
   - 按另一 build 也能通过 `buildMap` 指向最新版；
   - A 中不存在 B 的 short alias；
   - `worldToNormalized(-3230, mirage.calibration)` 得到 0；
   - `worldToNormalized(-4000, mirage.calibration)` 得到 0；
   - 两套 loss bonus 初始值分别为 1400 和 1500。

随后测试还调用了真实的生成脚本：

- `buildSingleSnapshotFiles` 生成两个快照目录；
- 写入临时目录；
- 手动修改 r2 的 AK 价格；
- 重新计算 `r2Manifest.contentSha256`；
- 调用 `buildIndexAndEmbeddedOutputs`，把 `buildMap` 和 `latestRevision` 指向 r2；
- 断言 index 中两条 revision 都存在、`contentSha256` 不同；
- 从磁盘重新加载两份快照并解析，形成端到端验证。

这套设计的价值在于：它既验证了内存中的 `SnapshotRegistry` 隔离，又验证了“磁盘 JSON → index → generated data → 解析”这条完整链路。

```mermaid
sequenceDiagram
    participant Test as "isolation.test.ts"
    participant Clone as "structuredClone(latest)"
    participant Files as "buildSingleSnapshotFiles()"
    participant Disk as "data/snapshots/*"
    participant Builder as "buildIndexAndEmbeddedOutputs()"
    participant Loader as "JSON.parse from disk"
    participant Resolve as "resolveSnapshotWithRegistry"

    Test->>Clone: "复制默认快照"
    Clone-->>Test: "独立快照 A / B"
    Test->>Files: "为两个 revision 生成 JSON"
    Files-->>Disk: "manifest / maps / items / competitive"
    Test->>Disk: "篡改 r2 价格并重算 contentSha256"
    Test->>Builder: "注册新 index 与 buildMap"
    Builder-->>Test: "返回 data/index.json"
    Test->>Loader: "读取各 revision JSON"
    Loader-->>Resolve: "组装 registry"
    Resolve-->>Test: "返回两个不泄漏的 snapshot"
```

**图示来源**
- [packages/game-data/test/isolation.test.ts:1-227](file://packages/game-data/test/isolation.test.ts#L1-L227)
- [scripts/generate-game-data.mjs:1-200](file://scripts/generate-game-data.mjs#L1-L200)

**章节来源**
- [packages/game-data/test/game-data.test.ts:1-200](file://packages/game-data/test/game-data.test.ts#L1-L200)
- [packages/game-data/test/isolation.test.ts:1-227](file://packages/game-data/test/isolation.test.ts#L1-L227)

### 故障排查

| 现象 | 可能原因 | 处理方式 |
|---|---|---|
| `SnapshotNotFoundError` | 传入的 `revision` 不在 `registry.snapshots` 中 | 检查 `index.revisions` 或 registry 初始化数据 |
| `SnapshotConflictError` | `revision` 与 `gameBuild` 通过 `buildMap` 推导不一致 | 移除其一，或修正两者的配对 |
| `known-build-missing` | gameBuild 在 buildMap 中没有映射 | 作为“需要补充快照”的信号，不要静默使用旧数据 |
| `unknown` | 只传了 `patchVersion`，或完全没传版本 | 在上层阻止业务逻辑，直到提供明确 revision 或启用 `allowRealtimeFallback` |
| `realtime-fallback` 被意外触发 | `mode` 为 `realtime` 且设置了 `allowRealtimeFallback` | 如需严格历史解析，应设置 `mode === 'historical'` 或不开启回退 |
| `getLossBonus` 抛 `RangeError` | `consecutiveLosses` 不是非负整数 | 在进入查表前做 `Math.floor` 与 `< 0` 校验 |
| `classifyMapLayer` 返回 `unknown` | z 为 `null`、`undefined` 或非有限数 | 视为无效遥测点，不要绘制进某一楼层 |
| 地图 mid-point 不是 0.5 | 校准中的 `posX`、`posY`、`scale` 与实际来源不一致 | 回归 golden fixture，检查 `generate-game-data.mjs` 的证据提取 |
| 中文地图名返回 `null` | SDK 级 `MAP_DISPLAY_NAMES_ZH_CN` 中未维护该 map | 补充分辨名映射；它不属于 `contentSha256` 内容 |
| 物品展示名返回 `null` | zh-CN 或 en 展示名录中缺少该 item id | 检查 `ITEM_DISPLAY_NAMES` / `ITEM_DISPLAY_NAMES_ZH_CN` 或上游 localization |

**章节来源**
- [packages/game-data/src/resolve.ts:39-76](file://packages/game-data/src/resolve.ts#L39-L76)
- [packages/game-data/src/competitive.ts:8-20](file://packages/game-data/src/competitive.ts#L8-L20)
- [packages/game-data/src/maps.ts:120-152](file://packages/game-data/src/maps.ts#L120-L152)
- [packages/game-data/src/items.ts:201-313](file://packages/game-data/src/items.ts#L201-L313)

### 结论

`@cs2-toolkit/game-data` 用最小运行时边界实现了 CS2 数据版本的完整契约：

- `GameDataIndex` + `buildMap` 定义了 revision 与 gameBuild 的定位契约；
- `SnapshotManifest.provenance.sources.tier` 明确了数据来源可信等级；
- `ResolveSnapshotResult` 的四态返回把“成功、明确缺失、回退、未知”变成显式类型；
- `deepFreeze` + `DEFAULT_REGISTRY` 避免了并发或测试场景下的默认数据污染；
- 地图部分把“中文名、英文名、别名、两层 Z 轴、校准矩阵、雷达资产 SHA-256”整合成一个可投影、可比较的结构；
- 物品部分把 GSI、Demo、short、itemDefinitionId 统一到可配置的 alias 解析；
- 竞技部分用查表替代魔法数字；
- golden fixture 与隔离测试共同保证了校准投影和 patch 级修正的正确性。

在引入新版本 build 时，建议流程是：先生成证据，再生成 snapshot JSON，重算 `contentSha256`，最后更新 `data/index.json` 或 `buildMap`，并同步更新 schema、测试 fixture 与证明文档。这样 `resolveSnapshot()` 的确定性就始终可由 commit 和 SHA-256 复现。