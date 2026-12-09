# 选手表现统计 (performance)

<cite>
**本文引用的文件**
- [packages/stats/src/performance.ts](file://packages/stats/src/performance.ts)
- [packages/stats/src/ratio.ts](file://packages/stats/src/ratio.ts)
- [packages/stats/src/types.ts](file://packages/stats/src/types.ts)
- [packages/stats/src/index.ts](file://packages/stats/src/index.ts)
- [packages/stats/test/performance.test.ts](file://packages/stats/test/performance.test.ts)
- [packages/stats/package.json](file://packages/stats/package.json)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心常量与数据结构](#核心常量与数据结构)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能注意事项](#性能注意事项)
8. [测试行为说明](#测试行为说明)
9. [故障排查](#故障排查)
10. [结论](#结论)

## 简介

`performance.ts` 是 `@cs2-toolkit/stats` 包的核心实现，负责把来自上游证据层的回合级数据归约为选手、战队、地图和武器四个维度的可分析结果。它不直接依赖 DemoPackage、Zod 或具体存储实现，只暴露纯函数式输入输出；内部采用可变中间态进行聚合，最后由 finalize 阶段产出最终只读展示对象。

当前包没有名为 `aggregatePerformanceProjections` 的直接导出；相关投影类型从独立的 projection 模块重新导出。`performance.ts` 对外暴露的聚合入口主要是 `aggregatePerformanceStats`、`collectPerformanceAccumulator` 和 `finalizePerformanceAccumulator`。

**节来源**
- [packages/stats/src/index.ts:1-2](file://packages/stats/src/index.ts#L1-L2)
- [packages/stats/package.json:1-20](file://packages/stats/package.json#L1-L20)

## 项目结构

| 位置 | 职责 |
|---|---|
| `src/performance.ts` | 常量、约束检查器、累积器收集、切片 finalize、全局/玩家/战队/地图/武器汇总 |
| `src/types.ts` | 公共只读接口，如 `RatioSample`、`PerformancePlayerRoundFact`、`PerformanceAnalytics` 等 |
| `src/ratio.ts` | 比率样本计算工具，集中处理零分母返回 `null` |
| `src/index.ts` | 公开统计聚合入口，并重新导出 types.ts 中的接口 |
| `test/performance.test.ts` | 端到端断言，覆盖多地图聚合、身份重映射、零分母、窄武器事实与 v1 投影匹配 |
| `package.json` | 包元信息：无运行时依赖、ESM 模式、Node ≥ 22 |

```mermaid
flowchart LR
    A["PerformanceMapFacts"] --> B["collectPerformanceAccumulator"]
    B --> C["PerformanceAccumulator"]
    C --> D["finalizePerformanceAccumulator"]
    D --> E["PerformanceAnalytics"]

    F["WeaponMapFacts"] --> G["aggregateWeaponStats"]
    G --> H["WeaponStatsAnalytics"]

    I["ratioSample"] --> J["RatioSample"]
```

**图示来源**
- [packages/stats/src/performance.ts:1092-1263](file://packages/stats/src/performance.ts#L1092-L1263)
- [packages/stats/src/ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)
- [packages/stats/src/types.ts:201-435](file://packages/stats/src/types.ts#L201-L435)

**节来源**
- [packages/stats/src/performance.ts:1-30](file://packages/stats/src/performance.ts#L1-L30)
- [packages/stats/src/index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

## 核心常量与数据结构

### TEAM_SLOTS 常量定义

`TEAM_SLOTS` 是固定长度为二、值为 `'teamA'` 与 `'teamB'` 的 `readonly` 数组。它是整份校验逻辑的唯一槽位数据来源：

- 所有对 `teamEntityKeys.teamA` 与 `teamEntityKeys.teamB` 的遍历都通过该数组，而不是硬编码字符串。
- 校验过程要求二者都是非空字符串，且两者不相等。
- 当某条记录提供 `teamEntityKey` 时，代码用 `TEAM_SLOTS.some(...)` 验证其属于本图的两队之一。
- 团队侧别冲突检测、回合胜者推导、开局对决阵营检查也依赖这一固定布局。

关于人数：本实现不做“队伍只有两名选手”这类人数约束。`roundCount` 取自回合键集合大小，K/A/D、KAST、ADR 等指标以 `rounds` 为分母归一化。如果上游传入 1v1、3v3 或更大规模对局，代码会按回合数据继续累加，而不会主动拒绝异常阵容。这种设计让复用方在更上层决定阵容是否合法。

```mermaid
flowchart TD
    Start(["读取 teamEntityKeys"]) --> HasA["校验 teamA 非空字符串"]
    HasA --> HasB["校验 teamB 非空字符串"]
    HasB --> Distinct{"teamA 与 teamB<br/>是否不同"}
    Distinct -->|否| Reject["抛出 Invalid PerformanceMapFacts"]
    Distinct -->|是| ValidateRecord["验证每条记录的 teamEntityKey<br/>必须属于 teamA 或 teamB"]
    ValidateRecord --> SideConflict{"同队在本回合<br/>侧别是否一致"}
    SideConflict -->|否| Reject
    SideConflict --> WinInference["推导该回合 winnerTeamKey"]
```

**图示来源**
- [packages/stats/src/performance.ts:1-15](file://packages/stats/src/performance.ts#L1-L15)
- [packages/stats/src/performance.ts:458-590](file://packages/stats/src/performance.ts#L458-L590)

**节来源**
- [packages/stats/src/performance.ts:1-15](file://packages/stats/src/performance.ts#L1-L15)
- [packages/stats/src/performance.ts:458-605](file://packages/stats/src/performance.ts#L458-L605)

### CLUTCH_KEYS 常量定义

`CLUTCH_KEYS` 是固定五元素只读数组，取值为 `'1'`、`'2'`、`'3'`、`'4'`、`'5'`，对应最多 5vN 中剩余对手数量。它的语义不是比赛时长阈值，而是对手数量的离散分组键：

| 键 | 含义 |
|---|---|
| `'1'` | 剩余 1 名存活对手 |
| `'2'` | 剩余 2 名存活对手 |
| `'3'` | 剩余 3 名存活对手 |
| `'4'` | 剩余 4 名存活对手 |
| `'5'` | 剩余 5 名存活对手 |

每个键关联一个 `{ successes, attempts }` 二元比率样本。`byOpponentCount` 在空状态时由 `CLUTCH_KEYS.map` 预填充，使外部无论输入何种 clutch 分布都能读到一致的键集。真正的 `opponentCount` 合法性判断发生在 `assertClutch` 中：必须是 1 到 5 之间的整数。

需要强调：`clutch` 字段本身来自上游冻结事实；`performance.ts` 只是校验并把它计数进 `attempts`、`wins` 以及对应对手的 `successes`、`attempts`。回合胜者的最终归属同样来自冻结事实，而不是在这里根据存活人数重新判定。

**节来源**
- [packages/stats/src/performance.ts:1-15](file://packages/stats/src/performance.ts#L1-L15)
- [packages/stats/src/performance.ts:235-246](file://packages/stats/src/performance.ts#L235-L246)
- [packages/stats/src/performance.ts:570-583](file://packages/stats/src/performance.ts#L570-L583)
- [packages/stats/src/types.ts:312-320](file://packages/stats/src/types.ts#L312-L320)

### 三个可变中间结构的设计动机

| 可变中间类型 | 生命周期 | 为什么用 mutable |
|---|---|---|
| `MutableCombat` | 单回合玩家切片内递增 | K、D、A、伤害、爆头数与 2/3/4/5 kill 回合计数都是简单数值增量，每次写入比生成新对象快得多 |
| `MutableOpening` | 单回合玩家切片内递增 | 首杀、首死及首杀胜负后的回合胜次数是可加计数器 |
| `MutableOpeningConversion` | 地图级或全局级累计 | `roundsWithOpening` 是 Set，`openingWinnerTeamRoundWins`、`openingLoserTeamComebacks` 是全局计数 |

设计要点如下：

1. **收集路径与消费路径分离。** `collectPerformanceAccumulator` 只做幂等加法；`finalize*` 系列函数一次性把可变结构转换为不可变展示对象。
2. **避免循环引用。** 可变结构中只保留 `Set<string>`、`Record<string, number>`、`Map` 等浅结构；finalized 对象不含 Map 引用，因此可以安全序列化为 JSON。
3. **共享开销最小化。** 玩家切片同时保存 `overall`、`t`、`ct` 三份副本；这避免了每算一次侧别就扫描全部回合。
4. **作用域清晰。** 玩家维度用于 K/A/D/KAST/DR、武器与个人开火率；共享切片用于战队的 utility、objective、clutch、trade 与 opening conversion。

需要注意的是，这些 `Mutable*` 类型未导出到包外层；它们是被内部 accumulate → finalize 管道使用的实现细节。

```mermaid
classDiagram
    class MutableCombat {
        +kills number
        +deaths number
        +assists number
        +damage number
        +headshots number
        +twoKillRounds number
        +threeKillRounds number
        +fourKillRounds number
        +fiveKillRounds number
    }

    class MutableOpening {
        +firstKills number
        +firstDeaths number
        +roundWinsAfterWinningOpeningDuel number
        +roundWinsAfterLosingOpeningDuel number
    }

    class MutableOpeningConversion {
        +roundsWithOpening Set
        +openingWinnerTeamRoundWins number
        +openingLoserTeamComebacks number
    }

    class MutableTrade {
        +tradeKills number
        +tradedDeaths number
        +tradedOpeningDeaths number
        +deaths number
    }

    class MutableClutch {
        +attempts number
        +wins number
        +byOpponentCount Record
    }

    class MutablePlayerSlice {
        +combat MutableCombat
        +opening MutableOpening
        +trade MutableTrade
        +clutch MutableClutch
        +utility MutableUtility
        +objective MutableObjective
    }

    MutablePlayerSlice --> MutableCombat
    MutablePlayerSlice --> MutableOpening
    MutablePlayerSlice --> MutableTrade
    MutablePlayerSlice --> MutableClutch
```

**图示来源**
- [packages/stats/src/performance.ts:25-115](file://packages/stats/src/performance.ts#L25-L115)

**节来源**
- [packages/stats/src/performance.ts:25-115](file://packages/stats/src/performance.ts#L25-L115)

## 架构总览

主流程分为三个阶段：验证、累积、收尾。

```mermaid
sequenceDiagram
    participant Caller as "调用方"
    participant Agg as "aggregatePerformanceStats"
    participant Coll as "collectPerformanceAccumulator"
    participant Val as "validateMapFacts"
    participant Finalize as "finalizePerformanceAccumulator"

    Caller->>Agg: "传入 readonly PerformanceMapFacts[]"
    Agg->>Coll: "collectPerformanceAccumulator(facts)"
    Coll->>Val: "逐地图校验 playerRounds/objectives/playerWeapons"
    Val-->>Coll: "playerTeams 与 rounds 校验视图"
    Coll->>Coll: "对 map / player / team / weapon 做 additive 累加"
    Coll-->>Agg: "PerformanceAccumulator"
    Agg->>Finalize: "convert accumulator to PerformanceAnalytics"
    Finalize-->>Caller: "PerformanceAnalytics"
```

**图示来源**
- [packages/stats/src/performance.ts:1026-1091](file://packages/stats/src/performance.ts#L1026-L1091)
- [packages/stats/src/performance.ts:1092-1263](file://packages/stats/src/performance.ts#L1092-L1263)
- [packages/stats/src/performance.ts:458-605](file://packages/stats/src/performance.ts#L458-L605)

## 详细组件分析

### ratioSample 比率样本计算

`ratioSample(numerator, denominator)` 是全部比率字段的唯一出口。其行为包括：

| 输入场景 | `numerator` | `denominator` | `value` |
|---|---|---|---|
| 正常除法 | 原始分子 | 原始分母 | `numerator / denominator` |
| 分母为零 | 原始分子 | 0 | `null` |
| 负数分子 | 原始分子 | 正分母 | 负值比率，例如净致盲秒数除以闪光弹投掷数 |
| 非有限数 | 原始分子 | 非零 | JavaScript 默认数值运算结果 |

关键语义：

1. `value === null` 表示“分母为 0”，调用方不能直接做乘法或排序，应先判断 `value`。
2. 分子可以为负数，但除零不会得到 Infinity 或 NaN，而是显式 `null`。这一点由测试中的负数净致盲用例与空统计用例共同保证。
3. 由于分母被保留为原始数字，下游若需要区分“确实为 0”和“未知基数”，仍能基于 `denominator` 重建语义。

```mermaid
flowchart TD
    Input["接收 numerator 与 denominator"] --> CheckZero{"denominator 是否为 0"}
    CheckZero -->|是| NullValue["value = null"]
    CheckZero -->|否| Divide["value = numerator / denominator"]
    NullValue --> Output["返回 RatioSample"]
    Divide --> Output
```

**图示来源**
- [packages/stats/src/ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)

**节来源**
- [packages/stats/src/ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)

### 选手表现聚合主流程

#### 输入与约束

`PerformanceMapFacts` 是“已冻结的充分事实”。这意味着回合胜负、存活、KAST 和 clutch 结果应由证据层提供，而非在统计层重新推理。`assertPlayerRoundFact` 还做了若干内部一致性保护：

- 爆头数不能超过击杀数。
- trade kills 不能超过 kills。
- traded deaths 不能超过 deaths。
- headshotKills 不能超过 kills。
- 同一玩家在同一张图中不得更换所属战队实体键。
- 同一队伍在同一回合内的 side 与 teamWonRound 保持一致。
- 两队在该回合的 side 相反，且只有一个队获胜。
- 开启对决必须恰好有一名 `won` 与一名 `lost` 玩家，且双方属于不同队伍。

#### 回合级到选手级的归约

对每一场地图，函数依次处理三类事实：

1. **玩家回合事实。** `addPlayerRound` 更新玩家 combat、KAST 回合数、存活回合数，并把回合键加入玩家的 roundKeys。
2. **目标事实。** `addObjective` 累计 plant / defuse / plantsConverted / knownPlantOpportunities。
3. **武器事实。** `addWeapon` 累计玩家、战队、全局武器维度。

回合键使用 `${mapKey}\u0000${roundSeq}` 拼接。`\u0000` 作为边界字符，避免 `map-1` + `roundSeq=12` 与 `map-12` + `roundSeq=1` 哈希碰撞。

#### K/A/D 与三杀、四杀、五杀

| 指标 | 累计来源 | 分母 |
|---|---|---|
| `kills` / `deaths` / `assists` / `damage` | `PerformancePlayerRoundFact` | `rounds` |
| `twoKillRounds` | 该回合 `kills === 2` | 回合数 |
| `threeKillRounds` | 该回合 `kills === 3` | 回合数 |
| `fourKillRounds` | 该回合 `kills === 4` | 回合数 |
| `fiveKillRounds` | 该回合 `kills >= 5` | 回合数 |

注意五杀使用 `>= 5`，因为更高连杀仍属于五杀及以上范畴；其余三项使用严格相等，保证一轮只能落入一个桶。

#### KAST

KAST 直接使用上游 `PerformancePlayerRoundFact.kast` 布尔值，并在 `rounds > 0` 时用 `rate(kastRounds, rounds)` 产出 `RatioSample`。因此 `value` 可能为 0、小数或 `null`。若上游传入全为 false，则 KAST 比率 `value` 为 0 而不是 `null`。

#### ADR、DPR、KPR

ADR、DPR、KPR 不是独立公式，而是 damagePerRound、deathsPerRound、killsPerRound 的语义解释：

- `killsPerRound = rate(kills, rounds)`
- `deathsPerRound = rate(deaths, rounds)`
- `assistsPerRound = rate(assists, rounds)`
- `damagePerRound = rate(damage, rounds)`

当 `rounds` 为 0 时，这四个比率均为 `{ value: null }`。

#### 其他比率

| 比率 | 分子 | 分母 |
|---|---|---|
| `headshotRate` | headshots | kills |
| `survival` | survivalRounds | rounds |
| `kast` | kastRounds | rounds |
| `firstKillsPerRound` | firstKills | rounds |
| `firstDeathsPerRound` | firstDeaths | rounds |
| `winRateAfterWinningOpeningDuel` | roundWinsAfterWinningOpeningDuel | firstKills |
| `comebackRateAfterLosingOpeningDuel` | roundWinsAfterLosingOpeningDuel | firstDeaths |
| `tradedDeathsPerDeath` | tradedDeaths | deaths |
| `plantsConversions` | plantsConverted | knownPlantOpportunities |
| `enemyBlindSecondsPerFlash` | enemyBlindSeconds | flashesThrown |
| `plantConversions` | plantsConverted | knownPlantOpportunities |

其中 `headshotRate` 在 kills 为零时会得到 `value: null`；若上游传入 headshots 为零、kills 为非零，则比率为 0。

#### Rating 与命名说明

当前 `performance.ts` 不计算游戏引擎意义上的 `Rating`。源码注释中的 Rating 通常是对上述比率字段的业务组合。当前导出的选手展示对象包含以下可用于衍生 Rating 的原子比率：

- `combat.killsPerRound`
- `combat.deathsPerRound`
- `combat.damagesPerRound`
- `combat.headshotRate`
- `kast`
- `opening.successRate`
- `clutch.winRate`

若产品层需要 Rating，应在消费 `PerformancePlayerSummary.slices.overall.combat` 与 `.kast` 之后自行加权计算，而不是向 `performance.ts` 隐藏导入。

```mermaid
flowchart TD
    Facts["回合级事实"] --> Validate["validateMapFacts"]
    Validate --> PlayerAdd["addPlayerRound"]
    PlayerAdd --> Slice["MutablePlayerSlice"]
    Slice --> FinalPlayer["finalizePlayerSlice"]
    FinalPlayer --> PlayerSummary["PerformancePlayerSummary"]

    RoundKeys["回合键集合"] --> Rounds["rounds 数量"]
    Rounds --> RateAll["各比率分母"]
```

**图示来源**
- [packages/stats/src/performance.ts:651-680](file://packages/stats/src/performance.ts#L651-L680)
- [packages/stats/src/performance.ts:798-818](file://packages/stats/src/performance.ts#L798-L818)
- [packages/stats/src/performance.ts:1026-1091](file://packages/stats/src/performance.ts#L1026-L1091)

**节来源**
- [packages/stats/src/performance.ts:235-605](file://packages/stats/src/performance.ts#L235-L605)
- [packages/stats/src/performance.ts:651-818](file://packages/stats/src/performance.ts#L651-L818)
- [packages/stats/src/types.ts:321-435](file://packages/stats/src/types.ts#L321-L435)

### 函数签名与返回值约定

| 函数 | 主要参数 | 返回值 | 不可变性约定 |
|---|---|---|---|
| `aggregatePerformanceStats` | `facts: readonly PerformanceMapFacts[]`，可选 `options.labels` | `PerformanceAnalytics` | 输出对象本身未被 deep freeze；`provenance.analysisVersions`、`teams[].team.entityKeys`、`players[].teamEntityKeys` 等为新的 Sortable Array |
| `collectPerformanceAccumulator` | `facts: readonly PerformanceMapFacts[]` | `PerformanceAccumulator` | 内部含 `Set`、`Map` 等可变容器 |
| `finalizePerformanceAccumulator` | `state: PerformanceAccumulator`，可选 `options.labels` | `PerformanceAnalytics` | 与 `aggregatePerformanceStats` 相同的只读展示模型 |
| `aggregateWeaponStats` | `facts: readonly WeaponMapFacts[]`，可选 `options.labels` | `WeaponStatsAnalytics` | 输出为只读展示结构，不含 internal Map |

`labels` 仅影响 `entityRef` 生成的 `displayName`：若 labels 中存在实体键，则 `displayName` 为显示名称，否则回退为原始 entityKey。标签不会影响任何数值推导，也不会改变排序顺序。

**节来源**
- [packages/stats/src/performance.ts:1026-1043](file://packages/stats/src/performance.ts#L1026-L1043)
- [packages/stats/src/performance.ts:1045-1091](file://packages/stats/src/performance.ts#L1045-L1091)
- [packages/stats/src/performance.ts:1242-1263](file://packages/stats/src/performance.ts#L1242-L1263)
- [packages/stats/src/types.ts:201-435](file://packages/stats/src/types.ts#L201-L435)

### 高并发与高频调用的内存与 GC 特征

| 资源点 | 分配特征 | 建议 |
|---|---|---|
| `PerformanceAccumulator` | 每张地图至少产生 1 个 `MutableMap`，每个玩家产生 1 个 `MutablePlayer`，每队 1 个 `MutableTeam` | 单场比赛玩家数量有限，整体可控 |
| 回合键 `Set` | 每个 player/team/map/global 维护一份 `roundKeys` | 不要跨批次共享同一个 `Set` |
| `weapons.players` | 武器维度用 `Map<string, number>` 记录玩家击杀贡献 | 若只关心总量，可使用轻量武器统计函数族避免玩家级追踪 |
| 排序数组 | `sortedPlayerRounds`、`sortedObjectives`、`sortedWeapons` 都会创建新数组 | 输入已是有序时可改用稳定原地迭代，减少中间数组 |
| `analysisVersions` | 使用 `Set<string>`，最终转成去重数组 | 同一分析版本多次输入只保留一次 |
| `empty*` 工厂 | 每次都创建新 `Set` / `Map` | 对高频单次调用是必要开销，不应缓存到模块级可变对象 |

批量聚合建议：

1. **尽量传入同一场比赛的多张地图**，以减少重复的 Map/Map 初始化次数。
2. **避免反复调用 `aggregatePerformanceStats` 合并同一批事实**；应先在调用端合并事实数组，再调用一次。
3. **仅需要武器时优先 `aggregateWeaponStats`**，它不需要 validate playerRounds 与 objectives，也不构建玩家/战队切片。
4. **对超大回放流**，可在业务层把多个回合事实先拼成多张虚拟 `PerformanceMapFacts`，再统一入参，避免 JS 层逐条追加对象。
5. **JSON 序列化前应去掉大 Map 结构**。这里 finalize 阶段已经只输出普通对象，可以直接序列化。

**节来源**
- [packages/stats/src/performance.ts:1045-1091](file://packages/stats/src/performance.ts#L1045-L1091)
- [packages/stats/src/performance.ts:1120-1210](file://packages/stats/src/performance.ts#L1120-L1210)
- [packages/stats/src/performance.ts:1242-1263](file://packages/stats/src/performance.ts#L1242-L1263)

## 依赖关系分析

```mermaid
graph TB
    P["performance.ts"] --> T["types.ts"]
    P --> R["ratio.ts"]
    P --> PI["index.ts"]
    T --> PI
    PI --> PROJ["projection.js"]
    TEST["performance.test.ts"] --> PI

    PI -.导出类型.-> T
```

**图示来源**
- [packages/stats/src/index.ts:1-2](file://packages/stats/src/index.ts#L1-L2)
- [packages/stats/src/performance.ts:1-12](file://packages/stats/src/performance.ts#L1-L12)

### 直接依赖

| 模块 | 用途 |
|---|---|
| `./types.js` | 输入事实、输出摘要、`TeamSlot`、`Side`、`RatioSample`、`ClutchSplitKey` 等 |
| `./ratio.js` | 唯一比率计算入口 |
| `./projection.js` | index 重新导出，但不进入 performance.ts 运行期 |

`performance.ts` 对 `./projection.js` 没有 import 依赖；`index.ts` 只是把 projection 相关的聚合入口一并导出给外部消费者。

**节来源**
- [packages/stats/src/index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)
- [packages/stats/src/performance.ts:1-12](file://packages/stats/src/performance.ts#L1-L12)

## 性能注意事项

1. **主要成本来自排序与映射构造。** `sortedPlayerRounds`、`sortedObjectives`、`sortedWeapons` 都在每次调用时拷贝新数组并排序；排序依据包括 `roundSeq`、玩家/entityKey、weapon、teamEntityKey 等字段。
2. **ratios 是唯一新增的对象热点。** 每个 finalized 片段都会生成一组 `RatioSample`；这是必要的精度表达，但不是性能瓶颈。
3. **`roundKeys` 是关键尺寸变量。** 对于长期会话，应保持每张图/每个玩家/每个战队只有一份 `Set<string>`；不要在 finalize 后再次访问该 Set。
4. **`aggregatePerformanceStats([])` 走零值短路路径**，只返回 `zeroPerformanceModel`，适合批量流水线中的容错分支。
5. **武器统计的零依赖子路径更高效。** 如果只需要全球武器击杀、爆头率和 topPlayer，`aggregateWeaponStats` 不校验回合事实，也不维护玩家/战队切片。
6. **禁止重用 `PerformanceAccumulator` 的输出。** finalize 产物虽然深结构扁平，但其中的数组仍会被后续 sort、扩展语法等操作修改或替换，不应被缓存为跨请求共享对象。

[本节给出通用优化建议，不涉及特定行号分析]

## 测试行为说明

测试文件定义了两种简化输入：

| 工具函数 | 用途 |
|---|---|
| `utility` | 生成默认闪光/烟雾/爆炸/燃烧弹辅助事实 |
| `playerRound` | 生成默认玩家回合事实，并允许覆写击杀、死亡、headshot、utility 等 |
| `performanceFacts` | 生成一张 `PerformanceMapFacts`，可指定 mapKey、matchKey、mapName、teamAWins 等 |

主要断言行为如下：

1. **投影往返与只冻事实聚合等价。** 把 `collectPerformanceProjection` 的输出进行 `JSON.parse(JSON.stringify(...))` 后，`aggregatePerformanceProjections([restored])` 应与 `aggregatePerformanceStats([facts])` 相等。
2. **多地图聚合与顺序无关。** 同一组 maps 正向与反向输入的 `aggregatePerformanceProjections` 输出相同。
3. **身份重映射有效。** `remapPerformanceProjection` 能把 `team-a`、`team-b` 重映射为 `club:team-a` 等形式，并反映到最终的 players/teams 列表。
4. **单队裁剪保留开局转换。** `scopePerformanceProjectionToTeam(projection, 'team-a')` 只保留该队玩家、回合与全局 opening conversion；另一队 `roundCount` 为 0。
5. **零分母为 null，负分子保留。** 负数净致盲秒数仍留在 `netBlindSecondsPerFlash` 中，但当没有任何地图时，`totals.utility.netBlindSecondsPerFlash` 的 `value` 为 `null`。
6. **混合 semanticProfile 被拒绝。** 两条 profile 不同的投影放入同一聚合会抛出包含 `mixed semantic profile` 的错误。
7. **身份坍缩被拒绝。** 重映射函数把所有队伍映射成相同 key，会使不同实体合并，从而触发 distinct identity 校验失败。
8. **武器统计与完整全局武器等价。** 只用 `playerWeapons` 调用 `aggregateWeaponStats` 得到的 `provenance` 与非空 weapons 字段，应与完整 `aggregatePerformanceStats` 的 global weapons 一致；空输入返回全零 `WeaponStatsAnalytics`。
9. **topPlayer 受 labels 影响。** 给定玩家标签后，`awp` 的 `topPlayer.displayName` 应为标签中指定的显示名称。

```mermaid
flowchart TD
    Test["performance.test.ts 夹具"] --> Case1["多地图聚合与顺序无关"]
    Test --> Case2["身份重映射与队伍裁剪"]
    Test --> Case3["零分母返回 null"]
    Test --> Case4["混合 semanticProfile 报错"]
    Test --> Case5["身份重映射导致重复实体报错"]
    Test --> Case6["窄武器事实等价于完整全局武器"]
    Test --> Case7["空武器统计返回零值模型"]
```

**图示来源**
- [packages/stats/test/performance.test.ts:201-344](file://packages/stats/test/performance.test.ts#L201-L344)

**节来源**
- [packages/stats/test/performance.test.ts:1-200](file://packages/stats/test/performance.test.ts#L1-L200)
- [packages/stats/test/performance.test.ts:201-344](file://packages/stats/test/performance.test.ts#L201-L344)

## 故障排查

| 错误形态 | 可能原因 | 修复方向 |
|---|---|---|
| `Invalid PerformanceMapFacts ... must be a non-empty string` | `semanticProfile`、`analysisVersion`、`mapKey`、`teamEntityKeys.*` 为空 | 补齐上游必填字段 |
| `teamA and teamB must differ` | 两支队伍共用同一实体键 | 修正战队注册逻辑 |
| `must belong to this map` | 玩家回合或武器的 `teamEntityKey` 不在本图的 `teamEntityKeys` 中 | 核对地图到实体键映射 |
| `changes team within one map` | 同一玩家在本图中切换了战队 | 确认该玩家是否属于另一张地图 |
| `team side changes within one round` | 同一队伍在一回合中出现不同 side | 修正回合级队伍侧别源数据 |
| `round winner is inconsistent across teams` | 不同玩家对同一回合的胜负不一致 | 以证据层为准，不在此处二次推断 |
| `opening duel must contain exactly one won and one lost player` | 一局开局决斗缺少或多余对阵双方 | 修正 `openingDuel` 标记 |
| `duplicate (roundSeq=..., playerEntityKey=...)` | 同一回合、同一玩家出现两次 | 过滤或去重事实表 |
| `headshots must not exceed kills` | 上游爆头数大于击杀数 | 修正伤害事件聚合 |
| `must be t or ct` | 非法 `side` 值 | 使用 `'t' \| 'ct'` |
| `opponentCount must be between 1 and 5` | clutch 对手数超出离散分组范围 | 检查上游存活对手统计 |
| 聚合结果为 `value: null` | 分母为 0，例如没有回合、没有击杀或没有闪 | 调用方应先判空，再比较数值 |
| `mixed semantic profile` | 多条数据携带不同 `semanticProfile` | 同一聚合请求只放同一 profile 的数据 |

**节来源**
- [packages/stats/src/performance.ts:235-605](file://packages/stats/src/performance.ts#L235-L605)
- [packages/stats/test/performance.test.ts:265-344](file://packages/stats/test/performance.test.ts#L265-L344)

## 结论

`performance.ts` 的核心价值在于提供一个明确的三段式统计管线：**只读事实 → 可变累积 → 只读展示**。常量层面，`TEAM_SLOTS` 保证槽位与阵营校验的统一性，`CLUTCH_KEYS` 把 1 到 5 的对局劣势场景固化为稳定键空间。中间结构方面，`MutableCombat`、`MutableOpening`、`MutableOpeningConversion` 分别承担玩家战斗计数、选手开局对决计数和地图级开局转换累计。比率全部经过 `ratioSample`，从而把除零风险收敛为显式的 `null`。

对外契约上，函数接受 `readonly` 事实数组，返回扁平化的展示对象；内部 Map/Set 生命周期局限在 `collectPerformanceAccumulator` 返回的累积器中，finalize 后再不暴露可变结构。对于高频场景，建议优先批量传参、按需选择武器窄路径，并对 `RatioSample.value` 做空值防护。若产品层需要 Rating 等综合评分，应基于已输出的 `combat`、`kast`、`opening`、`clutch` 比率进一步建模，而不是修改这个不产生业务评分的归约层。

[本节总结整个实现，不再分析具体文件]