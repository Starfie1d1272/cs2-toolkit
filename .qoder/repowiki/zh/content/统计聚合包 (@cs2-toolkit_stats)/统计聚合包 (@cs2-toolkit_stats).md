# 统计聚合包 (@cs2-toolkit/stats)

<cite>
**本文引用的文件**
- [package.json](file://packages/stats/package.json)
- [README.md](file://packages/stats/README.md)
- [index.ts](file://packages/stats/src/index.ts)
- [types.ts](file://packages/stats/src/types.ts)
- [ratio.ts](file://packages/stats/src/ratio.ts)
- [aggregate-map.ts](file://packages/stats/src/aggregate-map.ts)
- [performance.ts](file://packages/stats/src/performance.ts)
- [projection.ts](file://packages/stats/src/projection.ts)
- [round-stats.test.ts](file://packages/stats/test/round-stats.test.ts)
- [performance.test.ts](file://packages/stats/test/performance.test.ts)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能与内存注意事项](#性能与内存注意事项)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)
10. [附录：类型、入口与测试参考](#附录类型入口与测试参考)

## 简介

`@cs2-toolkit/stats` 是一个零运行时依赖的 Counter-Strike 2 统计聚合包。它不解析 demo 文件，也不实现产品级身份映射规则；消费方负责上游数据采集、demo/GSI 解析与身份策略，本包负责对“冻结事实”执行不可变的增量聚合、派生比率与 v1 投影序列化。

包的公开语义可以概括为四类职责：

1. **回合与经济事实聚合**：根据 `RoundFact` 累计回合胜负、T/CT 结果、手枪局样本、Round 2 转破经济、经济对抗全枪以及可选的人头优势计数。
2. **选手表现聚合**：从冻结的玩家回合、目标事件和武器击杀事实中，累计战斗、开局决斗、交易补枪、残局、道具使用和起爆点行为。
3. **v1 Projection**：把一次性足够累加器序列化为可跨进程持久化的 JSON 结构，并提供合并、重映射和单队限定操作。
4. **比率样本封装**：所有胜率字段统一使用带分子、分母和浮点比值的 `RatioSample`，使消费端可以同时显示有效性和样本容量。

包声明无外部运行时依赖，只依赖 TypeScript 类型，并通过单一 ESM 入口导出公共 API。

**小节来源**
- [package.json:1-24](file://packages/stats/package.json#L1-L24)
- [README.md:1-14](file://packages/stats/README.md#L1-L14)

## 项目结构

`stats` 子包按功能分层组织源码：

| 文件 | 责任 |
|---|---|
| `src/index.ts` | 统一导出函数与类型，不引入业务逻辑以外的模块 |
| `src/types.ts` | 事实输入、中间结构与最终输出类型的权威定义 |
| `src/ratio.ts` | 唯一的数值比率计算函数 |
| `src/aggregate-map.ts` | 地图级回合、经济与可选人头优势统计 |
| `src/performance.ts` | 玩家、队伍、全局层面的表现统计与 v1 内部累加器 |
| `src/projection.ts` | v1 投影序列化、恢复、合并、重映射和团队限定 |
| `test/round-stats.test.ts` | 回合、经济、手枪局、T/CT 切换与汇总边界测试 |
| `test/performance.test.ts` | 表现统计、投影往返、多图聚合及身份重映射测试 |

```mermaid
graph TB
  Index["src/index.ts<br/>统一入口"] --> Types["src/types.ts<br/>类型契约"]
  Index --> AggregateMap["src/aggregate-map.ts<br/>回合与经济聚合"]
  Index --> Performance["src/performance.ts<br/>表现统计累加器"]
  Index --> Projection["src/projection.ts<br/>v1 投影"]
  Projection --> Performance
  AggregateMap --> Ratio["src/ratio.ts<br/>ratioSample"]
  Performance --> Ratio
  AggregateMap --> Types
  Performance --> Types
  Projection --> Types
  RoundStatsTest["test/round-stats.test.ts"] --> AggregateMap
  PerformanceTest["test/performance.test.ts"] --> Performance
  PerformanceTest --> Projection
```

**图示来源**
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)
- [types.ts:1-200](file://packages/stats/src/types.ts#L1-L200)
- [aggregate-map.ts:1-30](file://packages/stats/src/aggregate-map.ts#L1-L30)
- [performance.ts:1-75](file://packages/stats/src/performance.ts#L1-L75)
- [projection.ts:1-35](file://packages/stats/src/projection.ts#L1-L35)
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)

**小节来源**
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)
- [package.json:25-51](file://packages/stats/package.json#L25-L51)

## 核心组件

### 比率样本：ratio.ts

`ratioSample` 是包的数值根。它同时记录分子、分母和浮点值；当分母为零时返回 `null`，从而允许下游图表和看板区分“确实为零”与“尚无样本”。

这种设计让回合胜率、手枪局胜率、经济对抗胜率、残局胜率、命中率、道具率等派生指标共享同一解释规则。

**小节来源**
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)
- [types.ts:22-26](file://packages/stats/src/types.ts#L22-L26)

### 地图与回合聚合：aggregate-map.ts

该模块读取 `MapRoundFacts.rounds`，维护可变临时计数，最后通过 `finalizeTeam` 生成只读统计。

关键常量集中定义在文件顶部，包括两队标识、T/CT 两侧、经济分类和四人至五人差的人头优势键。它们既是遍历顺序保障，也用于 `satisfies` 约束类型一致性。

主要过程包括：

| 阶段 | 行为 |
|---|---|
| 初始化 | 为双方队伍创建零初始计数，避免空对象导致分支判断复杂化 |
| 逐行累计 | 更新队伍回合数、胜场、T/CT、手枪、Round 2、经济对抗与可选人头优势 |
| 派生指标 | 计算侧胜率、pistol 胜率、Round 2 转换与破解比率，并推导 `ecoSemiUpset` |
| 终值化 | 复制中间结构，生成新的 `RatioSample`，保证调用方无法修改内部计数 |
| 跨地图聚合 | 通过实体键合并队伍维度，再组合全局统计与地图清单 |

Round 2 转换和破解机会要求下一行的 `roundNumber` 连续递增。Pistol 机会要求双方本轮都被标注为 `pistol`。经济对抗只在一边属于 `eco`/`semi`/`force` 而另一边为 `full` 时计入。

**小节来源**
- [aggregate-map.ts:1-85](file://packages/stats/src/aggregate-map.ts#L1-L85)
- [aggregate-map.ts:120-205](file://packages/stats/src/aggregate-map.ts#L120-L205)
- [round-stats.test.ts:1-40](file://packages/stats/test/round-stats.test.ts#L1-L40)

### 表现统计：performance.ts

#### TEAM_SLOTS 与 CLUTCH_KEYS

`TEAM_SLOTS` 固定为 `[teamA, teamB]`，是队伍归属校验、反向队伍查找和 map validation 的核心索引。`CLUTCH_KEYS` 固定为 `'1' | '2' | '3' | '4' | '5'`，表示一名存活对手数量；它是残局拆分维度的公开接口和压缩写入位置。

这两个常量使残局拆分、队伍校验、键排序和序列化路径保持单一点维护。

#### mutable 中间结构

`PerformanceAccumulator` 是面向输入的一次性累加器。它保存集合语义的 identity（`Set`）和键值聚合（`Map`），并在最终化后产出只读摘要。

| 类型 | 用途 |
|---|---|
| `MutableCombat` | 累计击杀、死亡、助攻、伤害、爆头以及二至五杀回合数 |
| `MutableOpening` | 统计首杀、首发死亡，以及在首局胜或败后的回合胜场 |
| `MutableOpeningConversion` | 使用 `Set<string>` 去重含已验证开局决斗的回合，并统计攻守两侧转换与翻盘 |
| `MutableTrade` | 累计补枪击杀、被补枪死亡、首阵亡补枪和死亡 |
| `MutableClutch` | 累计残局尝试与胜利，并按存活对手数拆分成功率和尝试次数 |
| `MutableObjective` | 累计埋包、拆包、成功转化及已知埋包机会 |
| `MutablePlayerSlice` | 包含共同切片与战斗、KAST、生存、武器及样本覆盖 |
| `MutableTeam` | 按队伍聚合地图、对局、切面和全局武器桶 |
| `MutableMap` | 汇总地图级别的 shared 与打开开局的去重回合 |

`ratioSample` 在 `finalPerformanceSummary` 路径中生成最终的公开比率。开放式的内部 `MutableRatioSample` 只在合并时使用，对外始终发布不可变 `RatioSample`。

#### 数据验证

`validateMapFacts` 承担主要职责：

1. 检查 map 元信息和队伍实体。
2. 确保每轮同一玩家只出现一次。
3. 保证同一地图内玩家队伍不迁移。
4. 验证同队两侧相反、赢家唯一。
5. 要求开局决斗必须成对存在且属于对方队伍。
6. 将 weapon 事实回查玩家-队伍映射。

如果上游 demo 或证据管线提供的关系不正确，验证会抛出错误。文档注释明确指出，`survived` 与死亡、`clutch` 结果与回合结果之间的关系由 Core/Evidence QA 拥有；本模块不做二次推导，以避免出现两个语义所有者。

```mermaid
flowchart TD
  Start["收集性能事实"] --> Validate["验证地图、队伍、回合与武器事实"]
  Validate --> Valid{"验证通过?"}
  Valid -->|"否"| Error["抛出无效事实错误"]
  Valid -->|"是"| BuildAccumulator["构建 PerformanceAccumulator"]
  BuildAccumulator --> Derive["派生战斗、开局、交易、残局、道具、目标样本"]
  Derive --> Finalize["生成不可变 PerformanceAnalytics"]
  Finalize --> End(["输出统计数据"])
  Error --> End
```

**图示来源**
- [performance.ts:201-440](file://packages/stats/src/performance.ts#L201-L440)
- [performance.ts:580-700](file://packages/stats/src/performance.ts#L580-L700)

**小节来源**
- [performance.ts:20-75](file://packages/stats/src/performance.ts#L20-L75)
- [performance.ts:76-125](file://packages/stats/src/performance.ts#L76-L125)
- [performance.ts:201-440](file://packages/stats/src/performance.ts#L201-L440)
- [performance.ts:700-790](file://packages/stats/src/performance.ts#L700-L790)

### v1 Projection：projection.ts

v1 投影的目标是把足够统计量打包为稳定的 JSON 格式，便于缓存、分发和离线合并。

主要流程：

1. `collectPerformanceProjection` 复用 `collectPerformanceAccumulator` 得到内部累加器，再用 `pack` 做投影裁剪。
2. `freeze` 把 `Set` 转换为 `{ rounds }` 或 `{ set }`，把 `Map` 转换为 `[key, value]` 条目数组，并把受数量schema控制的对象转为 `{ q: [schemaIndex, ...values] }`。
3. `restore` 用 `thaw` 逆向还原 `Set`、`Map`、数量和键映射。
4. `merge` 递归合并数字、集合、键值对象、队伍和玩家累加器。
5. `aggregatePerformanceProjections` 校验重复 mapKey 和语义剖面，然后交给同一 `finalizePerformanceAccumulator` 生成最终 `PerformanceAnalytics`。
6. `remapPerformanceProjection` 把队伍和玩家身份映射为新的稳定键，同时重写武器中的玩家和队伍引用。
7. `scopePerformanceProjectionToTeam` 以损失方式为单队创建子投影；未选择的队伍保留空样例，但不会重建真实对手数据。

`QUANTITY_SCHEMAS` 中 combat、opening、trade、utility、objective、clutch 的顺序是 wire format 的一部分，因此不应调整字段顺序，除非制定新投影版本。

```mermaid
sequenceDiagram
  participant Caller as "调用方"
  participant Collect as "collectPerformanceProjection"
  participant Pack as "pack / freeze"
  participant Restore as "restore / thaw"
  participant Aggregate as "aggregatePerformanceProjections"
  participant Finalize as "finalizePerformanceAccumulator"

  Caller->>Collect: 传入 MapFacts
  Collect->>Finalize: collect 并进入内部累加器
  Collect->>Pack: 裁剪非投影必要字段
  Pack-->>Caller: 输出 version + data
  Caller->>Restore: 反序列化为投影
  Restore->>Aggregate: 逐个恢复状态
  Aggregate->>Finalize: 合并后生成相同 PerformanceAnalytics
  Caller->>Finalize: 也可直接聚合原始 Frozen Facts
```

**图示来源**
- [projection.ts:1-35](file://packages/stats/src/projection.ts#L1-L35)
- [projection.ts:36-90](file://packages/stats/src/projection.ts#L36-L90)
- [projection.ts:91-190](file://packages/stats/src/projection.ts#L91-L190)
- [projection.ts:346-446](file://packages/stats/src/projection.ts#L346-L446)
- [performance.ts:120-155](file://packages/stats/src/performance.ts#L120-L155)

**小节来源**
- [projection.ts:36-200](file://packages/stats/src/projection.ts#L36-L200)
- [projection.ts:201-260](file://packages/stats/src/projection.ts#L201-L260)
- [projection.ts:261-345](file://packages/stats/src/projection.ts#L261-L345)

## 架构总览

下图展示上游冻结事实到最终输出的一条主线。`ratio.ts` 位于底层；`aggregate-map.ts` 和 `performance.ts` 共享它；`projection.ts` 通过复现 `performance.ts` 的内部累加器与最终化流程，保证 JSON 往返结果与直接聚合一致。

```mermaid
graph LR
  Upstream["上游冻结事实<br/>RoundFact / PerformanceMapFacts"] --> AggregateMap["aggregate-map.ts"]
  Upstream --> Performance["performance.ts"]
  Performance --> Projection["projection.ts"]
  AggregateMap --> Ratio["ratio.ts"]
  Performance --> Ratio
  AggregateMap --> RoundOutput["回合与经济统计"]
  Performance --> PerfOutput["表现统计"]
  Projection --> ProjOutput["v1 投影"]
```

**图示来源**
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)
- [aggregate-map.ts:1-30](file://packages/stats/src/aggregate-map.ts#L1-L30)
- [performance.ts:1-75](file://packages/stats/src/performance.ts#L1-L75)
- [projection.ts:1-25](file://packages/stats/src/projection.ts#L1-L25)

## 详细组件分析

### aggregate-map.ts：地图、回合与经济聚合

#### 设计思路

模块首先准备零初始结构，随后用小型辅助函数进行加法与终值化。这种做法的优点是：

- 初始化逻辑集中，新增维度只需增加常量、初始化和终值三步。
- 中间结构为普通 JavaScript 对象，减少不必要的类实例开销。
- 终值函数显式创建新对象，避免意外污染调用方数据。

#### 经济口径

| 指标 | 触发条件 | 统计方式 |
|---|---|---|
| `pistol` | 双方本轮经济标签都是 `pistol` | 胜者获得一次机会与一场胜利 |
| Round 2 conversion | `roundNumber` 相邻且上一回合为 pistol 赢方 | 当前回合作为转换机会，输方为破解机会 |
| economyVsFull | 一方为 `eco`/`semi`/`force`，另一方为 `full` | 弱势方记录机会与结果 |
| `ecoSemiUpset` | 弱经济类别 | 把 `eco` 和 `semi` 的机会与胜利相加 |
| manAdvantage | 可由 `MapRoundFacts.manAdvantage` 提供 | 按四人或三人劣势枚举累积 |

`deriveEcoSemiUpset` 不是独立统计项，而是从已有经济计数派生的视图，进一步降低不一致概率。

#### 数据结构示意

```mermaid
classDiagram
  class MutableCount {
    +opportunities : number
    +wins : number
  }

  class MutableTeam {
    +rounds : number
    +roundWins : number
    +sideWins : Record
    +pistol : MutableCount
    +round2 : object
    +economyVsFull : Record
  }

  class TeamRoundStats {
    +rounds : number
    +roundWins : number
    +roundWinRate : RatioSample
    +sideWins : Record
    +sideWinRates : Record
    +pistol : WinLossCount
    +pistolWinRate : RatioSample
    +round2 : object
    +economyVsFull : Record
    +economyVsFullWinRates : Record
    +ecoSemiUpset : WinLossCount
    +ecoSemiUpsetWinRate : RatioSample
  }

  class RoundStats {
    +roundCount : number
    +sideWins : Record
    +sideWinRates : Record
    +teams : Record
    +pistolSides : Record
    +pistolSideWinRates : Record
  }

  class ManAdvantageCounts {
    +opportunities : number
    +wins : number
  }

  class ManAdvantageRates {
    +value : RatioSample
  }

  MutableCount --> TeamRoundStats : "贡献"
  MutableTeam --> TeamRoundStats : "终值化"
  TeamRoundStats --> RatioSample : "使用"
  ManAdvantageCounts --> ManAdvantageRates : "派生"
  RoundStats --> TeamRoundStats : "聚合"
```

**图示来源**
- [aggregate-map.ts:20-75](file://packages/stats/src/aggregate-map.ts#L20-L75)
- [types.ts:27-115](file://packages/stats/src/types.ts#L27-L115)
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)

#### 典型处理流程

```mermaid
flowchart TD
  Input["MapRoundFacts.rounds"] --> Iterate["逐回合迭代"]
  Iterate --> Update["更新双方队伍计数"]
  Update --> NextRound{"存在下一行?"}
  NextRound -->|"是"| Advance["比较 roundNumber"]
  Advance --> Economy["判定经济分类"]
  Economy --> Loop["继续下一回合"]
  NextRound -->|"否"| Finalize["计算胜率、回合赢率、经济比率和破换率"]
  Loop --> Iterate
  Finalize --> Output["RoundStats"]
```

**图示来源**
- [aggregate-map.ts:80-205](file://packages/stats/src/aggregate-map.ts#L80-L205)

**小节来源**
- [aggregate-map.ts:1-205](file://packages/stats/src/aggregate-map.ts#L1-L205)
- [types.ts:27-180](file://packages/stats/src/types.ts#L27-L180)
- [round-stats.test.ts:40-180](file://packages/stats/test/round-stats.test.ts#L40-L180)

### performance.ts：表现累加器与 ratioSample 应用

#### 输入模型

`PerformanceMapFacts` 包含语义剖面、分析版本、地图标识、队伍实体键，以及三组事实：

- `playerRounds`：每玩家每回合的战斗、道具、残局、首阵、KAST、生存与 `openingDuel`。
- `objectives`：埋包与拆包，可选择关联玩家和队伍。
- `playerWeapons`：武器击杀和爆头击杀。

这些事实已是上游加工过的冻结事实。消费方应保证身份稳定和关系正确，模块本身不做 demo 解析，也不推断历史上未出现的玩家阵容。

#### 比率样本的应用位置

`ratioSample` 被广泛用于以下公开指标：

- 每回合击杀、死亡、助攻、伤害。
- 爆头率。
- 开局成功率和尝试率。
- 首阵胜后获胜率、首阵败后翻盘率。
- 补枪率和死亡补枪比。
- 残局成功率、频率和各存活对手数拆分。
- 道具每秒与每次投掷率。
- 起爆点转化率。

**小节来源**
- [performance.ts:76-125](file://packages/stats/src/performance.ts#L76-L125)
- [types.ts:201-435](file://packages/stats/src/types.ts#L201-L435)
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)

### projection.ts：v1 聚合与重映射流程

#### 序列化的权衡

`freeze` 选择对数量型结构使用固定位置数组，而不是完整字段对象。这样可以在 JSON 体积上压缩高频字段，同时把字段语义交给 `QUANTITY_SCHEMAS` 管理。

代价是字段顺序成为协议一部分，不能为了美观随意调整名称。测试中使用 `JSON.parse(JSON.stringify(...))` 模拟网络传输后再合并，确保流式格式与内存结构等价。

#### 关键 API 职责

| 导出函数 | 职责 |
|---|---|
| `collectPerformanceProjection` | 由 `PerformanceMapFacts` 构造一个可持久化的投影 |
| `aggregatePerformanceProjections` | 合并多个 v1 投影，并复用 `PerformanceAccumulator` 的终值化逻辑 |
| `remapPerformanceProjection` | 在不合并地图的前提下变换队伍和玩家标识 |
| `scopePerformanceProjectionToTeam` | 从完整投影生成有损的单队投影 |

#### 重映射约束

重映射要求映射结果仍是长度大于零的字符串，并且同一地图内的结果标识不能冲突。武器中的玩家和队伍键会被同步重写，否则会出现孤立引用。

```mermaid
flowchart TD
  Load["加载 frozen Projection"] --> Thaw["thaw 还原 Set、Map 与数量"]
  Thaw --> Restore["restore 构造内部累加器"]
  Restore --> Merge{"是否还有待合并投影?"}
  Merge -->|"是"| MergeState["merge 累积器"]
  MergeState --> Thaw
  Merge -->|"否"| Finalize["finalizePerformanceAccumulator"]
  Finalize --> Output["PerformanceAnalytics"]
```

**图示来源**
- [projection.ts:91-190](file://packages/stats/src/projection.ts#L91-L190)
- [projection.ts:261-345](file://packages/stats/src/projection.ts#L261-L345)

**小节来源**
- [projection.ts:1-446](file://packages/stats/src/projection.ts#L1-L446)
- [performance.test.ts:1-200](file://packages/stats/test/performance.test.ts#L1-L200)

### types.ts：类型契约

`types.ts` 定义了三类主要契约：

1. **输入事实**：如 `RoundFact`、`MapRoundFacts`、`PerformanceMapFacts`、`PerformancePlayerRoundFact`、`PerformanceObjectiveFact`、`PerformancePlayerWeaponFact`。
2. **中间与派生结构**：如 `RatioSample`、`WinLossCount`、`ManAdvantageCounts`、`SideSlices<T>`。
3. **输出统计**：如 `RoundStats`、`MapRoundSummary`、`MapStatsAnalytics`、`PerformanceAnalytics`、`PerformancePlayerSummary`、`PerformanceTeamSummary`、`WeaponSummary`、`WeaponStatsAnalytics`。

`RatioSample` 是最基础的统计原语。它的存在使下游能够区分空样本与真实比率，而不必依靠约定特殊值来表示缺失。

**小节来源**
- [types.ts:1-435](file://packages/stats/src/types.ts#L1-L435)
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)

### 端到端使用示例

#### 回合与经济聚合

测试文件使用简化的工厂函数生成四到八条 `RoundFact`，然后分别调用：

1. `collectRoundStats(rounds)` 获取单张地图的回合统计。
2. `aggregateMapStats([mapFacts])` 完成跨地图、按队伍实体聚合。
3. 从 `analytics.teams` 取出某队的 `pistol`、`round2.conversionRate`、`economyVsFull.eco` 与 T/CT 胜率。

此模式适合演示：pistol 局、next-round conversion 和 eco 对 full buy 的结果如何在同一套类型体系下统一表达。

#### v1 投影往返

`performance.test.ts` 的做法包括：

1. 构造 `PerformanceMapFacts`。
2. 调用 `collectPerformanceProjection` 生成投影。
3. 用 `JSON.parse(JSON.stringify(...))` 模拟序列化。
4. 调用 `aggregatePerformanceProjections` 合并投影。
5. 断言结果与直接 `aggregatePerformanceStats(facts)` 的输出等价。

这是包设计的核心验收条件之一：JSON 层不得改变数值语义。

**小节来源**
- [round-stats.test.ts:1-200](file://packages/stats/test/round-stats.test.ts#L1-L200)
- [performance.test.ts:1-200](file://packages/stats/test/performance.test.ts#L1-L200)
- [README.md:23-65](file://packages/stats/README.md#L23-L65)

## 依赖关系分析

包内部依赖十分克制：

| 模块 | 依赖 |
|---|---|
| `aggregate-map.ts` | `types.ts`、`ratio.ts` |
| `performance.ts` | `types.ts`、`ratio.ts` |
| `projection.ts` | `performance.ts`、`types.ts` |
| `index.ts` | 三个业务模块和 `types.ts` |
| `ratio.ts` | 仅 `types.ts` |

`package.json` 的 `dependencies` 为空，说明运行时无 npm 依赖。TypeScript 编译期类型不参与运行时依赖图。

```mermaid
graph TD
  A["package.json"] --> B["src/index.ts"]
  B --> C["src/types.ts"]
  B --> D["src/aggregate-map.ts"]
  B --> E["src/performance.ts"]
  B --> F["src/projection.ts"]
  D --> C
  D --> G["src/ratio.ts"]
  E --> C
  E --> G
  F --> E
  F --> C
```

**图示来源**
- [package.json:1-51](file://packages/stats/package.json#L1-L51)
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

**小节来源**
- [package.json:1-51](file://packages/stats/package.json#L1-L51)
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

## 性能与内存注意事项

### 冻结与不可变性

包的设计偏向“输入即冻结，输出即只读”。`finalize*` 系列函数会复制必要的计数对象；`PerformanceAccumulator` 则把可变的集合与键值映射放在内部，仅在最终阶段暴露摘要。

这样做带来两个好处：

1. 调用方可以自由比较多次聚合结果。
2. 测试可以安全地做 `JSON.parse(JSON.stringify(...))` 往返，无需担心引用拷贝。

缺点是 finalize 前的中间结构在长时间运行的聚合任务中可能持有较大内存。

### 增量聚合成本

`aggregate-performance-projections` 对输入排序后逐投影恢复并合并。时间复杂度大致与投影数量乘以平均地图大小成正比；`merge` 中的 `Map` 和 `Set` 合并是近线性操作，但每个对象层级都会递归处理。

对于大图多局面场景，建议优先按地图分组增量聚合，再把结果投影持久化，而不是把大量 `Set` 和 `Map` 反复放进 JSON。

### 集合与 Map 的成本

`performance.ts` 使用 `Set<string>` 存储地图键、对局键、回合键和队伍身份，并使用 `Map` 存储玩家、队伍、武器、回合验证和开局配对。这是正确的空间选择：

- 回合键使用 `${mapKey}\u0000${round}`，可跨地图唯一。
- 队伍和玩家标识通过 `Map` 快速查找。
- 武器按玩家和队伍分桶，避免二次扫描。

但如果上游每回合产生大量冗余行，仍会产生额外的哈希计算与内存分配。

### 数值计算成本

`ratioSample` 只做一次除法或空判断，属于 O(1)。真正的热点是对象合并、Set 合成、Map 归并和 JSON 序列化，而不是除法运算。

### 投影大小控制

`pack` 主动省略单地图 metadata 和部分重复聚合，只保留 `global`、`globalOpening`、`players`、`teams`、`teamOpenings`。这意味着：

- 适合跨地图归档单个玩家的贡献。
- 不适合期望从中完全复原任意第三方工具所需的完整 map-level dataset。
- 再次聚合时必须信任语义剖面相同的数据。

### 并发与线程安全

包是纯同步函数，不涉及异步 I/O。Node.js 中可直接串行调用。若要在 worker 中并行聚合不同比赛，应在每个工作区保持独立的累加器，只在上层合并只读统计。

## 故障排查指南

| 症状 | 可能原因 | 处理建议 |
|---|---|---|
| 队伍或玩家 ID 不在地图内 | 上游数据来自另一张地图或混合了多场比赛 | 使用 `teamEntityKeys` 过滤，并按 mapKey 分组 |
| 同一个 playerEntityKey 在一个地图内改变了队伍 | 数据管线没有保证身份不变 | 检查 demo/GSI 引用清洗和人员变动策略 |
| 回合内两支队伍的侧面或胜者不一致 | 上游并列提供了矛盾的 `teamWonRound` | 先由上游修复，或按 mapKey 单独诊断 |
| 开局决斗缺少 one-won 或 one-lost | 未正确提取双方首阵信息 | 确认 `openingDuel` 只标记首阵参与者 |
| 投影合并时报“mixed semantic profile” | 使用了不同语义剖面的历史数据 | 禁止合并语义剖面不一致的投影 |
| 投影合并时报重复 mapKey | 同一个 mapKey 被传入两次 | 去重后再聚合 |
| 残局或武器重映射失败 | 新标识为空或出现重复 | 在映射前做一次身份合法性检查 |
| 比例值为 null | 分母为零，还没有有效样本 | 消费端应显示样本数为 0，而不是报错 |

`invalid` 和各类 `assert*` 会把 `mapKey` 加入错误消息，这通常意味着可以直接定位到具体地图、字段名甚至数组下标。遇到批量失败时，优先打印 `facts.mapKey` 和字段路径。

**小节来源**
- [performance.ts:126-200](file://packages/stats/src/performance.ts#L126-L200)
- [performance.ts:201-440](file://packages/stats/src/performance.ts#L201-L440)
- [projection.ts:85-105](file://packages/stats/src/projection.ts#L85-L105)
- [projection.ts:346-446](file://packages/stats/src/projection.ts#L346-L446)

## 结论

`@cs2-toolkit/stats` 的核心价值在于用少量强类型契约、零运行时依赖和明确的边界，把 CS2 的冻结统计变成可预测、可序列化、可重复合并的产品构件。

它的主要设计结论包括：

1. 冻结事实的所有统计关系都由上游负责；本包只负责汇总与派生。
2. 比率必须通过 `RatioSample` 表达，样本大小是统计结果的一部分。
3. v1 投影采用固定 schema 位置和强制校验，换来的是更小的持久化体积和更可预测的合并语义。
4. 内存热点集中在 `Set`、`Map` 合并与 JSON 序列化的 `freeze`/`thaw` 路径，而非数值除法。
5. 最佳实践是按地图或队伍边界增量聚合，谨慎重映射，并在合并前保证语义剖面一致。

## 附录：类型、入口与测试参考

### 公开入口

`src/index.ts` 导出三类内容：

- 回合聚合函数：`aggregateMapStats`、`collectRoundStats`。
- 表现聚合函数：`aggregatePerformanceStats`、`aggregateWeaponStats`。
- v1 投影函数：`collectPerformanceProjection`、`aggregatePerformanceProjections`、`remapPerformanceProjection`、`scopePerformanceProjectionToTeam`、`PERFORMANCE_PROJECTION_VERSION`。
- `src/types.ts` 中的绝大多数输入、中间与输出类型。
- `src/projection.ts` 中公开的 `PerformanceProjection` 与 `PerformanceProjectionIdentityRemap`。

**小节来源**
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

### 类型参考

| 类别 | 代表类型 |
|---|---|
| 事实输入 | `RoundFact`、`MapRoundFacts`、`PerformanceMapFacts`、`PerformancePlayerRoundFact`、`PerformanceObjectiveFact`、`PerformancePlayerWeaponFact` |
| 中间结构 | `SideSlices<T>`、`OpeningDuel`、`RatioSample`、`WinLossCount` |
| 回合统计 | `TeamRoundStats`、`RoundStats`、`MapRoundSummary`、`MapStatsAnalytics` |
| 表现统计 | `PerformancePlayerSlice`、`PerformanceTeamSlice`、`PerformancePlayerSummary`、`PerformanceTeamSummary` |
| 武器统计 | `PerformanceWeaponSummary`、`PerformanceGlobalWeaponSummary`、`WeaponSummary`、`WeaponStatsAnalytics` |
| 投影 | `PerformanceProjection`、`PerformanceProjectionIdentityRemap` |

**小节来源**
- [types.ts:1-435](file://packages/stats/src/types.ts#L1-L435)

### 典型流程图：冻结回合统计

```mermaid
flowchart LR
  Rounds["冻结 RoundFact 数组"] --> Collector["collectRoundStats"]
  Collector --> RoundStats["RoundStats"]
  RoundStats --> Aggregator["aggregateMapStats"]
  Aggregator --> Analytics["MapStatsAnalytics"]
  Analytics --> Rates["RatioSample 比率"]
  Analytics --> Teams["按队伍实体聚合"]
```

**图示来源**
- [aggregate-map.ts:80-205](file://packages/stats/src/aggregate-map.ts#L80-L205)
- [types.ts:27-180](file://packages/stats/src/types.ts#L27-L180)

### 统计口径要点

- `RatioSample.value` 是原始比率，不是百分比；分母为零时为 `null`。
- 手枪局要求双方都标注 `pistol`。
- Round 2 conversion 和 break 要求 `roundNumber` 严格连续。
- 经济对抗仅在弱势方为 `eco`/`semi`/`force` 且对方为 `full` 时计数。
- `ecoSemiUpset` 由 `eco` 与 `semi` 机会和胜利直接求和。
- 队伍回合数是观测到的队伍回合样本，不是五人样本总和。
- 投影的 combat、opening、trade、utility、objective、clutch 字段顺序属于 v1 wire format，不应重新排列。
- 语义剖面不同、mapKey 重复或团队标识冲突时，聚合应报错而不是静默合并。

**小节来源**
- [README.md:66-134](file://packages/stats/README.md#L66-L134)
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)
- [projection.ts:91-190](file://packages/stats/src/projection.ts#L91-L190)
- [performance.test.ts:1-200](file://packages/stats/test/performance.test.ts#L1-L200)
- [round-stats.test.ts:40-180](file://packages/stats/test/round-stats.test.ts#L40-L180)