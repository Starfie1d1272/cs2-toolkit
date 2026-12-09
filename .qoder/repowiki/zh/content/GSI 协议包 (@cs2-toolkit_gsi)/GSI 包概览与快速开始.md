# GSI 包概览与快速开始

<cite>
**本文档引用的文件**
- [packages/gsi/package.json](file://packages/gsi/package.json)
- [packages/gsi/README.md](file://packages/gsi/README.md)
- [packages/gsi/src/index.ts](file://packages/gsi/src/index.ts)
- [packages/gsi/src/node.ts](file://packages/gsi/src/node.ts)
- [packages/gsi/src/parse.ts](file://packages/gsi/src/parse.ts)
- [packages/gsi/src/receiver.ts](file://packages/gsi/src/receiver.ts)
- [packages/gsi/src/player-view.ts](file://packages/gsi/src/player-view.ts)
- [packages/gsi/src/cfg.ts](file://packages/gsi/src/cfg.ts)
- [packages/gsi/src/token.ts](file://packages/gsi/src/token.ts)
- [packages/gsi/src/clock.ts](file://packages/gsi/src/clock.ts)
- [packages/gsi/src/types.ts](file://packages/gsi/src/types.ts)
- [scripts/smoke-gsi.mjs](file://scripts/smoke-gsi.mjs)
- [scripts/smoke-node22-consumer.mjs](file://scripts/smoke-node22-consumer.mjs)
</cite>

## 目录

1. [引言](#引言)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考量](#性能考量)
8. [故障排查速查表](#故障排查速查表)
9. [结论](#结论)

## 引言

`@cs2-toolkit/gsi` 是一个**零第三方运行时依赖**的 Counter-Strike 2 Game State Integration（GSI）协议工具集。它的目标是把 CS2 通过 GOTV 或浏览器向本机 HTTP 端点 POST 出来的原始 JSON，转换成消费方可用的数据结构，同时提供容错的字段解析、HTTP 接收器、CFG 配置文件生成、时间戳捕获以及玩家视角过滤能力。

该包被拆分为两个导入入口：

- **根入口 `@cs2-toolkit/gsi`**：纯 ESM / TypeScript 模块，不引入任何 `node:*` 原生模块，因此可打包到现代浏览器环境；
- **Node 入口 `@cs2-toolkit/gsi/node`**：依赖 Node.js 22+ 的原生能力（`node:http`、`node:crypto`、`process.hrtime.bigint()`），用于提供 HTTP 服务器、令牌签发与双时钟时间戳。

对于初学者来说，“为什么需要容错解析”是一个很实际的问题：CS2 发出的 GSI 报文在不同阶段（例如队伍被淘汰后 spectate 队友、炸弹即将爆炸等）会发送不完整甚至格式异常的字段；如果直接 `JSON.parse` 后用下标访问，很容易抛出异常并让整个服务崩溃。本包的解析器通过“块级覆盖率（coverage）+ 诊断（diagnostics）+ 安全降级”的策略，保证即使部分字段损坏也不会中断整体流程。

**节来源**
- [packages/gsi/README.md:1-96](file://packages/gsi/README.md#L1-L96)
- [packages/gsi/package.json:1-60](file://packages/gsi/package.json#L1-L60)

## 项目结构

GSI 包采用按职责拆分的模块化组织方式，源码位于 `packages/gsi/src/`，每个 `.ts` 文件承担单一关注点：

| 文件 | 职责 |
| --- | --- |
| `index.ts` | 通用入口：导出纯解析、向量/十进制解析、payload 清洗、玩家视图过滤与 CFG 渲染；类型统一从 `types.ts` 重新导出 |
| `node.ts` | Node 入口：转发 `createGsiReceiver`、`generateGsiToken`、`verifyGsiToken`、`captureGsiTimestamps` 及其类型 |
| `parse.ts` | 核心：`parseGsiPayload`、`sanitizeGsiPayload`、`parseGsiVector`、`parseGsiDecimal`、`MAX_GSI_DIAGNOSTICS` |
| `receiver.ts` | HTTP 接收器：`createGsiReceiver`，内置认证、body 大小限制、请求超时、回调隔离 |
| `player-view.ts` | 玩家视角投影：`toPlayerView`、`isLocalPlayer` |
| `cfg.ts` | CFG 生成：`renderGsiCfg`、`PLAYER_COMPONENTS`、`OBSERVER_COMPONENTS` |
| `token.ts` | 令牌：`generateGsiToken`、`verifyGsiToken`（SHA-256 + `timingSafeEqual`） |
| `clock.ts` | 时间戳：`captureGsiTimestamps`（墙钟 ISO-8601 + 单调 `bigint`） |
| `types.ts` | 所有共享数据类型定义 |

发布产物由 `package.json` 的 `main` / `types` 指向 `dist/` 目录，并通过 `exports` 声明两条入口映射：`.` → `dist/index.js` 与 `./node` → `dist/node.js`。

```mermaid
graph TB
    subgraph "通用入口 @cs2-toolkit/gsi"
        IDX["index.ts<br/>统一重导出"]
        P["parse.ts<br/>解析 / 清理"]
        PV["player-view.ts<br/>玩家视图"]
        CFG["cfg.ts<br/>CFG 生成"]
        T["types.ts<br/>类型定义"]
    end

    subgraph "Node 入口 @cs2-toolkit/gsi/node"
        N["node.ts<br/>转发器"]
        R["receiver.ts<br/>HTTP 接收器"]
        TK["token.ts<br/>令牌"]
        C["clock.ts<br/>时间戳"]
    end

    subgraph "运行时"
        HT["node:http"]
        CR["node:crypto"]
        PR["process.hrtime"]
    end

    IDX --> P
    IDX --> PV
    IDX --> CFG
    IDX --> T
    N --> R
    N --> TK
    N --> C
    R --> HT
    R --> P
    TK --> CR
    C --> PR
```

**图表来源**
- [packages/gsi/src/index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)
- [packages/gsi/src/receiver.ts:1-20](file://packages/gsi/src/receiver.ts#L1-L20)

**节来源**
- [packages/gsi/package.json:1-60](file://packages/gsi/package.json#L1-L60)
- [packages/gsi/src/index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)

## 核心组件

### 导出入口总览

#### 通用入口（`@cs2-toolkit/gsi`）

以下 API 全部通过 `packages/gsi/src/index.ts` 对外暴露：

| API | 职责 | 典型消费方 |
| --- | --- | --- |
| `parseGsiPayload(raw)` | 对 GSI JSON 做字段级容错解析，返回 Valve `snake_case` 形状，附带 3 态 block coverage（`'present' \| 'absent' \| 'degraded'`）与上限为 `MAX_GSI_DIAGNOSTICS = 64` 的 `diagnostics` | radar 帧转换层、stats 聚合器 |
| `sanitizeGsiPayload(raw)` | 浅拷贝并剥离顶层 `auth` 键，保留未知字段以便无损 NDJSON 记录 | 日志采集、NDJSON 录制管线 |
| `parseGsiVector(value)` | 将 `"x, y, z"` 向量字符串解析为 `{ x, y, z }`，失败返回 `undefined` | 坐标读取、位置对齐 |
| `parseGsiDecimal(value)` | 将十进制字符串解析为 `number`，非法值返回 `undefined` | 数值字段读取 |
| `toPlayerView(payload)` | 白名单式投影，仅保留普通玩家可读字段（`provider` / `map` / `round` / `player`），不深拷贝已校验嵌套对象 | 玩家经济/状态消费侧 |
| `isLocalPlayer(payload)` | 校验 `provider.steamid === player.steamid`，确认活跃玩家是本地客户端 | 本地玩家经济统计 |
| `renderGsiCfg(options)` | 生成无 BOM 的 Valve VDF CFG 文本，含严格输入校验与默认 `timeout: 1.1` | 启动流程中写入 `gamestate_integration_*.cfg` |
| `PLAYER_COMPONENTS` / `OBSERVER_COMPONENTS` | 预定义组件数组，后者包含观察者专用字段（如 `bomb`） | CFG 配置生成 |
| 类型：`GsiPayload`、`GsiParseResult`、`GsiCoverage`、`GsiDiagnostic`、`GsiPlayerView` 等 | 描述解析结果与报文结构 | 全量上游消费者 |

#### Node 入口（`@cs2-toolkit/gsi/node`）

以下 API 由 `packages/gsi/src/node.ts` 转发：

| API | 职责 | 典型消费方 |
| --- | --- | --- |
| `createGsiReceiver(options)` | 创建基于 `node:http` 的接收器，绑定回环地址、启用 body 大小限制与请求超时，分发 `POST /` 与 `POST /gsi`，回调错误隔离至 `onError` | radar 实时帧接入、统计流 |
| `generateGsiToken(bytes?)` | 基于 `randomBytes` 生成十六进制令牌 | 应用启动时签发 |
| `verifyGsiToken(provided, expected)` | 基于 SHA-256 + `timingSafeEqual` 的常量时间比对 | 自定义鉴权逻辑 |
| `captureGsiTimestamps(now?)` | 返回 `receivedAt`（ISO-8601 墙钟）与 `receivedMonotonicNs`（单调 `bigint`） | 延迟度量、日志时序 |
| 类型：`CreateGsiReceiverOptions`、`GsiReceiver`、`GsiReceiverAuthOptions`、`GsiReceiverFrame`、`GsiRejectInfo` | 描述接收器配置、回调帧结构与拒绝信息 | 所有 HTTP 消费者 |

**节来源**
- [packages/gsi/src/index.ts:1-44](file://packages/gsi/src/index.ts#L1-L44)
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)
- [packages/gsi/src/types.ts:1-193](file://packages/gsi/src/types.ts#L1-L193)

### 安装方式

```bash
npm install @cs2-toolkit/gsi
```

或使用 pnpm：

```bash
pnpm add @cs2-toolkit/gsi
```

约束说明：

- **Node.js 版本**：`engines.node >= 22.0.0`（见 `package.json`）；
- **无第三方运行时依赖**：`sideEffects: false`，仅使用 ESM；
- **根入口（`@cs2-toolkit/gsi`）**：完全不引入 `node:*` 模块，可在浏览器中打包；
- **Node 入口（`@cs2-toolkit/gsi/node`）**：需要 Node.js 22+，因为使用 `node:http`、`node:crypto` 和 `process.hrtime.bigint()`。

**节来源**
- [packages/gsi/package.json:1-60](file://packages/gsi/package.json#L1-L60)
- [packages/gsi/src/token.ts:1-17](file://packages/gsi/src/token.ts#L1-L17)
- [packages/gsi/src/clock.ts:1-11](file://packages/gsi/src/clock.ts#L1-L11)

## 架构总览

### 端到端工作流

典型的 GSI 数据链路如下：

```mermaid
sequenceDiagram
    participant CS2 as "CS2 GOTV / Browser"
    participant HTTP as "GsiReceiver (node:http)"
    participant PARSE as "parseGsiPayload"
    participant SANITIZE as "sanitizeGsiPayload"
    participant CB as "onFrame 回调"
    participant APP as "radar / stats 消费方"

    CS2->>HTTP: POST / 或 POST /gsi (JSON)
    HTTP->>HTTP: 校验方法/路径、body 大小、超时计时器
    alt 未通过认证
        HTTP-->>CS2: 401 unauthorized
        HTTP->>CB: onReject({statusCode, reason})
    else JSON 无效
        HTTP-->>CS2: 400 invalid_json
    else 校验通过
        HTTP->>SANITIZE: 剥离 auth
        HTTP->>PARSE: 容错解析
        PARSE-->>HTTP: { ok, payload, coverage, diagnostics }
        HTTP->>HTTP: captureGsiTimestamps()
        HTTP-->>CS2: 204 No Content
        HTTP->>CB: fire-and-forget onFrame(frame)
        CB->>APP: 消费帧（rawPayload / result.payload）
    end
```

**图表来源**
- [packages/gsi/src/receiver.ts:96-270](file://packages/gsi/src/receiver.ts#L96-L270)
- [packages/gsi/src/parse.ts:1-200](file://packages/gsi/src/parse.ts#L1-L200)

### 请求处理流程图

```mermaid
flowchart TD
    Start([收到请求]) --> MethodCheck{"是 POST 且路径匹配?"}
    MethodCheck -->|否| Reject404["404 not_found 或 405 method_not_allowed"]
    MethodCheck -->|是| StartTimer["启动 requestTimeoutMs 定时器"]
    StartTimer --> ReadData["累加 Buffer，累计 size"]
    ReadData --> SizeCheck{"size > maxBodyBytes?"}
    SizeCheck -->|是| Reject413["413 body_too_large<br/>销毁 socket"]
    SizeCheck -->|否| ParseJson["JSON.parse"]
    ParseJson --> ParseOk{"是否成功?"}
    ParseOk -->|否| Reject400["400 invalid_json"]
    ParseOk -->|是| RootCheck{"是否为普通对象?"}
    RootCheck -->|否| RejectInvalidRoot["400 invalid_root"]
    RootCheck -->|是| TokenCheck{"是否需要 token 鉴权?"}
    TokenCheck -->|是| Verify{"verifyGsiToken 通过?"}
    Verify -->|否| Reject401["401 unauthorized"]
    Verify -->|是| Sanitize
    TokenCheck -->|否| Sanitize
    Sanitize["sanitizeGsiPayload"] --> Parse["parseGsiPayload"]
    Parse --> Capture["captureGsiTimestamps()"]
    Capture --> Send204["res.writeHead(204).end()"]
    Send204 --> OnFrame["invokeCallback(onFrame)"]
    OnFrame --> End([结束])
    Reject404 --> End
    Reject413 --> End
    Reject400 --> End
    RejectInvalidRoot --> End
    Reject401 --> End
```

**图表来源**
- [packages/gsi/src/receiver.ts:96-270](file://packages/gsi/src/receiver.ts#L96-L270)
- [packages/gsi/src/token.ts:9-17](file://packages/gsi/src/token.ts#L9-L17)

## 详细组件分析

### 容错解析器（`parse.ts`）

解析器是 GSI 包的核心。它维护一个 `DiagnosticSink` 收集诊断信息，上限为 `MAX_GSI_DIAGNOSTICS = 64`，超出部分以 `suppressedCount` 记录而不真正入队，避免内存无限增长。字段读取函数（`readString`、`readNumber`、`readInteger`、`readBoolean`、`readEnum` 等）遵循统一的“存在性检查 → 类型断言 → 合法值检查 → 否则写入 `invalid_field` 诊断并返回 `undefined`”的模式。枚举型字段在无法识别时返回字面量 `'unknown'` 而不是抛出异常，同时追加 `unknown_enum` 诊断。

块级覆盖率（`GsiCoverage`）初始化为所有区块均为 `'absent'`，解析过程中逐步更新。当某区块出现错误时，其 status 会被标记为 `'degraded'`，表示该区块内仍存在有效子字段。

```mermaid
flowchart TD
    Entry([parseGsiPayload]) --> CreateSink["创建 DiagnosticSink"]
    CreateSink --> WalkBlocks["遍历顶层区块"]
    WalkBlocks --> CheckField["readXxx 读取字段"]
    CheckField --> FieldOk{"类型/范围合法?"}
    FieldOk -->|是| Assign["赋值到 payload"]
    FieldOk -->|否| EmitDiag["sink.add(invalid_field / unknown_enum)"]
    Assign --> BlockOk["标记区块 present"]
    EmitDiag --> BlockDeg["标记区块 degraded"]
    BlockOk --> NextBlock["下一个区块"]
    BlockDeg --> NextBlock
    NextBlock --> Done([返回 {ok, payload, coverage, diagnostics, suppressedCount})]
```

**图表来源**
- [packages/gsi/src/parse.ts:40-120](file://packages/gsi/src/parse.ts#L40-L120)
- [packages/gsi/src/parse.ts:120-200](file://packages/gsi/src/parse.ts#L120-L200)

**节来源**
- [packages/gsi/src/parse.ts:1-200](file://packages/gsi/src/parse.ts#L1-L200)
- [packages/gsi/src/types.ts:150-193](file://packages/gsi/src/types.ts#L150-L193)

### 玩家视角过滤（`player-view.ts`）

`toPlayerView` 基于白名单投影：只保留 `provider`、`map`、`round`、`player` 四个字段，并在 `player` 上再次调用内部 `projectPlayerView` 剔除观察者专属字段（如 `position`、`forward`、`spectarget`）。关键点在于：**它不会深拷贝已校验的嵌套子对象**，而是直接复用 `payload.provider`、`payload.map`、`payload.round`、`payload.player.state/weapons/match_stats`，因此代价极低但要求消费者将其视为只读对象。

`isLocalPlayer` 比较 `provider.steamid` 与 `player.steamid` 是否相等且均非空，用于判断当前报文对应的活跃玩家是否为本地客户端。这对于死亡后 spectate 队友的场景尤其重要——此时 CS2 仍然发出队友数据，如果不加此判定，经济类消费逻辑会读到别人的钱数。

```mermaid
classDiagram
    class GsiPayload {
        +provider?: GsiProvider
        +map?: GsiMap
        +round?: GsiRound
        +player?: GsiPlayer
        +bomb?: GsiBomb
        +phase_countdowns?: GsiPhaseCountdowns
        +allplayers?: Record
        +grenades?: Record
        +previously?: Record
        +added?: Record
    }

    class GsiPlayerView {
        +steamid?: string
        +name?: string
        +observer_slot?: number
        +team?: GsiTeamSide
        +clan?: string
        +activity?: string
        +state?: GsiPlayerState
        +weapons?: Record
        +match_stats?: GsiMatchStats
    }

    class GsiPlayerPayload {
        +provider?: GsiProvider
        +map?: GsiMap
        +round?: GsiRound
        +player?: GsiPlayerView
    }

    GsiPayload --> GsiPlayerView : "投影为"
    GsiPayload --> GsiPlayerPayload : "转换为"
```

**图表来源**
- [packages/gsi/src/player-view.ts:1-42](file://packages/gsi/src/player-view.ts#L1-L42)
- [packages/gsi/src/types.ts:80-140](file://packages/gsi/src/types.ts#L80-L140)

**节来源**
- [packages/gsi/src/player-view.ts:1-42](file://packages/gsi/src/player-view.ts#L1-L42)
- [packages/gsi/src/types.ts:80-140](file://packages/gsi/src/types.ts#L80-L140)

### HTTP 接收器（`receiver.ts`）

`createGsiReceiver` 返回一个实现 `GsiReceiver` 接口的对象，包含 `server`、`listen()`、`close()`、`accepted()`、`rejected()` 五个成员。构造参数 `CreateGsiReceiverOptions` 的关键项包括：

| 选项 | 默认值 | 说明 |
| --- | --- | --- |
| `host` | `DEFAULT_GSI_HOST = '127.0.0.1'` | 监听地址（默认仅回环） |
| `port` | `0` | 自动分配端口 |
| `path` | `['/', '/gsi']` | 接受的 POST 路径列表 |
| `auth` | 必填 | `{ token }` 或 `{ mode: 'none' }` |
| `maxBodyBytes` | `DEFAULT_GSI_MAX_BODY_BYTES = 65536` | Body 字节上限 |
| `requestTimeoutMs` | `DEFAULT_GSI_REQUEST_TIMEOUT_MS = 5000` | 请求体接收超时毫秒 |
| `onFrame` | 必填 | 回调，传入 `seq`、`result`、`rawPayload`、`receivedAt`、`receivedMonotonicNs` |
| `onReject` | 可选 | 拒绝请求时触发 |
| `onError` | 可选 | 回调抛错或 Promise reject 时的兜底处理，默认为 `console.error` |

错误隔离机制通过 `invokeCallback` 与 `reportCallbackError` 实现：无论 `onFrame` / `onReject` 同步抛出还是返回被拒绝的 Promise，都会进入 `onError`，从而**保证下游消费者的异常不会杀死接收器或阻塞后续帧**。这是高可用场景的关键设计。

```mermaid
sequenceDiagram
    participant Caller as "外部调用者"
    participant Receiver as "createGsiReceiver"
    participant Server as "node:http Server"
    participant Parse as "parse/sanitize"
    participant Consumer as "onFrame 消费者"

    Caller->>Receiver: createGsiReceiver(options)
    Receiver->>Receiver: validateAuthOptions(auth)
    Receiver->>Server: createServer(handler)
    Server->>Server: 校验方法/路径/body/超时
    Server->>Parse: sanitizeGsiPayload → parseGsiPayload
    Parse-->>Server: { ok, payload, coverage, diagnostics }
    Server->>Server: writeHead(204).end()
    Server->>Consumer: invokeCallback(onFrame, onError)
    Note over Consumer: 抛错被 onError 吞掉，不影响接收器
```

**图表来源**
- [packages/gsi/src/receiver.ts:1-130](file://packages/gsi/src/receiver.ts#L1-L130)
- [packages/gsi/src/receiver.ts:201-282](file://packages/gsi/src/receiver.ts#L201-L282)

**节来源**
- [packages/gsi/src/receiver.ts:1-282](file://packages/gsi/src/receiver.ts#L1-L282)

### CFG 配置生成（`cfg.ts`）

`renderGsiCfg(options)` 生成形如 VDF 的配置文件字符串。它先对所有用户输入做安全性校验：`uri` 必须能通过 `new URL` 解析且协议只能是 `http:` 或 `https:`；`token`、`name`、`component` 等字符串不能包含引号、反斜杠或控制字符（正则 `UNSAFE_VDF_RE`）；数值参数通过 `formatPositiveFloat` / `formatNonNegativeFloat` / `formatInt` 强制合法。默认值为 `timeout: 1.1`、`buffer: 0.1`、`throttle: 1.0`、`heartbeat: 60.0`、`precisionTime: 3`、`precisionPosition: 1`、`precisionVector: 3`。

生成的字符串不以 `\n` 结尾，而是拼接换行符并用 `join('\n') + '\n'` 收尾，确保末尾有一个完整换行。

**节来源**
- [packages/gsi/src/cfg.ts:1-134](file://packages/gsi/src/cfg.ts#L1-L134)

### 令牌生成与验证（`token.ts`）

`generateGsiToken(bytes = 32)` 校验长度为正整数后使用 `randomBytes` 输出十六进制串；`verifyGsiToken(provided, expected)` 分别对两端做 SHA-256 摘要并使用 `timingSafeEqual` 进行常量时间比较，从而防止时序攻击。若 `provided` 不是字符串或 `expected` 为空则直接返回 `false`。

**节来源**
- [packages/gsi/src/token.ts:1-17](file://packages/gsi/src/token.ts#L1-L17)

### 时间戳捕获（`clock.ts`）

`captureGsiTimestamps(now = new Date())` 返回 `GsiTimestamps` 接口：

- `receivedAt`：`now.toISOString()`，墙钟 ISO-8601 时间，适合日志与持久化；
- `receivedMonotonicNs`：`process.hrtime.bigint()`，单调递增的纳秒 `bigint`，适合区间时长与延迟计算。

**节来源**
- [packages/gsi/src/clock.ts:1-11](file://packages/gsi/src/clock.ts#L1-L11)

### 最小可用示例

根据 README 与 smoke 脚本中的用法，最小可用的初始化流程是：

1. 生成令牌：`generateGsiToken()`；
2. 创建接收器：`createGsiReceiver({ auth: { token }, onFrame })`；
3. 启动监听：`const { host, port } = await receiver.listen();`；
4. 渲染 CFG：`renderGsiCfg({ uri: \`http://${host}:${port}/gsi\`, token, components: PLAYER_COMPONENTS });`；
5. 保存为 `game/csgo/cfg/gamestate_integration_<name>.cfg`。

在 `onFrame` 回调中，应先用 `if (!result.ok) return;` 快速跳过无效帧，再用 `isLocalPlayer(result.payload)` 限定本地玩家，最后用 `toPlayerView(result.payload)` 拿到只读的 `player` 视图，并读取诸如 `money`、`health_c4_preview` 等关键字段。具体写法可参考 `packages/gsi/README.md` 的 Quick Start 段落与 `scripts/smoke-gsi.mjs` 中的烟雾测试片段。

**节来源**
- [packages/gsi/README.md:33-70](file://packages/gsi/README.md#L33-L70)
- [scripts/smoke-gsi.mjs:193-247](file://scripts/smoke-gsi.mjs#L193-L247)

## 依赖关系分析

GSI 包与其上下游包的关系如下：

- **`@cs2-toolkit/radar`**：雷达包并不直接在 `index.ts` 中 `import @cs2-toolkit/gsi`，但它通过 `RealtimePresenter` 等组件消费与 GSI 同源的帧契约（`GsiCoverage`、`GsiDiagnostic` 等概念与之对应）。radar 的典型接入方式是先用 `createGsiReceiver(...)` 得到真实帧，再交给 `RealtimePresenter` 呈现。
- **`@cs2-toolkit/stats`**：统计包同样不直接依赖 gsi，而是消费与 GSI 相同的数据契约（`GsiPayload` 的形状语义），因此两套子系统可以并行演进而互不干扰。
- **`@cs2-toolkit/game-data`** 与 **`@cs2-toolkit/assets`**：GSI 包完全独立于它们，`package.json` 中没有任何生产依赖，`sideEffects` 也为 `false`。

```mermaid
graph LR
    GSI["@cs2-toolkit/gsi"]
    RADAR["@cs2-toolkit/radar"]
    STATS["@cs2-toolkit/stats"]
    GAME_DATA["@cs2-toolkit/game-data"]
    ASSETS["@cs2-toolkit/assets"]

    RADAR -.->|"消费同源帧契约"| GSI
    STATS -.->|"消费同源数据契约"| GSI
    GSI -.->|"共享类型契约"| GAME_DATA
    GSI -.->|"独立，无直接依赖"| ASSETS
```

**图表来源**
- [packages/gsi/package.json:1-60](file://packages/gsi/package.json#L1-L60)
- [packages/radar/src/index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)

**节来源**
- [packages/gsi/package.json:1-60](file://packages/gsi/package.json#L1-L60)
- [packages/radar/src/index.ts:1-74](file://packages/radar/src/index.ts#L1-L74)

## 性能考量

- **零第三方依赖**：无网络拉取、无反序列化开销，`sideEffects: false` 有利于 tree-shaking；
- **浅拷贝与复用对象**：`toPlayerView` 不深拷贝已校验的子对象，避免重复分配；
- **诊断上限保护**：`MAX_GSI_DIAGNOSTICS = 64` 防止 malformed 报文耗尽堆内存；
- **Body 与超时限额**：`DEFAULT_GSI_MAX_BODY_BYTES = 65536` 与 `DEFAULT_GSI_REQUEST_TIMEOUT_MS = 5000` 从服务端侧抑制慢攻击与大体积报文；
- **常量时间验签**：`verifyGsiToken` 使用 `timingSafeEqual`，避免暴力破解；
- **fire-and-forget 回调**：`onFrame` 在 `writeHead(204).end()` 之后才执行，保证 HTTP 响应不被长耗时业务逻辑阻塞。

## 故障排查速查表

| 现象 | 可能原因 | 处理方式 | 相关章节 |
| --- | --- | --- | --- |
| 运行时报“缺少可选 peer”或 `createGsiReceiver` 不可用 | 仅安装了根入口而未使用 `@cs2-toolkit/gsi/node` | 通过 `@cs2-toolkit/gsi/node` 引入 Node 辅助函数 | 导出入口总览 |
| HTTP 返回 `413`、响应体过大 | 请求体超过 `maxBodyBytes`（默认 65536 字节） | 调整 `options.maxBodyBytes` 或压缩上传体 | HTTP 接收器 |
| HTTP 返回 `408`、连接被断开 | 请求体接收超时（默认 5000 ms） | 调整 `options.requestTimeoutMs` 或优化网络 | HTTP 接收器 |
| HTTP 返回 `401` | `auth.token` 与预期不一致，或未传 token | 使用 `generateGsiToken()` 与 `verifyGsiToken` 核对 | 令牌生成与验证 |
| HTTP 返回 `400 invalid_json` | 报文不是合法 JSON | 检查 CS2 侧 CFG 配置与 URI | HTTP 接收器 |
| `result.ok === false` | 顶层不是普通对象（`invalid_root` 或 `invalid_block`） | 优先查看 `result.diagnostics` 中的 `path` | 容错解析器 |
| `coverage.player === 'degraded'` | 玩家区块中有无效字段 | 不要把它当作完整快照，应结合 coverage 消费 | 容错解析器 |
| `monotonicNs` 与 `receivedAt` 偏差大 | 跨机器日志聚合导致墙钟不一致 | 统计延迟时使用 `receivedMonotonicNs` 相减 | 时间戳捕获 |
| 消费侧异常导致整个接收器停止 | `onFrame` / `onReject` 抛出未被 `onError` 捕获 | 在 `onError` 中落地错误日志并继续运行 | HTTP 接收器 |

**节来源**
- [packages/gsi/src/receiver.ts:1-282](file://packages/gsi/src/receiver.ts#L1-L282)
- [packages/gsi/src/parse.ts:1-200](file://packages/gsi/src/parse.ts#L1-L200)
- [packages/gsi/src/token.ts:1-17](file://packages/gsi/src/token.ts#L1-L17)
- [packages/gsi/src/clock.ts:1-11](file://packages/gsi/src/clock.ts#L1-L11)

## 结论

`@cs2-toolkit/gsi` 通过“纯解析 + 平台入口分离”的设计，把 CS2 GSI 协议的最薄一层封装成了可靠、可测、可扩展的基础设施。根入口保持零依赖与浏览器兼容，Node 入口提供健壮的 HTTP 接收器、常量时间验签与双时钟时间戳。面向初学者的核心启示是：**永远不要用裸 JSON 下标取值，而是借助 `parseGsiPayload` 的 coverage/diagnostics 与安全降级**。面向高级开发者的扩展点则是接收器的三个回调钩子——`onFrame` 用于正常帧消费、`onReject` 用于鉴权/路径拦截观察、`onError` 用于把回调抛错统一落地，三者共同构成一个永不因下游消费失败而崩溃的高可用数据管道。

**节来源**
- [packages/gsi/README.md:1-96](file://packages/gsi/README.md#L1-L96)
- [packages/gsi/src/receiver.ts:1-282](file://packages/gsi/src/receiver.ts#L1-L282)