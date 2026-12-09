## 概览

本仓库是一个 Node.js / TypeScript 多包（pnpm workspace，`packages/*`）项目，没有统一的领域错误类库。各包的错误处理方式差异明显：`packages/game-data` 使用显式的自定义 `Error` 子类来区分“找不到快照”和“快照选择冲突”两类业务错误；`packages/gsi` 主要使用 `TypeError` / `RangeError` 做参数校验失败，并通过 `GsiReceiver.onError` 回调隔离用户回调抛出的异常；`packages/assets`、`packages/stats`、`packages/radar` 在解析/校验阶段大量抛出裸 `new Error(...)`。

仓库未使用任何第三方错误库（无 `@sinclair/typebox` 之类的 error formatter、无全局 `uncaughtException` 处理器），也没有 `try/catch` 包裹的业务路径——所有错误都以同步抛出或 Promise reject 的形式向调用方上抛。

## 关键文件与位置

- **自定义业务错误**：`packages/game-data/src/resolve.ts` —— 定义 `SnapshotConflictError` 与 `SnapshotNotFoundError`。
- **GSI 回调错误隔离**：`packages/gsi/src/receiver.ts` —— `onError` 回调契约、`reportCallbackError`、`invokeCallback`。
- **GSI 参数校验错误**：`packages/gsi/src/receiver.ts`、`packages/gsi/src/cfg.ts`、`packages/gsi/src/token.ts`。
- **Assets 清单校验错误**：`packages/assets/src/provider.ts`（`validateAssetsManifest`）。
- **Stats 数据校验错误**：`packages/stats/src/aggregate-map.ts`、`performance.ts`、`projection.ts`。
- **Radar README 中的示例错误抛出**：`packages/radar/README.md`。

## 架构与约定

### 1. `game-data`：用继承 `Error` 的子类区分语义错误
`resolve.ts` 中定义了两个自定义错误类型，构造函数统一调用 `super(message)` 并设置 `this.name`，使 `instanceof Error` 与按名字判断都能工作：

- `SnapshotNotFoundError` —— 找不到最新快照或未知修订号（第 89/101 行）。
- `SnapshotConflictError` —— 同时指定了 `revision` 和 `gameBuild` 但二者不一致（第 109 行）。

这些错误在 `resolveSnapshotWithRegistry` 中抛出，调用方需要基于 `status`（`'exact' | 'resolved' | 'realtime-fallback' | 'unknown'`）+ 可能的 `reason` 字段做分支处理（参见 `packages/radar/README.md` 第 171 行的 `if (resolved.status !== 'exact') throw new Error(...)` 示例）。

### 2. `gsi`：参数非法用 `TypeError` / `RangeError`，用户回调异常走 `onError`
- `receiver.ts` 的 `validateAuthOptions` 对构造期参数抛 `TypeError`（auth 缺省或不合法）。
- `receiver.ts` 对 `maxBodyBytes`、`requestTimeoutMs` 抛 `RangeError`。
- `cfg.ts` 对 CFG 配置字段类型/范围抛 `Error` / `RangeError`。
- `token.ts` 对无效字节长度抛 `RangeError`。

回调异常隔离：`reportCallbackError` 优先转发给 `options.onError(err, source)`（source 为 `'onFrame' | 'onReject'`），若未提供则退化为 `console.error`，并且 `onError` 自身的异常被静默吞掉以避免拖垮接收器。

监听器的 `listen()` 通过 `server.once('error', ...)` 把底层 Net Server 的错误转化为返回 Promise 的 reject，与 Node.js 回调风格的服务器 API 保持一致。

### 3. `assets` & `stats`：集中式校验函数用裸 `Error` 描述不合法的输入
- `assets/src/provider.ts` 的 `validateAssetsManifest(raw)` 对 schemaVersion、profile、buildId、sourceTier、rightsHolder、coveredByToolkitCodeLicense、maps/icons 数组、maps/icons 子项逐项校验，全部抛 `new Error(...)`，消息以 `Invalid assets manifest: ...` 开头。
- `stats/src/projection.ts` 用一个私有 `fail(message): never` 辅助函数抛出 `Invalid PerformanceProjection: ...` 形式的 `Error`。
- `stats/src/performance.ts`、`stats/src/aggregate-map.ts` 以 `${path} must be ...` 格式抛错，强调出错字段。

这些错误用于构建期/调用期对冻结数据的强约束（如 `MapRoundFacts`、`PerformanceMapFacts` 结构）。它们不是异步传播，也不是 HTTP 状态码映射——调用方必须捕获后自行处理。

### 4. 无全局中间件层
三个消费端模块（radar、assets、stats、gsi）均没有在入口处拦截未处理的 promise rejection 或 `uncaughtException`，因此应用侧需要自行决定如何 catch。

## 观察到的规则与约束

- **业务层面的可区分性**：当错误语义重要时（game-data 快照解析），包会定义继承 `Error` 的子类并重写 `name`，以便调用方做类型化分支；这是该仓库里目前唯一有显式错误类型分层的约定（来源：`packages/game-data/src/resolve.ts` 第 57–66 行）。
- **参数校验使用标准内置类型**：字符串/对象缺失 → `TypeError`，数值越界或非法 → `RangeError`，其余业务数据格式问题 → 裸 `Error`（来源：`packages/gsi/src/receiver.ts`、`cfg.ts`、`token.ts`）。
- **GSI 回调错误不中断接收器**：`onError` 回调允许为空，未注册时回退到 `console.error`，且 `reportCallbackError` 内部 try/catch 保证 `onError` 自身抛异常也不会杀死服务器（来源：`packages/gsi/src/receiver.ts` 第 38/59/73/89/251–276 行）。
- **Assets 清单校验错误消息需带前缀**：`validateAssetsManifest` 的所有抛错消息统一以 `Invalid assets manifest:` 开头，便于日志过滤（来源：同文件第 150–176 行）。
- **Stats 校验统一由 `fail()` 抛出**：`projection.ts` 定义了 `fail(message): never` 作为抛错的集中入口，其他函数也直接 `throw new Error(...)` 表达一致的信息风格（来源：`packages/stats/src/projection.ts` 第 92 行）。
- **不存在跨包的错误基类或错误工厂**：没有共享的 `src/error.ts`、`createError` 或统一错误码枚举；错误体系是包内自洽、包间互不依赖的。
