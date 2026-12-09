# 数据契约与 Schema 设计

<cite>
**本文引用的文件**
- [index.schema.json](file://schemas/index.schema.json)
- [manifest.schema.json](file://schemas/manifest.schema.json)
- [maps.schema.json](file://schemas/maps.schema.json)
- [items.schema.json](file://schemas/items.schema.json)
- [competitive.schema.json](file://schemas/competitive.schema.json)
- [assets-manifest.schema.json](file://schemas/assets-manifest.schema.json)
- [index.json](file://data/index.json)
- [manifest.json](file://data/snapshots/2026-11-23-build-26879581/manifest.json)
- [assets-manifest.json](file://assets/cs2/build-26879581/assets-manifest.json)
- [validate-game-data.mjs](file://scripts/validate-game-data.mjs)
- [validate-assets.mjs](file://scripts/validate-assets.mjs)
- [README.md](file://README.md)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心数据契约](#核心数据契约)
4. [Schema 架构总览](#schema-架构总览)
5. [关键 Schema 深入分析](#关键-schema-深入分析)
6. [依赖关系分析](#依赖关系分析)
7. [校验管线与验证语义](#校验管线与验证语义)
8. [增量演进策略](#增量演进策略)
9. [非 JavaScript 消费方式](#非-javascript-消费方式)
10. [常见校验失败排查](#常见校验失败排查)
11. [总结](#总结)

## 简介

cs2-toolkit 把 Counter-Strike 2 的版本化游戏数据、资产清单和快照索引以一组 JSON Schema 公开为“静态契约”。所有快照都遵循 `draft/2020-12`，并配合 ajv 在持续集成流程中做严格格式校验。

本参考文档从契约位置、字段含义、JSON Schema 约束、验证脚本行为、向后兼容原则以及多语言消费角度，系统说明六大数据契约的设计意图和扩展边界。它既适合希望理解快照格式的读者，也适合作为新增快照或资产清单时的权威对照。

## 项目结构

数据契约集中在仓库根目录的 `schemas` 下；实际快照数据位于 `data/snapshots`，顶层索引位于 `data/index.json`；资产清单由版本化构建目录持有；JSON Schema 校验逻辑位于 `scripts`。

```mermaid
graph TB
    Index["索引 data/index.json"]
    Manifest["快照清单 data/snapshots/*/manifest.json"]
    Maps["地图快照 maps.json"]
    Items["道具快照 items.json"]
    Competitive["经济常数 competitive.json"]
    Assets["资产清单 assets/cs2/build-*/assets-manifest.json"]

    Schemas["schemas 下的 JSON Schema"]
    Validators["scripts 中的 AJV 校验器"]

    Index --> Schemas
    Manifest --> Schemas
    Maps --> Schemas
    Items --> Schemas
    Competitive --> Schemas
    Assets --> Schemas

    Validators --> Index
    Validators --> Manifest
    Validators --> Schemas
```

**图表来源**
- [index.schema.json:1-80](file://schemas/index.schema.json#L1-L80)
- [manifest.schema.json:1-132](file://schemas/manifest.schema.json#L1-L132)
- [maps.schema.json:1-277](file://schemas/maps.schema.json#L1-L277)
- [items.schema.json:1-140](file://schemas/items.schema.json#L1-L140)
- [competitive.schema.json:1-135](file://schemas/competitive.schema.json#L1-L135)
- [assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)
- [validate-game-data.mjs:1-321](file://scripts/validate-game-data.mjs#L1-L321)
- [validate-assets.mjs:1-196](file://scripts/validate-assets.mjs#L1-L196)

**章节来源**
- [index.schema.json](file://schemas/index.schema.json)
- [manifest.schema.json](file://schemas/manifest.schema.json)
- [maps.schema.json](file://schemas/maps.schema.json)
- [items.schema.json](file://schemas/items.schema.json)
- [competitive.schema.json](file://schemas/competitive.schema.json)
- [assets-manifest.schema.json](file://schemas/assets-manifest.schema.json)
- [validate-game-data.mjs](file://scripts/validate-game-data.mjs)
- [validate-assets.mjs](file://scripts/validate-assets.mjs)

## 核心数据契约

| 契约 | Schema 位置 | 主要职责 |
|---|---|---|
| 索引契约 | `schemas/index.schema.json` | 维护最新版本号、历史 revision 数组与 buildId 到 revision 的映射 |
| 快照清单契约 | `schemas/manifest.schema.json` | 记录单份快照的元数据、来源可信等级与内容哈希 |
| 地图契约 | `schemas/maps.schema.json` | 描述活跃军备、优先对战图池及每张地图的校准、雷达资源与兼容性哈希 |
| 道具契约 | `schemas/items.schema.json` | 描述武器与道具定义、分类、购买信息、阵营、别名和资源引用 |
| 竞技契约 | `schemas/competitive.schema.json` | 声明竞技模式的经济常量、胜负条件、手榴弹上限等可配置机制 |
| 资产清单契约 | `schemas/assets-manifest.schema.json` | 记录 CS2 提取素材的输入路径、输出路径、分辨率和 SHA-256 不变性 |

六个契约统一声明 `$schema` 为 `https://json-schema.org/draft/2020-12/schema`，并使用 `$id` 提供可识别的 Schema 引用地址。

### index.schema.json：快照发现索引

索引对象禁止额外属性，要求 `schemaVersion`、`latestRevision`、`revisions` 和 `buildMap`。

- `schemaVersion` 是整数且当前固定为 `1`。
- `latestRevision` 表示当前推荐使用的快照标识。
- `revisions` 是非空数组，每项代表一个不可变快照记录，包含 revision、gameBuilds、patchVersions、clientVersions、effectiveFrom 和 contentSha256。
- `buildMap` 至少包含一个属性，将游戏构建编号映射到一个 revision 字符串。

现有索引示例显示：revision 使用“日期-构建”组合，gameBuilds 与 clientVersions 由纯数字字符串组成，effectiveFrom 允许 `null`，contentSha256 是长度为 64 的十六进制小写哈希。

**章节来源**
- [index.schema.json:1-80](file://schemas/index.schema.json#L1-L80)
- [index.json:1-17](file://data/index.json#L1-L17)

### manifest.schema.json：快照清单

快照清单是对单个快照的完整元描述。它同样采用 `draft/2020-12`，并对顶层对象启用“禁止额外属性”的严格结构。

| 字段 | 类型 | 语义 |
|---|---|---|
| `schemaVersion` | 整数，固定 `1` | 快照清单契约版本 |
| `revision` | 非空字符串 | 该快照所属的 revision |
| `gameBuilds` | 非空数字字符串数组 | 该快照覆盖的游戏构建编号 |
| `patchVersions` | 非空字符串数组 | 补丁版本号列表 |
| `clientVersions` | 非空数字字符串数组 | Steam 客户端版本列表 |
| `effectiveFrom` | 时间字符串或 `null` | 生效起始时间 |
| `provenance` | 对象 | 数据来源与提取溯源 |
| `contentSha256` | 64 位十六进制哈希 | 整个清单内容的不可变哈希 |

`provenance.extractedOn` 是 ISO 日期，`appid` 固定为 `730`。`provenance.gameTracking` 记录仓库名称、40 位 Git commit 和可访问 commit URL。`provenance.sources` 中的每个来源必须标明 `tier`，取值只能是 `valve-extracted`、`verified-mechanic` 或 `community-maintained`；可选字段还包括 `path`、`vpkPath`、sha256 和 url。

现有清单示例展示了官方 VPK 提取来源、SteamDB GameTracking 追踪记录、社区维系的 alias，以及部分未验证经济属性的保留条目。这些字段共同回答“这份快照从何而来、由谁维护、哪些值已被验证”。

**章节来源**
- [manifest.schema.json:1-132](file://schemas/manifest.schema.json#L1-L132)
- [manifest.json:1-92](file://data/snapshots/2026-11-23-build-26879581/manifest.json#L1-L92)

### maps.schema.json：地图快照

地图快照把图池配置和每张地图的元数据合并为一个契约。根层需要 `schemaVersion`、`pools` 和 `maps`。

- `pools.localActiveDuty` 通过 `sourceRef`、`keyPath`、`maps` 指向本地活跃军备图的来源与名单。
- `pools.premier` 增加赛季编号、状态、统计基准时间与优先对战图池。
- `maps` 是映射表，键为地图 id，值为地图对象。

地图对象的必填字段包括地图 id、名称、别名、游玩模式、校准数据、雷达资产、兼容性哈希和来源引用。其中：

- `mode` 限制为 defusal、hostage、arms-race 或 rush。
- `calibration` 包含坐标偏移、缩放、参考尺寸、Z 轴分层、垂直剖面区间以及校准哈希。
- `calibration.splitZ` 可以是 `null` 或带楼层上下限的对象。
- `radarAssets` 支持 default 与 lower 两套雷达资源，并允许缺省为 `null`。
- `compatibilitySha256` 表示地图元数据兼容性指纹。

这使上层既能判断一张地图属于哪种玩法，也能解析双层地图的深度信息。

**章节来源**
- [maps.schema.json:1-277](file://schemas/maps.schema.json#L1-L277)

### items.schema.json：道具快照

道具快照用于描述武器、装备和消耗品。根层需要 `schemaVersion` 和非空的 `items` 映射。

每条物品记录的最小必填项包括 id、itemDefinitionId、category、rawWeaponType、gearSlot、buyable、price、killAward、buyTeams、carryLimit、mutuallyExclusiveWith、aliases 和 sourceRef。可选字段 `fieldSources` 进一步记录具体字段的来源。

| 关键字段 | 含义 |
|---|---|
| `category` | 枪种与装备分类，包括手枪、冲锋枪、霰弹枪、机枪、步枪、狙击枪、手榴弹、装备、匕首、电击枪、C4、堆叠物等 |
| `rawWeaponType` | 原始武器类型，可为 `null` |
| `gearSlot` | 装备栏槽位，可为 `null` |
| `buyable` | 是否可在游戏中购买 |
| `price` 与 `killAward` | 价格与击杀奖励，均为非负整数或 `null` |
| `buyTeams` | 允许的阵营，只能为 CT 或 T，且不重复 |
| `carryLimit` | 携带上限，最小为 1 或 `null` |
| `aliases` | GSI、Demo、短名三个维度的命名别名集合 |

这一结构让 game-data 包能够跨 GSI、回放与 UI 展示三层统一解析同一件物品。

**章节来源**
- [items.schema.json:1-140](file://schemas/items.schema.json#L1-L140)

### competitive.schema.json：竞技经济常量

竞技契约描述匹配模式的运行时经济常数。根层要求 `schemaVersion`、`mode`、`scope`、`sourceRef`、`fieldSources` 和 `constants`。

- `mode` 固定为 `"competitive"`。
- `constants.startMoney`、`maxMoney`、`afterRoundMoney`、`startingLosses` 表达经济和连败基础数值。
- `lossBonusTable` 被约束为长度正好为 5 的非负整数数组。
- `teamEliminationBombMap`、`teamWinByTimeRunningOutBomb`、`teamWinByDefusingBomb`、`teamTerroristWinBomb` 表达团队胜利与炸弹相关得分。
- `playerBombPlanted`、`playerBombDefused`、`playerKilledTeammate` 表达玩家级奖惩。
- 三项手榴弹上限字段都必须大于等于 1。

这些数值构成竞技局内的确定性规则；当它们随补丁变化时，应视为新的 revision 快照，而不是直接覆盖既有快照中的数值。

**章节来源**
- [competitive.schema.json:1-135](file://schemas/competitive.schema.json#L1-L135)

### assets-manifest.schema.json：资产清单

资产清单把引擎内素材转换为带哈希的可审计产物。根层要求构建编号、来源等级、权利声明、许可标记、assets 和 scope。

| 顶级字段 | 约束 |
|---|---|
| `buildId` | 只允许纯数字字符串 |
| `sourceTier` | 固定为 `valve-extracted` |
| `rightsHolder` | 固定为 Valve Corporation 及适用权利人 |
| `coveredByToolkitCodeLicense` | 固定为 `false`，因为素材不是 MIT 或 Apache 代码 |
| `assets` | 非空数组，每项通过 `kind` 分支区分资源类型 |

`assets` 项目前面两个分支是：

1. **radar 分支**：需要角色、源路径、输出路径、宽高、层级、几何变换和校准哈希。`role` 限定为主图、备用、历史、观战占位或体积；`geometricTransform` 固定为 `none`；`floor` 支持 `default`、`lower` 或 `null`。
2. **icons 分支**：描述装备图标，只需源路径和输出哈希。

现有资产清单示例中，雷达素材同时包含默认层和下层两种 floor，并分别记录 vtex_c 输入源的 sha256、PNG 输出的 outputSha256 和 calibrationSha256。

**章节来源**
- [assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)
- [assets-manifest.json:1-2267](file://assets/cs2/build-26879581/assets-manifest.json#L1-L2267)

## Schema 架构总览

六个 Schema 虽然服务于不同产物，但共享一套设计约定。

```mermaid
classDiagram
    class IndexSnapshot {
        +integer schemaVersion
        +string latestRevision
        +Revisions revisions
        +Object buildMap
    }

    class SnapshotManifest {
        +integer schemaVersion
        +string revision
        +Array gameBuilds
        +Array patchVersions
        +Array clientVersions
        +datetime effectiveFrom
        +Provenance provenance
        +string contentSha256
    }

    class Provenance {
        +date extractedOn
        +string platform
        +integer appid
        +GameTracking gameTracking
        +Sources sources
    }

    class MapsSnapshot {
        +integer schemaVersion
        +Pools pools
        +Object maps
    }

    class ItemsSnapshot {
        +integer schemaVersion
        +Object items
    }

    class CompetitiveSnapshot {
        +integer schemaVersion
        +string mode
        +string scope
        +string sourceRef
        +Constants constants
    }

    class AssetsManifest {
        +string buildId
        +string sourceTier
        +string rightsHolder
        +boolean coveredByToolkitCodeLicense
        +Array assets
        +string scope
    }

    SnapshotManifest --> Provenance : "包含"
    IndexSnapshot --> SnapshotManifest : "索引到"
    MapsSnapshot --> IndexSnapshot : "同修订快照"
    ItemsSnapshot --> IndexSnapshot : "同修订快照"
    CompetitiveSnapshot --> IndexSnapshot : "同修订快照"
    AssetsManifest --> IndexSnapshot : "同步版本构建"
```

**图表来源**
- [index.schema.json:1-80](file://schemas/index.schema.json#L1-L80)
- [manifest.schema.json:1-132](file://schemas/manifest.schema.json#L1-L132)
- [maps.schema.json:1-277](file://schemas/maps.schema.json#L1-L277)
- [items.schema.json:1-140](file://schemas/items.schema.json#L1-L140)
- [competitive.schema.json:1-135](file://schemas/competitive.schema.json#L1-L135)
- [assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)

### Schema 版本语义

| 版本字段 | 取值 | 当前含义 |
|---|---:|---|
| `index.schema.json` | `1` | 索引结构与 revision 数组 |
| `manifest.schema.json` | `1` | 清单、溯源与 contentSha256 |
| `maps.schema.json` | `1` | 图池、地图、校准与雷达资产 |
| `items.schema.json` | `1` | 物品定义与别名体系 |
| `competitive.schema.json` | `1` | 竞技经济与胜负常量 |
| `assets-manifest.schema.json` | `1` | 雷达与图标资源清单 |

六份契约目前没有混合多个 `schemaVersion`，因此读取方可以按当前唯一值快速判定结构。未来扩展时应避免在同一批次中混用多个版本，否则校验逻辑需要显式路由。

### 公共约束模式

| 模式 | 用法 |
|---|---|
| `additionalProperties: false` | 锁定已知字段，防止误填隐藏字段影响下游 |
| `pattern` | 校验游戏构建编号、Git commit、SHA-256 和数字字符串 |
| `format` | 校验 `date-time`、`date` 和 `uri` |
| `enum` / `const` | 固化枚举值与平台常量 |
| `minItems` / `minLength` / `minimum` | 防止空数组、空串或负数进入快照 |
| `anyOf` | 安全地引入可空字段与多态分支 |

## 关键 Schema 深入分析

### index.schema.json 的设计要点

索引负责“从构建编号找到 revision”，以及“从 revision 找到快照”。它把 revision 与内容哈希解耦：revision 作为稳定标识，`contentSha256` 作为内容完整性指纹。

```mermaid
flowchart TD
    Build["游戏构建编号"]
    BuildMap["buildMap"]
    Revision["revision"]
    RevisionEntry["revisions 中的记录"]
    ContentHash["contentSha256"]
    SnapshotDir["data/snapshots/{revision}"]

    Build --> BuildMap
    BuildMap --> Revision
    Revision --> RevisionEntry
    RevisionEntry --> ContentHash
    Revision --> SnapshotDir
```

**图表来源**
- [index.schema.json:1-80](file://schemas/index.schema.json#L1-L80)
- [index.json:1-17](file://data/index.json#L1-L17)

索引要求 `latestRevision` 必须存在于 `revisions` 数组中，`buildMap` 的 key 必须是数字字符串，value 必须能查回 revision，并且该 revision 的 `gameBuilds` 必须确实包含这个构建编号。校验脚本会逐项检查这三条关系。

### manifest.schema.json 的可信分级

`sources.tier` 是唯一决定信任等级的字段。

| tier | 信任模型 |
|---|---|
| `valve-extracted` | 直接从客户端 VPK、cfg 或文本资料中提取，附带 vpkPath 或 path |
| `verified-mechanic` | 经过机制核对，但仍可能因缺少证据而保持部分字段为 `null` |
| `community-maintained` | 由社区维护的别名、显示名等辅助数据 |

这意味着下游消费方可依据 `tier` 决定是否对某个字段进行降级处理，而不是把所有快照字段当作完全可信。

**章节来源**
- [manifest.schema.json:1-132](file://schemas/manifest.schema.json#L1-L132)

### maps.schema.json 的校准模型

地图校准把二维位置、缩放、参考尺寸、Z 层切片与雷达像素尺寸绑定。若地图有 `splitZ`，则必须提供 `default` 和可选的 `lower` 海拔范围；缺少 `verticalSections` 或字段类型错误都会触发校验失败。

典型字段组合如下：

| 字段 | 示例语义 |
|---|---|
| `id` | 地图 id，如 `de_ancient` |
| `mode` | `defusal` |
| `calibration.posX` / `posY` | 世界坐标原点偏移 |
| `calibration.scale` | 正数缩放比例 |
| `calibration.referenceSize` | 正数参考尺寸 |
| `calibration.splitZ` | `null` 表示单层地图 |
| `calibration.verticalSections.default.altitudeMin` | 默认层最低海拔 |
| `calibration.verticalSections.lower.altitudeMax` | 下层最高海拔 |
| `calibrationSha256` | 校准结构的哈希 |
| `radarAssets.default` | 默认层雷达资源 |
| `radarAssets.lower` | 下层雷达资源 |

**章节来源**
- [maps.schema.json:1-277](file://schemas/maps.schema.json#L1-L277)

### competitive.schema.json 的常量约束

竞技契约的校验最关注“非负金额”“恰好五项连败表”“手榴弹下限为 1”。其中只有 `playerKilledTeammate` 没有强制最小值，其余金额类字段均受 `minimum` 保护。

这种约束意味着更新经济数值时必须确保仍满足业务上合理的零界条件；若某旧构建确实存在异常负值，应先在证据报告中说明，再由契约评审决定是否放开约束。

**章节来源**
- [competitive.schema.json:1-135](file://schemas/competitive.schema.json#L1-L135)

### assets-manifest.schema.json 的多态条目

`assets` 数组同时承载 radar 与 icons 两类条目。校验器不仅检查 schema，还逐行执行更严格的运行时校验：

- `buildId` 与清单顶层一致。
- `outputPath` 不能重复。
- 输出文件必须存在。
- 实际文件的 SHA-256 必须等于 `outputSha256`。
- radar 条目的 `geometricTransform` 必须为 `none`。

```mermaid
sequenceDiagram
    participant Reader as "assets 校验器"
    participant Manifest as "assets-manifest.json"
    participant Filesystem as "文件系统"
    participant Crypto as "SHA-256 计算"

    Reader->>Manifest: 读取清单
    Reader->>Reader: 编译 assets-manifest.schema.json
    Reader->>Reader: 调用 AJV 校验
    Reader->>Filesystem: 遍历 assets.outputPath
    Reader->>Filesystem: 确认文件存在
    Reader->>Crypto: 计算 outputSha256
    Crypto-->>Reader: 实际哈希
    Reader->>Reader: 比对 expected 与 actual
    Reader->>Manifest: 校验 role、floor、kind
    Reader-->>Reader: 校验全部完成后返回成功
```

**图表来源**
- [assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)
- [validate-assets.mjs:1-196](file://scripts/validate-assets.mjs#L1-L196)

**章节来源**
- [assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)
- [assets-manifest.json:1-2267](file://assets/cs2/build-26879581/assets-manifest.json#L1-L2267)
- [validate-assets.mjs:1-196](file://scripts/validate-assets.mjs#L1-L196)

## 依赖关系分析

Schema 之间没有相互 `references`，而是通过运行期快照一致性建立隐式依赖。

```mermaid
graph LR
    Index["index.schema.json"]
    Manifest["manifest.schema.json"]
    Maps["maps.schema.json"]
    Items["items.schema.json"]
    Competitive["competitive.schema.json"]
    Assets["assets-manifest.schema.json"]

    Index --> Manifest
    Manifest --> Maps
    Manifest --> Items
    Manifest --> Competitive
    Manifest --> Assets
```

| 依赖方向 | 说明 |
|---|---|
| index → manifest | `latestRevision` 指向 manifest 所在 revision 目录 |
| manifest → 其他快照 | 同一 revision 目录应同时提供 maps、items、competitive |
| assets → game-data | assets 校验器要求 competitive main layer 与 maps、items 完全对齐 |
| validators → all schemas | 校验脚本集中编译六个 Schema |

**图表来源**
- [validate-game-data.mjs:1-321](file://scripts/validate-game-data.mjs#L1-L321)
- [validate-assets.mjs:1-196](file://scripts/validate-assets.mjs#L1-L196)

## 校验管线与验证语义

### validate-game-data.mjs：快照生成、冻结快照与 Schema 校验

该脚本承担三件事：

1. **解析基线提交并冻结快照**：CI 环境下根据拉取请求基准、推送 before 引用或 HEAD 父提交确定 baseline；随后检查 `data/snapshots` 相对于基准提交是否发生变化。若主分支已有快照，则不允许修改或删除，从而保证已发布快照不可变。
2. **确定性检查**：候选 revision 的快照需与 `generate-game-data.mjs` 的输出完全相等；索引与嵌入文件也必须与生成结果一致。
3. **Schema 校验与引用完整性**：创建 strict Ajv2020 实例，注册 `ajv-formats`，依次编译六个 Schema，并对 `index.json`、revision 去重、`latestRevision` 存在性、`buildMap` 格式与 `gameBuilds` 关系逐一校验。

```mermaid
flowchart TD
    Start(["开始"])
    Baseline["解析 CI 基准提交"]
    Freeze["读取已冻结快照"]
    Changed["检测 snapshot 改动"]
    FrozenCheck{"基准快照是否存在"}
    Determinism["生成预期文件并比较"]
    AjvCompile["编译六个 JSON Schema"]
    SchemaCheck["校验 index 与所有快照"]
    RefIntegrity["校验 revision、buildMap"]
    Success(["通过"])
    Failure(["抛出失败消息"])

    Start --> Baseline --> Freeze --> Changed --> FrozenCheck
    FrozenCheck -->|否| Determinism --> AjvCompile --> SchemaCheck --> RefIntegrity
    FrozenCheck -->|是| FailIfChanged{"快照是否被修改"}
    FailIfChanged -->|是| Failure
    FailIfChanged -->|否| Determinism
```

**图表来源**
- [validate-game-data.mjs:1-321](file://scripts/validate-game-data.mjs#L1-L321)

**章节来源**
- [validate-game-data.mjs:1-321](file://scripts/validate-game-data.mjs#L1-L321)

### validate-assets.mjs：资产清单校验与生成一致性

该脚本先读取 `packages/assets/constants.json`、`schemas/assets-manifest.schema.json`、对应版本的 `assets-manifest.json`，再加载 maps 和 items 快照。它的校验分为四层：

1. Schema 校验：使用 Ajv2020 加上 `ajv-formats`，并把 `strict` 设为 false；失败时最多截断前 10 条错误，避免日志过于冗长。
2. 资产文件存在性与 SHA-256 一致性。
3. 10 张竞技地图的主雷达层数量、尺寸、vtexSha256 与 calibrationSha256，必须与 game-data 完全匹配。
4. 生成的 `files`、`src/manifest.ts`、`ASSETS-NOTICE.md`、复制文件集合与哈希必须与确定性生成器保持一致。

值得注意的是，assets 校验器没有沿用 game-data 校验器的 `strict: true`，而是关闭了 strict 模式；但 `additionalProperties: false` 等强约束仍在 Schema 层面生效。

**章节来源**
- [validate-assets.mjs:1-196](file://scripts/validate-assets.mjs#L1-L196)

### JSON Schema draft/2020-12 的实际使用方式

| 能力 | 在本仓库中的作用 |
|---|---|
| `type` | 限定 object、array、string、integer、number、boolean |
| `required` | 声明快照必需字段 |
| `properties` | 精确描述对象结构 |
| `pattern` | 校验 64 位 sha256、40 位 commit、数字游戏编号 |
| `format` | 校验 date、date-time、uri |
| `enum` / `const` | 固定 appid、模式、tier、role、scale 范围等 |
| `anyOf` / `oneOf` | 表示可空字段与 radar、icons 资产分支 |
| `additionalProperties` | 锁定快照结构，减少意外字段漂移 |

Ajv 被用于“静态契约 + 实际快照”的 golden-style 校验：Schema 声明期望结构，数据文件作为黄金样例，校验失败即视为契约不一致。

**章节来源**
- [index.schema.json:1-80](file://schemas/index.schema.json#L1-L80)
- [manifest.schema.json:1-132](file://schemas/manifest.schema.json#L1-L132)
- [validate-game-data.mjs:1-321](file://scripts/validate-game-data.mjs#L1-L321)
- [validate-assets.mjs:1-196](file://scripts/validate-assets.mjs#L1-L196)

## 增量演进策略

### 向后兼容原则

当前六个 Schema 都使用同一个 `schemaVersion: 1`。向新版本演进应遵守以下原则：

1. **新增可选字段优先于改写必填字段**。例如在 item 对象上新增 `fieldSources` 不会破坏已有阅读者。
2. **新增 enum 值前应评估是否有消费者需要处理未知值**。若消费者只读取白名单，新增枚举可逐步接入；反之应先确认所有消费端都能接受。
3. **不得删除既有 `required` 字段**，除非这是明确的 `schemaVersion` 升级。
4. **不得放松已经发布的稳定性约束**，例如不能把 64 位 sha256 改成任意字符串。
5. **新旧 Schema 并存时，由校验器显式选择编译目标**，不要隐式假设所有 `schemaVersion` 都被相同代码处理。

### contentSha256 不可变性

`manifest.contentSha256` 和资产清单中的 `outputSha256`、`source.sha256`、`calibrationSha256` 都是不可变指纹。一旦快照归档，任何重新生成都可能改变 JSON 空格、键顺序或二进制输出，从而产生新哈希。

因此正确的演进流程是：

```mermaid
stateDiagram-v2
    [*] --> 草稿
    草稿 --> 校验失败 : "字段缺失或哈希不符"
    校验失败 --> 修复数据 : "调整字段、重建资产"
    修复数据 --> 校验失败
    校验失败 --> 草稿
    草稿 --> 快照归档 : "SHA-256 与 Schema 全部通过"
    快照归档 --> 冻结 : "加入已发布目录"
    冻结 --> 变更阻断 : "不允许修改已冻结快照"
    变更阻断 --> 新修订 : "发行新版本 revision"
    新修订 --> 快照归档
```

`contentSha256` 的作用是：即使 JSON 格式变化，只要内容与哈希一致，消费者仍可凭哈希确认快照未被静默篡改。修改哈希不应被视为普通 diff，而应视为新快照。

### 修订演进建议

| 场景 | 推荐做法 |
|---|---|
| 新增可选字段 | 在对应 Schema 的 `properties` 中追加，不改 `required` |
| 新增 map/item/constant | 在对象映射表中新增键，保留既有键 |
| 修复拼写错误 | 应作为独立修订发布，而非原地覆盖冻结快照 |
| 调整枚举值 | 先评审下游消费者，再决定是否新增枚举 |
| 新增校验规则 | 先在 `scripts` 中实现，再通过 CI 阻断坏快照 |
| 升级 `schemaVersion` | 同步更新 `validate-*` 脚本的路由逻辑，并发布清晰变更记录 |

**章节来源**
- [manifest.schema.json:1-132](file://schemas/manifest.schema.json#L1-L132)
- [validate-assets.mjs:1-196](file://scripts/validate-assets.mjs#L1-L196)
- [validate-game-data.mjs:1-321](file://scripts/validate-game-data.mjs#L1-L321)

## 非 JavaScript 消费方式

README 明确指出，Python、Rust、Go 等非 JavaScript 环境可以直接消费静态 JSON。JSON Schema 本身是独立标准，无需 Node.js 即可进行结构校验。

推荐消费流程如下：

```mermaid
flowchart TD
    Choose["确定需要的快照"] --> Index["下载或读取 data/index.json"]
    Index --> Resolve["用 buildId 查找 revision"]
    Resolve --> Directory["读取 data/snapshots/{revision}/"]
    Directory --> Files["下载 manifest、maps、items、competitive"]
    Files --> Schema["导入对应 JSON Schema"]
    SchemaValidator["选择语言适配的 JSON Schema 校验库"]
    SchemaValidator --> Validate["校验结构、必填字段、格式与枚举"]
    Validate --> TierFilter["读取 manifest.provenance.sources.tier"]
    TierFilter --> Consumer["业务逻辑消费"]
```

对于不同语言，可把本仓库的 Schema 当作“公开接口文档+自动校验器”两部分：

| 语言侧实践 | 建议 |
|---|---|
| Python | 使用 JSON Schema validator 校验后，按 `manifest.provenance.sources.tier` 过滤可信字段 |
| Rust | 可用 jsonschema crate 做校验，并把 JSON 反序列化为 struct |
| Go | 可用 go-jsonschema 或第三方 jsonschema 库，结合标准库 encoding/json |
| HTTP 服务端 | 用 `$id` 获取 Schema 引用，缓存 Schema，按需校验上传快照 |
| 离线工具 | 把 `schemas` 目录与快照一起分发，避免网络 fetch $schema 的失败路径 |

由于 JSON Schema 使用 `draft/2020-12`，应选择支持该版本的实现。如果目标环境仅支持 draft-07，需要先迁移 Schema 或使用兼容层。

**章节来源**
- [README.md:1-113](file://README.md#L1-L113)
- [index.schema.json:1-80](file://schemas/index.schema.json#L1-L80)
- [manifest.schema.json:1-132](file://schemas/manifest.schema.json#L1-L132)

## 常见校验失败排查

| 错误症状 | 可能原因 | 排查方法 |
|---|---|---|
| `Schema validation failed for data/index.json` | `schemaVersion` 不是 `1`，或缺少必填字段 | 对照 `index.schema.json` 的 required 与 const 约束 |
| `Duplicate revision in index.json` | 同一 revision 出现多次 | 检查 `index.revisions` 中的 revision 是否重复 |
| `latestRevision not found in revisions[]` | 最新版号不在 revisions 列表中 | 确保 `latestRevision` 出现在数组内 |
| `buildMap points to missing revision` | 构建编号映射的 value 不存在 | 修正 `buildMap` 的 value |
| `buildMap does not declare verified build` | `buildMap` key 不在目标 revision 的 `gameBuilds` 中 | 将构建编号添加到对应 revision |
| `Missing generated file` | 生成脚本未被重新执行 | 重新运行游戏数据生成命令 |
| `Candidate snapshot out of date` | 候选快照与生成器输出不一致 | 重新生成快照并保持 git 暂存区一致 |
| `Frozen snapshot files modified` | 已发布快照被编辑 | 不得修改已冻结快照；应创建新 revision |
| `SHA-256 mismatch for outputPath` | 文件被修改或哈希未刷新 | 重新生成 PNG 并更新 `outputSha256` |
| `Duplicate outputPath` | 两个 radar 或图标条目写入同一路径 | 调整 `outputPath` 或地图层级 |
| `Expected geometricTransform: none` | radar 条目包含非默认变换 | 重置几何变换为 none |
| `Missing asset file` | 清单引用了尚未输出的文件 | 确认构建产物已全部生成 |
| `coveredByToolkitCodeLicense must be false` | 错误地把素材标记为 Toolkit 代码许可证 | 保持 `false`，因为素材归 Valve 及其权利人 |
| `expected exactly 1 role="main" radar entry` | 竞技地图的主层数量不符合契约 | 检查 maps.json 的 radarAssets.floor 与清单 role |
| `RADAR_CORE_ICON_IDS does not match` | TypeScript 常量与常量文件不一致 | 重新同步 types.ts 与 constants.json |
| `generated file drifted from deterministic generator output` | 自动生成产物未提交 | 重新运行生成脚本并提交结果 |

### 调试建议

1. **先看 JSON 结构，再看哈希**。大部分失败来自字段缺失、类型错误或枚举非法；哈希错误通常只是最后一步。
2. **关注 `instancePath` 与 `message`**。AJV 错误会打印具体字段路径，有助于定位嵌套较深的 `calibration`、`provenance.sources` 和 `assets`。
3. **区分 Schema 失败与运行时失败**。Schema 失败说明数据结构不对；`validate-assets.mjs` 中出现的文件缺失、哈希不匹配属于运行时 golden 校验。
4. **冻结快照永远不能手动微调**。若要修正历史快照，只能通过新建 revision 的方式完成，这样旧消费者仍能读到原快照。
5. **遇到格式错误时先检查 date-time 与 uri**。`effectiveFrom`、`extractedOn`、`gameTracking.url`、`url` 字段都受到 format 约束。

**章节来源**
- [validate-game-data.mjs:1-321](file://scripts/validate-game-data.mjs#L1-L321)
- [validate-assets.mjs:1-196](file://scripts/validate-assets.mjs#L1-L196)
- [index.schema.json:1-80](file://schemas/index.schema.json#L1-L80)
- [manifest.schema.json:1-132](file://schemas/manifest.schema.json#L1-L132)
- [assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)

## 总结

cs2-toolkit 的数据契约以 `schemas/*.schema.json` 为中心，把索引、清单、地图、道具、竞技常量和资产清单划分为六个职责清晰的 JSON Schema。所有契约采用 `draft/2020-12`，并通过 ajv 与 ajv-formats 在 CI 中执行结构化校验。

设计上最重要的三条原则是：

1. **结构严格**：`additionalProperties`、`required`、`enum`、`const`、`pattern` 和 `format` 共同形成强契约，减少下游猜测成本。
2. **快照不可变**：已发布快照由基线快照检查保护；`contentSha256` 和资产 SHA-256 把版本标识和内容指纹分离。
3. **演进透明**：新增字段优先于破坏性变更，新增哈希应视为新快照，而 `tier` 明确暴露字段可信度。

非 JavaScript 消费者可直接把 JSON Schema 当作公开接口规范，用各自语言的 JSON Schema 校验库完成“索引 → revision → 快照文件 → 可信度过滤”的标准消费路径。对于即将修改快照或资产清单的开发者，应以 Schema 为第一事实来源，并在提交前运行对应验证脚本，确保结构、哈希与生成产物三者保持一致。