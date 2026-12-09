# 比率样本计算（ratio）

<cite>
**本文引用的文件**
- [ratio.ts](file://packages/stats/src/ratio.ts)
- [types.ts](file://packages/stats/src/types.ts)
- [index.ts](file://packages/stats/src/index.ts)
- [aggregate-map.ts](file://packages/stats/src/aggregate-map.ts)
- [performance.ts](file://packages/stats/src/performance.ts)
- [README.md](file://packages/stats/README.md)
- [package.json](file://packages/stats/package.json)
- [round-stats.test.ts](file://packages/stats/test/round-stats.test.ts)
- [performance.test.ts](file://packages/stats/test/performance.test.ts)
- [smoke-stats.mjs](file://scripts/smoke-stats.mjs)
</cite>

## 目录
1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能与数值稳定性说明](#性能与数值稳定性说明)
8. [测试覆盖解读](#测试覆盖解读)
9. [故障排查指南](#故障排查指南)
10. [结论与扩展建议](#结论与扩展建议)

## 简介

`@cs2-toolkit/stats` 提供面向反恐精英二级的零运行时依赖统计模块。该包消费已经冻结的局事实或玩家回合性能数据，不负责回放解析、身份映射或产品特有解释。比率计算集中在 `ratio.ts` 中，并由聚合与性能模块产出 KAST、胜率、经济优势比等派生指标。

本文聚焦 `ratioSample`：它的输入是整型分子和分母，输出为标准化比率样本。返回值同时保留原始计数，以便调用方显示样本规模并解释比率。

## 项目结构

`packages/stats` 当前导出一个统一 ESM 入口。`ratio.ts` 不直接对外暴露，而是被类型定义和具体聚合函数引入。

```mermaid
graph TB
  A["RatioSample 类型<br/>packages/stats/src/types.ts"] --> B["ratioSample<br/>packages/stats/src/ratio.ts"]
  C["aggregate-map.ts<br/>packages/stats/src/aggregate-map.ts"] --> B
  D["performance.ts<br/>packages/stats/src/performance.ts"] --> B
  E["index.ts 统一导出<br/>packages/stats/src/index.ts"] --> F["ratio.ts"]
  G["单元测试<br/>round-stats.test.ts"] --> C
  H["单元测试<br/>performance.test.ts"] --> D
```

**图示来源**
- [types.ts:14-21](file://packages/stats/src/types.ts#L14-L21)
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

**章节来源**
- [package.json:1-51](file://packages/stats/package.json#L1-L51)
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

## 核心组件

### ratioSample：函数签名与语义

`ratioSample` 接收两个数字：

- `numerator`：成功次数或事件数。
- `denominator`：机会数或总数。
- 可选精度与舍入参数目前未实现；若未来需要，应作为第二个对象参数传入，而不是改变位置参数的语义。

返回值为 `RatioSample`，包含三个字段：

| 字段 | 类型 | 语义 |
|---|---|---|
| `numerator` | `number` | 原子成功计数，由上游累计器提供。 |
| `denominator` | `number` | 原子机会计数，由上游累计器提供。 |
| `value` | `number \| null` | 原始浮点比率；当分母为零时为 `null`。 |

该函数本身不做四舍五入、百分号转换或置信区间估计。它只做两件事：记录样本量，并在可以安全除法时给出原始比率。

**章节来源**
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)
- [types.ts:14-21](file://packages/stats/src/types.ts#L14-L21)

### RatioSample 的数据契约

`RatioSample` 是所有比率字段的稳定载体。下游接口包括：

- 全局或团队胜率。
- T 侧和 CT 侧胜率。
- 手枪局胜率。
- 第二回合转化率与Break成功率。
- 经济对抗全买的胜率。
- 人机数量优势胜率。
- 多张地图聚合中的总和比率。

所有字段都采用相同三元组：成功数、机会数、可除比率或空值。这种一致结构使 JSON 序列化、投影合并和消费端渲染逻辑无需关心具体比率名称。

**章节来源**
- [types.ts:14-21](file://packages/stats/src/types.ts#L14-L21)
- [types.ts:23-90](file://packages/stats/src/types.ts#L23-L90)
- [types.ts:91-170](file://packages/stats/src/types.ts#L91-L170)

## 架构总览

`ratioSample` 处于统计流水线末端：上游负责把原始局事实或玩家回合事实累积成非负整数，再由终态函数生成 `RatioSample`。

```mermaid
flowchart TD
  A["原始局事实或性能事实"] --> B["累计机会数与成功数"]
  B --> C["检查是否可达除法"]
  C -->|分母大于零| D["计算浮点比率"]
  C -->|分母为零| E["写入 null"]
  D --> F["RatioSample"]
  E --> F
  F --> G["KAST 相关比率"]
  F --> H["胜率、转化率、经济比"]
  F --> I["地图与全局聚合结果"]
```

`performance.ts` 和 `aggregate-map.ts` 通过 `./ratio.js` 引用该函数。类型则从 `./types.js` 取得。外部消费者只从 `@cs2-toolkit/stats` 统一入口看到类型及上层 API，通常不会直接导入 `ratioSample`。

**图示来源**
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)
- [aggregate-map.ts:1-12](file://packages/stats/src/aggregate-map.ts#L1-L12)
- [performance.ts:1-35](file://packages/stats/src/performance.ts#L1-L35)
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

## 详细组件分析

### ratioSample 内部行为

函数体非常精简：

1. 将 `numerator` 和 `denominator` 原样放入结果对象。
2. 用 `denominator === 0` 判断除法可行性。
3. 分母为零时，`value` 为 `null`。
4. 否则返回 `numerator / denominator`。

这意味着该函数信任调用方传入的是数值。它没有对 `NaN`、正负无穷、小数或非数字类型做防御性检查。这是有意保持轻量，因为真正的输入校验发生在更上游的类型断言和事实校验流程中。

**章节来源**
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)

#### 边界条件处理策略

| 输入情况 | 行为 | 说明 |
|---|---|---|
| `denominator` 为 `0` | `value` 为 `null` | 避免产生 `Infinity` 或未定义结果。 |
| `numerator` 大于 `denominator` | 返回大于 `1` 的浮点数 | 该函数本身不做业务上限拦截。 |
| `numerator` 为负数 | 返回负浮点数 | 统计上允许表示净收益；部分比率如每闪光造成的敌方失明秒数明确支持负分子。 |
| `numerator` 为 `NaN` | 返回 `NaN` | 无类型守卫；应在上游保证计数为有限数值。 |
| `numerator` 为正负无穷 | 返回 `Infinity` 或 `-Infinity` | 同上，依赖上游校验。 |
| `denominator` 为 `NaN` 或无限 | 参与除法得到非正常结果 | 除法判断只检查等于零。 |

对于 CS2 局统计而言，典型场景的分母是非负整数，分子不超过分母。但在设计层面，`ratioSample` 是纯数学转换器，而非业务策略验证器。若希望阻止分子超过分母，应在调用方或聚合层做断言，而不污染通用比率函数。

#### 数值运算时序

```mermaid
sequenceDiagram
  participant Caller as "聚合函数"
  participant Ratio as "ratioSample"
  participant Result as "RatioSample"

  Caller->>Ratio: "传入分子与分母"
  Ratio->>Result: "保存 numerator"
  Ratio->>Result: "保存 denominator"
  alt "分母等于零"
    Ratio->>Result: "value 设为 null"
  else "分母不等于零"
    Ratio->>Result: "value 设为分子除以分母"
  end
  Ratio-->>Caller: "返回标准化比率样本"
```

**图示来源**
- [ratio.ts:3-9](file://packages/stats/src/ratio.ts#L3-L9)

### 在 aggregate-map.ts 中的使用方式

`aggregate-map.ts` 是比率的主要上游之一。它维护可变计数器，例如团队回合数、回合胜利数、手枪成功数和机会数。最终化阶段把这些计数交给 `ratioSample`，生成：

- 整体回合胜率。
- T 侧与 CT 侧胜率。
- 手枪胜率。
- 第二回合转化率与 Break 率。
- 经济对抗全买的各类胜率。
- Eco/Semi 翻盘综合胜率。
- 多人优势胜率表。

这些字段最终组成 `TeamRoundStats`、`MapRoundSummary` 和 `MapStatsAnalytics`。由于 `numerator` 和 `denominator` 始终来自同一累计过程，`value` 与其父级计数保持一致。

```mermaid
flowchart TD
  A["回合事实"] --> B["按团队与侧面累计"]
  B --> C["手枪、经济、转点和换边等子累计"]
  C --> D["finalizeTeam 与 finalizeSideRates"]
  D --> E["ratioSample"]
  E --> F["TeamRoundStats.winRates"]
  E --> G["TeamRoundStats.conversionRate"]
  E --> H["MapStatsAnalytics.totals.rates"]
```

**图示来源**
- [aggregate-map.ts:1-12](file://packages/stats/src/aggregate-map.ts#L1-L12)
- [aggregate-map.ts:140-200](file://packages/stats/src/aggregate-map.ts#L140-L200)

### 在 performance.ts 中的使用方式

`performance.ts` 同样通过 `./ratio.js` 导入比率函数。它将玩家 KAST、生存、残局、道具和拆爆任务等多种表现事实累积到可变切片后，汇总为每玩家、每队伍、每张地图的性能摘要。其中任何基于成功次数与尝试次数的派生字段都会落到 `RatioSample`。

测试中对旧格式的 `successes`、`attempts`、`rate` 进行规范化，再与新结构的 `numerator`、`denominator`、`value` 比较，这间接表明比率对象的三字段形态被视为公共数据结构的一部分。

**章节来源**
- [performance.ts:1-35](file://packages/stats/src/performance.ts#L1-L35)
- [performance.test.ts:127-155](file://packages/stats/test/performance.test.ts#L127-L155)

## 依赖关系分析

`ratio.ts` 的依赖结构非常浅，只有单向类型引用和一个导出模块。

```mermaid
graph LR
  Types["types.ts<br/>RatioSample"] --> Ratio["ratio.ts<br/>ratioSample"]
  Aggregate["aggregate-map.ts"] --> Ratio
  Performance["performance.ts"] --> Ratio
  Index["index.ts"] --> Ratio
  TestA["round-stats.test.ts"] --> Aggregate
  TestB["performance.test.ts"] --> Performance
```

| 方向 | 耦合度 | 风险 |
|---|---:|---|
| 类型定义依赖 `types.ts` | 低 | 仅编译期契约，不影响运行期逻辑。 |
| `aggregate-map.ts` 依赖 `ratio.ts` | 低 | 仅消费返回值三元组。 |
| `performance.ts` 依赖 `ratio.ts` | 低 | 仅消费返回值三元组。 |
| `index.ts` 重新导出类型 | 低 | 不引用 `ratio.ts` 源码，但统一暴露类型。 |
| 测试依赖上层 API | 中 | 通过端到端路径间接验证比率形态。 |

目前没有观察到反向依赖，也没有循环引用。新增消费者时应继续以 `RatioSample` 为唯一交互面。

**图示来源**
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)
- [index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

## 性能与数值稳定性说明

### 时间复杂度

单次 `ratioSample` 调用执行一次加法判断和最多一次除法。其时间与空间均为常数。

### 浮点误差与漂移控制

`numerator` 和 `denominator` 来自已冻结的事实计数，通常为整数。浮点误差主要出现在除法结果中。推荐在消费层采取以下策略：

1. 渲染时根据业务需求格式化百分比，而不是改动库内 `value`。
2. 跨多张地图求平均前，先累计机会数与成功数，再重新调用 `ratioSample`。不要在 `value` 上做简单算术平均。
3. 对比两个比率前，若需容忍误差，可基于足够小的阈值比较，但必须优先比较成功数与机会数是否等价。
4. 长时间序列应保持“累加计数 + 终态比率”的两阶段模型，不要把上一次的小数结果作为下一次输入。

`README.md` 明确指出，`value` 是原始比率，不是百分比，并且分母为零时是 `null`。这进一步说明库的责任是保留完整信息，而格式化和近似属于消费者职责。

**章节来源**
- [README.md:95-100](file://packages/stats/README.md#L95-L100)

## 测试覆盖解读

测试文件并不直接调用 `ratioSample`，而是通过 `collectRoundStats`、`aggregateMapStats`、`aggregatePerformanceStats` 及性能投影流程验证比率语义。关键断言要点如下：

| 案例 | 关注点 | 比率影响 |
|---|---|---|
| 不同经济组合标签 | 工厂证据标签不被改写 | 影响经济对抗全买与 Eco/Semi 翻盘的分子、分母。 |
| 单侧手枪或空样本 | 无机会时比率为空 | `pistolWinRate.value`、`sideWinRates.value` 等为 `null`。 |
| 第二回合跳回合 | 要求连续行 | 第二回合转化率与 Break 率的分子、分母保持为零。 |
| 半局换边 | T 侧与 CT 侧独立计数 | T/CT 胜率分别正确计算。 |
| 某侧无人 | 零分母 | 对应侧比率为 `{ numerator: 0, denominator: 0, value: null }`。 |
| 多地图聚合 | 先累计机会与胜利，再计算比率 | 避免错误地直接平均小数结果。 |
| 性能投影往返 | 投影与直算一致 | 比率对象形态应匹配预期结构。 |
| 旧比率结构归一化 | 兼容历史字段名 | 旧 `rate`、`successes`、`attempts` 映射为新三元组。 |

Smoke 测试还验证打包后的 ESM 入口能导入统计函数、版本号和类型，从而确认公开 API 不会被重构破坏。

**章节来源**
- [round-stats.test.ts:66-200](file://packages/stats/test/round-stats.test.ts#L66-L200)
- [performance.test.ts:127-200](file://packages/stats/test/performance.test.ts#L127-L200)
- [smoke-stats.mjs:135-200](file://scripts/smoke-stats.mjs#L135-L200)

## 故障排查指南

| 现象 | 可能原因 | 处理方式 |
|---|---|---|
| 比率字段为 `null` | 对应机会数为零 | 显示“未知”或“暂无数据”，不要打印 `Infinity`。 |
| `value` 为 `NaN` | 上游传入非数值或脏数据 | 在 `performance.ts` 或 `aggregate-map.ts` 的输入校验处定位问题，不要仅在 `ratioSample` 里吞掉异常。 |
| `value` 大于 `1` | 分子大于分母 | 检查上游业务计数是否重复累计或误分类。 |
| 长期均值漂移 | 对小数求平均而非累计机会 | 改用累计成功数与累计机会数后重新计算。 |
| 构建产物缺少声明文件 | npm/pnpm 包或脚本未正确发布 | 运行 smoke 脚本核对 `dist/index.js` 与 `dist/index.d.ts`。 |
| 导入失败 | 未使用统一入口 | 从 `@cs2-toolkit/stats` 导入类型和函数，不要绕过 `index.ts`。 |

**章节来源**
- [README.md:95-100](file://packages/stats/README.md#L95-L100)
- [smoke-stats.mjs:25-70](file://scripts/smoke-stats.mjs#L25-L70)

## 结论与扩展建议

`ratioSample` 是一个最小可行的比率构造器：记录分子、分母，并在合法时返回原始浮点比率。当前实现不执行精度控制、舍入、百分号转换、置信区间、加权或滑动窗口计算。这正是其设计优点——统计语义与展示语义分离，让上层模块能够准确表达样本规模。

### 可扩展分支设计

若未来需要支持加权比率，建议在 `ratioSample` 新增可选配置对象，同时保留原有二元签名以保持向后兼容。可考虑的新参数包括权重数组、有效性掩码或观察质量评分。

若未来需要滑动窗口比率，不应直接修改 `ratioSample` 的计算逻辑，而是在其上一层增加滚动累计器。滑动窗口应管理过期观测与窗口大小，然后每次把最新的 `(weightedNumerator, weightedDenominator)` 传给 `ratioSample`。

对于置信区间和误差范围，推荐引入新的辅助方法或新的返回结构，而不是扩大 `RatioSample` 的默认语义。这样既保留现有消费者的简洁性，又为高阶统计留出明确扩展点。

**章节来源**
- [ratio.ts:1-9](file://packages/stats/src/ratio.ts#L1-L9)
- [types.ts:14-21](file://packages/stats/src/types.ts#L14-L21)
- [README.md:95-100](file://packages/stats/README.md#L95-L100)