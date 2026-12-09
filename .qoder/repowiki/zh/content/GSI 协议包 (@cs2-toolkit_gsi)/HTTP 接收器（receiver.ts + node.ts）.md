# HTTP 接收器（receiver.ts + node.ts）完整文档

<cite>
**本文档引用的文件**
- [packages/gsi/src/receiver.ts](file://packages/gsi/src/receiver.ts)
- [packages/gsi/src/node.ts](file://packages/gsi/src/node.ts)
- [packages/gsi/src/clock.ts](file://packages/gsi/src/clock.ts)
- [packages/gsi/src/token.ts](file://packages/gsi/src/token.ts)
- [packages/gsi/src/types.ts](file://packages/gsi/src/types.ts)
- [packages/gsi/src/player-view.ts](file://packages/gsi/src/player-view.ts)
- [packages/gsi/src/cfg.ts](file://packages/gsi/src/cfg.ts)
- [packages/gsi/test/receiver.test.ts](file://packages/gsi/test/receiver.test.ts)
- [scripts/smoke-gsi.mjs](file://scripts/smoke-gsi.mjs)
</cite>

## 目录

1. [引言](#引言)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考量](#性能考量)
8. [故障排查指南](#故障排查指南)
9. [安全考量](#安全考量)
10. [结论](#结论)
11. [附录：完整集成示例](#附录完整集成示例)

## 引言

本仓库的 `cs2-toolkit` 项目包含一个 **GSI (Game State Integration) HTTP 接收器模块**，位于 `packages/gsi`。它的职责是接收 Counter-Strike 2 游戏客户端通过 GSI 协议 POST 到本地的帧数据，解析、验证并交给上层业务处理。接收器对外暴露两个入口：

- `receiver.ts`：实现真正的 HTTP 服务器逻辑、请求路由、鉴权、限流、超时销毁与计数统计。
- `node.ts`：将 `receiver.ts` 中的导出重新打包，并额外导出 `captureGsiTimestamps`（时钟）与 `token` 工具方法，作为包对外统一 API。

本文件的核心目标是：**让没有深入阅读源码的读者也能理解如何启动接收器、如何配置、如何处理帧、以及如何在失败时排查问题**。

## 项目结构

`packages/gsi` 内部按职责拆分为多个文件：

```mermaid
graph TB
    subgraph "对外 API（node.ts）"
        NODE["node.ts<br/>统一导出"]
    end

    subgraph "接收器核心（receiver.ts）"
        RECEIVER["createGsiReceiver<br/>HTTP 服务器 & 请求处理器"]
        TYPES["类型定义引用 types.ts"]
    end

    subgraph "基础设施"
        CLOCK["clock.ts<br/>时间戳捕获"]
        TOKEN["token.ts<br/>token 生成与校验"]
        PARSE["parse.ts<br/>JSON 解析与清洗"]
        TYPES_MOD["types.ts<br/>GsiPayload 等类型"]
    end

    subgraph "上层复用能力"
        CFG["cfg.ts<br/>CFG 模板生成"]
        PLAYER_VIEW["player-view.ts<br/>玩家视角投影"]
    end

    subgraph "测试"
        TESTS["receiver.test.ts<br/>行为断言"]
    end

    NODE --> RECEIVER
    RECEIVER --> CLOCK
    RECEIVER --> TOKEN
    RECEIVER --> PARSE
    RECEIVER --> TYPES
    CFG --> NODE
    PLAYER_VIEW --> TYPES
    TESTS --> NODE
```

**图表来源**
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)
- [packages/gsi/src/receiver.ts:1-20](file://packages/gsi/src/receiver.ts#L1-L20)

**本节来源**
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)
- [packages/gsi/src/receiver.ts:1-20](file://packages/gsi/src/receiver.ts#L1-L20)

## 核心组件

### CreateGsiReceiverOptions —— 全部配置项

`CreateGsiReceiverOptions` 是唯一用于启动接收器的参数对象。下表列出所有字段、默认值与作用：

| 配置项 | 类型 | 默认值 | 作用 |
| --- | --- | --- | --- |
| `host` | `string` | `'127.0.0.1'` | 监听地址。默认仅绑定回环地址，避免外网暴露 |
| `port` | `number` | `0` | 监听端口；传 `0` 表示让系统随机分配，通过 `listen()` 返回 |
| `path` | `string` | 未设置时为 `['/', '/gsi']` | 允许接收 POST 的 URL path；未设定时同时接受根路径与 `/gsi` |
| `auth` | `{ token: string } \| { mode: 'none' }` | 必填 | 强制显式声明鉴权模式。若不提供会抛出 `TypeError` |
| `maxBodyBytes` | `number` | `65536`（64 KB） | 单条请求体最大字节数，超限即拒绝 |
| `requestTimeoutMs` | `number` | `5000` | 请求体读取超时（毫秒），超时后销毁连接并记录拒绝原因 |
| `onFrame` | `(frame) => void` | 无 | 帧消费回调，必须提供 |
| `onReject` | `(info) => void` | 无 | 收到 4xx 拒绝时的回调 |
| `onError` | `(error, source) => void` | `console.error` | `onFrame` / `onReject` 抛错时的兜底错误处理器 |

其中 `acceptedCount` 与 `rejectedCount` 不是输入选项，而是接收器内部维护的可读状态，通过 `accepted()` / `rejected()` 方法查询。

`GsiReceiverAuthOptions` 要求 `auth` 必须是明确对象——可以是 `{ token: "..." }` 或 `{ mode: 'none' }`，其他写法都会直接抛出 `TypeError`，这是一种**显式优于隐式**的设计，防止误以为不需要鉴权。

**本节来源**
- [packages/gsi/src/receiver.ts:22-52](file://packages/gsi/src/receiver.ts#L22-L52)
- [packages/gsi/src/receiver.ts:54-72](file://packages/gsi/src/receiver.ts#L54-L72)

### GsiReceiver 接口与生命周期

`GsiReceiver` 是一个轻量包装对象，围绕原生 `http.Server` 暴露四个成员：

| 成员 | 语义 |
| --- | --- |
| `server` | 暴露底层 `node:http` 的 `Server`，供高级场景直接使用 |
| `listen()` | 返回 `Promise<{ host, port }>`, 绑定监听并返回实际地址 |
| `close()` | 关闭服务，返回 Promise；未监听则立即 resolve |
| `accepted()` | 返回已处理的帧总数 |
| `rejected()` | 返回被拒绝的请求总数 |

`listen()` 在 `'error'` 事件上 reject，在 `'listening'` 事件上 resolve；当 `addr` 为 null 时会退回构造时的 `host` / `requestedPort`，保证调用方总能拿到结果。

**本节来源**
- [packages/gsi/src/receiver.ts:54-59](file://packages/gsi/src/receiver.ts#L54-L59)
- [packages/gsi/src/receiver.ts:225-282](file://packages/gsi/src/receiver.ts#L225-L282)

## 架构总览

下面的时序图展示了一次成功的帧请求从到达服务端到 `onFrame` 调用的完整流程：

```mermaid
sequenceDiagram
    participant CS2 as "CS2 游戏客户端"
    participant HTTP as "Node http.Server"
    participant REC as "接收器处理器"
    participant TOK as "verifyGsiToken"
    participant PARS as "parseGsiPayload"
    participant CLK as "captureGsiTimestamps"
    participant APP as "应用层 onFrame"

    CS2->>HTTP: POST / (或 /gsi) with JSON body
    HTTP->>REC: 触发请求处理器
    REC->>REC: 检查 method === POST？
    alt 非 POST
      REC-->>CS2: 405 method_not_allowed
      REC->>APP: onReject({statusCode:405, reason:'method_not_allowed'})
    else POST
      REC->>REC: 校验 urlPath 是否在目标白名单内
      alt 路径不在白名单
        REC-->>CS2: 404 not_found
        REC->>APP: onReject(...{reason:'not_found'})
      else 路径合法
        REC->>REC: 累积 data chunk 并校验 size <= maxBodyBytes
        alt body 超限
          REC->>REC: 销毁 req.socket
          REC-->>CS2: 413 body_too_large
          REC->>APP: onReject(...{reason:'body_too_large'})
        else 大小正常
          REC->>PARS: JSON.parse + 校验 root
          alt 解析失败
            REC-->>CS2: 400 invalid_json / invalid_root
            REC->>APP: onReject(...{reason:'invalid_json'})
          else 解析成功
            REC->>TOK: verifyGsiToken(providedToken, expectedToken)
            alt token 不匹配
              REC-->>CS2: 401 unauthorized
              REC->>APP: onReject(...{reason:'unauthorized'})
            else token 匹配
              REC->>PARS: sanitizeGsiPayload + parseGsiPayload
              REC->>CLK: captureGsiTimestamps()
              REC-->>CS2: 204 No Content（先于 onFrame）
              REC->>APP: onFrame({seq, result, rawPayload, receivedAt, receivedMonotonicNs})
            end
          end
        end
      end
    end
```

**图表来源**
- [packages/gsi/src/receiver.ts:96-224](file://packages/gsi/src/receiver.ts#L96-L224)
- [packages/gsi/src/token.ts:11-17](file://packages/gsi/src/token.ts#L11-L17)

## 详细组件分析

### 请求处理主流程

`createGsiReceiver` 内部定义了一个嵌套函数 `reject(statusCode, reason)`，它会：

1. 自增 `rejectedCount`；
2. 在未发送响应头且 socket 仍写able 时写入 4xx 响应；
3. 通过 `invokeCallback` 调用 `onReject`。

请求处理顺序为：

1. **健康检查短路**：`GET /health` 返回 `{"ok": true, accepted: N, rejected: M}` 状态码 200；其余非 GET 请求对 `/health` 走普通流程（通常得到 404）。
2. **Method 校验**：只有 `POST` 可进入正文处理，否则拒绝 `405 method_not_allowed`。
3. **Path 白名单**：`urlPath` 取自 `req.url` 去掉 query string 的部分；不在 `targetPaths` 中则拒绝 `404 not_found`。
4. **Body 流式读取**：逐块累加 `size`，超过 `maxBodyBytes` 时标记 `finished = true`、清理定时器、拒接 `413 body_too_large` 并销毁 socket。
5. **超时计时器**：每个请求在读取前创建超时定时器；到达时限仍未读完则拒绝 `408 request_timeout` 并 `req.socket?.destroy()`。
6. **JSON 解析与 root 校验**：失败返回 `400 invalid_json` / `400 invalid_root`。
7. **Token 校验**：当期望 token 非空时，从 payload 顶层 `auth.token` 取到 `providedToken`，传给 `verifyGsiToken` 比较，失败返回 `401 unauthorized`。
8. **解析与时间戳**：`sanitizeGsiPayload` 清理不可信字段 → `parseGsiPayload` 结构化 → `captureGsiTimestamps` 注入时间信息。
9. **响应 204 并调用 onFrame**：先回 `204 No Content`，再异步执行 `onFrame`。

> ⚠️ 注意：**`res.writeHead(204).end()` 发生在 `onFrame` 之前**，因此即使 `onFrame` 阻塞，客户端也不会长时间等待。但这也意味着 `onFrame` 抛错不会改变已发出的响应状态。

**本节来源**
- [packages/gsi/src/receiver.ts:96-224](file://packages/gsi/src/receiver.ts#L96-L224)

### maxBodyBytes 拒绝流程

`maxBodyBytes` 的保护在 `req.on('data')` 回调内，逻辑如下：

```mermaid
flowchart TD
    Start(["开始读取请求体"]) --> Chunk["累积 chunk 长度到 size"]
    Chunk --> Check{"size > maxBodyBytes ?"}
    Check -->|否| Push["push(chunk)"]
    Push --> MoreData{"还有更多 data ?"}
    MoreData -->|有| Chunk
    MoreData -->|无| Parse["JSON.parse(Buffer.concat)"]
    Check -->|是| MarkDone["marked finished=true"]
    MarkDone --> Cleanup["clearTimeout(timer)"]
    Cleanup --> Reject["reject(413, 'body_too_large')"]
    Reject --> DestroyReq["req.destroy()"]
    DestroyReq --> End(["结束请求"])
    Parse --> RootCheck{"root 是 plain object ?"}
    RootCheck -->|否| Reject2["reject(400, 'invalid_root')"]
    RootCheck -->|是| TokenCheck["token 校验"]
```

**图表来源**
- [packages/gsi/src/receiver.ts:141-181](file://packages/gsi/src/receiver.ts#L141-L181)

关键点：

- 一旦 `size > maxBodyBytes`，后续 `data` 事件会被 `if (finished) return;` 跳过，不会再继续消耗内存。
- 配合 `cleanup()` 清除定时器，并 `req.destroy()` 关闭 socket，彻底释放资源。
- 拒绝响应为 **413**，`reason` 为 `body_too_large`，`rejectedCount` 递增。

**本节来源**
- [packages/gsi/src/receiver.ts:141-181](file://packages/gsi/src/receiver.ts#L141-L181)

### 超时销毁 timeoutMs

超时保护由两部分组成：

- Node 原生 `server.requestTimeout = requestTimeoutMs`：设置 TCP 层的空闲超时。
- 自定义 `setTimeout` 定时器 + `timer.unref?.()`：在请求体读取阶段额外监控耗时。

若 `requestTimeoutMs` 后仍未完成读取（`finished` 仍为 false），会：

1. 将 `finished` 置为 true；
2. 调用 `reject(408, 'request_timeout')`；
3. 执行 `req.socket?.destroy()`，**主动关闭底层 socket** 防止连接挂死。

`cleanup()` 负责 `clearTimeout(timer)`，并在 `req.close` / `req.error` 时被调用，确保定时器不会泄漏。

**本节来源**
- [packages/gsi/src/receiver.ts:118-140](file://packages/gsi/src/receiver.ts#L118-L140)
- [packages/gsi/src/receiver.ts:225-227](file://packages/gsi/src/receiver.ts#L225-L227)

### 健康 endpoint 行为

健康检查端点的条件是：

- Method 必须是 `GET`；
- `urlPath` 等于字符串 `'/health'`。

命中时直接返回 `200` 与 JSON：

```json
{ "ok": true, "accepted": <已接受总数>, "rejected": <已拒绝总数> }
```

注意：`/health` 是硬编码路径，而 `GET` 请求会先在这里短路，**不会**走到 `method_not_allowed` 分支，但把 `GET` 以外的请求打到 `/health` 则会继续走路径校验得到 404。

**本节来源**
- [packages/gsi/src/receiver.ts:104-112](file://packages/gsi/src/receiver.ts#L104-L112)

### accepted / rejected 计数与 onReject 回调

计数器是两个本地闭包变量 `acceptedCount` 与 `rejectedCount`：

- `rejectedCount` 在每次 `reject()` 调用时自增；
- `acceptedCount` 在解析成功后自增；
- 二者均通过 `accepted()` / `rejected()` 暴露只读访问。

`onReject(info)` 的 `info` 类型为 `GsiRejectInfo`：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `statusCode` | `number` | HTTP 状态码（405、404、413、408、400、401 等） |
| `reason` | `string` | 拒绝原因标识，如 `method_not_allowed`、`not_found`、`body_too_large`、`request_timeout`、`invalid_json`、`invalid_root`、`unauthorized` |

**重要澄清**：`reason` 字段是自由字符串而非严格枚举（见 `type GsiRejectInfo = { statusCode: number; reason: string }`）。上述字符串是代码中的实际取值约定，新增拒绝分支时应沿用相同的小写下划线风格。

**本节来源**
- [packages/gsi/src/receiver.ts:54-59](file://packages/gsi/src/receiver.ts#L54-L59)
- [packages/gsi/src/receiver.ts:100-116](file://packages/gsi/src/receiver.ts#L100-L116)

### onFrame 的 try/catch 包裹机制

为保证上层业务异常不会导致接收器进程崩溃，接收器用 `invokeCallback` 统一封装回调：

- 如果回调返回值是 thenable（PromiseLike），会注册 `.then(undefined, handler)` 捕获 rejected 分支；
- 任何同步 throw 都会被 try/catch 捕获，转交 `reportCallbackError`；
- `reportCallbackError` 优先调用用户提供的 `onError(err, 'onFrame' \| 'onReject')`，若 `onError` 也抛错则静默吞掉（注释强调“Never allow onError itself to crash the receiver”）；若未提供 `onError`，则 fallback 到 `console.error`。

这保证了即使 `onFrame` 内部抛错，HTTP 204 仍然已成功发出，接收器进程继续存活，而错误信息可通过 `onError` 收集上报。

```mermaid
flowchart TD
    OnFrameCall["调用 options.onFrame(frame)"] --> TryWrap["try { fn() }"]
    TryWrap --> IsPromise{"返回值是 PromiseLike ?"}
    IsPromise -->|是| AttachThen["void p.then(null, handler)"]
    AttachThen --> CatchRejected["reject 分支 -> reportCallbackError"]
    IsPromise -->|否| Done["结束"]
    TryWrap -->|throw err| ReportErr["reportCallbackError(err, 'onFrame')"]
    ReportErr --> HasOnError{"options.onError 存在 ?"}
    HasOnError -->|是| CallOnError["try { onError(err, 'onFrame') }"]
    CallOnError --> CatchOnErr{"onError 本身抛错 ?"}
    CatchOnErr -->|是| Silent["静默忽略"]
    CatchOnErr -->|否| Done
    HasOnError -->|否| ConsoleErr["console.error(...)"]
    ConsoleErr --> Done
```

**图表来源**
- [packages/gsi/src/receiver.ts:74-94](file://packages/gsi/src/receiver.ts#L74-L94)

**本节来源**
- [packages/gsi/src/receiver.ts:74-94](file://packages/gsi/src/receiver.ts#L74-L94)

### Token 鉴权与 Path 白名单

**Token 鉴权** 委托给 `token.ts` 的 `verifyGsiToken(provided, expected)`：

- 若 `provided` 不是字符串，或 `expected` 长度为 0，直接返回 `false`；
- 分别用 SHA-256 对两者求摘要，再用 `timingSafeEqual` 做常量时间比较，防时序攻击。

当 `auth.mode` 为 `'none'` 时，`validateAuthOptions` 返回 `null`，此时整个 token 校验分支被跳过，即**完全关闭鉴权**。这是为了便于开发调试，但在生产环境应始终使用 `{ token: "<生成的 token>" }`。

**Path 白名单** 在构造期确定：

- 若传入 `options.path`，则 `targetPaths = [options.path]`；
- 否则 `targetPaths = ['/', '/gsi']`。

`urlPath` 是通过 `req.url?.split('?')[0]` 计算得到的纯路径，不包含查询串，因此 `/path?foo=bar` 会被视为 `/path`。

**本节来源**
- [packages/gsi/src/receiver.ts:54-72](file://packages/gsi/src/receiver.ts#L54-L72)
- [packages/gsi/src/receiver.ts:98-102](file://packages/gsi/src/receiver.ts#L98-L102)
- [packages/gsi/src/token.ts:11-17](file://packages/gsi/src/token.ts#L11-L17)

### CFG 配置生成联动（cfg.ts）

`cfg.ts` 提供 `renderGsiCfg(options)`，用于生成可供 CS2 客户端写入的 `gamestate_integration_<name>.txt` 配置文件内容。它把 Node 侧运行所需的 URI、timeout、buffer、throttle、heartbeat、precision、token 等参数渲染成 VDF 格式文本，从而与 `createGsiReceiver` 形成联动：

| renderGsiCfg 选项 | 默认值 | 与接收器对应关系 |
| --- | --- | --- |
| `name` | `'cs2-toolkit'` | GSI cfg 名称，需唯一 |
| `uri` | 必填 | 对应 `createGsiReceiver(host/port/path)` 的地址与路径 |
| `timeout` | `1.1` | 客户端 GSI 超时 |
| `buffer` | `0.1` | 客户端缓冲区 |
| `throttle` | `1.0` | 推送节流 |
| `heartbeat` | `60.0` | 心跳周期 |
| `token` | 可选 | 若提供则渲染 `auth.token` 块，与 `verifyGsiToken` 匹配 |
| `precisionTime` / `precisionPosition` / `precisionVector` | 3 / 1 / 3 | GSI 输出精度 |
| `components` | `PLAYER_COMPONENTS` | 要上报的数据片段列表 |

`assertValidUri` 还会校验 `protocol` 必须是 `http:` 或 `https:`，并对 uri 做控制字符过滤，防止 VDF 注入。**URI 与 token 的一致性由调用方保障**——服务端由 `verifyGsiToken` 校验，客户端由 CFG 提供。

**本节来源**
- [packages/gsi/src/cfg.ts:1-134](file://packages/gsi/src/cfg.ts#L1-L134)
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)

### 玩家视角过滤（player-view.ts）

`player-view.ts` 提供两个能力，用于在 `onFrame` 回调内部筛选出某一名选手的视角帧：

- `toPlayerView(payload)`：将经过解析的 `GsiPayload` 投影为 `GsiPlayerPayload`，仅保留 `provider`、`map`、`round`、`player` 四个字段，并复用已验证的子对象（不做深拷贝）。
- `isLocalPlayer(payload)`：比较 `payload.provider.steamid` 与 `payload.player.steamid`，二者一致即判定为本机玩家视角。

典型用法是在 `onFrame` 中判断 `isLocalPlayer(frame.result.payload ?? {})`，仅对本地选手的帧执行业务逻辑。由于 `result.ok` 为 true 才携带 payload，调用方应先判 ok。

**本节来源**
- [packages/gsi/src/player-view.ts:1-42](file://packages/gsi/src/player-view.ts#L1-L42)

### 时间戳捕获（clock.ts）

`clock.ts` 只有一个导出函数 `captureGsiTimestamps(now = new Date())`，返回 `GsiTimestamps`：

| 字段 | 类型 | 说明 |
| --- | --- | --- |
| `receivedAt` | `string` | ISO 格式的墙钟时间，便于日志与人类阅读 |
| `receivedMonotonicNs` | `bigint` | `process.hrtime.bigint()` 的单调递增纳秒时间，适合测量延迟、对齐事件 |

接收器在每个合法帧上调用它，并把两个时间值一并放进 `GsiReceiverFrame` 交付给 `onFrame`。测试覆盖了“给定 `new Date()` 能得到确定性的 ISO 字符串”。

**本节来源**
- [packages/gsi/src/clock.ts:1-11](file://packages/gsi/src/clock.ts#L1-L11)
- [packages/gsi/src/receiver.ts:212-216](file://packages/gsi/src/receiver.ts#L212-L216)

### 类型总览

```mermaid
classDiagram
    class CreateGsiReceiverOptions {
        +string host
        +number port
        +string path
        +GsiReceiverAuthOptions auth
        +number maxBodyBytes
        +number requestTimeoutMs
        +function onFrame
        +function onReject
        +function onError
    }

    class GsiReceiverAuthOptions {
        <<union>>
        token: string
        mode: "none"
    }

    class GsiReceiver {
        +Server server
        +listen() Promise~{host,port}~
        +close() Promise~void~
        +accepted() number
        +rejected() number
    }

    class GsiReceiverFrame {
        +number seq
        +GsiParseResult result
        +Record rawPayload
        +string receivedAt
        +bigint receivedMonotonicNs
    }

    class GsiRejectInfo {
        +number statusCode
        +string reason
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
        +object added
    }

    CreateGsiReceiverOptions --> GsiReceiver : "createGsiReceiver"
    GsiReceiver --> GsiReceiverFrame : "onFrame(frame)"
    GsiReceiverFrame --> GsiRejectInfo : "onReject(info)"
    GsiReceiverFrame --> GsiPayload : "contains"
```

**图表来源**
- [packages/gsi/src/receiver.ts:22-59](file://packages/gsi/src/receiver.ts#L22-L59)
- [packages/gsi/src/types.ts:146-193](file://packages/gsi/src/types.ts#L146-L193)

## 依赖关系分析

接收器模块的依赖方向是单向的：`node.ts` 作为门面，`receiver.ts` 依赖时钟、鉴权与类型，`cfg.ts` / `player-view.ts` 依赖类型但不反向依赖接收器。

```mermaid
graph LR
    CFG["cfg.ts"] -- 使用 --> TYPES["types.ts"]
    PLAYER["player-view.ts"] -- 使用 --> TYPES
    RECEIVER["receiver.ts"] -- 使用 --> CLOCK["clock.ts"]
    RECEIVER -- 使用 --> TOKEN["token.ts"]
    RECEIVER -- 使用 --> PARSE["parse.ts"]
    RECEIVER -- 引用 --> TYPES
    NODE["node.ts"] -- 导出 --> RECEIVER
    NODE -- 导出 --> CLOCK
    NODE -- 重导 --> TOKEN
```

**图表来源**
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)
- [packages/gsi/src/receiver.ts:1-6](file://packages/gsi/src/receiver.ts#L1-L6)

不存在循环依赖。`receiver.ts` 不依赖 `cfg.ts` 与 `player-view.ts`，后者也不依赖 `receiver.ts`，耦合度低，便于独立测试。

**本节来源**
- [packages/gsi/src/node.ts:1-13](file://packages/gsi/src/node.ts#L1-L13)
- [packages/gsi/src/receiver.ts:1-6](file://packages/gsi/src/receiver.ts#L1-L6)

## 性能考量

- **请求体流式累积**：`chunks.push(chunk)` 会在拒绝前先累积完整请求体，因此在 413 分支中已经累积了超出的部分。建议在 `onFrame` 之外只做必要工作，必要时可在接收到 `204` 后再丢弃 `rawPayload`。
- **`unref` 定时器**：`timer.unref?.()` 确保超时常量不阻止进程退出，这是避免守护进程卡住的关键。
- **`res.writeHead(204).end()` 前置**：先把响应写出再执行 `onFrame`，降低客户端端到端延迟；但也意味着长任务不应阻塞 `onFrame`。
- **`hrtime.bigint()`**：单调时钟开销极低，每帧一次是可接受的。
- **`isPlainObject` 浅检查**：解析前快速排除数组与复杂原型对象，避免昂贵递归。
- **默认 `maxBodyBytes = 65536`**：对于 CS2 GSI 帧，几十 KB 通常足够；若你的业务需要传输超大附件，请合理提升该值但同时关注内存占用。

[本节属于通用指导，不涉及具体文件分析]

## 故障排查指南

下表汇总常见问题的现象、原因与定位方式：

| 现象 | 可能原因 | 如何定位 |
| --- | --- | --- |
| 一直报 `405` | 客户端使用了 `GET` 而不是 `POST` | 检查 `req.method` 分支；`/health` 除外 |
| 一直报 `401` | 帧中 `auth.token` 与服务端配置的 `auth.token` 不一致 | 确认 `generateGsiToken` 生成的 token 写入了 CFG 与后端 |
| 一直报 `404`（POST） | `urlPath` 不在 `targetPaths` 白名单中 | 检查 `createGsiReceiver` 的 `path` 选项与 `gamestate_integration_<name>` 中 `uri` 的路径段 |
| 一直报 `413` | 请求体超过 `maxBodyBytes` | 调大 `maxBodyBytes` 或减少 payload 体积 |
| 连接被静默关闭 | 超过 `requestTimeoutMs` 未读完请求体 | 检查网络带宽或 `maxBodyBytes` 是否过大 |
| `listen()` 报错 | 端口占用（EADDRINUSE） | 更换 `port` 或杀掉占满旧进程 |
| 帧丢失 / 进程崩溃 | `onFrame` 抛出异常 | 提供 `onError` 并接入日志系统，参考 `reportCallbackError` 的行为 |
| `/health` 返回 200 但计数不增长 | 正常，计数仅在真正处理后增长 | 用 `accepted()` / `rejected()` 查询 |

**关键排查点**

- **认证失败**：核对 `auth.mode` 是否为 `'none'`，否则会强制要求 token。对比 `generateGsiToken` 的输出与 CFG 里 `auth.token` 是否一致。
- **方法不允许**：`/health` 只对 `GET` 特殊处理，其他非 `POST` 都走 `405`。
- **路径不在白名单**：`/health` 只在 GET 条件下提前短路；POST 打到 `/health` 会得到 `404`（因为 `targetPaths` 默认不含 `/health`）。
- **Body 超限**：`413 body_too_large`，同时 `rejected()` 递增。
- **超时销毁**：`408 request_timeout`，socket 被 `destroy()` 关闭。
- **onFrame 抛错**：错误经 `reportCallbackError` 上报，不会中断接收器；未提供 `onError` 时打印到控制台。

**本节来源**
- [packages/gsi/src/receiver.ts:96-224](file://packages/gsi/src/receiver.ts#L96-L224)
- [packages/gsi/src/receiver.ts:74-94](file://packages/gsi/src/receiver.ts#L74-L94)
- [packages/gsi/test/receiver.test.ts:1-80](file://packages/gsi/test/receiver.test.ts#L1-L80)

## 安全考量

| 风险 | 防护措施 | 建议 |
| --- | --- | --- |
| Token 泄露 | 不要硬编码；通过环境变量注入；不要在日志输出 `auth.token` | 使用 `generateGsiToken()` 生成随机 hex，定期轮换 |
| 路径遍历 / VDF 注入 | `renderGsiCfg` 用正则过滤引号、反斜杠与控制字符，`assertValidUri` 强制 `http:/https` | 不要把用户上传的字符串直接当作 `uri` / `token` |
| Body 过大 | `maxBodyBytes` 限制累积大小并 `req.destroy()` | 保持默认 64KB，按需调高；结合 `onReject` 告警 |
| 拒绝服务（DoS） | `requestTimeoutMs` + `timer.unref` 销毁 socket | 根据预期延迟设置合理的超时值 |
| 鉴权绕过 | 禁止在生产使用 `mode: 'none'` | 显式传入 `auth.token` |
| 外部暴露 | 默认 `host = '127.0.0.1'` | 如需公网暴露，务必放在反向代理之后，并启用防火墙 |
| 时序侧信道 | `verifyGsiToken` 使用 `timingSafeEqual` | 无需修改 |

**本节来源**
- [packages/gsi/src/cfg.ts:55-71](file://packages/gsi/src/cfg.ts#L55-L71)
- [packages/gsi/src/token.ts:11-17](file://packages/gsi/src/token.ts#L11-L17)
- [packages/gsi/src/receiver.ts:96-181](file://packages/gsi/src/receiver.ts#L96-L181)

## 结论

`packages/gsi` 的 HTTP 接收器以极小的 API 表面提供了完整的 GSI 帧接收能力：**显式鉴权、白名单路径、严格的 body 与超时保护、幂等的计数指标、健壮的错误隔离、以及可插拔的时间戳与玩家视角投影**。通过 `receiver.ts` 的核心逻辑与 `node.ts` 的统一导出，上层应用只需 `createGsiReceiver(...).listen()` 即可获得可用的 HTTP 服务，再通过 `onFrame` 消费经过清洗与解析的标准化帧数据。配合 `cfg.ts` 生成的配置文件，即可完成从 CS2 客户端到 Node 服务端的端到端链路搭建。

[本节为总结性陈述，不涉及具体文件分析]

## 附录：完整集成示例

以下给出从启动到关闭的端到端步骤描述（对应仓库中的 smoke 脚本与测试的用法）：

1. **导入**：从包入口 `node.ts` 引入 `createGsiReceiver`、`DEFAULT_GSI_MAX_BODY_BYTES`、`DEFAULT_GSI_REQUEST_TIMEOUT_MS`、`generateGsiToken`、`captureGsiTimestamps`、`verifyGsiToken` 等。
2. **生成 Token**：调用 `generateGsiToken()`（或使用固定字符串），将其同时写入 CFG 与接收器 `auth.token`。
3. **生成 CFG**：调用 `renderGsiCfg({ name, uri, timeout, buffer, throttle, heartbeat, token, precisionTime, precisionPosition, precisionVector, components })`，把返回的 VDF 文本写入磁盘或由 CS2 客户端加载。
4. **创建接收器**：`const receiver = createGsiReceiver({ host, port, path, auth: { token }, maxBodyBytes, requestTimeoutMs, onFrame, onReject, onError })`。
5. **启动服务**：`await receiver.listen()`，得到 `{ host, port }`。
6. **消费帧**：在 `onFrame` 中使用 `isLocalPlayer(frame.result.payload ?? {})` 筛选本机选手，再处理 `frame.result.payload` 与 `frame.receivedMonotonicNs`。
7. **健康检查**：通过 `fetch(\`http://${host}:${port}/health\`)` 获取 `{ ok, accepted, rejected }`，或通过 `receiver.accepted()` / `receiver.rejected()`。
8. **优雅关闭**：在 `process.exit` 之前调用 `await receiver.close()`，未监听的 close 会立刻 resolve，不会阻塞。
9. **异常兜底**：在 `onError` 中收集 `onFrame` / `onReject` 的异常并上报，避免静默丢帧。

参考实现位置：

- [packages/gsi/test/receiver.test.ts:1-80](file://packages/gsi/test/receiver.test.ts#L1-L80)
- [packages/gsi/src/receiver.ts:96-282](file://packages/gsi/src/receiver.ts#L96-L282)
- [packages/gsi/src/cfg.ts:95-134](file://packages/gsi/src/cfg.ts#L95-L134)

**本节来源**
- [packages/gsi/test/receiver.test.ts:1-80](file://packages/gsi/test/receiver.test.ts#L1-L80)
- [packages/gsi/src/cfg.ts:95-134](file://packages/gsi/src/cfg.ts#L95-L134)
- [packages/gsi/src/receiver.ts:96-282](file://packages/gsi/src/receiver.ts#L96-L282)