# GSI 公共 API 参考与协议规范

<cite>
**本文引用的文件**   
- [packages/gsi/src/index.ts](file://packages/gsi/src/index.ts)
- [packages/gsi/src/types.ts](file://packages/gsi/src/types.ts)
- [packages/gsi/src/parse.ts](file://packages/gsi/src/parse.ts)
- [packages/gsi/src/player-view.ts](file://packages/gsi/src/player-view.ts)
- [packages/gsi/src/cfg.ts](file://packages/gsi/src/cfg.ts)
- [packages/gsi/src/clock.ts](file://packages/gsi/src/clock.ts)
- [packages/gsi/src/token.ts](file://packages/gsi/src/token.ts)
- [packages/gsi/src/receiver.ts](file://packages/gsi/src/receiver.ts)
- [packages/gsi/src/node.ts](file://packages/gsi/src/node.ts)
- [packages/gsi/README.md](file://packages/gsi/README.md)
- [packages/gsi/package.json](file://packages/gsi/package.json)
- [packages/gsi/test/protocol.test.ts](file://packages/gsi/test/protocol.test.ts)
- [packages/gsi/test/cfg.test.ts](file://packages/gsi/test/cfg.test.ts)
- [packages/gsi/test/fixtures/spectator-full.json](file://packages/gsi/test/fixtures/spectator-full.json)
- [packages/gsi/test/fixtures/degraded-fields.json](file://packages/gsi/test/fixtures/degraded-fields.json)
- [packages/radar/src/index.ts](file://packages/radar/src/index.ts)
- [packages/stats/src/index.ts](file://packages/stats/src/index.ts)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [公共 API 总览](#公共-api-总览)
4. [类型参考](#类型参考)
5. [GSI POST 协议规范](#gsi-post-协议规范)
6. [健康检查端点响应 schema](#健康检查端点响应-schema)
7. [拒绝响应的状态码与原因](#拒绝响应的状态码与原因)
8. [CFG 模板输出 schema](#cfg-模板输出-schema)
9. [时间戳语义](#时间戳语义)
10. [向后兼容与 schema 演进策略](#向后兼容与-schema-演进策略)
11. [与雷达包和统计包的契约](#与雷达包和统计包的契约)
12. [性能与故障排查](#性能与故障排查)
13. [结论](#结论)

## 简介

`@cs2-toolkit/gsi` 是一个零运行时依赖的 Counter-Strike 2 Game State Integration（GSI）工具包，负责解析 Valve 发来的游戏状态 JSON、过滤玩家视角、生成 CS2 VDF 配置，并暴露 Node.js HTTP 接收器。仓库以 ESM 发布，根入口面向浏览器与 Node.js，Node.js 增强能力通过 `/node` 子路径导出。

本项目的核心设计目标是：

- 保留 Valve `snake_case` 字段命名，不发明自定义领域包装类型。
- 对缺失字段、非法字段和未知枚举采取“局部降级”而非整体丢弃。
- 把校验错误限制在诊断上限内，避免异常数据耗尽内存或阻塞请求处理。
- 将 HTTP 帧回调与网络线程解耦，保证失败的消费者不会使服务崩溃。

**本节来源**  
- [packages/gsi/README.md:1-30](file://packages/gsi/README.md#L1-L30)  
- [packages/gsi/package.json:1-20](file://packages/gsi/package.json#L1-L20)

## 项目结构

GSI 包按职责划分源码：

| 文件 | 职责 |
|---|---|
| `index.ts` | 公开通用 ESM API 与所有对外类型。 |
| `types.ts` | 定义 GSI 数据结构、覆盖率、诊断与解析结果联合类型。 |
| `parse.ts` | 实现字段级容错解析、块级覆盖率统计与诊断收集。 |
| `player-view.ts` | 提供观察者到普通玩家的投影以及本地玩家判定。 |
| `cfg.ts` | 将选项渲染为 CS2 可识别的 Valve VDF 配置字符串。 |
| `clock.ts` | 捕获墙钟 ISO 时间与单调时钟纳秒。 |
| `token.ts` | 生成并验证用于鉴权的令牌哈希。 |
| `receiver.ts` | 构建原生 `node:http` 服务器、路由、鉴权、限流与回调调度。 |
| `node.ts` | 复用 Node.js 运行时导出的 receiver、时间戳与 token 工具。 |

```mermaid
graph TB
    Types["types.ts<br/>GSI 数据结构与诊断"]
    Parse["parse.ts<br/>字段级容错解析"]
    PlayerView["player-view.ts<br/>玩家视角投影"]
    Cfg["cfg.ts<br/>VDF CFG 渲染"]
    Token["token.ts<br/>令牌哈希与校验"]
    Clock["clock.ts<br/>双时钟时间戳"]
    Receiver["receiver.ts<br/>HTTP 路由与鉴权"]
    Index["index.ts<br/>通用出口"]
    Node["node.ts<br/>Node.js 专用出口"]

    Index --> Types
    Index --> Parse
    Index --> PlayerView
    Index --> Cfg
    Node --> Receiver
    Node --> Clock
    Node --> Token
    Node --> Receiver
    Receiver --> Types
    Receiver --> Parse
    Receiver --> Token
    Receiver --> Clock
    PlayerView --> Types
    Parse --> Types
    Cfg --> Types
```

**图表来源**  
- [packages/gsi/src/index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)  
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)  
- [packages/gsi/src/receiver.ts:1-20](file://packages/gsi/src/receiver.ts#L1-L20)

**本节来源**  
- [packages/gsi/src/index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)  
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)

## 公共 API 总览

`@cs2-toolkit/gsi` 根入口主要导出解析函数、播放器视图工具、CFG 渲染器以及大量类型。

| 名称 | 参数 | 返回值 | 抛出异常 | 适用场景 |
|---|---|---|---|---|
| `parseGsiPayload` | 原始 GSI JSON 对象 | `GsiParseResult` | 无；返回 `{ ok: false }` 表示根结构不合法 | 把来自 CS2 或 HTTP 接收器的原始帧转为安全类型 + 覆盖率 + 诊断 |
| `parseGsiDecimal` | 任意值 | `number \| undefined` | 无 | 解析形如 `"31.4"` 的 Valve 十进制字段 |
| `parseGsiVector` | 任意值 | `GsiVector3 \| undefined` | 无 | 解析 `"x, y, z"` 坐标、方向或投掷物速度 |
| `sanitizeGsiPayload` | 原始 GSI JSON 对象 | 不含顶层 `auth` 的新对象 | 无 | 记录不可信 payload 前剥离可能存在的入站鉴权信息 |
| `toPlayerView` | `GsiPayload` | `GsiPlayerPayload` | 无 | 从观测者完整帧中投影出仅适合个人视角消费的字段 |
| `isLocalPlayer` | 含 `provider` 与 `player` 的对象 | `boolean` | 无 | 判断当前帧是否为本地 SteamID 的玩家视角 |
| `renderGsiCfg` | `RenderGsiCfgOptions` | CFG 配置文件字符串 | URI、token、数值范围、VDF 不安全字符非法时抛出 | 生成需要写入 `game/csgo/cfg/` 的游戏端配置文件 |
| `PLAYER_COMPONENTS` | 常量 | 只读字符串数组 | 无 | 仅声明个人玩家所需的数据字段列表 |
| `OBSERVER_COMPONENTS` | 常量 | 只读字符串数组 | 无 | 观察队友时启用完整队内状态、炸弹、手雷和倒计时 |
| `MAX_GSI_DIAGNOSTICS` | 常量 | `64` | 无 | 每个 payload 最多保留的诊断条目数上限 |

`@cs2-toolkit/gsi/node` 额外导出 Node.js 运行时接口。

| 名称 | 参数 | 返回值 | 抛出异常 | 适用场景 |
|---|---|---|---|---|
| `createGsiReceiver` | `CreateGsiReceiverOptions` | `GsiReceiver` | host/port/path、body 上限、超时、认证方式非法时抛出 | 启动接受 CS2 GSI POST 的本地 HTTP 服务 |
| `generateGsiToken` | 可选的正整数字节长度 | 十六进制令牌字符串 | 字节数非法时抛出 | 应用进程启动时生成共享密钥 |
| `verifyGsiToken` | 传入 token 与期望 token | `boolean` | 无 | 由 receiver 内部进行常量时间比较 |
| `captureGsiTimestamps` | 可选 Date 默认使用新实例 | `GsiTimestamps` | 无 | 同时获得 ISO 墙钟时间和 monotonic 纳秒时间 |

此外，`DEFAULT_GSI_HOST`、`DEFAULT_GSI_MAX_BODY_BYTES`、`DEFAULT_GSI_REQUEST_TIMEOUT_MS` 作为默认行为常量公开，便于测试与自定义调试。

**本节来源**  
- [packages/gsi/src/index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)  
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)  
- [packages/gsi/src/parse.ts:1-30](file://packages/gsi/src/parse.ts#L1-L30)  
- [packages/gsi/src/player-view.ts:1-42](file://packages/gsi/src/player-view.ts#L1-L42)  
- [packages/gsi/src/cfg.ts:1-134](file://packages/gsi/src/cfg.ts#L1-L134)  
- [packages/gsi/src/receiver.ts:1-70](file://packages/gsi/src/receiver.ts#L1-L70)  
- [packages/gsi/src/token.ts:1-17](file://packages/gsi/src/token.ts#L1-L17)

## 类型参考

### GsiParseResult

`GsiParseResult` 是解析主入口的统一返回形态，包含元数据和成功或失败分支。

| 字段 | 类型 | 含义 |
|---|---|---|
| `ok` | `true \| false` | `true` 时一定携带 `payload`；`false` 时表示根结构不符合 GSI 要求 |
| `coverage` | `GsiCoverage` | 每个数据块的存活情况：`present`、`absent`、`degraded` |
| `diagnostics` | `readonly GsiDiagnostic[]` | 已采集的诊断；长度不超过 `MAX_GSI_DIAGNOSTICS = 64` |
| `suppressedCount` | `number` | 被截断未保存的诊断数量 |
| `payload` | `GsiPayload` | 仅在 `ok === true` 时存在 |

### GsiCoverage

覆盖率描述单个顶层块是否存在或局部损坏。

| 字段 | 类型 | 含义 |
|---|---|---|
| `provider` | `GsiBlockStatus` | 提供者元数据是否可用 |
| `map` | `GsiBlockStatus` | 地图信息是否可用 |
| `round` | `GsiBlockStatus` | 回合信息是否可用 |
| `player` | `GsiBlockStatus` | 当前玩家字段是否可用 |
| `bomb` | `GsiBlockStatus` | 炸弹状态是否可用 |
| `phase_countdowns` | `GsiBlockStatus` | 阶段倒计时是否可用 |
| `allplayers` | `GsiBlockStatus` | 全部玩家映射是否可用 |
| `grenades` | `GsiBlockStatus` | 投掷物集合是否可用 |
| `previously` | `GsiBlockStatus` | 上一帧增量数据是否可用 |
| `added` | `GsiBlockStatus` | 新增标志是否可用 |

### GsiPayload

GSI payload 使用 Valve 原有 `snake_case` 命名。除可选块之外，还可能携带 `previously` 和 `added`。

| 字段 | 类型 | 含义 |
|---|---|---|
| `provider` | `GsiProvider` | 发送端名称、appid、版本、SteamID 与时间戳 |
| `map` | `GsiMap` | 模式、地图名、阶段、回合计数、队伍信息与系列赛获胜场数 |
| `round` | `GsiRound` | 回合阶段、炸弹状态与获胜方 |
| `player` | `GsiPlayer` | 当前玩家视图及额外位置、朝向、观战目标 |
| `bomb` | `GsiBomb` | 炸弹状态、世界坐标、持有者与剩余倒计时 |
| `phase_countdowns` | `GsiPhaseCountdowns` | 当前倒计时阶段及其结束秒数 |
| `allplayers` | `Record<string, GsiPlayer>` | 以标识符索引的全体玩家快照 |
| `grenades` | `Record<string, GsiGrenade>` | 投掷物快照 |
| `previously` | `Record<string, unknown> \| boolean` | 上一帧差值或旧值 |
| `added` | `Record<string, unknown> \| boolean` | 新增标记 |

`GsiPlayerView` 不包含 `position`、`forward` 和 `spectarget`；`GsiPlayer` 在其之上扩展这三个观测字段。`GsiRoundBombState` 包含 `planted`、`exploding`、`exploded`、`defused`、`dropped`、`unknown`。`GsiBombState` 则区分持握、放置、拆除与爆炸等更细生命周期。

### GsiDiagnostic 与诊断流程

| 字段 | 类型 | 含义 |
|---|---|---|
| `code` | `'invalid_root' \| 'invalid_block' \| 'invalid_field' \| 'unknown_enum'` | 错误性质与位置 |
| `path` | `string` | 从根开始的点号路径，最长截断为 64 个字符 |

`GsiDiagnosticCode` 覆盖根不合法、块非 plain object、单数字段类型错误，以及枚举值不在已知集合中的情况。诊断到达 `MAX_GSI_DIAGNOSTICS = 64` 后不再追加条目，而是增加 `suppressedCount`。诊断不会影响 `ok` 分支的正常解码结果，只要块本身仍被视为有效。

### GsiConfig 对应结构

`cfg.ts` 并未定义 TS 配置类，而是通过 `RenderGsiCfgOptions` 和两个组件常量生成配置。其运行时输入与输出对应如下：

| 输入选项 | 输出 CFG 字段 | 默认值 | 约束 |
|---|---|---:|---|
| `name` | root key | `cs2-toolkit` | 不允许引号、反斜杠与控制字符 |
| `uri` | `uri` | 必填 | 必须可解析且只能是 `http:` 或 `https:` |
| `token` | `auth.token` | 可选 | 为空字符串会抛出 |
| `timeout` | `timeout` | `1.1` | 必须大于 0 |
| `buffer` | `buffer` | `0.1` | 必须大于等于 0 |
| `throttle` | `throttle` | `1.0` | 必须大于等于 0 |
| `heartbeat` | `heartbeat` | `60.0` | 必须大于 0 |
| `precisionTime` | `output.precision_time` | `3` | 非负安全整数 |
| `precisionPosition` | `output.precision_position` | `1` | 非负安全整数 |
| `precisionVector` | `output.precision_vector` | `3` | 非负安全整数 |
| `components` | `data` 下的每个组件键 | `PLAYER_COMPONENTS` | 字符串须通过安全检查 |

其中 `in-game` 侧配置字段包括：root name、`uri`、`timeout`、`buffer`、`throttle`、`heartbeat`、嵌套 `auth.token`、`output` 三个精度字段，以及 `data` 下的一组组件开关。

### GsiVector 与向量相关字段

虽然文档目标提到 `GsiVector`，实际代码导出的精确类型为 `GsiVector3`。向量值在传输层仍是字符串，解析后输出纯数值对象。

| 字段 | 类型 | 含义 |
|---|---|---|
| `x` | `number` | X 轴坐标或分量 |
| `y` | `number` | Y 轴坐标或分量 |
| `z` | `number` | Z 轴坐标或分量 |

`position`、`forward`、`velocity` 使用字符串形式 `"x, y, z"`。只有恰好有三个可解析十进制分量的向量才通过校验；否则该字段变为 `undefined` 并记录 `invalid_field` 诊断。

```mermaid
classDiagram
    class GsiParseResult {
        +boolean ok
        +GsiCoverage coverage
        +GsiDiagnostic[] diagnostics
        +number suppressedCount
        +GsiPayload payload
    }

    class GsiCoverage {
        +GsiBlockStatus provider
        +GsiBlockStatus map
        +GsiBlockStatus round
        +GsiBlockStatus player
        +GsiBlockStatus bomb
        +GsiBlockStatus phase_countdowns
        +GsiBlockStatus allplayers
        +GsiBlockStatus grenades
        +GsiBlockStatus previously
        +GsiBlockStatus added
    }

    class GsiPayload {
        +GsiProvider provider
        +GsiMap map
        +GsiRound round
        +GsiPlayer player
        +GsiBomb bomb
        +GsiPhaseCountdowns phase_countdowns
        +object allplayers
        +object grenades
        +object previously
        +boolean added
    }

    class GsiDiagnostic {
        +GsiDiagnosticCode code
        +string path
    }

    class GsiVector3 {
        +number x
        +number y
        +number z
    }

    class GsiPlayerPayload {
        +GsiProvider provider
        +GsiMap map
        +GsiRound round
        +GsiPlayerView player
    }

    GsiParseResult --> GsiCoverage : "包含"
    GsiParseResult --> GsiPayload : "成功时携带"
    GsiPayload --> GsiPlayer : "包含"
    GsiPayload --> GsiRound : "包含"
    GsiPlayerPayload --> GsiPlayerView : "使用"
```

**图表来源**  
- [packages/gsi/src/types.ts:1-193](file://packages/gsi/src/types.ts#L1-L193)  
- [packages/gsi/src/player-view.ts:1-42](file://packages/gsi/src/player-view.ts#L1-L42)

**本节来源**  
- [packages/gsi/src/types.ts:1-193](file://packages/gsi/src/types.ts#L1-L193)  
- [packages/gsi/src/parse.ts:1-30](file://packages/gsi/src/parse.ts#L1-L30)  
- [packages/gsi/src/cfg.ts:1-134](file://packages/gsi/src/cfg.ts#L1-L134)

## GSI POST 协议规范

CS2 通过 Game State Integration 向应用的 HTTP 服务持续发送 JSON。本包的 receiver 实现以下契约。

### 方法与 URL

| 项目 | 约定 |
|---|---|
| 方法 | 仅 `POST` 承载 GSI payload |
| 默认路径 | `/` 和 `/gsi` 都接受 payload |
| 可配置路径 | 通过 `CreateGsiReceiverOptions.path` 覆盖为目标路径 |
| 其他 POST 路径 | 返回 `404 not_found` |
| GET `/health` | 返回服务健康与计数器摘要 |

接收器监听时默认主机为 `127.0.0.1`。`listen()` 成功后应通过返回地址拼接 `uri`，并把相同 `uri` 填入 CS2 生成的 CFG。

### Content-Type 与请求体

| 项目 | 说明 |
|---|---|
| 编码 | UTF-8 JSON |
| Body | 顶层必须为 plain object |
| 最大长度 | 默认为 `DEFAULT_GSI_MAX_BODY_BYTES = 65536` 字节 |
| 超时 | 默认 `DEFAULT_GSI_REQUEST_TIMEOUT_MS = 5000` 毫秒 |
| 超出大小 | 立即回 `413 body_too_large` |
| 解析失败 | 返回 `400 invalid_json` 或 `400 invalid_root` |

### 鉴权方式

接收器禁止使用默认的 open mode。调用者必须显式传入：

- `{ token: string }`：receiver 计算期望令牌的 SHA-256；CS2 请求体中的 `auth.token` 也会被转换为相同 SHA-256 后再做常量时间比较。
- `{ mode: 'none' }`：跳过 token 校验，适用于本地单机调试环境。

CS2 配置中还可以提供 `auth.token`，这是本实现约定的 payload 内鉴权位置。若应用选择不在 CFG 里写 `auth`，则需通过 `{ mode: 'none' }` 关闭服务端鉴权。`Csgo_Cheat_Detection` 不是该实现使用的协议 header 或查询参数；本项目采用请求体中的 `auth.token` 与自定义 `auth` 配置项完成端到端鉴权。

### 请求频率

CS2 通常按约 5 FPS 的频率推送 GSI。receiver 不会对帧做去重或节流，节流、缓冲与心跳由游戏端 CFG 的 `throttle`、`buffer`、`heartbeat` 控制；应用层应在 `onFrame` 中按业务模型决定是否消费、归档或采样。

### 鉴权与解析序列

```mermaid
sequenceDiagram
    participant CS2 as "Counter-Strike 2"
    participant Server as "GsiReceiver"
    participant Auth as "verifyGsiToken"
    participant Parser as "parseGsiPayload"
    participant Frame as "onFrame"

    CS2->>Server: POST / 或 /gsi，application/json
    Server->>Server: 校验请求体大小
    alt 需要 token
        Server->>Auth: SHA-256(provided) == SHA-256(expected)
        Auth-->>Server: 布尔结果
        alt 校验失败
            Server-->>CS2: 401 unauthorized
        end
    end
    Server->>Parser: sanitize 后解析
    Parser-->>Server: GsiParseResult
    Server-->>CS2: 204 No Content
    Server->>Frame: onFrame(frame)
```

**图表来源**  
- [packages/gsi/src/receiver.ts:1-100](file://packages/gsi/src/receiver.ts#L1-L100)  
- [packages/gsi/src/receiver.ts:201-282](file://packages/gsi/src/receiver.ts#L201-L282)  
- [packages/gsi/src/token.ts:1-17](file://packages/gsi/src/token.ts#L1-L17)

**本节来源**  
- [packages/gsi/src/receiver.ts:1-282](file://packages/gsi/src/receiver.ts#L1-L282)  
- [packages/gsi/src/token.ts:1-17](file://packages/gsi/src/token.ts#L1-L17)  
- [packages/gsi/README.md:31-78](file://packages/gsi/README.md#L31-L78)

## 健康检查端点响应 schema

`GET /health` 返回 `application/json`，状态码为 `200`。

| 字段 | 类型 | 含义 |
|---|---|---|
| `ok` | `boolean` | 固定为 `true`，表示健康检查端点本身可用 |
| `accepted` | `number` | 自 receiver 实例创建以来成功处理的帧总数 |
| `rejected` | `number` | 自 receiver 实例创建以来因校验失败、路径不匹配或超时返回拒接的次数 |

注意：这两个计数器是 receiver 进程级累计计数，不随单次请求重置。若进程重启，它们也会重新从 `0` 开始。

**本节来源**  
- [packages/gsi/src/receiver.ts:120-145](file://packages/gsi/src/receiver.ts#L120-L145)

## 拒绝响应的状态码与原因

| HTTP 状态码 | `reason` | 触发条件 |
|---|---|---|
| `405` | `method_not_allowed` | 非 `POST` 方法进入 payload 分支 |
| `404` | `not_found` | POST 的 URL 路径不在允许列表内 |
| `408` | `request_timeout` | 请求在 `requestTimeoutMs` 内未完成读取或尚未结束 |
| `413` | `body_too_large` | 累加字节超过 `maxBodyBytes` |
| `400` | `invalid_json` | `JSON.parse` 失败 |
| `400` | `invalid_root` | JSON 不是 plain object |
| `401` | `unauthorized` | 开启 token 模式且 `auth.token` 校验失败 |

所有拒绝都会递增 `rejected` 计数，并通过可选 `onReject` 回调通知调用者。`statusCode` 与 `reason` 组成 `GsiRejectInfo`。

`RejectedReason` 在 TypeScript 中由字符串字面量表达。测试覆盖了超时、超限、JSON 与 root 类型、未授权与路径拒绝。

**本节来源**  
- [packages/gsi/src/receiver.ts:90-200](file://packages/gsi/src/receiver.ts#L90-L200)  
- [packages/gsi/test/protocol.test.ts:250-320](file://packages/gsi/test/protocol.test.ts#L250-L320)

## CFG 模板输出 schema

`renderGsiCfg` 的输出是由换行连接的多行 Valve VDF 文本。以下为逻辑 schema：

| CFG 层级 | 内容 |
|---|---|
| Root key | `name`，默认 `cs2-toolkit` |
| `uri` | 接收服务地址，必须是 http 或 https |
| `timeout` | 单位秒，默认 `1.1` |
| `buffer` | 延迟缓冲秒数，默认 `0.1` |
| `throttle` | 最低间隔秒数，默认 `1.0` |
| `heartbeat` | 心跳间隔秒数，默认 `60.0` |
| `auth.token` | 可选；当 `options.token` 不为空时输出 |
| `output.precision_time` | 小数位，默认 `3` |
| `output.precision_position` | 小数位，默认 `1` |
| `output.precision_vector` | 小数位，默认 `3` |
| `data` | 一组组件开关 |

组件键来自开发者传入的数组，默认使用 `PLAYER_COMPONENTS`。玩家组件包括 provider、map、map_round_wins、round、player_id、player_state、player_weapons、player_match_stats。`OBSERVER_COMPONENTS` 在此基础上加入 position、phase_countdowns、allplayers 各集合、allgrenades、bomb。

CFG 是 BOM-free 输出；单元测试明确断言首字节不是 UTF-8 BOM。输出不是 JSON，因此不应由前端直接 `JSON.parse`。CS2 需要在 `game/csgo/cfg/gamestate_integration_<name>.cfg` 中使用该文件名约定加载它。

```mermaid
flowchart TD
    Start(["renderGsiCfg(options)"]) --> ValidateName["检查 name"]
    ValidateName --> ValidateUri["校验 uri 为 http 或 https"]
    ValidateUri --> FormatTiming["格式化 timeout、buffer、throttle、heartbeat"]
    FormatTiming --> FormatPrecision["格式化 output 精度"]
    FormatPrecision --> HasToken{"是否提供 token"}
    HasToken -->|是| AuthBlock["输出 auth.token"]
    HasToken -->|否| SkipAuth["不输出 auth 块"]
    AuthBlock --> Components["遍历 components 输出 data 开关"]
    SkipAuth --> Components
    Components --> End(["返回多行 VDF 文本"])
```

**图表来源**  
- [packages/gsi/src/cfg.ts:1-134](file://packages/gsi/src/cfg.ts#L1-L134)

**本节来源**  
- [packages/gsi/src/cfg.ts:1-134](file://packages/gsi/src/cfg.ts#L1-L134)  
- [packages/gsi/test/cfg.test.ts:1-64](file://packages/gsi/test/cfg.test.ts#L1-L64)

## 时间戳语义

receiver 为每一帧记录两个互不替代的时间。

| 时间戳 | 来源 | 类型 | 适用场景 |
|---|---|---|---|
| `receivedAt` | `new Date().toISOString()` | ISO-8601 字符串 | 日志、归档、跨机器对齐显示 |
| `receivedMonotonicNs` | `process.hrtime.bigint()` | `bigint` | 测量相邻帧耗时、网络延迟、丢帧与抖动 |

两者差异的关键在于：

- wall-clock 可以回拨、跳转，且受系统时间设置影响。
- monotonic 时间单调递增，更适合计算同一进程内相邻事件之间的间隔。

转换方面，项目没有提供直接从 tick 推导 wall-clock 的方法。应用如需游戏 tick 语义，应从 `provider.timestamp`、`phase_countdowns.phase_ends_in` 与单调时间组合推断，而不是假定 ISO 时间与游戏 tick 线性等价。推荐做法是使用单调纳秒计算帧间隔，再把 `receivedAt` 作为人类可读的外部时间戳。

```mermaid
stateDiagram-v2
    [*] --> 收到请求
    收到请求 --> 解析请求体 : data 事件
    解析请求体 --> 鉴权校验 : payload 合法
    解析请求体 --> 返回拒绝 : body 过大
    鉴权校验 --> 返回 204 : 成功
    鉴权校验 --> 返回 401 : token 不匹配
    返回 204 --> 异步 onFrame : 不阻塞 HTTP
    onFrame --> 完成 : 同步或 promise
```

**图表来源**  
- [packages/gsi/src/receiver.ts:1-70](file://packages/gsi/src/receiver.ts#L1-L70)  
- [packages/gsi/src/receiver.ts:201-260](file://packages/gsi/src/receiver.ts#L201-L260)  
- [packages/gsi/src/clock.ts:1-11](file://packages/gsi/src/clock.ts#L1-L11)

**本节来源**  
- [packages/gsi/src/clock.ts:1-11](file://packages/gsi/src/clock.ts#L1-L11)  
- [packages/gsi/src/receiver.ts:1-70](file://packages/gsi/src/receiver.ts#L1-L70)  
- [packages/gsi/README.md:70-96](file://packages/gsi/README.md#L70-L96)

## 向后兼容与 schema 演进策略

### 字段缺失

几乎所有顶层块和大部分字段都是可选。解析器只在下列情况阻止字段进入 `payload`：

- 字段存在但类型不符，例如把字符串当作数值。
- 字段存在但枚举值不在已知集合，此时枚举字段变为 `'unknown'`。
- 顶层 root 不是 plain object，整个解析失败。

缺失字段返回 `undefined`，而不是抛错。这允许 CS2 在不同模式、菜单或版本之间发送部分 payload，而无需修改客户端。

### 新增字段

对于已有 block 中的新键，解析器不会把它当作未知错误；它会保持防御性读取逻辑。具体表现取决于字段读取器：

- 字符串字段不存在即视为缺失。
- 枚举字段在不在白名单时变为 `'unknown'` 并产生 `unknown_enum` 诊断。
- 数值和布尔字段遇到非预期类型时触发 `invalid_field` 诊断，并跳过该字段。
- 顶层 `sanitized rawPayload` 会保留原样字段，便于未来升级时回溯。

因此，**在既有 field 范围内扩展新的可选字段不属于破坏性变更**。新增根顶层键时也应遵循“始终可选”原则。

### 破坏性变更边界

| 操作 | 是否破坏性 | 说明 |
|---|---:|---|
| 新增可选字段 | 否 | 未出现时字段为 `undefined` |
| 新增枚举值 | 建议按 `'unknown'` 降级 | 现有 consumer 不会因未知值崩溃，但需处理 `'unknown'` |
| 移除或改名旧字段 | 是 | 会失去字段数据；应在下一 major 中处理 |
| 把 `undefined` 改为报错 | 是 | 会中断现有降级消费者 |
| 调整覆盖率判定 | 可能影响检测逻辑 | 需要更新覆盖率断言和误报容忍策略 |
| 引入必填字段 | 是 | 当前所有关键结构均为可选 |

### Schema 演进规则

1. 保持 Valve snake_case 字段形状，不添加驼峰别名。
2. 所有业务字段优先设计为可选。
3. 用 `coverage` 表示块级可用性，用 `diagnostics` 表达字段级问题。
4. 诊断数量上限固定为 `64`，并用 `suppressedCount` 提示更多错误。
5. 新属性应先支持 `'unknown'` 与诊断上报，再在未来稳定化为类型联合成员。
6. 任何破坏性改变都应通过新版本 release 发布，并在 smoke test 中用 fixture 验证降级行为。

**本节来源**  
- [packages/gsi/src/parse.ts:1-30](file://packages/gsi/src/parse.ts#L1-L30)  
- [packages/gsi/src/parse.ts:300-640](file://packages/gsi/src/parse.ts#L300-L640)  
- [packages/gsi/test/protocol.test.ts:120-220](file://packages/gsi/test/protocol.test.ts#L120-L220)  
- [packages/gsi/test/fixtures/degraded-fields.json:1-28](file://packages/gsi/test/fixtures/degraded-fields.json#L1-L28)

## 与雷达包和统计包的契约

### GSI → Radar 映射要点

雷达包并不直接 import `@cs2-toolkit/gsi`，而是通过自己的类型边界消费帧数据。`radar/index.ts` 向外暴露 `RadarRenderState`、`RadarRenderPlayer`、`RadarRenderBomb`、`RadarRenderGrenade`、`RadarMapViewFrame` 等类型，并由 `RealtimePresenter`、`Renderer` 与 WebGL 层消费。

从 GSI 到 radar 的适配重点如下：

| GSI 信息 | Radar 消费点 |
|---|---|
| `provider` | 用于关联数据源，不等同于本地玩家 |
| `map.name`、`map.phase`、`map.round` | 决定地图名称与全局阶段 |
| `round.phase`、`round.bomb`、`round.win_team` | 驱动 freezetime、live、over 与胜利动画 |
| `player.state.*` | 生命值、护甲、头盔、金钱与装备价值 |
| `player.weapons` | 武器槽位、弹药与开火状态 |
| `player.position`、`player.forward` | 转为平面坐标和朝向 |
| `allplayers` | 队内角色、队伍与观众视角 |
| `bomb` | 炸弹位置、剩余时间与拾取状态 |
| `grenades` | 烟雾弹、火焰、闪光等特效轨迹 |
| `phase_countdowns` | 炸弹拆除、暂停或自由时间的 UI 倒计时 |

适配层应当：

- 使用 `isLocalPlayer(payload)` 区分“我”与“被观战的人”。
- 用 `toPlayerView` 去掉 observer-only 字段，再交给雷达渲染状态。
- 用 `coverage.player` 控制是否把单人状态当作完整经济快照。
- 把 `receivedMonotonicNs` 用于帧插值和掉线重连判定。
- 不要把 `rawPayload` 中无法识别的历史字段传给雷达渲染层。

雷达包的 `types` 与 `realtime-presenter` 定义了渲染侧契约；GSI 适配器只负责把这些契约所需的字段映射过去，不在此包里实现渲染。

### stats 包的数据消费约定

`stats/index.ts` 导出战绩聚合与性能投影 API，包括每局事实、队伍切片、武器分析、对抗与战术收益指标。它对 GSI 的间接契约是：

1. GSI 帧必须提供足够稳定的回合上下文，包括 `map.round`、`round.phase`、`team_ct` 与 `team_t`。
2. 击杀、助攻、死亡、MVP 和分数来自 `match_stats` 和 `round` 状态。
3. 经济、开火、道具和位置信息来自 `player`、`allplayers`、`weapons` 与 `grenades`。
4. `allplayers.id` 必须保持稳定，才能把不同帧归并为同一个实体。
5. 统计模型应该以 `coverage` 判断快照质量，不应把 `degraded` 快照当作完整比赛快照。
6. 统计过程应当幂等，允许基于 NDJSON 回放重新聚合。

```mermaid
flowchart LR
    CS2["CS2 GSI POST"] --> Receiver["GsiReceiver"]
    Receiver --> Parse["GsiParseResult"]
    Parse --> LocalCheck{"本地玩家？"}
    LocalCheck -->|否| DropOrLog["忽略或仅记录"]
    LocalCheck -->|是| PlayerView["toPlayerView"]
    PlayerView --> Radar["RadarRenderState"]
    PlayerView --> Stats["RoundStats & 聚合"]
    Parse --> Radar
    Parse --> Stats
    Radar --> WebGl["WebGL 渲染"]
    Stats --> Analytics["队伍与武器分析"]
```

**图表来源**  
- [packages/gsi/src/receiver.ts:1-70](file://packages/gsi/src/receiver.ts#L1-L70)  
- [packages/gsi/src/player-view.ts:1-42](file://packages/gsi/src/player-view.ts#L1-L42)  
- [packages/radar/src/index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)  
- [packages/stats/src/index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)

**本节来源**  
- [packages/gsi/src/player-view.ts:1-42](file://packages/gsi/src/player-view.ts#L1-L42)  
- [packages/radar/src/index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)  
- [packages/stats/src/index.ts:1-60](file://packages/stats/src/index.ts#L1-L60)  
- [packages/gsi/test/protocol.test.ts:290-347](file://packages/gsi/test/protocol.test.ts#L290-L347)

## 性能与故障排查

### 性能要点

- 每个 payload 的解析复杂度大致与字段数成线性关系。
- 诊断被限制在 64 条，避免恶意或异常大的 payload 造成无限增长。
- DiagnosticSink 会把超长 path 截断至 64 字符，防止 path 占用过多内存。
- `onFrame` 在 HTTP `204` 之后异步执行，不阻塞后续帧。
- receiver 的请求超时、body 大小和循环回调错误隔离均默认保护服务。
- `Object.create(null)` 用于 `allplayers` 和 `round_wins`，避免原型污染风险。

### 常见问题排查

| 现象 | 检查项 |
|---|---|
| 始终 `401` | 确认 CFG `auth.token` 与 `generateGsiToken()` 生成的 token 一致；receiver 使用的是 SHA-256 常量时间比较 |
| 一直 `404` | 确认 CFG 中 `uri` 的路径与 receiver 的 `path` 匹配 |
| 业务逻辑偶尔丢失玩家数据 | 检查 `coverage.player !== 'present'`，并使用 `isLocalPlayer` 排除旁观者 |
| 时间跳动导致延迟计算异常 | 使用 `receivedMonotonicNs` 算区间，用 `receivedAt` 只做显示与归档 |
| CFG 生成失败 | 检查 `name`、`uri`、`token` 是否含危险字符，以及 `timeout`、`buffer`、`throttle`、`heartbeat` 取值范围 |
| 大量 `invalid_field` 或 `unknown_enum` | 查看 `diagnostics`，但不要因这些诊断把 `ok` 误判为失败 |
| 下游渲染崩溃 | 不要在 `onFrame` 中做重型 IO；捕获 Promise rejection 并转发到 `onError` |
| 历史 replay 无法重现 | 优先回放 `rawPayload`，因为 `result.payload` 已裁剪并丢弃非法字段 |

**本节来源**  
- [packages/gsi/src/parse.ts:1-30](file://packages/gsi/src/parse.ts#L1-L30)  
- [packages/gsi/src/receiver.ts:60-120](file://packages/gsi/src/receiver.ts#L60-L120)  
- [packages/gsi/src/cfg.ts:20-134](file://packages/gsi/src/cfg.ts#L20-L134)  
- [packages/gsi/README.md:60-96](file://packages/gsi/README.md#L60-L96)

## 结论

`@cs2-toolkit/gsi` 的核心价值是把不稳定的外部游戏状态收敛为结构化、局部降级且带诊断的可消费数据。对于使用者而言：

- 解析入口永远返回 `GsiParseResult`，应以 `ok` 和 `coverage` 共同决定消费策略。
- HTTP 层只接受受控的 POST 路径，并强制使用显式鉴权。
- CFG 输出是严格受控的 VDF 文本，不是 JSON，也不应信任未经验证的 `name` 与 `uri`。
- 新字段应按可选、向后兼容原则演进；未知枚举应退回 `'unknown'`。
- 与雷达、stats 的对接应以 `toPlayerView`、`isLocalPlayer`、`GsiParseResult` 与 `GsiReceiverFrame` 为统一接入面。

这套契约既能兼容 CS2 的部分 payload 和不确定的 enum 扩展，又能保证应用拥有足够强的错误可见性和性能边界。