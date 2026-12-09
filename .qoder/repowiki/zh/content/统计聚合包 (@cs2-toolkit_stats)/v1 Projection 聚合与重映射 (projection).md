# v1 Projection 聚合与重映射 (projection)

<cite>
**本文档引用的文件**
- [projection.ts](file://packages/stats/src/projection.ts)
- [performance.ts](file://packages/stats/src/performance.ts)
- [types.ts](file://packages/stats/src/types.ts)
- [index.ts](file://packages/stats/src/index.ts)
- [aggregate-map.ts](file://packages/stats/src/aggregate-map.ts)
- [ratio.ts](file://packages/stats/src/ratio.ts)
- [README.md](file://packages/stats/README.md)
- [package.json](file://packages/stats/package.json)
- [performance.test.ts](file://packages/stats/test/performance.test.ts)
- [performance-projection-v1.json](file://packages/stats/test/fixtures/performance-projection-v1.json)
- [smoke-stats.mjs](file://scripts/smoke-stats.mjs)
</cite>

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考量](#性能考量)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)
10. [附录](#附录)

## 简介

`@cs2-toolkit/stats` 是一个零运行时依赖、可在浏览器与 Node.js 运行的 CS2（反恐精英 2）统计库。其 `projection` 模块负责将“已冻结的轮次事实”序列化为一种**版本化、可持久化的单图足够统计量**——即 **v1 Projection**。它承担了以下职责：

- 把运行时内部的高开销 `PerformanceAccumulator`（含 `Set`、`Map`、原始字段）压缩为可 JSON 序列化的轻量对象；
- 提供跨多个图的投影聚合能力，直接复用冻结数据的最终计算路径，保证与 `aggregatePerformanceStats` 结果完全等价；
- 提供身份重映射（remapping）与会切分（scoping）操作，用于下游匿名化或按队伍筛选；
- 通过 `version` 字段与硬编码的常量 `PERFORMANCE_PROJECTION_VERSION` 实现向后兼容，为未来 v2 迁移预留扩展点。

该模块是连接“上游性能聚合结果”与“持久化/网络传输形态”的桥梁，同时作为下游消费方（如 RivalHub 的 PostgreSQL 存储层）读取固定位置数组（`q[]`）时的契约来源。

**章节来源**
- [README.md:1-40](file://packages/stats/README.md#L1-L40)
- [projection.ts:1-30](file://packages/stats/src/projection.ts#L1-L30)

## 项目结构

`projection` 模块位于 `packages/stats/src` 下，采用纯函数式组织，所有导出均通过顶层 index 统一再导出：

```mermaid
graph TB
    subgraph "packages/stats"
        IDX["index.ts<br/>统一 ESM 出口"]
        PROJ["projection.ts<br/>Projection 序列化/聚合/重映射"]
        PERF["performance.ts<br/>PerformanceAccumulator 构建/归一化"]
        TYPES["types.ts<br/>类型与常量"]
        RAT["ratio.ts<br/>比率样本 RatioSample"]
        AGG["aggregate-map.ts<br/>回合/经济聚合"]
    end

    PROJ --> PERF
    PROJ --> TYPES
    PERF --> TYPES
    PERF --> RAT
    IDX --> PROJ
    IDX --> PERF
    IDX --> TYPES
    IDX --> AGG
```

**图表来源**
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)
- [projection.ts:1-10](file://packages/stats/src/projection.ts#L1-L10)
- [performance.ts:1-30](file://packages/stats/src/performance.ts#L1-L30)

**章节来源**
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)
- [package.json:1-51](file://packages/stats/package.json#L1-L51)

## 核心组件

`projection` 模块对外暴露的核心 API 如下：

| 名称 | 类型 | 作用 |
| --- | --- | --- |
| `PERFORMANCE_PROJECTION_VERSION` | `number`（字面量 `1`） | 当前序列化协议的版本号，用于校验兼容性 |
| `collectPerformanceProjection(facts)` | 函数 | 输入 `PerformanceMapFacts`，输出 `PerformanceProjection` |
| `aggregatePerformanceProjections(projections, options?)` | 函数 | 合并多个 v1 投影，返回与 `aggregatePerformanceStats` 等价的 `PerformanceAnalytics` |
| `remapPerformanceProjection(projection, remap)` | 函数 | 对团队与玩家实体键做一对一替换重映射 |
| `scopePerformanceProjectionToTeam(projection, teamEntityKey)` | 函数 | 从完整图中裁出单个队伍的贡献，形成有损的单人队投影 |
| `PerformanceProjection` | 接口 | 可 JSON 持久化的投影数据载体 |
| `PerformanceProjectionIdentityRemap` | 接口 | 重映射策略描述（团队键 → 新键、玩家键 → 新键） |

**章节来源**
- [projection.ts:1-60](file://packages/stats/src/projection.ts#L1-L60)
- [projection.ts:296-346](file://packages/stats/src/projection.ts#L296-L346)

## 架构总览

下图展示从“冻结事实”到“持久化投影”再到“聚合解析”的完整链路：

```mermaid
flowchart TD
    Facts["PerformanceMapFacts<br/>冻结的玩家轮次事实"]
    Collect["collectPerformanceProjection()"]
    Acc["PerformanceAccumulator<br/>内部累加器（Set/Map）"]
    Pack["pack()/freeze()<br/>压缩为可 JSON 格式"]
    Projection["PerformanceProjection<br/>version / data.q[]"]
    Persist["持久化（PostgreSQL / JSON fixture）"]
    Thaw["thaw() restore()<br/>恢复为累加器"]
    Aggregate["aggregatePerformanceProjections()"]
    Finalize["finalizePerformanceAccumulator()"]
    Analytics["PerformanceAnalytics"]

    Facts --> Collect
    Collect --> Acc
    Acc --> Pack
    Pack --> Projection
    Projection --> Persist
    Persist --> Thaw
    Thaw --> Aggregate
    Aggregate --> Finalize
    Finalize --> Analytics
```

**图表来源**
- [projection.ts:296-346](file://packages/stats/src/projection.ts#L296-L346)
- [projection.ts:348-446](file://packages/stats/src/projection.ts#L348-L446)

## 详细组件分析

### 1）v1 Projection 的数据模型与历史演进背景

#### 为什么需要独立的 Projection 层？

- **内部数据结构不可 JSON 序列化**：`PerformanceAccumulator` 大量使用 `Set<string>`（如 `mapKeys`、`teamEntityKeys`、`rounds`）、`Map`（如 `players`、`teams`、`weapons`）。若直接存盘，无法跨进程/跨语言消费。
- **保留“足够统计量”而非原始事实**：投影只保存对最终结果充分的计数器集合，不再持有全部轮次行，从而显著降低持久化体积，但保留可逆重建能力。
- **协议固定，避免反序列化漂移**：数量字段被编码为**固定顺序的位置数组**（`[index, field0, field1, ...]`），写入方与读取方共同遵守同一顺序契约，任何新增字段都必须引入新版本而非原地改动。

#### 承载哪些旧版兼容字段？

- `version`：固定为 `PERFORMANCE_PROJECTION_VERSION`（当前为 `1`）。
- `semanticProfile` / `analysisVersion` / `mapKey` / `matchKey` / `mapName` / `teamEntityKeys`：用于下游路由、去重与标签查找。
- `data`：真正的压缩负载，内部结构包括：
  - `global` / `globalOpening`：全局共享切片与开球对抗转换；
  - `players`：玩家切片（含 `teamEntityKeys`、`slices`、`weapons`）；
  - `teams`：队伍切片；
  - `teamOpenings`：按队伍的开球对抗转换。

`data` 中的数值字段通过 `q[index, ...values]` 元组编码，`index` 来自模块内常量 `QUANTITY_SCHEMAS` 的**声明顺序**。这意味着 `combat`、`opening`、`trade`、`utility`、`objective`、`clutch` 六个分区的字段顺序本身就是协议的一部分。

**章节来源**
- [projection.ts:11-40](file://packages/stats/src/projection.ts#L11-L40)
- [projection.ts:41-95](file://packages/stats/src/projection.ts#L41-L95)

### 2）聚合函数入口

#### 输入数据结构

`collectPerformanceProjection` 接收 `PerformanceMapFacts`，其中关键子段包括：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `semanticProfile` | `string` | 语义轮廓，决定是否可聚合 |
| `analysisVersion` | `string` | 分析管线版本 |
| `mapKey` / `matchKey` / `mapName` | `string` | 地图/比赛级标识 |
| `teamEntityKeys` | `Record<TeamSlot, string>` | 两支队伍的身份键 |
| `playerRounds` | `PerformancePlayerRoundFact[]` | 玩家轮次事实（击杀/伤亡/助攻/伤害/道具/残局） |
| `objectives` | `PerformanceObjectiveFact[]` | 包点事件 |
| `playerWeapons` | `PerformancePlayerWeaponFact[]` | 武器杀与爆头杀 |

#### 内部计算步骤

1. **调用上游聚合器**：`collectPerformanceAccumulator([facts])` 把事实编译为 `PerformanceAccumulator`；
2. **压缩负载**：`pack(state)` 对 `global` / `globalOpening` / `players` / `teams` / `teamOpenings` 执行 `freeze()`；
3. **`freeze()` 递归规则**：
   - 标量（`null` / `string` / `number`）原样保留；
   - `Set` 根据字段名区分：`roundKeys` / `roundsWithOpening` 转为 `{ rounds: [整数序列] }`，其余转为 `{ set: [...] }`；
   - `Map` 转为 `{ entries: [[k, v], ...] }`；
   - 命中 `QUANTITY_SCHEMAS` 的字段被压成 `[schemaIndex, f0, f1, ...]` 的 `q` 元组；
   - 其他对象递归展开为普通键值对；
4. **组装投影**：包装 `version`、标识字段与压缩后的 `data`。

#### 输出 `PerformanceResult` 字段定义

`PerformanceProjection` 的输出字段约定见下表：

| 字段 | 类型 | 含义 |
| --- | --- | --- |
| `version` | `typeof PERFORMANCE_PROJECTION_VERSION` | 协议版本，必须是 `1` |
| `semanticProfile` | `string` | 语义轮廓 |
| `analysisVersion` | `string` | 分析版本 |
| `mapKey` | `string` | 唯一地图键 |
| `matchKey` | `string` | 所属比赛键 |
| `mapName` | `string` | 人类可读地图名 |
| `teamEntityKeys` | `Record<'teamA'|'teamB', string>` | 队伍身份 |
| `data` | `ProjectionValue` | 压缩后的累加器负载 |

**章节来源**
- [projection.ts:296-314](file://packages/stats/src/projection.ts#L296-L314)
- [projection.ts:100-180](file://packages/stats/src/projection.ts#L100-L180)
- [types.ts:112-150](file://packages/stats/src/types.ts#L112-L150)

### 3）重映射（remapping）规则

#### 新旧字段名对照表

重映射并非“字段名对齐”，而是**实体身份重命名**。协议中不区分新旧字段名，只提供两个映射函数：

| 输入 | 处理逻辑 |
| --- | --- |
| `teamEntityKey(teamEntityKey)` | 队伍维度重映射；返回非空字符串且不得重复 |
| `playerEntityKey(playerEntityKey, teamEntityKey)` | 玩家维度重映射，携带其所属队伍信息以支持上下文感知 |

#### 数值单位换算

v1 协议中的数值均为**原始计数或原始秒数**，不做百分比换算：

- 击杀/死亡/助攻/爆头 / 两次三连胜等计数类字段保持原值；
- `enemyBlindSeconds`、`teamBlindSeconds` 保持原始秒数；
- 比率由下游通过 `numerator` / `denominator` 自行计算（参见 `RatioSample` 的设计约定）；
- 因此不存在“分数→百分比”的单位换算环节，换算责任在消费者侧。

#### 缺失字段的降级默认值

- 当 `data` 中某数量位置为空或非数字时，`thaw()` 会抛出错误（“invalid quantity”、“unknown quantity schema”、“incomplete quantities”），而不是静默补零；
- 当 `teamEntityKeys` 缺少任一队、或队键不在 `storedTeams` 中时，`restore()` 报 “invalid map teams”；
- 当玩家缺少 `teamEntityKeys` / `weapons` 或包含多条队伍记录时，报 “invalid player accumulator” / “unknown player team”；
- 空输入（`projections = []`）由 `aggregatePerformanceProjections` 安全返回空累积状态，不会抛错。

**章节来源**
- [projection.ts:140-240](file://packages/stats/src/projection.ts#L140-L240)
- [projection.ts:348-446](file://packages/stats/src/projection.ts#L348-L446)
- [types.ts:24-35](file://packages/stats/src/types.ts#L24-L35)

### 4）版本兼容性

#### 向后兼容机制

- 所有读取路径首行即校验 `projection.version !== PERFORMANCE_PROJECTION_VERSION`，否则抛出 “unsupported version”；
- 由于 `q` 元组的 `index` 来源于不可变的 `QUANTITY_SCHEMAS` 常量数组，字段顺序变更必须伴随版本号升级，不能原地修改；
- `semanticProfile` 必须在聚合前保持一致，否则抛出 “mixed semantic profile”。

#### 与 v2 的迁移路径

- 若要引入 v2 协议，新增一个常量 `PERFORMANCE_PROJECTION_VERSION = 2 as const`，在 `restore()` 中分支处理新旧 `version`；
- 不建议原地删除已有 `QUANTITY_SCHEMAS` 条目；应保留旧 schema 以保持反向兼容读取；
- 输出侧增加 `analysisVersion` 以便消费方区分数据来源差异，已在 v1 中提供该字段；
- 迁移验证建议沿用现有测试风格：用 `expectEquivalent` 对比 v1 投影还原结果与原生 `aggregatePerformanceStats` 的结果一致性。

**章节来源**
- [projection.ts:22-40](file://packages/stats/src/projection.ts#L22-L40)
- [projection.ts:201-230](file://packages/stats/src/projection.ts#L201-L230)
- [performance.test.ts:150-200](file://packages/stats/test/performance.test.ts#L150-L200)

### 5）Fixture 说明与验证用例结构

`fixtures/performance-projection-v1.json` 是一份来自生产环境的 v1 投影样本，结构分为两层：

| 顶层字段 | 用途 |
| --- | --- |
| `source.origin` | 数据来源（RivalHub PostgreSQL 17） |
| `source.projectionVersion` | 上游生成器版本 |
| `source.persistedAt` | 持久化时间戳 |
| `source.anonymization` | 匿名化方式说明 |
| `projection` | 实际的 `PerformanceProjection` 载荷 |

`projection.data.global` 中的每个分区都以 `q` 元组形式存在，例如：

- `data.global.trade.q` → 长度为 5 的数组，索引 `2` 对应 `trade` schema；
- `data.global.clutch.q` → 长度 13 的数组，索引 `5` 对应 `clutch` schema；
- `data.global.opening.q`、`data.global.utility.q`、`data.global.objective.q` 同理；
- `data.global.roundKeys.rounds` → 圆整序号列表；
- `data.globalOpening.roundsWithOpening.rounds` → 有效开球对抗轮次列表。

验证测试位于 `performance.test.ts`，覆盖以下断言要点：

1. **往返一致性**：`collectPerformanceProjection(facts)` 的 `JSON.parse(JSON.stringify(...))` 后仍能正确还原；
2. **等价性**：`aggregatePerformanceProjections([restored])` 与 `aggregatePerformanceStats([facts])` 结果相等；
3. **多地图聚合**：三张地图投影合并后与直 aggregating 三条事实等价；
4. **排序稳定性**：投影数组正反序均得到相同结果；
5. **身份重映射**：队伍与玩家键均可替换且不破坏计数。

**章节来源**
- [performance-projection-v1.json:1-80](file://packages/stats/test/fixtures/performance-projection-v1.json#L1-L80)
- [performance.test.ts:1-60](file://packages/stats/test/performance.test.ts#L1-L60)
- [performance.test.ts:150-200](file://packages/stats/test/performance.test.ts#L150-L200)

### 6）与其他模块的集成关系

`projection` 模块的典型上游是 `performance` 模块，下游指向消费方（数据库、报表或可视化组件）：

```mermaid
graph LR
    PFacts["PerformanceMapFacts"]
    COLLECT["collectPerformanceProjection"]
    PERF["performance.ts<br/>collectPerformanceAccumulator"]
    PROJ["projection.ts<br/>v1 Projection"]
    AGG["aggregatePerformanceProjections"]
    FINALIZE["performance.ts<br/>finalizePerformanceAccumulator"]
    OUT["PerformanceAnalytics"]
    FIXTURE["fixtures/performance-projection-v1.json"]
    TESTS["performance.test.ts"]

    PFacts --> COLLECT
    COLLECT --> PERF
    COLLECT --> PROJ
    FIXTURE --> AGG
    PROJ --> AGG
    AGG --> FINALIZE
    FINALIZE --> OUT
    TESTS --> COLLECT
    TESTS --> AGG
```

**图表来源**
- [index.ts:1-10](file://packages/stats/src/index.ts#L1-L10)
- [projection.ts:296-346](file://packages/stats/src/projection.ts#L296-L346)

此外，`aggregate-map.ts` 与 `ratio.ts` 同属 stats 包的同级模块：前者负责回合/经济/阵营维度的聚合，后者计算 `RatioSample`。它们不直接导入 `projection`，但共享 `types.ts` 中的类型定义。

**章节来源**
- [index.ts:1-10](file://packages/stats/src/index.ts#L1-L10)
- [aggregate-map.ts:1-20](file://packages/stats/src/aggregate-map.ts#L1-L20)
- [types.ts:1-20](file://packages/stats/src/types.ts#L1-L20)

### 7）错误处理

模块的错误处理遵循“**严格校验 + 明确上下文**”的原则，所有失败路径通过 `fail(message)` 抛出 `Error`：

| 触发条件 | 错误消息 | 抛出位置 |
| --- | --- | --- |
| 非对象或非 v1 版本 | `Unsupported version` | `restore()` |
| 必填字段缺失 | `missing <field>` | `restore()` |
| 实体累加器不是 Map | `invalid entity accumulators` | `restore()` |
| 队伍键数量或内容非法 | `invalid map teams` | `restore()` |
| 玩家缺少队伍/武器 | `invalid player accumulator` | `restore()` |
| 玩家所属队伍不存在 | `unknown player team` | `restore()` |
| 数量字段异常 | `invalid quantity` / `unknown quantity schema` / `incomplete quantities` | `thaw()` |
| `rounds` 序列无效 | `invalid round sequence` / `duplicate round sequence` | `thaw()` |
| `set` 身份重复或非法 | `invalid identity set` / `duplicate identity` | `thaw()` |
| 键值对非法 | `invalid keyed accumulator` / `duplicate accumulator key` | `thaw()` |
| 累加器合并类型不兼容 | `incompatible accumulators` | `merge()` |
| 投影数组出现重复 mapKey | `duplicate mapKey <key>` | `aggregatePerformanceProjections()` |
| semanticProfile 不一致 | `mixed semantic profile` | `aggregatePerformanceProjections()` |
| 重映射后键非空/冲突 | `remap must preserve distinct non-empty identities within a map` | `remapPerformanceProjection()` |
| 重映射引用未知队伍 | `weapon references an unknown team` / `player references an unknown team` | `remapPerformanceProjection()` |
| 队伍不属于本图 | `team does not belong to map` | `scopePerformanceProjectionToTeam()` |
| 不支持的值 | `unsupported accumulator value` | `freeze()` |

诊断建议：当消费方收到错误时，应连同 `mapKey`、`matchKey`、`mapName`、`teamEntityKeys` 与 `data` 的 `global` 前几项一同上报，以便快速定位是哪个分区的哪个索引位置损坏。

**章节来源**
- [projection.ts:96-240](file://packages/stats/src/projection.ts#L96-L240)
- [projection.ts:348-446](file://packages/stats/src/projection.ts#L348-L446)

## 依赖关系分析

```mermaid
classDiagram
    class PerformanceProjection {
        +number version
        +string semanticProfile
        +string analysisVersion
        +string mapKey
        +string matchKey
        +string mapName
        +Record~TeamSlot,string~ teamEntityKeys
        +ProjectionValue data
    }

    class PerformanceProjectionIdentityRemap {
        +function teamEntityKey()
        +function playerEntityKey()
    }

    class PerformanceAccumulator {
        +Set~string~ mapKeys
        +Set~string~ matchKeys
        +string semanticProfile
        +Set~string~ analysisVersions
        +MutableSharedSlice global
        +MutableOpeningConversion globalOpening
        +Map players
        +Map teams
        +Map maps
        +Map globalWeapons
        +Map teamOpenings
    }

    class ProjectionValue {
        <<interface>>
        string
        number
        null
        array
        object
    }

    PerformanceProjection --> ProjectionValue : "data"
    PerformanceProjectionIdentityRemap ..> PerformanceProjection : "作用于"
    PerformanceAccumulator --> ProjectionValue : "freeze() 产出"
```

**图表来源**
- [projection.ts:22-40](file://packages/stats/src/projection.ts#L22-L40)
- [performance.ts:155-175](file://packages/stats/src/performance.ts#L155-L175)

**章节来源**
- [projection.ts:22-40](file://packages/stats/src/projection.ts#L22-L40)
- [performance.ts:155-175](file://packages/stats/src/performance.ts#L155-L175)

## 性能考量

- **压缩比**：`freeze()` 把 `Set`/`Map` 转为紧凑数组/键值对，并将高基数字段（combat/opening/trade/utility/objective/clutch）折叠为位置数组，显著减少 JSON 体积。
- **合并复杂度**：`merge()` 为 O(n) 线性合并计数器、O(k) 集合 union，以及深度递归的对象融合；`pack()` 与 `restore()` 均为 O(n)。
- **聚合排序**：`aggregatePerformanceProjections()` 先按 `mapKey` 排序再逐个 `restore` 合并，确保多图结果稳定；对重复 `mapKey` 和 `semanticProfile` 不一致会提前短路并报错，避免无意义计算。
- **内存友好**：`pack()` 显式丢弃重复的 map/weapon 汇总与单图元数据，只保留对最终结果足够的“足够统计量”。

[本节为通用指导，不直接分析具体源文件]

## 故障排查指南

- **投影版本不符**：检查上游是否在未同步 `PERFORMANCE_PROJECTION_VERSION` 的情况下升级了 `QUANTITY_SCHEMAS`；修复方式是引入新版本号。
- **quantity 不全**：通常因下游手动编辑 fixture 丢掉了某个位置值；核对 `q` 长度与 `QUANTITY_SCHEMAS` 中对应 schema 的字段数是否一致。
- **重复队伍键**：重映射后出现重复键会触发失败；确保 `teamEntityKey` 映射为注入，并在全图范围内保持唯一。
- **队伍不属于图**：调用 `scopePerformanceProjectionToTeam` 时传入的键不在 `projection.teamEntityKeys` 中；应先列出来自 `teamEntityKeys` 的有效选项。
- **semanticProfile 混合**：跨不同语义轮廓的数据不应参与同一批投影聚合；应在投递前做 `semanticProfile` 分组。
- **调试入口**：通过 `scripts/smoke-stats.mjs` 验证打包产物是否暴露 `PERFORMANCE_PROJECTION_VERSION` 与四个公共函数，确认外部消费者可正常 import。

**章节来源**
- [smoke-stats.mjs:100-170](file://scripts/smoke-stats.mjs#L100-L170)
- [projection.ts:201-240](file://packages/stats/src/projection.ts#L201-L240)
- [projection.ts:348-446](file://packages/stats/src/projection.ts#L348-L446)

## 结论

v1 Projection 是 `@cs2-toolkit/stats` 中承担“可序列化足够统计量”的关键层。它以固定位置的 `q[]` 数组固化协议契约，既保证了与内部 `PerformanceAccumulator` 之间可逆重建的一致性，也为未来的 v2 升级提供了清晰的版本隔离边界。其设计要点可归纳为：

- 以 `PERFORMANCE_PROJECTION_VERSION` 作为协议断言点；
- 所有缺失字段走**失败快退**而非静默降级，便于尽早暴露数据损伤；
- 通过 `semanticProfile` 聚合门禁与 `mapKey` 去重保证多投影视角的干净合并；
- 通过 `remap` 与 `scope` 两类函数解耦下游的匿名化与筛选需求；
- 借助 `performance.test.ts` 与 `fixtures/performance-projection-v1.json` 建立端到端黄金值守护。

## 附录

### API 速查

| 方法 | 入参 | 返回值 | 备注 |
| --- | --- | --- | --- |
| `collectPerformanceProjection` | `PerformanceMapFacts` | `PerformanceProjection` | 单图压缩 |
| `aggregatePerformanceProjections` | `readonly PerformanceProjection[]`, `{ labels? }` | `PerformanceAnalytics` | 多图合并，语义轮廓需一致 |
| `remapPerformanceProjection` | `PerformanceProjection`, `IdentityRemap` | `PerformanceProjection` | 队伍与玩家键一对一替换 |
| `scopePerformanceProjectionToTeam` | `PerformanceProjection`, `teamEntityKey` | `PerformanceProjection` | 有损单人队裁剪 |
| `PERFORMANCE_PROJECTION_VERSION` | — | `1` | 协议版本号 |

### 常见场景示例（代码片段路径）

- 投影构造与持久化往返：参见 [performance.test.ts:150-170](file://packages/stats/test/performance.test.ts#L150-L170)
- 多图投影聚合：参见 [performance.test.ts:171-200](file://packages/stats/test/performance.test.ts#L171-L200)
- 外部 ESM 消费 smoke 脚本：参见 [smoke-stats.mjs:110-170](file://scripts/smoke-stats.mjs#L110-L170)

[本节为参考指引，不直接分析具体源文件]