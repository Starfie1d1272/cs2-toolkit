# JSON 容错解析（parse.ts）

<cite>
**本文引用的文件**
- [parse.ts](file://packages/gsi/src/parse.ts)
- [types.ts](file://packages/gsi/src/types.ts)
- [index.ts](file://packages/gsi/src/index.ts)
- [degraded-fields.json](file://packages/gsi/test/fixtures/degraded-fields.json)
- [bot-short-id.json](file://packages/gsi/test/fixtures/bot-short-id.json)
- [health-c4-preview-zero.json](file://packages/gsi/test/fixtures/health-c4-preview-zero.json)
- [rc25-holstered-c4.json](file://packages/gsi/test/fixtures/rc25-holstered-c4.json)
- [spectator-full.json](file://packages/gsi/test/fixtures/spectator-full.json)
- [player-view.json](file://packages/gsi/test/fixtures/player-view.json)
- [over-64-diagnostics.json](file://packages/gsi/test/fixtures/over-64-diagnostics.json)
</cite>

## 目录

1. [介绍](#介绍)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能注意事项](#性能注意事项)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)
10. [附录：样例数据与预期行为](#附录样例数据与预期行为)

## 介绍

`@cs2-toolkit/gsi` 的 JSON 容错解析模块位于 `packages/gsi/src/parse.ts`。它负责把 Counter-Strike 2 提供的状态快照输入对象转换为内部稳定的 `GsiPayload`，并在过程中完成三类工作：

1. **类型校验**：通过字符串正则、数字范围、枚举白名单检查输入是否可信。
2. **缺失保护**：可选字段不存在时不抛错，而是省略对应结果字段。
3. **诊断上报**：把可容忍的脏数据记录为诊断信息，同时保证输出依然可用。

该模块导出三个对外 API：`parseGsiPayload`、`parseGsiVector`、`parseGsiDecimal`，以及数据清洗函数 `sanitizeGsiPayload`。所有类型定义集中在 `types.ts`，并通过 `index.ts` 统一暴露给使用者。

## 项目结构

解析相关代码按“职责分层”组织：

| 文件 | 职责 |
|---|---|
| `types.ts` | 定义 `GsiPayload`、`GsiParseResult`、`GsiDiagnostic`、`GsiCoverage`、各区块类型及枚举。 |
| `parse.ts` | 实现正则校验、向量与十进制解析、块级解析器、诊断收集、清洗函数。 |
| `index.ts` | 重导出公共解析函数与类型，隐藏内部实现。 |
| `test/fixtures/*.json` | 覆盖字段缺失、非法枚举、NaN、空位、超长诊断等边界用例。 |

```mermaid
graph TB
    Types["types.ts<br/>数据结构与类型"]
    Parse["parse.ts<br/>解析、校验、诊断"]
    Public["index.ts<br/>公共导出"]
    Fixtures["test/fixtures/*.json<br/>边界测试数据"]

    Public --> Parse
    Parse --> Types
    Fixtures --> Public
```

**图表来源**
- [index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [parse.ts:1-20](file://packages/gsi/src/parse.ts#L1-L20)
- [types.ts:1-193](file://packages/gsi/src/types.ts#L1-L193)

**本节来源**
- [index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [types.ts:1-193](file://packages/gsi/src/types.ts#L1-L193)
- [parse.ts:1-20](file://packages/gsi/src/parse.ts#L1-L20)

## 核心组件

### parseGsiPayload

`parseGsiPayload` 是入口函数。其输入类型为 `unknown`，返回联合类型 `GsiParseResult`。

| 分支 | `ok` | `payload` | `coverage` | `diagnostics` | `suppressedCount` |
|---|---:|---|---|---|---:|
| 根对象不是普通对象 | `false` | 无 | 全为 `absent` | 包含 `invalid_root` 诊断 | `0` |
| 成功或仅含降级字段 | `true` | `GsiPayload` | 各区块 `present` 或 `degraded` | 非空数组 | 大于等于 `0` |

每个顶层区块都遵循同一流程：先判断是否存在且不为 `undefined`，再调用对应解析器，把结果状态的 `present`、`degraded` 写入 `coverage`，并把值复制到 `payload`。即使某个区块失败，也不会中断其他区块的解析。

根节点失败的返回值只包含诊断元信息；正常结果的 `payload` 始终是一个稳定对象，不含 `auth` 等未声明字段——上层业务可使用 TypeScript 的 `{ ok: true; payload }` 守卫直接访问。

**本节来源**
- [parse.ts:20-20](file://packages/gsi/src/parse.ts#L20-L20)
- [parse.ts:653-846](file://packages/gsi/src/parse.ts#L653-L846)
- [types.ts:168-193](file://packages/gsi/src/types.ts#L168-L193)

### sanitizeGsiPayload

`sanitizeGsiPayload` 对任意输入对象执行一次性浅拷贝并删除 `auth` 键。它不修改原始对象，也不进行深层遍历。

| 输入特征 | 输出特征 |
|---|---|
| 不含 `auth` | 返回新对象，属性与原对象一致 |
| 含有 `auth` | 返回新对象，`auth` 被移除 |
| 传入类实例 | 仍会删除 `auth`，但原型方法不会被复制 |
| 传入 `null`、数组或其他值 | 由调用方承担类型错误风险，TypeScript 要求必须是对象类型 |

语义上，它承担**不可信上游字段的安全剥离**职责。真正的空值规范化发生在各 `read*` 读取器中：缺失键返回 `undefined`，字段值类型不符则发出诊断并返回 `undefined`，从而让结果对象自然省略该字段。

**本节来源**
- [parse.ts:828-846](file://packages/gsi/src/parse.ts#L828-L846)

### parseGsiDecimal 与 DECIMAL_RE

`parseGsiDecimal` 的严格模式如下：

1. 非字符串直接返回 `undefined`。
2. 使用 `DECIMAL_RE` 对去除前后空白后的字符串做正则匹配。
3. 用 `Number()` 得到数值。
4. 只有 `Number.isFinite` 为真时才返回数字，否则返回 `undefined`。

```mermaid
flowchart TD
    Start(["parseGsiDecimal(value)"]) --> IsString{"value 是字符串?"}
    IsString -->|否| ReturnUndefined1["返回 undefined"]
    IsString -->|是| Trim["trim() 去掉首尾空白"]
    Trim --> Match["DECIMAL_RE 匹配"]
    Match -->|不匹配| ReturnUndefined2["返回 undefined"]
    Match -->|匹配| ToNumber["Number(trimmed)"]
    ToNumber --> IsFinite{"Number.isFinite?"}
    IsFinite -->|否| ReturnUndefined3["返回 undefined"]
    IsFinite -->|是| ReturnNumber["返回数字"]
```

**图表来源**
- [parse.ts:20-30](file://packages/gsi/src/parse.ts#L20-L30)

正则允许带符号整型、小数形式、点前缺零形式，也允许点后缺零形式。禁止的内容包括：`+` 正号、科学计数法 `e`、无限大、`NaN`、注释、多段小数点以及尾随空格。

| 输入 | 行为 |
|---|---|
| `"42"` | 返回 `42` |
| `"-7.5"` | 返回 `-7.5` |
| `".5"` | 返回 `0.5` |
| `"  3 "` | 返回 `3` |
| `"1.2.3"` | 返回 `undefined` |
| `"1e5"` | 返回 `undefined` |
| `"Infinity"` | 返回 `undefined` |
| `"NaN"` | 返回 `undefined` |
| `123` | 返回 `undefined` |

**本节来源**
- [parse.ts:20-30](file://packages/gsi/src/parse.ts#L20-L30)
- [parse.ts:20-20](file://packages/gsi/src/parse.ts#L20-L20)

### parseGsiVector

`parseGsiVector` 期望形如逗号分隔的三个分量。当前实现在内部按逗号拆分，而不是题目描述中的空格括号格式；任何分量为 `undefined`，整体即返回 `undefined`。

```mermaid
flowchart TD
    Start2(["parseGsiVector(value)"]) --> TypeCheck{"是字符串?"}
    TypeCheck -->|否| UndefA["返回 undefined"]
    TypeCheck -->|是| Split["按逗号拆分为 parts"]
    Split --> Parts{"parts 长度等于 3?"}
    Parts -->|否| UndefB["返回 undefined"]
    Parts -->|是| ReadX["解析 x 分量"]
    ReadX --> ReadY["解析 y 分量"]
    ReadY --> ReadZ["解析 z 分量"]
    ReadZ --> Valid{"三个分量均有效?"}
    Valid -->|否| UndefC["返回 undefined"]
    Valid -->|是| Vector["返回 {x, y, z}"]
```

**图表来源**
- [parse.ts:32-41](file://packages/gsi/src/parse.ts#L32-L41)

需要注意：如果游戏侧在向量字段中使用空格而非逗号，例如 `"(x y z)"`，当前实现不会视为合法三分量串。此时解析结果应为 `undefined`，并由 `readVectorString` 发出 `invalid_field` 诊断。

**本节来源**
- [parse.ts:32-41](file://packages/gsi/src/parse.ts#L32-L41)
- [parse.ts:100-111](file://packages/gsi/src/parse.ts#L100-L111)

### ROUND_WIN_RE 胜负结果路径匹配

`ROUND_WIN_RE` 用于验证地图回合获胜结果字符串。其行为要点：

1. 以 `ct` 或 `t` 开头，大小写不敏感。
2. 紧随 `_win_`。
3. 结尾为 `elimination`、`bomb`、`defuse` 或 `time`。
4. 匹配成功保留原值；不满足条件时不加入结果映射，并登记 `unknown_enum` 诊断。

该逻辑实际作用于地图块的 `map.round_wins` 映射。

```mermaid
flowchart TD
    Entry(["处理 map.round_wins[key]"]) --> CheckKey{"key 为正整数?"}
    CheckKey -->|否| InvalidField["记录 invalid_field"]
    CheckKey -->|是| CheckType{"值是字符串?"}
    CheckType -->|否| InvalidField
    CheckType -->|是| Trim["trim 后匹配 ROUND_WIN_RE"]
    Trim --> RegexOk{"正则匹配?"}
    RegexOk -->|否| UnknownEnum["记录 unknown_enum"]
    RegexOk -->|是| Accept["加入出映射"]
```

**图表来源**
- [parse.ts:20-20](file://packages/gsi/src/parse.ts#L20-L20)
- [parse.ts:470-493](file://packages/gsi/src/parse.ts#L470-L493)

常见合法值包括 `ct_win_elimination`、`t_win_bomb`、`ct_win_defuse`、`t_win_time`。若出现小写变体或非标准后缀，正则不会匹配，但该键对应的回合结果不会破坏整个 `round_wins` 映射。

**本节来源**
- [parse.ts:20-20](file://packages/gsi/src/parse.ts#L20-L20)
- [parse.ts:470-493](file://packages/gsi/src/parse.ts#L470-L493)

## 架构总览

解析过程由全局常量驱动，逐层进入块解析器。诊断通过共享 Sink 聚合，最终随结果返回。

```mermaid
sequenceDiagram
    participant Caller as "调用方"
    participant Root as "parseGsiPayload"
    participant Block as "各区块解析器"
    participant Sink as "DiagnosticSink"
    participant Result as "GsiParseResult"

    Caller->>Root: 传入 unknown 输入
    Root->>Root: emptyCoverage()
    Root->>Sink: new DiagnosticSink()
    Root->>Root: isPlainObject(输入)
    alt 根对象无效
        Root->>Sink: add("invalid_root","")
        Root-->>Caller: {ok:false, coverage, diagnostics}
    else 根对象有效
        loop provider / map / round / player / bomb / phase_countdowns / allplayers / grenades / previously / added
            Root->>Block: 解析对应区块
            Block->>Sink: emit 或 add 诊断
            Block-->>Root: {value?, status}
            Root->>Root: 更新 coverage 与 payload
        end
        Root-->>Result: {ok:true, payload, coverage, diagnostics, suppressedCount}
    end
```

**图表来源**
- [parse.ts:60-82](file://packages/gsi/src/parse.ts#L60-L82)
- [parse.ts:653-846](file://packages/gsi/src/parse.ts#L653-L846)

## 详细组件分析

### GsiPayload 与 GsiParseMeta 数据结构

`GsiPayload` 是解析产物本体，所有顶层键均为可选。`GsiParseMeta` 提供运行时质量报告，其中 `coverage` 是必填的状态视图，`diagnostics` 和 `suppressedCount` 暴露诊断细节。

| 结构 | 关键字段 | 用途 |
|---|---|---|
| `GsiPayload` | `provider`、`map`、`round`、`player`、`bomb`、`phase_countdowns`、`allplayers`、`grenades`、`previously`、`added` | 业务消费的稳定载荷。 |
| `GsiParseMeta` | `coverage`、`diagnostics`、`suppressedCount` | 解析质量元信息。 |
| `GsiDiagnostic` | `code`、`path` | 单个诊断条目。 |
| `GsiCoverage` | 十个区块状态 | 快速判断哪些区域完整、退化或缺失。 |
| `GsiParseResult` | `ok`、`payload`、`coverage`、`diagnostics`、`suppressedCount` | 调用方唯一返回值类型。 |

```mermaid
classDiagram
    class GsiParseResult {
        +boolean ok
        +GsiPayload payload
        +GsiCoverage coverage
        +readonly GsiDiagnostic[] diagnostics
        +number suppressedCount
    }

    class GsiPayload {
        +GsiProvider provider
        +GsiMap map
        +GsiRound round
        +GsiPlayer player
        +GsiBomb bomb
        +GsiPhaseCountdowns phase_countdowns
        +Record allplayers
        +Record grenades
        +any previously
        +boolean added
    }

    class GsiCoverage {
        +string provider
        +string map
        +string round
        +string player
        +string bomb
        +string phase_countdowns
        +string allplayers
        +string grenades
        +string previously
        +string added
    }

    class GsiDiagnostic {
        +GsiDiagnosticCode code
        +string path
    }

    GsiParseResult *-- GsiPayload : "包含"
    GsiParseResult *-- GsiCoverage : "包含"
    GsiParseResult *-- GsiDiagnostic : "包含"
```

**图表来源**
- [types.ts:96-193](file://packages/gsi/src/types.ts#L96-L193)

### 字段读取器与诊断注入

所有 `read*` 读取器都采用相同契约：

1. 键不存在或值为 `undefined` → 返回 `undefined`。
2. 类型或取值合法 → 返回原始值，由调用者决定是否放入结果。
3. 类型非法 → 通过 BlockTracker 发出 `invalid_field`。
4. 枚举未知 → 通过 BlockTracker 发出 `unknown_enum`。
5. 值回退策略统一为“返回 `undefined` 并省略字段”，不使用默认假值。

特殊点在于 `readNumber`、`readInteger` 和 `readVectorString`：

- `readNumber` 要求值是有限数字。
- `readInteger` 要求值是安全整数。
- `readVectorString` 要求是字符串且可成功解析为三向量。
- `parsePlayerState` 的 `consecutive_round_losses` 若存在且小于零，也会额外抛出 `invalid_field`。

**本节来源**
- [parse.ts:113-169](file://packages/gsi/src/parse.ts#L113-L169)
- [parse.ts:358-431](file://packages/gsi/src/parse.ts#L358-L431)

### 诊断系统

诊断由类 `DiagnosticSink` 承载，主要特性如下：

| 名称 | 含义 |
|---|---|
| `MAX_GSI_DIAGNOSTICS` | 最大记录数为 `64`。 |
| `entries` | 当前保存的诊断数组。 |
| `suppressedCount` | 被丢弃的诊断条数。 |
| `add(code, path)` | 超过上限时只增加丢弃计数，不追加元素。 |
| `MAX_DIAGNOSTIC_PATH_LENGTH` | 路径截断长度为 `64`。 |
| `createBlockTracker(sink)` | 将本次区块的错误归入同一个追踪器，便于判断该区块是否为 `degraded`。 |

每块数据拥有自己的 `BlockTracker`。只要该区块内任一字段或子区块出错，`tracker.hasError` 便变为真，最终令该区块的 `status` 从 `present` 变为 `degraded`。这种设计使得“部分脏数据”不会阻止整份载荷返回成功。

**本节来源**
- [parse.ts:20-20](file://packages/gsi/src/parse.ts#L20-L20)
- [parse.ts:60-82](file://packages/gsi/src/parse.ts#L60-L82)
- [parse.ts:84-99](file://packages/gsi/src/parse.ts#L84-L99)

### 解析主流程

```mermaid
flowchart TD
    Entry(["parseGsiPayload(raw)"]) --> Coverage["创建空的 coverage 与诊断 Sink"]
    Coverage --> RootCheck{"raw 是普通对象?"}
    RootCheck -->|否| Fail["标记 invalid_root 并返回 ok=false"]
    RootCheck -->|是| InitPayload["初始化 payload 对象"]
    InitPayload --> Provider["解析 provider"]
    Provider --> Map["解析 map"]
    Map --> Round["解析 round"]
    Round --> Player["解析 player"]
    Player --> Bomb["解析 bomb"]
    Bomb --> Phase["解析 phase_countdowns"]
    Phase --> All["解析 allplayers"]
    All --> Grenades["解析 grenades"]
    Grenades --> DeltaPrev["解析 previously"]
    DeltaPrev --> DeltaAdded["解析 added"]
    DeltaAdded --> Success["返回 ok=true 与诊断"]
```

**图表来源**
- [parse.ts:653-846](file://packages/gsi/src/parse.ts#L653-L846)

## 依赖关系分析

| 模块 | 对外依赖 | 依赖方向 |
|---|---|---|
| `parse.ts` | `types.ts`、`index.ts` | `parse.ts` 导入 `types.ts`，`index.ts` 再导出 `parse.ts` 的函数与类型。 |
| `types.ts` | 无运行时依赖 | 纯类型定义。 |
| `index.ts` | `parse.ts`、`types.ts`、`cfg.ts`、`player-view.js` | 公共 API 表面。 |
| 测试夹具 | JSON 文件 | 作为固定输入，用于断言解析结果与诊断数组。 |

```mermaid
graph LR
    Index["index.ts"]
    Parse["parse.ts"]
    Types["types.ts"]
    Fixtures["测试夹具"]

    Index --> Parse
    Parse --> Types
    Fixtures --> Index
```

**图表来源**
- [index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [parse.ts:1-20](file://packages/gsi/src/parse.ts#L1-L20)

**本节来源**
- [index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [types.ts:1-193](file://packages/gsi/src/types.ts#L1-L193)

## 性能注意事项

**单次请求成本**  
`parseGsiPayload` 对每个顶层区块只进行一次 `Object.hasOwn` 存在性检查，然后进入线性读取。没有递归深度限制外的重复回溯。对于典型单局玩家快照，对象层级不超过五到六层。

**重复正则编译**  
`DECIMAL_RE` 和 `ROUND_WIN_RE` 都是模块级常量。Node.js 或浏览器引擎会对常量正则进行复用，因此频繁调用 `parseGsiDecimal` 或读取大量 `round_wins` 时不会产生显著分配。

**避免多余对象**

- `emptyCoverage()` 每次调用都会创建一个全新的 `GsiCoverage` 对象。这保证了多次解析之间状态隔离。
- `DiagnosticSink` 在每次 `parseGsiPayload` 调用时重新创建，避免历史诊断污染。
- 各类结果映射使用 `Object.create(null)` 创建，避开默认原型链查找。
- 诊断路径使用 `slice(0, MAX_DIAGNOSTIC_PATH_LENGTH)` 截断，防止超长路径引发内存压力。
- `sanitizeGsiPayload` 使用对象展开实现浅拷贝，删除 `auth` 后返回新对象。

**可观测成本指标**

| 指标 | 获取方式 |
|---|---|
| 诊断数量 | `result.diagnostics.length` |
| 被静默丢弃的诊断数 | `result.suppressedCount` |
| 区块完整性 | `result.coverage.*` |
| 根级是否完全失败 | `result.ok` |

当 `suppressedCount > 0` 或某个区块为 `degraded` 时，消费者应优先查看 `diagnostics`，而不应该假设 `payload` 缺少字段意味着解析整体失败。

**本节来源**
- [parse.ts:20-20](file://packages/gsi/src/parse.ts#L20-L20)
- [parse.ts:60-82](file://packages/gsi/src/parse.ts#L60-L82)
- [parse.ts:828-846](file://packages/gsi/src/parse.ts#L828-L846)

## 故障排查指南

### malformed JSON

JSON 解析失败通常发生在调用 `parseGsiPayload` 之前。如果传入的是字符串，`isPlainObject(string)` 会返回假，根诊断成为 `invalid_root`，同时 `coverage` 全部为 `absent`。调用方应先确认传入值来自已解析的对象，而不是原始 JSON 文本。

| 现象 | 原因 | 处理方法 |
|---|---|---|
| `ok` 为 `false` | 根值不是普通对象 | 打印并拒绝原始字符串，确保已在外层 `JSON.parse`。 |
| 所有区块状态为 `absent` | 顶层没有可读对象 | 检查网络层响应体类型。 |
| 部分区块状态为 `degraded` | 该区块内部存在非法字段 | 检查 `diagnostics` 的 `path`。 |

### NaN 向量

若游戏侧发送了无法通过 `Number.isFinite` 的分量，例如 `Infinity`、`-Infinity`、`NaN` 或空分量，`parseGsiDecimal` 返回 `undefined`，随后 `parseGsiVector` 整体返回 `undefined`，并产生 `invalid_field` 诊断。向量字段会被从 `position`、`forward`、`velocity` 等位置剔除，而不会让整次解析失败。

### unknown round result

非标准胜负结果不会抛出异常。`parseRoundWins` 中：

1. 键必须可转为正整数。
2. 值必须是字符串。
3. 字符串经 `trim()` 后需匹配 `ROUND_WIN_RE`。
4. 不匹配时记录 `unknown_enum`，但仍继续处理后续键。

调用方可通过 `map.round_wins` 只读取成功保留的键，并对 `diagnostics` 中的 `map.round_wins.<key>` 做告警。

### 诊断不足或过多

当诊断数达到 `MAX_GSI_DIAGNOSTICS` 即 `64` 之后，新的诊断只会递增 `suppressedCount`，不再写入 `diagnostics`。因此 `diagnostics.length === 64` 并不一定代表仅有 64 个错误。若日志中出现大量 `invalid_field`，建议按 `code` 分组，并优先关注 `invalid_root`、`invalid_block`、`unknown_enum`。

**本节来源**
- [parse.ts:653-670](file://packages/gsi/src/parse.ts#L653-L670)
- [parse.ts:470-493](file://packages/gsi/src/parse.ts#L470-L493)
- [parse.ts:20-30](file://packages/gsi/src/parse.ts#L20-L30)

## 结论

`parse.ts` 的核心价值是把“可能损坏的游戏状态快照”转化为“可安全消费的稳定对象”。它没有采用失败即异常的严格解析风格，而是通过 `GsiCoverage`、`GsiDiagnostic` 和 `suppressedCount` 把降级状态显式暴露出来。

使用者应以以下顺序理解一次解析结果：

1. `ok` 是否为真。
2. `coverage` 各区块是否为 `present`。
3. `diagnostics` 中是否存在根或块级错误。
4. 再使用 `payload` 中的具体字段渲染界面或统计逻辑。
5. 对 `suppressedCount` 设置阈值告警。

这套设计既保证了生产环境下的稳定性，又为调试提供了足够细粒度的诊断路径。

## 附录：样例数据与预期行为

### degraded-fields.json

该样例刻意制造多个脏字段：

| 字段 | 输入特征 | 解析行为 |
|---|---|---|
| `provider.name` | 数字 `123` | 记录 `invalid_field`；`name` 被省略。 |
| `map.phase` | `sudden_death` | 不在 `warmup`、`live`、`intermission`、`gameover` 范围内，枚举结果为 `unknown`。 |
| `round.win_team` | `SPECTATOR` | 不属于 `CT`、`T`，枚举结果为 `unknown`。 |
| `player.state.health` | 字符串 `"invalid"` | 记录 `invalid_field`；`health` 被省略。 |
| `player.name` | 合法字符串 | 被保留。 |
| `round.phase` | `live` | 合法，保留。 |
| `bomb.countdown` | `20.0` | 合法，保留。 |

预期结果仍是 `ok: true`，`coverage` 中受影响区块状态为 `degraded`，`diagnostics` 中包含 `invalid_field` 与 `unknown_enum`。

**本节来源**
- [degraded-fields.json:1-28](file://packages/gsi/test/fixtures/degraded-fields.json#L1-L28)
- [parse.ts:210-282](file://packages/gsi/src/parse.ts#L210-L282)
- [parse.ts:321-431](file://packages/gsi/src/parse.ts#L321-L431)

### bot-short-id.json

该样例展示了短标识符玩家。`steamid` 是短字符串 `"309"`，而不是标准的 Steam ID 长字符串。解析器并不对 `steamid` 做长度校验，只检查类型是否为字符串。因此该键会正常保留，`team`、`state`、`weapons` 等合法字段同样可被解析。

这说明 `steamid` 字段本身是**值域开放字段**，应由调用方根据业务规则判断是否需要进一步校验。

**本节来源**
- [bot-short-id.json:1-39](file://packages/gsi/test/fixtures/bot-short-id.json#L1-L39)
- [parse.ts:569-623](file://packages/gsi/src/parse.ts#L569-L623)

### health-c4-preview-zero.json

该样例的重点是 `health_c4_preview` 为 `0`。因为 `parsePlayerState` 使用 `readInteger`，安全整数校验接受 `0`，所以该值会被正常写入 `state.health_c4_preview`。它不会被误判为字段缺失。

这个用例证明了“零值 ≠ 缺失”。调用方比较时应区分 `undefined` 与 `0`。

**本节来源**
- [health-c4-preview-zero.json:1-24](file://packages/gsi/test/fixtures/health-c4-preview-zero.json#L1-L24)
- [parse.ts:530-567](file://packages/gsi/src/parse.ts#L530-L567)

### rc25-holstered-c4.json

该样例包含炸弹、武器与坐标字符串。注意其 `map.round` 为 `0`，这在地图块中属于合法整数，但不表示回合已结束。`round` 的 `bomb` 字段在该样例中并未出现。

武器 `weapon_c4` 的 `state` 为 `holstered`，属于 `active`、`holstered`、`reloading` 白名单之一，因此可以被保留。

**本节来源**
- [rc25-holstered-c4.json:1-32](file://packages/gsi/test/fixtures/rc25-holstered-c4.json#L1-L32)
- [parse.ts:569-623](file://packages/gsi/src/parse.ts#L569-L623)
- [parse.ts:321-357](file://packages/gsi/src/parse.ts#L321-L357)
- [parse.ts:434-468](file://packages/gsi/src/parse.ts#L434-L468)

### spectator-full.json

该样例是较完整的观战帧，覆盖 `provider`、`map.team_ct`、`map.team_t`、`map.round_wins`、`round`、`player`、`weapons`、`match_stats`、`bomb`、`phase_countdowns`、`allplayers`、`grenades`、`previously` 与布尔型 `added`。

其中 `round_wins` 包含 `ct_win_elimination` 和 `t_win_bomb`，二者都能通过 `ROUND_WIN_RE`。`allplayers` 中玩家对象的 `state`、`weapons`、`match_stats` 也会被逐项保留合法字段。

`added: true` 属于合法的增量标识，`parseDeltaBlock` 会把布尔值原样返回。

**本节来源**
- [spectator-full.json:1-145](file://packages/gsi/test/fixtures/spectator-full.json#L1-L145)
- [parse.ts:470-493](file://packages/gsi/src/parse.ts#L470-L493)
- [parse.ts:624-640](file://packages/gsi/src/parse.ts#L624-L640)
- [parse.ts:748-759](file://packages/gsi/src/parse.ts#L748-L759)

### player-view.json

该样例展示最小玩家视角载荷：`player`、`map.mode`、`map.round_wins`、`round.phase`、`player.weapons`、`player.match_stats`。没有 `bomb`、`grenades`、`phase_countdowns`。

由于这些顶层键不存在，`parseGsiPayload` 不会进入对应解析分支，`coverage` 对应项保持初始值 `absent`。这是“可选区块”的标准表现，不代表失败。

**本节来源**
- [player-view.json:1-78](file://packages/gsi/test/fixtures/player-view.json#L1-L78)
- [parse.ts:653-846](file://packages/gsi/src/parse.ts#L653-L846)

### over-64-diagnostics.json

该样例故意构造超过 64 条非法字段的 `allplayers` 字典，每个条目都把 `name` 写成数字。解析时：

1. 每个玩家都会因 `name` 非字符串而产生 `invalid_field`。
2. 前 64 条诊断会被写入 `diagnostics`。
3. 第 65 条及之后的诊断仅递增 `suppressedCount`。
4. `allplayers` 的状态变为 `degraded`。
5. `parseGsiPayload` 仍然返回 `ok: true`，因为根对象和其他区块未失败。

这是一个关键的边界用例：开发者不能依靠 `diagnostics.length` 推断真实错误总数，而应把 `suppressedCount` 纳入监控。

**本节来源**
- [over-64-diagnostics.json:1-200](file://packages/gsi/test/fixtures/over-64-diagnostics.json#L1-L200)
- [parse.ts:20-20](file://packages/gsi/src/parse.ts#L20-L20)
- [parse.ts:60-82](file://packages/gsi/src/parse.ts#L60-L82)
- [parse.ts:624-640](file://packages/gsi/src/parse.ts#L624-L640)

### 可直接复制的运行说明

以下为概念示例，用于说明使用方式。实际实现请以源文件为准。

| 步骤 | 操作 |
|---|---|
| 1 | 从网络或队列取得已解析的对象。 |
| 2 | 调用 `parseGsiPayload(input)`。 |
| 3 | 先判断 `result.ok`。 |
| 4 | 再读取 `result.payload`。 |
| 5 | 通过 `result.coverage` 判断完整度。 |
| 6 | 对 `result.diagnostics` 按 `code` 做日志分类。 |
| 7 | 对 `result.suppressedCount` 设置告警阈值。 |
| 8 | 如需清除认证字段，再调用 `sanitizeGsiPayload(input)`。 |

**本节来源**
- [index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [parse.ts:653-846](file://packages/gsi/src/parse.ts#L653-L846)