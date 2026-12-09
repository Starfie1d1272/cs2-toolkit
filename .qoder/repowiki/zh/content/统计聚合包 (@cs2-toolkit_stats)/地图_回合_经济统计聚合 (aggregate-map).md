# 地图/回合/经济统计聚合 (aggregate-map)

<cite>
**本文档引用的文件**   
- [packages/stats/src/aggregate-map.ts](file://packages/stats/src/aggregate-map.ts)
- [packages/stats/src/types.ts](file://packages/stats/src/types.ts)
- [packages/stats/src/ratio.ts](file://packages/stats/src/ratio.ts)
- [packages/stats/src/index.ts](file://packages/stats/src/index.ts)
- [packages/stats/test/round-stats.test.ts](file://packages/stats/test/round-stats.test.ts)
- [packages/stats/README.md](file://packages/stats/README.md)
</cite>

## 目录

1. [文档目标与范围](#文档目标与范围)
2. [核心输入与输出类型](#核心输入与输出类型)
3. [增量聚合算法总览](#增量聚合算法总览)
4. [回合级增量合并机制](#回合级增量合并机制)
5. [Economy 字段的累计规则与精度处理](#economy-字段的累计规则与精度处理)
6. [Round Win/Loss 分类与 CT/T 两侧视角](#round-winloss-分类与-ctt-两侧视角)
7. [函数签名、参数、返回值与副作用](#函数签名参数返回值与副作用)
8. [幂等性与错误处理](#幂等性与错误处理)
9. [测试 Fixture 与验证点](#测试-fixture-与验证点)
10. [性能与内存注意事项](#性能与内存注意事项)
11. [上游数据字段映射表](#上游数据字段映射表)
12. [常见问题排查](#常见问题排查)

### 文档目标与范围

`@cs2-toolkit/stats` 不解析 demo，也不绑定具体产品身份；它接收“冻结的回合事实”并计算稳定量：机会数、胜场数、胜率样本以及按 T/CT 和团队身份聚合的结果。`aggregate-map.ts` 实现两个公开能力：

| API | 作用 |
|---|---|
| `collectRoundStats(rounds)` | 汇总单张地图的冻结回合事实。 |
| `aggregateMapStats(mapFacts, options?)` | 按稳定团队实体键聚合多张地图，再产出全局、按地图和按团队的三类摘要。 |

这两个 API 的设计边界是：**只使用已提供的标签**。回合的经济类别不会从回合号推断；Round 2 的衔接依赖相邻行是否连续；胜负侧由 `winnerSide` 推导。

本节的重点是理解聚合如何在一次遍历中把每条 `RoundFact` 合并到内部可变结构，并在最后生成不可变的输出对象。

**本节源**
- [packages/stats/README.md:1-40](file://packages/stats/README.md#L1-L40)
- [packages/stats/src/index.ts:1-8](file://packages/stats/src/index.ts#L1-L8)

### 核心输入与输出类型

#### RoundFact：单条回合事实

`RoundFact` 是增量聚合的最小单位。

| 字段 | 类型 | 用途 |
|---|---|---|
| `roundNumber` | 正安全整数 | 排序、判断 Round 2 是否连续。 |
| `teamAEconomy` | `pistol \| eco \| semi \| force \| full` | 队伍 A 的经济阶段标签。 |
| `teamBEconomy` | 同上 | 队伍 B 的经济阶段标签。 |
| `winnerTeamKey` | `teamA` \| `teamB` | 本轮胜者所在槽位。 |
| `winnerSide` | `t` \| `ct` | 获胜方的实际战术侧。 |

其中 `teamAEconomy` 与 `teamBEconomy` 是**被冻结的标签**，不是可推导值。即使两支队伍都打手枪局，也可能来自不同的比赛或不同批次的数据；此时仍按标签参与 `pistol` 统计。

#### TeamRoundStats：团队回合摘要

`TeamRoundStats` 描述一个队伍在聚合窗口中的表现：

| 字段 | 含义 |
|---|---|
| `rounds` | 观察到的队伍-回合样本数。 |
| `roundWins` | 该队伍获胜的回合数。 |
| `roundWinRate` | 以 `RatioSample` 表示的队伍胜率。 |
| `sideWins` | 按 `t` / `ct` 切分的胜/负计数。 |
| `sideWinRates` | 对应胜率样本。 |
| `pistol` | 双方均为 `pistol` 时的机会与胜场。 |
| `pistolWinRate` | 手枪对枪胜率样本。 |
| `round2.conversion` | 第 1 回合胜者成功将胜利延续到下一回合的机会与胜场。 |
| `round2.break` | 第 1 回合败者回破对手连胜的机会与胜场。 |
| `round2.conversionRate / breakRate` | 对应的 `RatioSample`。 |
| `economyVsFull` | `eco` / `semi` / `force` 对阵 `full` 的计数。 |
| `economyVsFullWinRates` | 每类经济对比的胜率样本。 |
| `ecoSemiUpset` | `eco` 与 `semi` 两类机会与胜场的总和。 |
| `ecoSemiUpsetWinRate` | `ecoSemiUpset` 的胜率样本。 |

#### MapRoundSummary：一张地图的汇总

`MapRoundSummary` 包含：

- 地图基本信息：`mapName`、`mapCount`、`roundCount`。
- 全局切面：`sideWins`、`sideWinRates`、`pistolSides`、`pistolSideWinRates`。
- 队伍维度指标：`teams`，每个元素为 `TeamMapRoundSummary`。
- 复合指标：`round2`、`economyVsFull`、`ecoSemiUpset`、`manAdvantage`。

#### MapStatsAnalytics：全图与全部实体汇总

`MapStatsAnalytics` 作为最终产物，提供 `totals`、`maps`、`teams` 与溯源信息 `provenance`：

| 顶层字段 | 说明 |
|---|---|
| `provenance.semanticProfile` | 第一个 mapFacts 的语义画像；若不一致会抛出异常。 |
| `provenance.analysisVersions` | 去重后的分析版本集合，转为有序数组。 |
| `totals.matchCount` | 不同 `matchKey` 的数量。 |
| `totals.mapCount` | 已消费 mapFacts 数量。 |
| `totals.roundCount` | 回合行数总量。 |
| `totals.sideWins` / `pistolSides` | 所有地图的合并计数。 |
| `totals.*WinRates` | 基于合并后机会数的比率样本。 |
| `maps` | 按地图名排序的摘要。 |
| `teams` | 按实体键排序的团队摘要。 |

**本节源**
- [packages/stats/src/types.ts:1-110](file://packages/stats/src/types.ts#L1-L110)

```mermaid
erDiagram
  ROUND_FACT {
    int roundNumber
    string teamAEconomy
    string teamBEconomy
    string winnerTeamKey
    string winnerSide
  }
  TEAM_ROUND_STATS {
    number rounds
    number roundWins
    RatioSample roundWinRate
    WinLossCount side_t
    WinLossCount side_ct
    WinLossCount pistol
    object round2
    object economyVsFull
    WinLossCount ecoSemiUpset
  }
  MAP_ROUND_SUMMARY {
    string mapName
    number mapCount
    number roundCount
    object teams
    object round2
    object economyVsFull
    object manAdvantage
  }
  MAP_STATS_ANALYTICS {
    object provenance
    object totals
    array maps
    array teams
  }

  ROUND_FACT ||--o{ TEAM_ROUND_STATS : "合并到队伍与全局"
  TEAM_ROUND_STATS ||--o{ MAP_ROUND_SUMMARY : "进入队伍列表"
  MAP_ROUND_SUMMARY ||--o{ MAP_STATS_ANALYTICS : "进入 maps"
```

**图表源**
- [packages/stats/src/types.ts:20-110](file://packages/stats/src/types.ts#L20-L110)
- [packages/stats/src/aggregate-map.ts:1-200](file://packages/stats/src/aggregate-map.ts#L1-L200)

### 增量聚合算法总览

聚合使用“先缓冲再收尾”的两段式结构：

```mermaid
flowchart TD
  Start["收集地图回合事实"] --> Sort["按 roundNumber 排序"]
  Sort --> Validate["校验条目顺序与经济标签"]
  Validate --> Iterate{"还有回合？"}
  Iterate -->|"是"| UpdateCounts["更新全局、T/CT、队伍、手枪、Round 2 与经济计数"]
  UpdateCounts --> Iterate
  Iterate -->|"否"| FinalizeTeams["生成不可变 TeamRoundStats"]
  FinalizeTeams --> AggregateMaps["按团队实体键合并地图"]
  AggregateMaps --> FinalizeOutput["派生各层比率样本"]
  FinalizeOutput --> End(["返回 MapStatsAnalytics"])
```

**图表源**
- [packages/stats/src/aggregate-map.ts:205-263](file://packages/stats/src/aggregate-map.ts#L205-L263)
- [packages/stats/src/aggregate-map.ts:451-602](file://packages/stats/src/aggregate-map.ts#L451-L602)

`collectRoundStats` 处理单张地图：

1. 验证每一行是否为合法对象、拥有正的安全整数 `roundNumber`、有效经济标签、有效的 `winnerTeamKey` 与 `winnerSide`。
2. 拷贝原数组，并按 `roundNumber` 升序排序。
3. 检查排序后是否存在重复 `roundNumber`，存在则抛出异常。
4. 用 `zeroStats()` 构建 mutable 累加器，逐行写入计数。
5. 对每支队伍调用 `finalizeTeam`，生成只读 `TeamRoundStats`。
6. 对全局 `sideWins` 和 `pistolSides` 同样执行 finalize，得到 `RoundStats`。

`aggregateMapStats` 在此基础上扩展：

1. 按 `mapKey` 排序传入的 `MapRoundFacts[]`。
2. 对每张地图校验必填字符串字段、两边实体键不能相同、`mapKey` 不能重复。
3. 强制 `semanticProfile` 一致，否则报错。
4. 用 `collectRoundStats` 取得回合统计。
5. 通过 `addToAggregate` 把全局、地图、团队三层结果写入共享 mutable 结构。
6. 最后统一产出最终的 `MapStatsAnalytics`。

**本节源**
- [packages/stats/src/aggregate-map.ts:201-263](file://packages/stats/src/aggregate-map.ts#L201-L263)
- [packages/stats/src/aggregate-map.ts:451-602](file://packages/stats/src/aggregate-map.ts#L451-L602)

### 回合级增量合并机制

每轮 `RoundFact` 触发以下增量更新：

| 计数位置 | 触发条件 | 更新方式 |
|---|---|---|
| 全局 `roundCount` | 任意回合 | `+1` |
| 全局 `sideWins.t / ct` | 任意回合 | 一方机会 `+1`，若 `winnerSide` 匹配则该侧胜场 `+1` |
| 队伍 `rounds` | 任意回合 | `+1` |
| 队伍 `roundWins` | 当前队伍为胜者 | `+1` |
| 队伍 `sideWins[teamSide]` | 任意回合 | 依据胜方侧反推对方侧后 `+1` |
| `teams.teamX.pistol` | 双方均为 `pistol` | 胜方胜场 `+1` |
| `pistolSides` | 双方均为 `pistol` | 胜方侧机会与胜场分别 `+1` |
| `round2.conversion` | 本轮为手枪且下一轮 `roundNumber + 1` | 当队伍连赢时记一次转化机会，并记录是否继续获胜 |
| `round2.break` | 本轮为手枪且下一轮 `roundNumber + 1` | 当队伍输掉下一轮时记一次回破机会 |
| `economyVsFull` | 一方 `full`、另一方为 `eco` / `semi` / `force` | 弱队侧机会 `+1`；胜方为该弱队则胜场 `+1` |

关键约束是 Round 2 的衔接：**只看当前行是否为手枪局以及下一行的 `roundNumber` 是否为 `roundNumber + 1`**。中间跳过的回合不会成为转换或回破分母的一部分。这使“跳过回合导致缺失”的行为可预测，而不是静默归因给某支队伍。

```mermaid
flowchart TD
  Row["读取一条 RoundFact"] --> CheckPistol{"双方都是 pistol？"}
  CheckPistol -->|"是"| Pistol["队伍 pistol 计数 + 机会"]
  Pistol --> PistolSide["pistolSides 按胜者侧计数"]
  PistolSide --> NextCheck{"下一行存在<br/>roundNumber 连续？"}
  NextCheck -->|"是"| Round2["为连胜方增加 conversion 机会<br/>为落败方增加 break 机会"]
  NextCheck -->|"否"| EconomyCheck["跳过 Round 2 关联"]
  CheckPistol -->|"否"| EconomyCheck
  Round2 --> EconomyCheck
  EconomyCheck --> EconomyCond{"一方 full，另一方为<br/>eco/semi/force？"}
  EconomyCond -->|"是"| EconomyAdd["为弱队侧 economyVsFull 增加机会与可能的胜场"]
  EconomyCond -->|"否"| Skip["不增加 economy-vs-full 计数"]
  EconomyAdd --> Done["完成本行增量"]
  Skip --> Done
```

**图表源**
- [packages/stats/src/aggregate-map.ts:205-263](file://packages/stats/src/aggregate-map.ts#L205-L263)

**本节源**
- [packages/stats/src/aggregate-map.ts:205-263](file://packages/stats/src/aggregate-map.ts#L205-L263)

### Economy 字段的累计规则与精度处理

#### 支持的六种经济标签

| 标签 | 是否参与 `pistol` | 是否参与 `economyVsFull` |
|---|---:|---:|
| `pistol` | 是，仅当双方都标记 `pistol` | 否 |
| `eco` | 否 | 可能，对阵 `full` |
| `semi` | 否 | 可能，对阵 `full` |
| `force` | 否 | 可能，对阵 `full` |
| `full` | 否 | 可作为 `eco/semi/force` 的对照方 |

注意：`pistol` 同时出现在经济标签集合中，因此它的输入合法性受同一枚举保护，但其聚合用途是“双方手枪对决”，而 `full` 不参与 `eco/semi/force` 经济对比。

#### EconomyVsFull 判定

经济对比只在出现以下模式之一时计入：

1. `teamAEconomy === 'full'` 且 `teamBEconomy` 属于 `eco` / `semi` / `force`。
2. `teamBEconomy === 'full'` 且 `teamAEconomy` 属于 `eco` / `semi` / `force`。

此时 `economyVsFull` 的键取弱队的标签，即 `eco`、`semi` 或 `force`；`opportunities` 始终是对阵 `full` 的那一侧。若弱队赢，则其 `wins` 加一。

#### `ecoSemiUpset` 的派生规则

`ecoSemiUpset` 不是独立输入统计，而是由 `eco` 与 `semi` 两项相加派生：

- `opportunities` = `eco.opportunities + semi.opportunities`
- `wins` = `eco.wins + semi.wins`
- `ecoSemiUpsetWinRate` 以合并后的机会数为分母计算。

因此，单独查询 `ecoSemiUpset` 与分别求和语义一致，但直接修改底层 `eco` / `semi` 不会自动同步 `ecoSemiUpset`；后者由 finalize 阶段从当前快照重新计算。

#### 胜率精度策略

`stats` 包不使用浮点百分比，而是存储完整的 `RatioSample`：

| 组件 | 分子 | 分母 | 比值 |
|---|---|---|---|
| 队伍胜率 | `roundWins` | `rounds` | 非零机会下为浮点比率，否则为 `null` |
| `pistolWinRate` | `pistol.wins` | `pistol.opportunities` | 同上 |
| `conversionRate` / `breakRate` | 对应 `wins` | 对应 `opportunities` | 同上 |
| `economyVsFullWinRates[*]` | 对应经济类别胜场 | 对应机会 | 同上 |
| `sideWinRates.t / ct` | 对应侧胜场 | 对应侧机会 | 同上 |
| `manAdvantageWinRates[*]` | 对应优势场次 | 对应机会数 | 同上 |

精度方面的要点：

1. **保留完整样本量**：消费者可以显示分母，避免把一个无样本的比率误认为真实数值。
2. **零分母产生 `null`**：例如单一队伍从未打过 CT，`sideWinRates.ct.value` 为 `null`。
3. **比率不四舍五入为整数**：除 2 得 0.5 等普通除法仍保留为浮点；API 没有统一做格式化。
4. **`value` 是原始比率，不是百分比**：`0.5` 表示 50%，不是数字 50。
5. **分数保持为安全整数**：`RoundFact.roundNumber`、`opportunities`、`wins`、`RoundStats.roundCount` 均期望使用安全整数范围，这样大场比赛的总数不易遭遇普通浮点精度误差。
6. **比率由合并后的 wins 与 opportunities 再计算**：跨地图聚合不会先把小图比率平均，而是先加总计数再算总比率。

**本节源**
- [packages/stats/src/aggregate-map.ts:144-170](file://packages/stats/src/aggregate-map.ts#L144-L170)
- [packages/stats/src/aggregate-map.ts:205-263](file://packages/stats/src/aggregate-map.ts#L205-L263)
- [packages/stats/src/types.ts:20-105](file://packages/stats/src/types.ts#L20-L105)
- [packages/stats/README.md:95-115](file://packages/stats/README.md#L95-L115)

### Round Win/Loss 分类与 CT/T 两侧视角

#### 胜者侧的直接来源

`winnerSide` 表示获胜方当时所在的战术侧。它用于两类计数：

1. 全局 `sideWins[t]` / `sideWins[ct]`：按侧统计的“某侧是否在该局出场并产生结果”。
2. 每支队伍的 `sideWins`：根据该队伍是胜者还是败者推导其自身那一局的战术侧。

#### 败者侧的反推逻辑

代码通过 `otherSide` 完成 T/CT 反推：

- 若队伍获胜，则队伍这一局的 `side` 等于 `winnerSide`。
- 若队伍失败，则队伍这一局的 `side` 等于 `winnerSide` 的相反侧。

这意味着 `sideWins` 衡量的是“该队伍在某个战术侧出场的样本”，而不是简单地比较“A 队在 T 区比 B 队在 T 区强”。

#### 半区切换的稳定性

测试覆盖了换边后 T/CT 归属不变的预期：

- 第一轮队伍 A 在 T 获胜。
- 第二轮队伍 A 换到 CT 并获胜。
- 最终 `teamA.sideWins.t` 与 `sideWins.ct` 都是 2 次机会、各 1 次胜利。

这也解释了为何测试强调“队伍在不同地图之间切换槽位时，仍能按稳定实体键累积”：`aggregateMapStats` 以 `teamEntityKeys` 而非 `teamA` / `teamB` 槽位维护团队聚合。

```mermaid
stateDiagram-v2
  [*] --> 读取WinnerSide
  读取WinnerSide --> 胜者侧为winnerSide
  读取WinnerSide --> 败者侧为opposite
  胜者侧为winnerSide --> 队伍sideWins加机会
  败者侧为opposite --> 队伍sideWins加机会
  队伍sideWins加机会 --> 全局sideWins加机会
  全局sideWins加机会 --> 等待下一条回合
  等待下一条回合 --> [*]
```

**图表源**
- [packages/stats/src/aggregate-map.ts:170-199](file://packages/stats/src/aggregate-map.ts#L170-L199)
- [packages/stats/src/aggregate-map.ts:205-263](file://packages/stats/src/aggregate-map.ts#L205-L263)

**本节源**
- [packages/stats/src/aggregate-map.ts:166-199](file://packages/stats/src/aggregate-map.ts#L166-L199)
- [packages/stats/src/aggregate-map.ts:205-263](file://packages/stats/src/aggregate-map.ts#L205-L263)
- [packages/stats/test/round-stats.test.ts:136-158](file://packages/stats/test/round-stats.test.ts#L136-L158)

### 函数签名、参数、返回值与副作用

#### collectRoundStats

| 项目 | 内容 |
|---|---|
| 入口 | `collectRoundStats(rounds: readonly RoundFact[]): RoundStats` |
| 主要参数 | 冻结的单地图回合事实数组 |
| 返回值 | 不随输入变化的 `RoundStats` |
| 是否修改入参 | 否；内部先校验、拷贝后再排序 |
| 是否可重复调用 | 是；每次调用创建全新结果对象 |
| 是否保证原始顺序 | 是按 `roundNumber` 排序，不保留原数组顺序 |
| 失败时机 | 单条非法、`roundNumber` 非正安全整数、非法经济标签、非法队伍键、非法侧、重复 `roundNumber` |

#### aggregateMapStats

| 项目 | 内容 |
|---|---|
| 入口 | `aggregateMapStats(facts: readonly MapRoundFacts[], options?: { labels?: EntityLabels }): MapStatsAnalytics` |
| 主要参数 | 冻结的地图回合事实数组；可选实体名称映射 |
| 可选参数 | `labels.teams` 与 `labels.players`，当前用于队伍 `displayName` 回退 |
| 返回值 | 包含 `provenance`、`totals`、`maps`、`teams` 的最终输出 |
| 是否修改入参 | 否；`facts` 经 `[...facts].sort(...)` 副本排序 |
| 是否可重复调用 | 是；每次调用创建全新的 mutable 累加器与最终对象 |
| 排序影响 | 地图按 `mapKey` 排序，但最终 `maps` 与 `teams` 也各自按 `mapName`、实体键排序 |

#### 副作用清单

| 副作用 | 是否存在 |
|---|---:|
| 抛出运行时错误 | 是 |
| 修改传入数组 | 否 |
| 修改传入 `rounds`、`mapFacts`、`options` | 否 |
| 修改外部全局状态 | 否 |
| 写入日志或网络 | 否 |
| 在 hot path 中分配大量临时对象 | 是，详见性能章节 |

**本节源**
- [packages/stats/src/aggregate-map.ts:205-263](file://packages/stats/src/aggregate-map.ts#L205-L263)
- [packages/stats/src/aggregate-map.ts:451-602](file://packages/stats/src/aggregate-map.ts#L451-L602)
- [packages/stats/test/round-stats.test.ts:17-38](file://packages/stats/test/round-stats.test.ts#L17-L38)

### 幂等性与错误处理

#### 幂等性现状

| 场景 | 行为 |
|---|---|
| 对空 `rounds` 调用 `collectRoundStats` | 返回合法的空聚合：`roundCount` 为 0，经济类别全为 `{ opportunities: 0, wins: 0 }` |
| 空 `MapRoundFacts` 数组传给 `aggregateMapStats` | 应返回 `totals.roundCount` 为 0，因为没有任何 mapFacts 被消费 |
| 同一批合法回合被重新排序后再次传入 | 结果应等价于第一次调用；内部不缓存旧结果 |
| 同一张地图的回合被拆开成两次调用 | `collectRoundStats` 不感知 map 边界；需由调用方决定何时重新聚合 |
| 同一个 `MapRoundFacts` 被重复放入 `aggregateMapStats` 数组 | 会被当作第二张地图再次计入；`mapCount` 与 `roundCount` 翻倍 |

因此，`aggregateMapStats` 并不具备“同一份 `mapFacts` 最多计一次”的去重语义。幂等性的责任主要在调用方：应确保 `mapKey` 唯一，不应把同一批数据追加进数组。

#### 错误处理分类

| 输入问题 | 抛出位置 | 错误语义 |
|---|---|---|
| `rounds[i]` 不是对象 | `collectRoundStats` | 行必须是对象 |
| `roundNumber` 不是正安全整数 | `collectRoundStats` | 必须为正整型安全整数 |
| `teamAEconomy` / `teamBEconomy` 不在允许集合 | `collectRoundStats` | 未知的经济标签 |
| `winnerTeamKey` 不是 `teamA` / `teamB` | `collectRoundStats` | 非法队伍槽位 |
| `winnerSide` 不是 `t` / `ct` | `collectRoundStats` | 非法战术侧 |
| 排序后 `roundNumber` 重复 | `collectRoundStats` | 重复回合编号 |
| `MapRoundFacts` 缺少必填非空字符串字段 | `aggregateMapStats` | 对应字段必须是非空字符串 |
| `teamEntityKeys.teamA` 与 `teamB` 相等 | `aggregateMapStats` | 两边队伍实体键必须不同 |
| 同一 `mapKey` 重复 | `aggregateMapStats` | `mapKey` 不能重复 |
| `semanticProfile` 混合 | `aggregateMapStats` | 不允许混合语义画像 |
| `manAdvantage` 字段为空对象 | `validateManAdvantage` | 期望团队计数 |
| `manAdvantage` 中某队计数不是对象 | `validateManAdvantage` | 该队的优势计数无效 |
| 优势机会或胜场非安全整数 | `validateManAdvantage` | 计数必须是非负安全整数 |
| 优势胜场大于机会 | `validateManAdvantage` | 同一项计数非法 |
| `5v4` 与 `4v5` 机会不相等 | `validateManAdvantage` | 配对机会必须匹配 |
| 配对胜场之和小于机会 | `validateManAdvantage` | 配对胜场必须等于机会 |

由于 `collectRoundStats` 与 `aggregateMapStats` 均采用**快速失败**策略，任何一行非法数据都会使整次调用提前终止。消费方应当捕获错误并把坏数据隔离到待修复批次，而不是一次尝试吞掉部分结果。

**本节源**
- [packages/stats/src/aggregate-map.ts:201-263](file://packages/stats/src/aggregate-map.ts#L201-L263)
- [packages/stats/src/aggregate-map.ts:265-345](file://packages/stats/src/aggregate-map.ts#L265-L345)
- [packages/stats/src/aggregate-map.ts:451-602](file://packages/stats/src/aggregate-map.ts#L451-L602)
- [packages/stats/test/round-stats.test.ts:268-354](file://packages/stats/test/round-stats.test.ts#L268-L354)

### 测试 Fixture 与验证点

测试提供了两套 Fixture 辅助：

| Fixture | 作用 |
|---|---|
| `round(roundNumber, teamAEconomy, teamBEconomy, winnerTeamKey, winnerSide)` | 构造最小 `RoundFact` |
| `mapFacts(mapKey, mapName, teamEntityKeys, rounds, manAdvantage?)` | 构造最小 `MapRoundFacts` |

#### 已覆盖的关键行为

| 验证点 | 测试意图 |
|---|---|
| 经济标签直接应用 | 不会从回合号推断经济类别 |
| 单向 pistol 不计入 | `pistol` / `full` 不对双方 `pistol` 计数 |
| 零机会比率返回 `null` | `pistolWinRate.value` 与 `economyVsFullWinRates.force.value` 都为 `null` |
| 空输入仍产出合法空结构 | 每项默认机会为零 |
| Round 2 要求连续 | `round 1` 与 `round 3` 之间不视为 Round 2 转换 |
| Round 2 正常连续 | `round 16` 后跟 `round 17` 可计为转换 |
| T/CT 胜负分类 | 八回合样例中各类机会应完全命中 |
| 半区切换后归属不变 | 队伍换边后 T/CT 计数仍可正确区分 |
| 某侧无样本 | `sideWinRates.ct.value` 为 `null` |
| 跨地图按实体键聚合 | `alpha` 在两张地图交换槽位后结果正确 |
| Round 2 与 economy vs full 跨地图累计 | 地图合计与全局合计一致 |
| Man advantage 跨地图累计 | 胜场、机会与比率合计正确 |
| 非法优势计数 | 负机会、非整数机会、胜场多于机会应抛错 |
| 配对机会不一致 | `5v4` 与 `4v5` 机会不等时抛错 |
| 配对胜场不互补 | 配对胜场之和少于机会时抛错 |

此外，`scripts/smoke-stats.mjs` 验证打包产物可在真实 Node 进程中被 ESM 与 TypeScript 消费者导入，并断言 `collectRoundStats` 的基本计数行为。这不是单元测试，却是公共 API 契约的最低运行守卫。

**本节源**
- [packages/stats/test/round-stats.test.ts:17-158](file://packages/stats/test/round-stats.test.ts#L17-L158)
- [packages/stats/test/round-stats.test.ts:159-354](file://packages/stats/test/round-stats.test.ts#L159-L354)
- [scripts/smoke-stats.mjs:130-278](file://scripts/smoke-stats.mjs#L130-L278)

### 性能与内存注意事项

#### 对象分配热点

`collectRoundStats` 在每回合循环中可能创建多个新对象：

| 位置 | 代价 |
|---|---|
| `ordered` 数组复制 | O(n) 额外空间 |
| 每回合的 `next` 读取 | 常量级局部引用 |
| `Object.fromEntries` 构建经济类别 | 每回合一次 |
| `finalizedTeams` | 每调用一次 `collectRoundStats` 创建两个 `TeamRoundStats` |
| `finalizeSideRates` | 每侧创建 `RatioSample` |

对于几十回合的常规比赛，这种开销很小；但对于高帧率回放或超大场次，建议减少 `collectRoundStats` 的调用频率，或者缓存结果。

#### 多次调用的成本

`aggregateMapStats` 会对每份 `mapFacts.rounds` 调用 `collectRoundStats`，再对其整体数组做一次排序。时间复杂度大致为：

| 阶段 | 复杂度 |
|---|---|
| 外层 mapFacts 复制与排序 | O(m log m) |
| 每幅地图回合校验与排序 | O(n₁ log n₁ + n₂ log n₂ + ...) |
| 每回合更新 | O(n) |
| 最终 teams/maps 排序 | O(k log k)，k 为实体键数量 |

#### 避免在 hot path 中重复聚合

最稳妥的性能策略是把已经生成的 `RoundStats` 或最终 `MapStatsAnalytics` 作为缓存值，只在输入发生真正变化时重建。原因如下：

1. `collectRoundStats` 每次都对 `rounds` 进行 `.sort`。
2. `aggregateMapStats` 每次都建立新的 mutable 聚合结构，并把最终对象复制到新结构中。
3. `aggregateMapStats` 不会接受预计算的 `RoundStats`，所以“只替换其中一个地图”需要调用方自己维护分层缓存。

#### 对象复用策略

当前实现并未重用 `MutableTeam`、`MutableCount` 或比率对象，而是在 finalize 阶段复制出一份不可变结构。若需要更高效率，可以考虑：

- 在外层缓存 `RoundStats`，避免对同批次回合重复调用。
- 将 mutable 累加器设计为长期持有所需的 slot，仅在 `aggregateMapStats` 结束时一次性生成 final 对象。
- 在批量消费 Demo 回放时对固定长度缓冲区复用计数数组。
- 避免为每个回合创建临时 `Record<EconomyVsFull, ...>`；当前 `Object.fromEntries` 的做法更易读，但在极端高吞吐场景值得改为显式键赋值。

#### 大比赛的内存特征

| 因素 | 影响 |
|---|---|
| 每回合一个对象 | JavaScript 对象开销显著高于简单计数器 |
| 多层 aggregate：全局 → 地图 → 队伍 | 同一份回合数据会被三次计数 |
| `entityRef` 为每个队伍实体创建对象 | 通常只有十几个队伍实体，影响有限 |
| `teamsByEntity` 与 `mapNames` 使用 `Map` | 查找常数时间，避免散列表碰撞问题 |
| `mapCount`、`roundCount`、`opportunities`、`wins` | 应保持在小整型范围；若超过安全整数上限，应避免这些 API |

**本节源**
- [packages/stats/src/aggregate-map.ts:205-263](file://packages/stats/src/aggregate-map.ts#L205-L263)
- [packages/stats/src/aggregate-map.ts:451-602](file://packages/stats/src/aggregate-map.ts#L451-L602)
- [packages/stats/src/index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

### 上游数据字段映射表

以下是上游 `RoundFact` 与下游聚合字段的映射。此表适用于 GSI、Demo 解析管线或其他生成 `MapRoundFacts` 的上游系统。

#### RoundFact 到聚合计数

| 上游字段 | 下游影响 | 备注 |
|---|---|---|
| `roundNumber` | `RoundStats.roundCount`；Round 2 衔接 | 必须是正安全整数，不能重复 |
| `teamAEconomy` | `economyVsFull`、`pistol` | 不参与 `eco/semi/force` 之间的直接对比 |
| `teamBEconomy` | `economyVsFull`、`pistol` | 不参与同类经济标签互相对比 |
| `winnerTeamKey` | 胜者队伍与 `economyVsFull` 归属 | 只能是 `teamA` 或 `teamB` |
| `winnerSide` | `sideWins`、队伍侧统计 | 胜方侧的直接取值 |
| 推导的败者侧 | 败者队伍 `sideWins` | 取 `winnerSide` 的相反侧 |
| 下一行 `roundNumber` | `round2.conversion` / `round2.break` | 必须恰好为 `roundNumber + 1` |

#### MapRoundFacts 到 MapStatsAnalytics

| 上游字段 | 下游字段 | 语义 |
|---|---|---|
| `semanticProfile` | `provenance.semanticProfile` | 所有地图必须一致，否则抛错 |
| `analysisVersion` | `provenance.analysisVersions` | 不去重时加入集合，导出时排序 |
| `mapKey` | 外层重复检测键 | 必须唯一 |
| `matchKey` | `totals.matchCount` | 去重后计数 |
| `mapName` | `maps` 分组键 | 同名称地图结果合并 |
| `teamEntityKeys.teamA` | `teams` 实体键 | 不得与 `teamB` 相同 |
| `teamEntityKeys.teamB` | `teams` 实体键 | 同上 |
| `rounds` | 全部回合统计 | 被 `collectRoundStats` 消费 |
| `manAdvantage.teamA` | `teams`、`totals` 的优势计数 | 可选；如提供则需满足配对约束 |
| `manAdvantage.teamB` | `teams`、`totals` 的优势计数 | 同上 |

#### 经济标签到输出字段

| 上游组合 | 输出字段 |
|---|---|
| `pistol` vs `pistol` | `teams.teamX.pistol`、`pistolSides` |
| `full` vs `eco` | `teams.teamAgainstFull.economyVsFull.eco` |
| `full` vs `semi` | `teams.teamAgainstFull.economyVsFull.semi` |
| `full` vs `force` | `teams.teamAgainstFull.economyVsFull.force` |
| 以上三类的机会与胜场合并 | `ecoSemiUpset` |

**本节源**
- [packages/stats/src/aggregate-map.ts:205-263](file://packages/stats/src/aggregate-map.ts#L205-L263)
- [packages/stats/src/aggregate-map.ts:451-602](file://packages/stats/src/aggregate-map.ts#L451-L602)
- [packages/stats/src/types.ts:15-45](file://packages/stats/src/types.ts#L15-L45)

### 常见问题排查

#### 为什么我的 win rate 是 null？

如果对应机会数为 0，`ratioSample` 会把 `value` 设为 `null`。常见原因是：

- 队伍从未打过某一侧。
- 只有一队被打手枪，因此 `pistol` 没有双端样本。
- `eco` / `semi` / `force` 从未对阵 `full`。

#### 为什么 Round 2 的转化率为空？

Round 2 机会需要两件事同时成立：

1. 当前回合两队经济都为 `pistol`。
2. 下一行存在且 `roundNumber` 严格等于当前回合 `+ 1`。

如果比赛有加时、跳过、数据不完整，或缺少 `roundNumber` 连续性，就不应强行解释为失败。

#### 为什么 `ecoSemiUpset` 不等于我手动加的 `eco` 和 `semi`？

`ecoSemiUpset` 是由 finalize 阶段立即计算派生的，而不是长期维护的视图。只要底层计数没有改变，两者语义一致；但如果消费方直接修改 `eco` / `semi`，`ecoSemiUpset` 不会再同步。应把 `ecoSemiUpset` 当作只读输出。

#### 为什么同一份数据被聚合了两次？

把同一 `mapFacts` 重复传给 `aggregateMapStats` 会使 `mapKey` 被视为第二条地图记录，并且 `roundCount`、`matchCount`、`maps.length` 与 `totals` 都会增长。需要在应用层保证 `mapKey` 唯一。

#### 为什么换边后队伍的 T/CT 计数看起来不稳定？

如果上游传入的 `winnerSide` 与实际队伍所在侧不一致，就会得到不符合直觉的结果。换边本身由 `otherSide` 可靠反转；真正的问题通常来自 `winnerSide` 未反映该队伍当前持有的枪线侧。

#### 为什么 large 比赛的 `roundNumber` 可能出现意外行为？

代码要求 `roundNumber` 是 JavaScript 安全整数。普通 `number` 可以表示的小整型范围内的正整数是安全的；若 `roundNumber` 超出安全范围，`Number.isSafeInteger` 将返回 false，从而触发校验错误。

**本节源**
- [packages/stats/src/aggregate-map.ts:201-263](file://packages/stats/src/aggregate-map.ts#L201-L263)
- [packages/stats/src/aggregate-map.ts:265-345](file://packages/stats/src/aggregate-map.ts#L265-L345)
- [packages/stats/README.md:90-115](file://packages/stats/README.md#L90-L115)