# GSI 协议包 (@cs2-toolkit/gsi)

<cite>
**本文档引用的文件**
- [package.json](file://packages/gsi/package.json)
- [README.md](file://packages/gsi/README.md)
- [index.ts](file://packages/gsi/src/index.ts)
- [types.ts](file://packages/gsi/src/types.ts)
- [parse.ts](file://packages/gsi/src/parse.ts)
- [receiver.ts](file://packages/gsi/src/receiver.ts)
- [token.ts](file://packages/gsi/src/token.ts)
- [cfg.ts](file://packages/gsi/src/cfg.ts)
- [player-view.ts](file://packages/gsi/src/player-view.ts)
- [clock.ts](file://packages/gsi/src/clock.ts)
- [node.ts](file://packages/gsi/src/node.ts)
- [protocol.test.ts](file://packages/gsi/test/protocol.test.ts)
- [receiver.test.ts](file://packages/gsi/test/receiver.test.ts)
- [cfg.test.ts](file://packages/gsi/test/cfg.test.ts)
- [README.md](file://packages/gsi/test/fixtures/README.md)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [关键组件实现分析](#关键组件实现分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能与容错特征](#性能与容错特征)
8. [错误处理与兜底策略](#错误处理与兜底策略)
9. [GOTV POST 对接与常见问题](#gotv-post-对接与常见问题)
10. [使用示例与测试说明](#使用示例与测试说明)
11. [结论](#结论)

---

## 简介

`@cs2-toolkit/gsi` 是一个零运行时依赖的 Counter-Strike 2 Game State Integration 协议处理包。它的目标是把 Valve GSI HTTP 流中的原始 JSON 安全解析为稳定的 `snake_case` 字段，过滤出本地玩家视角的数据，生成可用的 CFG 配置文本，并提供 Node.js 端原生 `http` 接收器。包本身不管理 Steam 安装目录、CFG 文件落盘、重复帧去重或产品级录制管线；它专注数据面协议、类型和边界输入。

包的根入口面向浏览器与 Node.js：它不引入 `node:*` 模块。Node 专用能力通过子路径 `@cs2_toolkit/gsi/node` 暴露，包含 `createGsiReceiver`、`generateGsiToken`、`verifyGsiToken` 和 `captureGtiTimestamps`。包要求 Node.js `>=22.0.0`，并以 ESM 模块发布。

---

## 项目结构

```mermaid
graph TB
    subgraph "包入口"
        index_ts["packages/gsi/src/index.ts"]
    end

    subgraph "纯协议层"
        parse_ts["packages/gsi/src/parse.ts"]
        types_ts["packages/gsi/src/types.ts"]
        cfg_ts["packages/gsi/src/cfg.ts"]
        player_view_ts["packages/gsi/src/player-view.ts"]
        clock_ts["packages/gsi/src/clock.ts"]
    end

    subgraph "Node 运行时层"
        receiver_ts["packages/gsi/src/receiver.ts"]
        token_ts["packages/gsi/src/token.ts"]
        node_ts["packages/gsi/src/node.ts"]
    end

    index_ts --> parse_ts
    index_ts --> cfg_ts
    index_ts --> player_view_ts
    index_ts --> types_ts

    node_ts --> receiver_ts
    node_ts --> token_ts
    node_ts --> clock_ts

    receiver_ts --> parse_ts
    receiver_ts --> token_ts
    receiver_ts --> clock_ts
    receiver_ts --> types_ts
```

**图示来源**
- [index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [parse.ts:1-200](file://packages/gsi/src/parse.ts#L1-L200)
- [receiver.ts:1-60](file://packages/gsi/src/receiver.ts#L1-L60)
- [token.ts:1-17](file://packages/gsi/src/token.ts#L1-L17)
- [node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)

包分为两层：

| 层次 | 主要职责 | 代表文件 |
|---|---|---|
| 纯协议层 | 解析结果、诊断、覆盖率、CFG 生成、玩家视角投影 | `parse.ts`、`types.ts`、`cfg.ts`、`player-view.ts`、`clock.ts` |
| Node 运行时层 | Token、HTTP 接收器、健康接口、请求裁剪 | `token.ts`、`receiver.ts`、`node.ts` |

公共 API 由 `index.ts` 统一导出；Node 专用导出由 `node.ts` 转发，避免根入口直接依赖 Node 内部模块。

**小节来源**
- [package.json:1-60](file://packages/gsi/package.json#L1-L60)
- [index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)

---

## 核心组件

### 解析与诊断

`parse.ts` 提供字段级容错解析。`parseGsiPayload()` 会把未知根对象转为 `{ ok: true, payload, coverage, diagnostics, suppressedCount }`，而根对象不是普通对象则返回 `{ ok: false, coverage, diagnostics, suppressedCount }`。每个顶级区块独立维护 `present`、`absent` 或 `degraded` 状态。当区块内部存在无效字段或未知枚举时，该区块进入 `degraded` 模式，但其剩余可用字段仍会进入 `payload`。

`sanitizeGsiPayload(raw)` 会浅拷贝顶层对象并删除 `auth` 字段，因此可用于保存“原数据”记录；业务侧再交给 `parseGsiPayload()` 做类型约束。浮点值必须满足正则 `DECIMAL_RE`，胜负胜负路径通过 `ROUND_WIN_RE` 匹配。

```mermaid
flowchart TD
    Start(["parseGsiPayload(raw)"]) --> CheckRoot["检查是否为普通对象"]
    CheckRoot -->|否| ReturnFalse["返回 ok:false<br/>coverage 全 absent"]
    CheckRoot -->|是| InitCoverage["初始化空覆盖率与诊断收集器"]
    InitCoverage --> IterateBlocks["遍历 provider、map、round、player、bomb、phase_countdowns、allplayers、grenades、previously、added"]
    IterateBlocks --> BlockValid{"对应区块是否存在且为对象"}
    BlockValid -->|否| MarkAbsent["区块标记 absent"]
    BlockValid -->|是| ParseBlock["调用区块解析函数"]
    ParseBlock --> BlockOk{"是否发生字段级错误"}
    BlockOk -->|是| MarkDegraded["区块标记 degraded"]
    BlockOk -->|否| MarkPresent["区块标记 present"]
    MarkAbsent --> NextBlock["处理下一个区块"]
    MarkDegraded --> NextBlock
    MarkPresent --> NextBlock
    NextBlock --> Done(["返回 ok:true 及 payload、coverage、diagnostics、suppressedCount"])
```

**图示来源**
- [parse.ts:700-846](file://packages/gsi/src/parse.ts#L700-L846)

**小节来源**
- [parse.ts:20-60](file://packages/gsi/src/parse.ts#L20-L60)
- [parse.ts:60-110](file://packages/gsi/src/parse.ts#L60-L110)
- [parse.ts:700-846](file://packages/gsi/src/parse.ts#L700-L846)
- [types.ts:1-193](file://packages/gsi/src/types.ts#L1-L193)

### HTTP 接收器

`receiver.ts` 基于 Node 原生 `http.createServer()` 创建接收器。默认监听回环地址 `127.0.0.1`，默认最大 body 为 `65536` 字节，默认请求超时为 `5000` 毫秒。支持的 URL path 默认为 `/` 和 `/gsi`，也可通过 `path` 选项改为单个目标路径；其他 `POST` 路径返回 `404 not_found`，非 `POST` 返回 `405 method_not_allowed`。

健康路由只接受 `GET /health`，返回包含 `accepted` 和 `rejected` 计数器的响应体。每次合法请求在发送 `204` 之后递增 `accepted` 计数；拒绝分支在写头后递增 `rejected` 计数。`onFrame` 和 `onReject` 都是 fire-and-forget 回调，其同步抛错和 Promise 拒绝都会被捕获到 `onError`，默认降级到 `console.error`。

```mermaid
sequenceDiagram
    participant CS2 as "CS2 GOTV"
    participant Server as "Node http server"
    participant Receiver as "createGsiReceiver"
    participant Token as "verifyGsiToken"
    participant Parser as "parseGsiPayload"
    participant Consumer as "onFrame 消费者"

    CS2->>Server: "POST / or POST /gsi"
    Server->>Receiver: "按 maxBodyBytes 累计 data"
    alt "body 超限"
        Receiver-->>CS2: "413 body_too_large"
    else "JSON 成功"
        Receiver->>Token: "校验 auth.token"
        alt "令牌失败"
            Receiver-->>CS2: "401 unauthorized"
        else "令牌通过"
            Receiver->>Parser: "传入去掉 auth 的原数据"
            Parser-->>Receiver: "ok:true + coverage + diagnostics"
            Receiver-->>CS2: "204 No Content"
            Receiver->>Consumer: "fire-and-forget onFrame"
        end
    end
```

**图示来源**
- [receiver.ts:60-150](file://packages/gsi/src/receiver.ts#L60-L150)
- [receiver.ts:150-220](file://packages/gsi/src/receiver.ts#L150-L220)
- [receiver.ts:220-282](file://packages/gsi/src/receiver.ts#L220-L282)

**小节来源**
- [receiver.ts:1-150](file://packages/gsi/src/receiver.ts#L1-L150)
- [receiver.ts:150-282](file://packages/gsi/src/receiver.ts#L150-L282)
- [receiver.test.ts:1-120](file://packages/gsi/test/receiver.test.ts#L1-L120)

### Token 与时间戳

`token.ts` 使用 Node `crypto.randomBytes()` 生成十六进制 token，并使用 SHA-256 摘要配合 `timingSafeEqual()` 做常量时间比较。空 expected、非字符串 provided 或未传递都会使验证失败。

`clock.ts` 提供双时钟时间戳：`receivedAt` 为 ISO-8601 墙钟字符串，适用于日志与归档；`receivedMonotonicNs` 来自 `process.hrtime.bigint()`，适用于延迟、间隔和排序计算。时间戳构造函数允许注入 `Date`，从而支持确定性测试。

**小节来源**
- [token.ts:1-17](file://packages/gsi/src/token.ts#L1-L17)
- [clock.ts:1-11](file://packages/gsi/src/clock.ts#L1-L11)
- [receiver.test.ts:1-40](file://packages/gsi/test/receiver.test.ts#L1-L40)

### CFG 生成器

`cfg.ts` 输出无 BOM 的 Valve VDF CFG 文本。`renderGsiCfg(options)` 强制校验 URI、控制字符、空白与协议；URI 必须是合法的 `http:` 或 `https:`，name、component、token 不能包含引号、反斜杠或控制字符。默认 `timeout` 为 `1.1`，`buffer` 为 `0.1`，`throttle` 为 `1.0`，`heartbeat` 为 `60.0`。当提供 `components` 时，它会逐一插入 `"component" "1"`；未提供时使用 `PLAYER_COMPONENTS`。

`PLAYER_COMPONENTS` 包含基础玩家视图字段；`OBSERVER_COMPONENTS` 在其基础上增加观战位置、倒计时、全部玩家、手雷与 C4 等字段。CFG 中的 `precision_time`、`precision_position`、`precision_vector` 需要是非负安全整数。

**小节来源**
- [cfg.ts:1-40](file://packages/gsi/src/cfg.ts#L1-L40)
- [cfg.ts:40-134](file://packages/gsi/src/cfg.ts#L40-L134)
- [cfg.test.ts:1-64](file://packages/gsi/test/cfg.test.ts#L1-L64)

### 玩家视角与时序

`player-view.ts` 只提供受信任的玩家视角投影。`toPlayerView(payload)` 重新组织 `provider`、`map`、`round`、`player`，但不执行深拷贝，仅复用已解析的嵌套对象；消费方应将其视为只读副本。`isLocalPlayer(payload)` 比较 `provider.steamid` 与 `player.steamid`，只有在两者均为非空字符串且相等时才返回 `true`。

这意味着即使解析成功，CS2 在死亡后继续向观众提供队友数据，因此玩家经济类消费者必须显式判断 `isLocalPlayer()`。

**小节来源**
- [player-view.ts:1-42](file://packages/gsi/src/player-view.ts#L1-L42)
- [protocol.test.ts:160-200](file://packages/gsi/test/protocol.test.ts#L160-L200)

---

## 架构总览

下图展示 GSI 数据包从网络到达 Node 接收器，到应用消费端的整体流程。

```mermaid
graph LR
    Csgo["CS2 GOTV GSI 客户端"] --> Net["Node http server"]
    Net --> Body["请求体与大小限制"]
    Body --> Path["路径与方法校验"]
    Path --> Auth["auth.token 校验"]
    Auth --> Sanitize["sanitizeGsiPayload() 剥离 auth"]
    Sanitize --> Parse["parseGsiPayload()"]
    Parse --> Status["204 或 4xx 拒绝"]
    Parse --> Frame["GsiReceiverFrame"]
    Frame --> Consumer["onFrame 消费逻辑"]
    Receiver["createGsiReceiver"] --> Timestamps["captureGsiTimestamps()"]
    Receiver --> Health["GET /health"]
    Receiver --> Counters["accepted / rejected 计数器"]
```

**图示来源**
- [receiver.ts:60-282](file://packages/gsi/src/receiver.ts#L60-L282)
- [parse.ts:700-846](file://packages/gsi/src/parse.ts#L700-L846)
- [clock.ts:1-11](file://packages/gsi/src/clock.ts#L1-L11)

---

## 关键组件实现分析

### JSON 容错解析

`parseGsiDecimal()` 对传入值进行严格检验：非字符串直接返回 `undefined`；字符串先 trim，再通过 `DECIMAL_RE` 验证；之后转换为 `Number` 并用 `Number.isFinite()` 过滤 `NaN` 与 `Infinity`。不允许科学计数法、`0x`、空格残留或其他 JavaScript 数字隐式转换形式。

`parseGsiVector()` 期望逗号分隔的三个分量。任一分量无法通过小数解析时，整个向量被丢弃。这种设计确保位置、速度、火焰位置始终是三维数值结构，而不是部分有效坐标。

```mermaid
flowchart TD
    VectorStart(["parseGsiVector(value)"]) --> TypeCheck{"value 是否为字符串"}
    TypeCheck -->|否| VectorUndefined["返回 undefined"]
    TypeCheck -->|是| Split["按逗号拆分"]
    Split --> Count{"是否恰好有三个部分"}
    Count -->|否| VectorUndefined
    Count -->|是| ParseX["parseGsiDecimal(parts[0])"]
    ParseX --> ParseY["parseGsiDecimal(parts[1])"]
    ParseY --> ParseZ["parseGsiDecimal(parts[2])"]
    ParseZ --> AllValid{"三个分量均有限数值"}
    AllValid -->|否| VectorUndefined
    AllValid -->|是| ObjectOut["返回 { x, y, z }"]
```

**图示来源**
- [parse.ts:26-44](file://packages/gsi/src/parse.ts#L26-L44)

#### 诊断收集与上限

诊断收集使用内部的 `DiagnosticSink`，每新增一条诊断前检查当前长度。如果已达 `MAX_GSI_DIAGNOSTICS = 64`，不再追加条目，而是把数量累积到 `suppressedCount`。同时每条诊断的 `path` 会被裁剪到 `MAX_DIAGNOSTIC_PATH_LENGTH = 64` 个字符。这可以防止异常长的键名造成缓冲区增长，也可以让长期运行的采集端不会因为一个畸形 fixture 无限积累诊断记录。

诊断代码包括：

| 诊断代码 | 含义 |
|---|---|
| `invalid_root` | 根对象不是普通对象 |
| `invalid_block` | 某个顶级区块不存在、不是普通对象或类型不符合预期 |
| `invalid_field` | 字段类型不符，例如把数字放到应为整数的位置 |
| `unknown_enum` | 枚举字符串不属于已知取值，但仍保留 `'unknown'` 占位 |

覆盖率为九元组：`provider`、`map`、`round`、`player`、`bomb`、`phase_countdowns`、`allplayers`、`grenades`、`previously`、`added`。任意区块出现错误时，对应状态由 `present` 变为 `degraded`；缺失时保持 `absent`。

**小节来源**
- [parse.ts:20-60](file://packages/gsi/src/parse.ts#L20-L60)
- [parse.ts:84-110](file://packages/gsi/src/parse.ts#L84-L110)
- [protocol.test.ts:120-200](file://packages/gsi/test/protocol.test.ts#L120-L200)

### HTTP 接收器边界

接收器的构造阶段已经做了大量守卫：

| 输入 | 校验行为 |
|---|---|
| `auth` 非对象或缺少 `token` 与 `mode: 'none'` | 抛出 `TypeError` |
| `maxBodyBytes` 非安全整数或小于等于 `0` | 抛出 `RangeError` |
| `requestTimeoutMs` 非安全整数或小于等于 `0` | 抛出 `RangeError` |
| `host` | 使用默认 `127.0.0.1` |
| `port` | 默认由系统分配，可通过 `listen()` 返回的实际端口获取 |
| `path` | 若指定则为单元素路径数组，否则接受 `/` 与 `/gsi` |
| `auth.token` | 请求体中读取 `auth.token` 并进行常量时间比对 |

请求阶段的行为如下：

| 场景 | 状态码 | 拒绝原因 |
|---|---|---|
| `GET /health` | `200` | 返回健康 JSON |
| 非 `POST` | `405` | `method_not_allowed` |
| 非目标路径 | `404` | `not_found` |
| JSON 解析失败 | `400` | `invalid_json` |
| 根不是普通对象 | `400` | `invalid_root` |
| Token 校验失败 | `401` | `unauthorized` |
| body 超出上限 | `413` | `body_too_large` |
| 请求体超时 | `408` | `request_timeout`，并销毁 socket |
| 解析成功 | `204` | 无论是否局部降级 |

注意 `req.socket.destroy()` 在超时时触发，这保证了资源释放不被挂起的 `finish` 事件阻塞。`reject()` 在写入响应头之前还会判断 `res.headersSent` 和 `res.writableEnded`，避免对半关闭连接抛出二次错误。

```mermaid
stateDiagram-v2
    [*] --> 接收请求
    接收请求 --> 方法校验 : 收到 HTTP 请求
    方法校验 --> 健康检查 : GET
    方法校验 --> 路径校验 : 其他方法
    健康检查 --> 返回200 : /health
    路径校验 --> 拒绝405 : 非 POST
    路径校验 --> 拒绝404 : 不在目标路径集合中
    路径校验 --> 累计数据 : POST 且路径有效
    累计数据 --> 拒绝413 : 累计超过 maxBodyBytes
    累计数据 --> 拒绝408 : 触发请求超时
    累计数据 --> 解析JSON : 正常结束
    解析JSON --> 拒绝400 : 非法 JSON
    解析JSON --> 拒绝400 : 根对象非对象
    解析JSON --> 拒绝401 : Token 不匹配
    解析JSON --> 返回204 : 认证成功
    返回204 --> 调用 onFrame : 异步 fire-and-forget
    返回405 --> 调用 onReject
    返回404 --> 调用 onReject
    返回401 --> 调用 onReject
    返回413 --> 调用 onReject
    返回408 --> 调用 onReject
```

**图示来源**
- [receiver.ts:100-220](file://packages/gsi/src/receiver.ts#L100-L220)

**小节来源**
- [receiver.ts:60-100](file://packages/gsi/src/receiver.ts#L60-L100)
- [receiver.ts:100-282](file://packages/gsi/src/receiver.ts#L150-L282)

### Token 与白名单 path

Token 不是随机字节直接比较，而是先分别生成 SHA-256 摘要，再用 `timingSafeEqual()` 比较二进制哈希，以避免时序差异导致的安全漏洞。`generateGsiToken()` 还保证 bytes 为正整数，非法参数直接抛出 `RangeError`。

Path 校验不是正则白名单，而是固定候选集合：

- 未配置 `path`：目标路径为 `/` 和 `/gsi`。
- 配置 `path`：目标路径只含 `options.path` 一个元素。
- 所有其它 URL path 都返回 `404 not_found`。

`/health` 是独立的 `GET` 健康路由，不参与 POST path 白名单。`url` 中的查询串会被截断为 path 部分，避免 query string 改变路径判定。

**小节来源**
- [token.ts:1-17](file://packages/gsi/src/token.ts#L1-L17)
- [receiver.ts:100-160](file://packages/gsi/src/receiver.ts#L100-L160)

### CFG 模板输出

`renderGsiCfg()` 生成逐行 VDF 字符串，最终以换行符结尾。CFG 的关键约束包括：

| 选项 | 默认值 | 约束 |
|---|---|---|
| `name` | `cs2-toolkit` | 不允许引号、反斜杠与控制字符 |
| `uri` | 必填 | 必须可被 `URL` 解析，协议只能是 `http:` 或 `https:` |
| `timeout` | `1.1` | 必须是正数有限值 |
| `buffer` | `0.1` | 必须是非负有限值 |
| `throttle` | `1.0` | 必须是非负有限值 |
| `heartbeat` | `60.0` | 必须是正数有限值 |
| `token` | 可选 | 若提供则必须是非空字符串，并通过 VDF 字符串安全检查 |
| `precisionTime` | `3` | 必须是非负安全整数 |
| `precisionPosition` | `1` | 必须是非负安全整数 |
| `precisionVector` | `3` | 必须是非负安全整数 |
| `components` | `PLAYER_COMPONENTS` | 逐项做 VDF 字符串校验 |

`formatPositiveFloat()` 和 `formatNonNegativeFloat()` 会把整数规范化为 `.1` 格式的小数字符串，其余有限值则以 `String()` 输出。这样输出与 CFG 的 `number` 字面量语义一致，但不会引入 `JSON.stringify` 可能产生的额外精度差异。

**小节来源**
- [cfg.ts:1-40](file://packages/gsi/src/cfg.ts#L1-L40)
- [cfg.ts:40-134](file://packages/gsi/src/cfg.ts#L40-L134)
- [cfg.test.ts:1-64](file://packages/gsi/test/cfg.test.ts#L1-L64)

### 玩家视角过滤

`toPlayerView()` 的输出结构是 `GsiPlayerPayload`，即去除 spectator-only 字段后的稳定视图。它只复制 `provider`、`map`、`round`、`player`，并在 `player` 上进一步投影出允许的玩家字段：

| 字段 | 说明 |
|---|---|
| `steamid` | 用于 `isLocalPlayer()` 比对 |
| `name` | 显示名称 |
| `observer_slot` | 仅限观看者 |
| `team` | CT 或 T |
| `clan` | 战队标签 |
| `activity` | 活动信息 |
| `state` | 血量、护甲、金钱、装备价值等 |
| `weapons` | 武器名称、弹匣、子弹储备与持用状态 |
| `match_stats` | 击杀、助攻、死亡、MVP 与分数 |

这个函数刻意不做深拷贝，以降低频繁帧处理的内存压力。测试确认了：

- bot short-id `309` 能正常作为字符串 steamid 解析。
- `health_c4_preview: 0` 不会被误删。
- `health_c4_preview` 为浮点数时，字段丢失、player 块退化为 `degraded`。
- 主菜单空对象 `{}` 所有区块为 `absent`。
- `spectator-full.json` 中观战字段如 `round_totaldmg`、`timeouts_remaining`、`timeouts_used`、`previously`、`added` 正确出现。
- `rc25-holstered-c4.json` 保留了真实的 `bomb.state === 'dropped'` 与手持 `weapon_c4` 的 `holstered` 组合。

**小节来源**
- [player-view.ts:1-42](file://packages/gsi/src/player-view.ts#L1-L42)
- [protocol.test.ts:1-60](file://packages/gsi/test/protocol.test.ts#L1-L60)
- [protocol.test.ts:60-200](file://packages/gsi/test/protocol.test.ts#L60-L200)

### Node 端封装

`node.ts` 不新增逻辑，只做选择性导出：

| 导出 | 用途 |
|---|---|
| `captureGsiTimestamps` | 双时钟时间戳 |
| `createGsiReceiver` | 原生 HTTP 接收器工厂 |
| `DEFAULT_GSI_HOST` | 默认主机 |
| `DEFAULT_GSI_MAX_BODY_BYTES` | 默认 body 上限 |
| `DEFAULT_GSI_REQUEST_TIMEOUT_MS` | 默认超时 |
| `CreateGsiReceiverOptions` | 接收器选项类型 |
| `GsiReceiver` | 生命周期与统计接口 |
| `GsiReceiverAuthOptions` | `token` 或 `mode: 'none'` |
| `GsiReceiverFrame` | 单帧交付物 |
| `GsiRejectInfo` | 拒绝状态码与原因 |
| `generateGsiToken` | 生成十六进制 token |
| `verifyGsiToken` | 常量时间验证 |

`GsiReceiver.listen()` 返回 `{ host, port }`。监听失败时 Promise reject，成功时从 `server.address()` 取出实际绑定地址与端口；若地址不可解析，则回退到构造时的 `host` 和 `requestedPort`。`close()` 在尚未监听时直接 resolve，已监听时等待 `close` 事件完成。

**小节来源**
- [node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)
- [receiver.ts:200-282](file://packages/gsi/src/receiver.ts#L200-L282)

---

## 依赖关系分析

包内部依赖方向是单向的：Node 层依赖纯协议层与工具层，纯协议层不依赖 Node 特定模块。

```mermaid
graph TB
    Types["types.ts"]
    Clock["clock.ts"]
    Parse["parse.ts"]
    PlayerView["player-view.ts"]
    Cfg["cfg.ts"]
    Index["index.ts"]
    Token["token.ts"]
    Receiver["receiver.ts"]
    Node["node.ts"]

    Index --> Types
    Index --> Parse
    Index --> PlayerView
    Index --> Cfg
    Receiver --> Parse
    Receiver --> Token
    Receiver --> Clock
    Receiver --> Types
    Node --> Receiver
    Node --> Token
    Node --> Clock
```

**图示来源**
- [index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [receiver.ts:1-8](file://packages/gsi/src/receiver.ts#L1-L8)
- [node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)

外部依赖仅有两条：

1. `@cs2-toolkit/gsi` 根路径无运行时依赖。
2. `@cs2-toolkit/gsi/node` 依赖 Node `http`、`crypto` 和 `process.hrtime`。

包与 `game-data`、`assets`、`radar`、`stats` 相互独立；`package.json` 未声明这些 peerDependency，文档中也明确声明非依赖关系。

**小节来源**
- [package.json:1-60](file://packages/gsi/package.json#L1-L60)
- [receiver.ts:1-8](file://packages/gsi/src/receiver.ts#L1-L8)
- [token.ts:1-1](file://packages/gsi/src/token.ts#L1-L1)
- [clock.ts:1-1](file://packages/gsi/src/clock.ts#L1-L1)

---

## 性能与容错特征

| 特性 | 实现方式 | 影响 |
|---|---|---|
| 零依赖 | 根入口不引入 `node:*` | 适合浏览器、服务端与边缘环境复用同一类型定义 |
| 轻量 JSON 校验 | 正则 + `Number.isFinite` + `Object.hasOwn` | 比通用 Schema 库更快，也更接近真实字段形状 |
| 诊断上限 | `MAX_GSI_DIAGNOSTICS = 64` | 防止畸形数据引起诊断数组爆炸 |
| 路径裁剪 | `MAX_DIAGNOSTIC_PATH_LENGTH = 64` | 控制 diagnostic `path` 长度 |
| 部分降级 | 单个区块或字段出错不影响其它区块 | 长连接中仍可消费合法玩家字段 |
| 不重序列化 | `sanitizeGsiPayload` 只做顶层浅拷贝 | rawPayload 可用于 NDJSON 无损记录 |
| 回调隔离 | `invokeCallback` 包裹同步抛错与 Promise 拒绝 | 失败消费者不会停止接收后续帧 |
| 心跳不幂等 | 相同连续帧不会去重 | 适合把接收器当作可靠上报通道，而非自动 dedup 总线 |
| body 上限 | 累加前立即判断并销毁 socket | 防御超大恶意请求 |
| 请求超时 | `setTimeout` + `unref()` | 防止空闲连接长期占用资源 |
| 时间戳 | wall-clock + monotonic `bigint` | 日志用 UTC，延迟算法用单调时钟 |
| CFG 输出 | 线性拼接字符串 | 默认 `1.1` 秒超时，便于调试快速失败的 GSI 管道 |

`parseRoundWins()` 使用 `\d+` 校验轮次键，并且只对完整匹配的胜负路径放行；不匹配的值产生 `unknown_enum`，而键会被保留。`readInteger()` 要求 `Number.isSafeInteger()`，所以 `health_c4_preview: 12.5` 这样的浮点整数字段会被判为非法。`readEnum()` 对所有未知枚举返回 `'unknown'`，便于下游区分“缺失”和“未来扩展枚举”。

**小节来源**
- [parse.ts:20-60](file://packages/gsi/src/parse.ts#L20-L60)
- [parse.ts:460-520](file://packages/gsi/src/parse.ts#L460-L520)
- [parse.ts:520-640](file://packages/gsi/src/parse.ts#L520-L640)
- [receiver.ts:60-140](file://packages/gsi/src/receiver.ts#L60-L140)

---

## 错误处理与兜底策略

错误处理分四个层面：

1. **构造期参数错误**  
   `validateAuthOptions()` 抛出 `TypeError`。  
   `maxBodyBytes` 和 `requestTimeoutMs` 校验抛出 `RangeError`。  
   `renderGsiCfg()` 中对 name、uri、token、component、数值范围也抛出错误。

2. **协议期错误**  
   `parseGsiPayload()` 从不抛错，而是产出 `ok`、`coverage` 与 `diagnostics`。`invalid_root` 只在 `ok: false` 时返回，业务可直接以 `if (!result.ok) return;` 拦截。

3. **HTTP 期错误**  
   `reject()` 保证 `rejectedCount` 递增、尝试写入一次响应头，并把 `{ statusCode, reason }` 传给 `onReject`。拒绝场景包括 `405`、`404`、`400`、`401`、`413`、`408`。

4. **消费期错误**  
   `invokeCallback()` 捕获：

   - `onFrame` 或 `onReject` 同步抛出的 Error。
   - 返回 Promise 后的 rejection。
   - `onError` 自身抛错不会传播给上层，因为它内部还有 try/catch。
   - 如果没有提供 `onError`，则降级到 `console.error('[gsi] Unhandled error in ...')`。

```mermaid
flowchart TD
    Call["调用 onFrame 或 onReject"] --> Invoke["invokeCallback(fn)"]
    Invoke --> Run["同步执行函数"]
    Run --> SyncThrow{"同步抛出"}
    SyncThrow -->|是| ReportSync["reportCallbackError(source, onError)"]
    SyncThrow -->|否| IsPromise{"返回值是可 then 的对象"}
    IsPromise -->|是| AwaitThen["then(undefined, rejectHandler)"]
    IsPromise -->|否| Done(["回调结束"])
    AwaitThen --> Rejection{"Promise 被拒绝"}
    Rejection -->|是| ReportAsync["reportCallbackError(source, onError)"]
    Rejection -->|否| Done
    ReportSync --> SafeOnError{"onError 是否提供"}
    ReportAsync --> SafeOnError
    SafeOnError -->|是| TryOnError["try{ onError(err, source) }catch{}"]
    SafeOnError -->|否| Console["console.error 记录"]
```

**图示来源**
- [receiver.ts:70-100](file://packages/gsi/src/receiver.ts#L70-L100)

**小节来源**
- [receiver.ts:60-100](file://packages/gsi/src/receiver.ts#L60-L100)
- [parse.ts:700-846](file://packages/gsi/src/parse.ts#L700-L846)
- [cfg.ts:40-134](file://packages/gsi/src/cfg.ts#L40-L134)

---

## GOTV POST 对接与常见问题

### 推荐接入流程

```mermaid
sequenceDiagram
    participant App as "应用程序"
    participant NodeApi as "createGsiReceiver"
    participant Http as "node:http"
    participant Cfg as "renderGsiCfg"
    participant Cs2 as "CS2 游戏进程"

    App->>NodeApi: "createGsiReceiver({ auth, onFrame })"
    App->>NodeApi: "await receiver.listen()"
    NodeApi-->>App: "{ host, port }"
    App->>Cfg: "renderGsiCfg({ uri, token, components })"
    Cfg-->>App: "Valve VDF CFG 文本"
    App->>Cs2: "保存为 game/csgo/cfg/gamestate_integration_xxx.cfg"
    Cs2-->>Http: "POST / or /gsi"
    Http-->>App: "onFrame(seq, result, rawPayload)"
```

**图示来源**
- [receiver.ts:200-282](file://packages/gsi/src/receiver.ts#L200-L282)
- [cfg.ts:40-134](file://packages/gsi/src/cfg.ts#L40-L134)
- [README.md:20-60](file://packages/gsi/README.md#L20-L60)

### 常用参数对照

| 参数 | 推荐做法 | 常见误解 |
|---|---|---|
| `host` | 保留默认 `127.0.0.1` | 随意改成公网地址会增加 CSRF/认证绕过风险 |
| `port` | 长时间运行任务请固定端口并重用 token | 每次重启重新随机端口会破坏已有 CFG |
| `path` | 默认即可，自定义后只留一个唯一 POST 路径 | 以为 `path` 可以同时注册多个路径 |
| `auth` | 生产始终传 `{ token }` | 使用 `{ mode: 'none' }` 会让令牌鉴权失效 |
| `maxBodyBytes` | 默认 `65536` | 调大后更容易被大 body 攻击拖慢服务 |
| `requestTimeoutMs` | 默认 `5000` | 设置过大容易造成 socket 长期悬挂 |
| `onError` | 始终传入，以便把异常汇入日志系统 | 不传时只有 `console.error` |

### 常见问题排查

| 现象 | 可能的拒绝原因 | 建议排查 |
|---|---|---|
| 健康接口 `GET /health` 返回 `405` | 请求不是 `GET` | 不要向 `/health` 发送 `POST` |
| `POST` 返回 `404` | URL 路径不在 `targetPaths` | 检查 CFG 中的 `uri` 路径是否与接收器 `path` 一致 |
| `POST` 返回 `405` | 使用了 `GET`、`PUT` 等非 `POST` 方法 | GSI 客户端只能 POST |
| `POST` 返回 `401` | `auth.token` 为空、不同或过期 | 确保 CFG token 与 `generateGsiToken()` 生成的值一致 |
| `POST` 返回 `400 invalid_json` | `Content-Type` 或 JSON 语法错误 | 用调试器打印首段请求体 |
| `POST` 返回 `400 invalid_root` | 根是数组、字符串或 null | CS2 应发送 JSON 对象 |
| `POST` 返回 `413 body_too_large` | 累计大小超过 `maxBodyBytes` | 减少重复字段、临时放宽上限但要有审计 |
| `POST` 返回 `408 request_timeout` | 传输慢于 `requestTimeoutMs` | 缩短链路、增大超时、记录 socket 耗时 |
| `result.coverage.player === 'degraded'` | player 块内存在非法字段 | 检查 `result.diagnostics`，不要把它当成完整快照 |
| `result.coverage.bomb === 'degraded'` | C4 字段类型不符合 | 例如 `countdown` 不是合法小数 |
| `enum` 值变成 `'unknown'` | 遇到未识别的未来枚举 | 保留下游兼容逻辑，不要硬编码断言 |
| 玩家经济字段偶尔来自队友 | 未调用 `isLocalPlayer()` | 结合 `result.payload.provider.steamid` 与 `result.payload.player.steamid` 比较 |
| CFG 渲染抛出错误 | URI 非法、token 含控制字符、`timeout` 为零或负数 | 使用 `test/cfg.test.ts` 中的非法用例作为校验清单 |
| 连续两帧完全一样 | 默认没有去重 | 如需去重应在应用层按 `seq`、`content hash` 或时间窗口实现 |

**小节来源**
- [receiver.ts:100-220](file://packages/gsi/src/receiver.ts#L100-L220)
- [receiver.test.ts:40-140](file://packages/gsi/test/receiver.test.ts#L40-L140)
- [cfg.test.ts:1-64](file://packages/gsi/test/cfg.test.ts#L1-L64)

---

## 使用示例与测试说明

### createServer / listen 用法要点

虽然 README 和 `node.ts` 导出的是 `createGsiReceiver`，但它内部基于 Node 原生 `http.createServer` 创建服务器。实际推荐用法是：

1. 调用 `generateGsiToken()` 取得 token。
2. 调用 `createGsiReceiver({ auth, onFrame, onReject?:, onError? })`。
3. 调用 `await receiver.listen()` 取得 `{ host, port }`。
4. 调用 `renderGsiCfg({ uri, token, components })` 生成 CFG。
5. 把 CFG 保存到 CS2 的 `game/csgo/cfg/gamestate_integration_<name>.cfg`。
6. 退出时调用 `await receiver.close()`。

`accept()` 与 `reject()` 是只读计数器，适合周期性写入监控指标。`seq` 从零起增，表示成功解析并发送响应的帧序号。

### fixtures 说明

`packages/gsi/test/fixtures` 中的测试金样例均由仓库维护者编写，且不含专有赛事数据或用户身份标识：

| Fixture | 覆盖内容 |
|---|---|
| `spectator-full.json` | 观战全区块帧，包含 `round_totaldmg`、`timeouts_remaining`、`timeouts_used`、`previously`、`added: true` |
| `bot-short-id.json` | bot 短数字 ID `"309"` 与 `defusekit` |
| `health-c4-preview-zero.json` | `health_c4_preview: 0` 的正确保留 |
| `degraded-fields.json` | provider、map、round、player 局部降级，bomb 仍 present |
| `over-64-diagnostics.json` | 超过 64 条诊断后的 truncation 与后续区块降解 |
| `player-view.json` | 本地玩家帧 |
| `rc25-holstered-c4.json` | 真实帧复现：`bomb.state === 'dropped'` 且 T 玩家持有 `weapon_c4` 处于 `holstered` |
| `main-menu-empty.json` | 主菜单空根对象 `{}` |

`protocol.test.ts` 验证：

- 合法 vector 与 decimal 解析。
- 非法 vector、科学计数法、`NaN`、`Infinity` 被拒绝。
- 各 fixture 的 `coverage`、`diagnostics`、`suppressedCount` 与字段存在性。
- 超长 diagnostic path 被裁剪到 64 字符。
- `toPlayerView()` 与 `isLocalPlayer()` 的语义。

`receiver.test.ts` 验证：

- token 长度、hex 格式与常量时间验证。
- 时间戳为 ISO 字符串与 `bigint`。
- `/health`、`405`、`404`、`401`、`400`、`413`、`204`。
- accepted 与 rejected 计数。
- `rawPayload` 不携带 `auth` 并保留未知 Valve 字段。
- onFrame 与 onReject 的同步/异步错误隔离。
- 自定义 `path`。
- 健康、拒绝与成功帧的并发交互。

`cfg.test.ts` 验证：

- 默认 CFG 不含 BOM。
- 默认 name、`timeout`、`PLAYER_COMPONENTS`。
- 不配置 `components` 时不包含 `allplayers_id` 和 `bomb`。
- 配置 `OBSERVER_COMPONENTS` 后输出所有观战组件。
- 含引号、反斜杠、换行与控制字符的 name、uri、token、component 被拒绝。
- 非法 URI、非法 `ftp:` 协议、空 token、负 `buffer`、`throttle` 和 `timeout`、`Number.NaN` 被拒绝。

**小节来源**
- [README.md:20-80](file://packages/gsi/README.md#L20-L80)
- [protocol.test.ts:1-200](file://packages/gsi/test/protocol.test.ts#L1-L200)
- [receiver.test.ts:1-200](file://packages/gsi/test/receiver.test.ts#L1-L200)
- [cfg.test.ts:1-64](file://packages/gsi/test/cfg.test.ts#L1-L64)
- [README.md:1-14](file://packages/gsi/test/fixtures/README.md#L1-L14)

---

## 结论

`@cs2-toolkit/gsi` 用一个清晰的三层划分解决 CS2 GSI 的核心痛点：

- 解析层坚持“尽可能保留合法数据”，用 `present`、`absent`、`degraded` 描述区块质量，用 `diagnostics` 与 `suppressedCount` 报告问题。
- HTTP 层用明确的 4xx 原因和受控资源上限保护接收器，再用回调错误隔离保护消费者。
- 配置层用严格的 VDF 输出规范保证 CS2 能正确读取 CFG，而不让下游业务直接拼接不受控的字符串。

使用时最需要注意的四点是：始终使用 `token`；对 `degraded` 区块只取必要字段并查看诊断；消费者回调中显式处理 `onError`；以及在使用玩家经济数据前先调用 `isLocalPlayer()`。只要遵循这些约定，`@cs2-toolkit/gsi` 就能在不引入第三方协议栈的前提下提供稳定、可观测、可扩展的 CS2 遥测入口。