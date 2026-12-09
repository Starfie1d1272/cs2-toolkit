# AssetProvider 与 Manifest 机制

<cite>
**本文档引用的文件**
- [provider.ts](file://packages/assets/src/provider.ts)
- [manifest.ts](file://packages/assets/src/manifest.ts)
- [types.ts](file://packages/assets/src/types.ts)
- [image-loader.ts](file://packages/assets/src/image-loader.ts)
- [compatibility.ts](file://packages/assets/src/compatibility.ts)
- [index.ts](file://packages/assets/src/index.ts)
- [assets.ts](file://packages/radar/src/assets.ts)
- [assets-integration.test.ts](file://packages/radar/test/assets-integration.test.ts)
- [image-loader.test.ts](file://packages/assets/test/image-loader.test.ts)
- [assets-manifest.schema.json](file://schemas/assets-manifest.schema.json)
- [README.md（assets 包）](file://packages/assets/README.md)
- [README.md（仓库根）](file://README.md)
</cite>

## 目录

1. [引言](#引言)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖关系分析](#依赖关系分析)
7. [性能考量](#性能考量)
8. [故障排除指南](#故障排除指南)
9. [结论](#结论)

## 引言

本仓库中的 `@cs2-toolkit/assets` 包负责承载 Counter-Strike 2 的竞技雷达底图（PNG）与装备 SVG 图标，并提供一套可跨浏览器 / Node.js 运行的素材抽象层。其设计目标是：

- **解耦 radar 包与 assets 包**：radar 渲染逻辑只依赖一个最小契约接口 `RadarAssetProvider`，不关心素材是本地打包还是从远端加载。
- **可追溯的构建快照**：每个 manifest 绑定一个明确的 `buildId`（如 `26879581`），杜绝隐式回退到 `latest`，确保每次渲染都可复现。
- **语义兼容校验**：通过 `checkMapAssetCompatibility()` 把 `game-data` 中的校准哈希与素材声明做五态判定，区分严格匹配、语义匹配与自定义声明。
- **双端图片加载适配**：浏览器端使用 `fetch + Image`，Node 端支持传入自定义 loader 直读 fs。
- **预加载策略**：`preloadMapAssets()` 按地图所需的楼层（default / lower）批量拉起下载，并使用 LRU 缓存 + in-flight 去重。

本文将逐层拆解上述机制，并给出架构图、类图与时序图。

## 项目结构

`assets` 包的源码组织方式非常扁平且职责单一：

| 文件 | 职责 |
| --- | --- |
| `src/types.ts` | 全部类型、接口与常量（`RadarAssetProvider`、`CreateAssetProviderOptions`、`LoadAssetProviderOptions`、`PreloadMapAssetsResult` 等） |
| `src/manifest.ts` | 生成期内嵌的 `COMPETITIVE_ASSETS_MANIFEST` 常量与地图/图标 ID 列表 |
| `src/provider.ts` | `createAssetProvider()`、`loadAssetProvider()`、`preloadMapAssets()` 三个运行时入口 |
| `src/image-loader.ts` | `SharedImageLoader` 共享图像加载器与 `defaultBrowserImageLoader` |
| `src/compatibility.ts` | `checkMapAssetCompatibility()` 语义兼容校验 |
| `src/index.ts` | 对外 re-export 入口 |
| `test/` | 单元测试覆盖 |

radar 包侧在 `src/assets.ts` 中重新声明了与 assets 包**完全同构**的最小 `RadarAssetProvider` 接口，并通过 `createUrlRadarAssetBinding()` 为宿主提供「URL 直链」方式的自定义资产绑定，使 radar 可以在不安装 `@cs2-toolkit/assets` 的情况下运行。

```mermaid
graph TB
    subgraph "radar 包"
        RadAssets["radar/src/assets.ts<br/>RadarAssetProvider 最小契约"]
        RadRenderer["radar/src/renderer.ts<br/>WebGL 渲染器"]
    end

    subgraph "assets 包"
        Types["assets/src/types.ts<br/>类型与接口定义"]
        Provider["assets/src/provider.ts<br/>create/load/preload"]
        Manifest["assets/src/manifest.ts<br/>COMPETITIVE_ASSETS_MANIFEST"]
        ImageLoader["assets/src/image-loader.ts<br/>SharedImageLoader"]
        Compat["assets/src/compatibility.ts<br/>checkMapAssetCompatibility"]
    end

    subgraph "game-data 包"
        GameData["@cs2-toolkit/game-data<br/>MapDefinition / calibration"]
    end

    RadAssets --> RadRenderer
    RadRenderer --> Provider
    Provider --> Types
    Provider --> Manifest
    Provider --> ImageLoader
    Provider --> Compat
    Provider --> GameData
    Manifest --> GameData
    Compat --> GameData
```

**图表来源**
- [index.ts:1-34](file://packages/assets/src/index.ts#L1-L34)
- [provider.ts:1-30](file://packages/assets/src/provider.ts#L1-L30)
- [manifest.ts:1-40](file://packages/assets/src/manifest.ts#L1-L40)
- [assets.ts:1-30](file://packages/radar/src/assets.ts#L1-L30)

**本节来源**
- [index.ts:1-34](file://packages/assets/src/index.ts#L1-L34)
- [README.md（仓库根）:1-60](file://README.md#L1-L60)

## 核心组件

本节聚焦三条主线：**契约接口**、**提供者构建**、**资源清单**。

### RadarAssetProvider 接口

`RadarAssetProvider` 定义于 `types.ts`，是整个系统的解耦契约。注释明确要求该接口的每个实例必须严格绑定一个明确（非 `latest`）的 manifest/build 快照，不得存在隐式回退。它包含四个成员：

| 成员 | 签名语义 | 说明 |
| --- | --- | --- |
| `buildId` | `readonly string \| undefined` | 所属构建快照 ID，便于诊断与日志 |
| `getMapAsset(mapId, floor)` | `(string, RadarAssetFloor) => RadarMapAssetDescriptor \| null` | 按地图与楼层获取底图描述；不存在返回 `null` |
| `getItemIconAsset(itemId)` | `(string) => RadarIconAssetDescriptor \| null` | 按 item ID 获取图标描述；不存在返回 `null` |
| `loadImage(url, signal?)` | `(string, AbortSignal?) => Promise<RadarImageSource>` | 加载图片，返回 `HTMLImageElement \| ImageBitmap` |

配套的 `RadarMapAssetDescriptor` 携带 `mapId`、`floor`、`url`、`width`、`height`、`origin`（`official` / `custom`）、`vtexSha256`、`outputSha256`、`calibrationSha256`、`geometricTransform` 等字段，其中 `calibrationSha256` 是官方已验证校准哈希或 custom 显式声明绑定的 game-data 值。`RadarIconAssetDescriptor` 则对应 `itemId`、`url`、`origin`、`outputSha256`。

值得注意的是，radar 包内部以 `type RadarAssetProvider` 形式**再次声明了仅含 `getItemIconAsset` 与 `loadImage` 的最小接口**，而 assets 包实现的是更完整的版本（额外暴露 `buildId` 与 `getMapAsset`）。这种“最小契约 + 完整实现”的设计使得 radar 可以零依赖消费，而 assets 可以提供扩展能力。

**本节来源**
- [types.ts:1-120](file://packages/assets/src/types.ts#L1-L120)
- [assets.ts:30-60](file://packages/radar/src/assets.ts#L30-L60)

### createAssetProvider() 构建流程

`createAssetProvider(options)` 位于 `provider.ts`，是所有资源访问的统一工厂。其构建步骤如下：

1. **解析 manifest**：优先使用 `options.manifest`，否则取模块级常量 `COMPETITIVE_ASSETS_MANIFEST`（默认绑定 build `26879581`）。
2. **强制显式构建快照**：若 `manifest.buildId` 为空或等于字符串 `'latest'`，直接抛出错误，拒绝隐式回退。
3. **许可证白名单校验**：`manifest.coveredByToolkitCodeLicense` 必须为 `false`，否则抛出错误——这是资产版权边界防护。
4. **构建两个索引**：遍历 `manifest.maps`，仅接受 `kind === 'radar' && role === 'main'` 的条目，键为 `${id}:${floor}`；遍历 `manifest.icons`，键为 `id`。
5. **创建共享图像加载器**：基于 `maxCacheSize`、`timeoutMs`、`imageLoader` 三项选项构造 `SharedImageLoader`。
6. **返回对象字面量**：实现 `buildId`、`getMapAsset`、`getItemIconAsset`、`loadImage`。其中 `getMapAsset` 先查 `mapOverrides`（按 `${mapId}` 再按 `floor` 的嵌套字典），未命中则查 mapIndex；`getItemIconAsset` 同理先查 `iconOverrides`。

关于路径解析：`resolveAssetUrl()` 会去除 `filePath` 开头的 `/` 与 `baseUrl` 结尾的 `/`，若提供了 `baseUrl` 则拼接为绝对 URL，否则回退到模块相对 `../files/${cleanFilePath}`（即打包的 `assets/files/*` 静态目录）。

**本节来源**
- [provider.ts:1-160](file://packages/assets/src/provider.ts#L1-L160)
- [manifest.ts:1-40](file://packages/assets/src/manifest.ts#L1-L40)

### loadAssetProvider() 与远程加载

`loadAssetProvider(options)` 用于从远程 `<baseUrl>/manifest.json` 拉取并校验 manifest，然后创建 provider。其行为要点：

- **base URL 规范化**：`normalizeBaseUrl()` 要求必须是字符串，并去除尾部 `/`。
- **in-flight Promise 去重**：以规范化的 `baseUrl` 为 key 维护模块级 `assetProviderCache`。若已有 pending promise 则直接复用，避免重复请求。
- **请求失败时立即清理缓存**：在 `.catch` 分支中判断 `cache.get(baseUrl) === pending`，成立则删除，从而允许后续重试成功。
- **Manifest 校验**：通过内部 `validateAssetsManifest(raw)` 做运行时校验，要求 `schemaVersion === 1`、`profile ∈ {'competitive','radar'}`、`buildId` 为非空非 `'latest'` 字符串、`sourceTier === 'valve-extracted'`、`rightsHolder` 非空、`coveredByToolkitCodeLicense === false`、`maps/icons` 均为数组，并对每条雷达/图标条目做深度字段校验。
- **最终装配**：将校验结果与 `normalizedBaseUrl` 一并传给 `createAssetProvider()`。

`validateAssetsManifest` 对雷达条目的约束极为严格：`role` 必须为 `'main'`、`floor ∈ {'default','lower'}`、`width/height` 为正数、`geometricTransform` 必须为 `'none'`、`calibrationSha256` 可为 `null` 但必须是合法 sha256 字符串格式，`source` 子对象必须含 `vpkPath`、`path`、`sha256`。

**本节来源**
- [provider.ts:160-270](file://packages/assets/src/provider.ts#L160-L270)

### preloadMapAssets() 预加载策略

`preloadMapAssets(provider, gameDataMap, options?)` 是一个独立辅助函数（不挂在 `RadarAssetProvider` 上），负责提前拉起所需图片：

1. **AbortSignal 短路**：若 `options.signal.aborted` 为真，立即抛出终止原因（优先使用 `reason instanceof Error` 时的 reason，否则抛 `'Preload aborted.'`）。
2. **楼层推导**：若未指定 `options.floors`，则依据 `gameDataMap.calibration.splitZ !== null` 判定双层地图，取 `['default', 'lower']`，否则取 `['default']`。
3. **收集 URL 集合**：循环楼层调用 `provider.getMapAsset(gameDataMap.id, floor)`，找不到就抛错；随后按 `options.iconIds ?? RADAR_CORE_ICON_IDS` 逐一收集图标 URL。所有 URL 经 `Set` 去重。
4. **并发下载**：用 `Promise.allSettled` 并行发起 `loadImage`，因此单个失败不会中断其他 URL 的下载。
5. **再次检查中止信号**：下载完成后再次检查 `signal.aborted`，保证取消语义准确。
6. **汇总结果**：按索引回填 `loadedUrls` 与 `failed` 列表，后者每项含 `url` 与原始 `error`。

这意味着：对于 Nuke / Train / Vertigo 这类 `splitZ !== null` 的双层地图，一次预加载会同时拿到 default 与 lower 两张底图，这正是多分辨率地图图集的实际意义所在。

**本节来源**
- [provider.ts:271-332](file://packages/assets/src/provider.ts#L271-L332)

## 架构总览

下图展示从宿主代码到远端资源的完整调用链路，包括缓存、校验与兼容性判定。

```mermaid
sequenceDiagram
    participant Host as "宿主应用"
    participant Loader as "loadAssetProvider()"
    participant Cache as "assetProviderCache"
    participant Fetch as "globalThis.fetch"
    participant Validator as "validateAssetsManifest()"
    participant Provider as "createAssetProvider()"
    participant Indexer as "mapIndex / iconIndex"
    participant ImageLoader as "SharedImageLoader"
    participant Remote as "远端 manifest.json / 资源"

    Host->>Loader: 传入 baseUrl、可选 fetch
    Loader->>Cache: 查找规范 baseUrl 对应的 entry
    alt 已有 pending
        Cache-->>Host: 复用 Promise
    else 缓存未命中
        Cache->>Loader: 写入 pending
        Loader->>Fetch: GET /manifest.json
        Fetch-->>Loader: JSON 响应
        Loader->>Validator: 校验 raw manifest
        Validator-->>Loader: AssetsManifest 或抛错
        Loader->>Provider: createAssetProvider({manifest, baseUrl})
        Provider->>Indexer: 构建 maps/icons 索引
        Provider-->>Loader: RadarAssetProvider
        Loader-->>Host: 返回 provider
    end

    Host->>Provider: getMapAsset(mapId, floor)
    Provider->>Indexer: 查询映射
    Indexer-->>Provider: 条目或 null
    Provider-->>Host: RadarMapAssetDescriptor

    Host->>Provider: loadImage(url, signal)
    Provider->>ImageLoader: load(url, signal)
    ImageLoader-->>Remote: 底层 loader（浏览器 Image / 自定义）
    Remote-->>ImageLoader: HTMLImageElement / ImageBitmap
    ImageLoader-->>Host: 进入 LRU 缓存并返回
```

**图表来源**
- [provider.ts:160-332](file://packages/assets/src/provider.ts#L160-L332)
- [image-loader.ts:120-200](file://packages/assets/src/image-loader.ts#L120-L200)

## 详细组件分析

### Manifest 常量与 schema 字段体系

#### manifest.ts 导出的构建期常量

`manifest.ts` 导出三类构建期产物：

| 常量 | 类型 | 用途 |
| --- | --- | --- |
| `BUILD_ID` | `string` 字面量 | 当前构建号，固定为 `'26879581'` |
| `COMPETITIVE_MAP_IDS` | `readonly string[]` | 10 张竞技地图 ID 顺序列表 |
| `COMPETITIVE_ICON_IDS` | `readonly string[]` | 70 个竞技武器/道具图标 ID 顺序列表 |
| `COMPETITIVE_ASSETS_MANIFEST` | `AssetsManifest` | 内嵌完整清单，包含 `maps` 与 `icons` 两条数组 |

`COMPETITIVE_ASSETS_MANIFEST` 的结构字段取值固定：`schemaVersion: 1`、`profile: 'competitive'`、`buildId: '26879581'`、`sourceTier: 'valve-extracted'`、`rightsHolder: 'Valve Corporation and applicable licensors'`、`coveredByToolkitCodeLicense: false`。

每条 `maps` 条目包含：`buildId`、`kind: 'radar'`、`id`、`role: 'main'`、`floor`（`'default'` 或 `'lower'`）、`width`、`height`、`source.vpkPath`、`source.path`、`source.sha256`、`filePath`（输出相对路径）、`outputSha256`、`geometricTransform: 'none'`、`calibrationSha256`。每条 `icons` 条目包含 `kind: 'icons'`、`source.vpkPath/path/sha256`、`filePath`、`outputSha256`。

需要注意，`manifest.ts` 中的字段名是 `filePath`，而运行时 `validateAssetsManifest` 也按 `filePath` 校验——这与 schema 文件中的 `outputPath` 并不一致，是运行时代码与 JSON Schema 定义的差异点，需特别留意。

#### assets-manifest.schema.json 字段定义

JSON Schema 定义了发布产物 manifest 的结构，关键字段如下：

| 字段 | 类型 / 约束 | 含义 |
| --- | --- | --- |
| `buildId` | 纯数字字符串 `^\d+$` | 构建版本号 |
| `sourceTier` | 固定字符串 `valve-extracted` | 素材提取来源层级 |
| `rightsHolder` | 固定字符串 | 权利声明 |
| `coveredByToolkitCodeLicense` | 固定布尔 `false` | 声明素材不在工具链代码许可范围内 |
| `scope` | 非空字符串 | 范围标记 |
| `assets` | 数组，至少 1 项 | 资源条目集合 |
| `assets[].kind` | 枚举 | `radar` 或 `icons`，由 `oneOf` 分派 |
| `assets[].source.vpkPath` | 非空字符串 | 源 VPK 包内路径 |
| `assets[].source.path` | 非空字符串 | 源 VPK 内具体路径 |
| `assets[].source.sha256` | 64 位十六进制 | 源内容哈希 |
| `assets[].outputSha256` | 64 位十六进制 | 输出文件字节哈希 |
| `assets[].width` / `height` | 正整数 | 尺寸 |
| `assets[].floor` | `default` / `lower` / `null` | 楼层，双层地图需两行 |
| `assets[].geometricTransform` | 固定 `none` | 官方校准底图必须为 none |
| `assets[].calibrationSha256` | 64 位十六进制或 `null` | 校准哈希，可能省略 |

`radar` 类型的必需字段还包括 `id`、`role`、`source`、`outputPath`（schema 名）、`width`、`height`、`floor`、`geometricTransform`、`calibrationSha256`；`role` 枚举为 `main` / `alternate` / `historical` / `spectator` / `placeholder` / `volume`。

**本节来源**
- [manifest.ts:1-100](file://packages/assets/src/manifest.ts#L1-L100)
- [manifest.ts:900-1176](file://packages/assets/src/manifest.ts#L900-L1176)
- [assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)

### Manifest 版本、revision 与降级处理

在本实现中，“manifest 版本”通过以下三要素共同约定：

- `schemaVersion: 1` —— JSON 结构自身版本。
- `buildId` —— CS2 游戏构建号（如 `26879581`），与 `game-data` 中的 `getLatestSnapshot()` / `BUILD_ID` 对齐，用于判断资源是否对应正确的游戏版本。
- `outputSha256` / `vtexSha256` / `calibrationSha256` —— 三层哈希形成溯源链：`calibrationSha256` 绑定 game-data 中的 `calibration` 块，`vtexSha256` 绑定 VPK 中源纹理内容，`outputSha256` 绑定最终输出的 PNG/SVG 字节。

当 manifest 不一致时，系统采用严格的“快速失败 + 语义降级”策略：

1. `loadAssetProvider()` 在 `validateAssetsManifest` 层面拒绝非法结构（schemaVersion 不为 1、profile 不支持、`buildId` 非法、`coveredByToolkitCodeLicense` 不为 false 等）。
2. `createAssetProvider()` 拒绝 `buildId === 'latest'`，强制显式绑定。
3. `checkMapAssetCompatibility()` 返回五态结果：
   - `strict-match`：所有哈希、尺寸、几何均与 game-data 一致。
   - `semantic-match`：PNG 输出字节与 game-data snapshot 不同，但 `calibrationSha256`、`vtexSha256`、`outputSha256` 存在性、几何形态一致。
   - `custom-declared`：任一楼层使用了 `origin: 'custom'`，仍视为兼容。
   - `mismatch`：identity / 尺寸 / `calibrationSha256` / `geometricTransform` / `vtexSha256` / `outputSha256` 对比失败。
   - `incomplete`：缺失必要元数据（无 `radarAssets`、缺楼层 metadata、缺少 `calibrationSha256`、缺失 `geometricTransform`、缺失有效 `vtexSha256` 或 `outputSha256`）。

在 `strict-match` 与 `semantic-match` 下，`compatible === true` 且附带 `verifiedAssets`；其余状态则 `compatible === false` 并带有 `reason` 解释。

**本节来源**
- [compatibility.ts:1-200](file://packages/assets/src/compatibility.ts#L1-L200)
- [provider.ts:1-60](file://packages/assets/src/provider.ts#L1-L60)

### 图片资源的双端加载适配

`SharedImageLoader` 位于 `image-loader.ts`，是每个 Provider 实例独占的共享加载器，其核心特性：

- **有界 LRU 缓存**：默认上限 64 项，`putCache()` 配合 `delete + set` 实现 LRU 更新。
- **in-flight 去重**：以 `url` 为 key 存 `inFlight` Map，同一 URL 的并发请求合并为同一个底层 Promise。
- **超时控制**：默认 15000 ms，超出后 reject 并清理 in-flight 记录，允许多次重试。
- **消费者隔离**：`withCallerAbort()` 将 `AbortSignal` 仅绑定在当前消费者的 Promise 上，**绝不传递**给共享下载；因此单个消费者取消不会影响仍在进行的实际下载，其他等待者仍可完成。
- **默认浏览器实现**：`defaultBrowserImageLoader()` 使用 `new Image()`，计算 origin 并设置 `crossOrigin = 'anonymous'`（跨域时），支持 `img.decode()` 解码（失败也 resolve，保障容错），并在 onerror 时 reject。

Node 端适配方式：构造函数接收 `imageLoader?: ImageLoadFunction`，可由调用方替换为基于 `fs` 的读取实现（例如 base64 编码后 `Buffer.from(...).toString('base64')`）。当环境中 `HTMLImageElement` 不可用（Node）且未提供 loader 时，会返回 reject 的错误提示，引导上层注入自定义 loader。此外，`preloadMapAssets()` 通过 `options.signal` 将取消权交给调用方。

```mermaid
flowchart TD
    Start(["loadImage(url, signal)"]) --> PreAborted{"signal 已中止?"}
    PreAborted -->|是| RejectSignal["reject(AbortError)"]
    PreAborted -->|否| InCache{"LRU 命中?"}
    InCache -->|是| TouchLRU["删除并重新插入末尾"]
    TouchLRU --> ResolveCache["resolve(缓存图像)"]
    InCache -->|否| HasInflight{"inFlight 已存在?"}
    HasInflight -->|是| WrapAbort["wrap withCallerAbort(signal)"]
    HasInflight -->|否| BuildLoader["调用 imageLoader(url)"]
    BuildLoader --> Timeout["withTimeout(timeoutMs)"]
    Timeout --> OnSuccess{"success?"}
    OnSuccess -->|是| PutCache["putCache(url, image)<br/>清理 inFlight"]
    PutCache --> ResolveCache
    OnSuccess -->|否| CleanInflight["清理 inFlight<br/>向上抛出"]
    WrapAbort --> SignalCheck{"signal 在 then 前已中止?"}
    SignalCheck -->|是| RejectSignal
    SignalCheck -->|否| ResolveCache
```

**图表来源**
- [image-loader.ts:1-200](file://packages/assets/src/image-loader.ts#L1-L200)

**本节来源**
- [image-loader.ts:1-200](file://packages/assets/src/image-loader.ts#L1-L200)
- [provider.ts:271-332](file://packages/assets/src/provider.ts#L271-L332)

### Radar 包侧的自定义绑定

`radar/src/assets.ts` 定义了与 assets 包同构的 `RadarMapAssetDescriptor`、`RadarIconAssetDescriptor` 以及更精简的 `RadarAssetProvider`（仅含 `getItemIconAsset` / `loadImage`），并导出 `createUrlRadarAssetBinding()`。该函数的行为要点：

- 读取 `mapInfo.requiredFloors`、`calibration.calibrationSha256`。
- 若未提供 `lowerUrl`，则将 `effectiveMapInfo.requiredFloors` 收敛为 `['default']`、`layers` 收敛为 `['single']`，保证 asset binding、sampler、WebGL 与 SVG overlay 共用同一有效的楼层契约。
- 构造 `descriptor(floor, url)` 闭包生成 `RadarMapAssetDescriptor`，`origin` 固定为 `'custom'`，`width/height` 取自 `calibration.referenceSize`。
- 内部的 `loadImage` 使用 `new Image()`，默认 `crossOrigin = 'anonymous'`，且会将 `signal` 的事件监听与 image cleanup 同步，`abort` 时会 `removeAttribute('src')` 并 reject。

测试 `assets-integration.test.ts` 验证了从 `@cs2-toolkit/assets` 创建的 provider 可直接交给 `createRadarRenderer(assetProvider, verifiedAssets)` 使用，且 `checkMapAssetCompatibility()` 能正确产出 `verifiedAssets`。

**本节来源**
- [assets.ts:1-157](file://packages/radar/src/assets.ts#L1-L157)
- [assets-integration.test.ts:1-120](file://packages/radar/test/assets-integration.test.ts#L1-L120)

## 依赖关系分析

```mermaid
graph LR
    AssetsIndex["assets/src/index.ts"] --> Types["assets/src/types.ts"]
    AssetsIndex --> Provider["assets/src/provider.ts"]
    AssetsIndex --> Manifest["assets/src/manifest.ts"]
    AssetsIndex --> Compat["assets/src/compatibility.ts"]

    Provider --> Types
    Provider --> Manifest
    Provider --> ImageLoader["assets/src/image-loader.ts"]
    Provider --> GD["@cs2-toolkit/game-data"]

    Compat --> Types
    Compat --> GD

    Manifest --> GD

    RadAssets["radar/src/assets.ts"] -.->|"消费最小 RadarAssetProvider"| Provider
    RadTest["radar/test/assets-integration.test.ts"] --> AssetsIndex
    ImageLoaderTest["assets/test/image-loader.test.ts"] --> Provider
```

**图表来源**
- [index.ts:1-34](file://packages/assets/src/index.ts#L1-L34)
- [provider.ts:1-15](file://packages/assets/src/provider.ts#L1-L15)
- [image-loader.ts:1-2](file://packages/assets/src/image-loader.ts#L1-L2)

关键依赖特征：

- `assets` 包唯一外部运行时依赖为 `@cs2-toolkit/game-data`，`radar` 不强制依赖 `assets`。
- `manifest.ts` 的 `AssetsManifest` 类型与 `game-data` 的 `MapDefinition.calibration` 通过 `calibrationSha256` 字段耦合。
- `provider.ts` 模块级持有两个全局单例：`assetProviderCache`（URL → Promise）与 `COMPETITIVE_ASSETS_MANIFEST`。
- `image-loader.ts` 不依赖任何第三方包，仅依赖标准 Web API。

**本节来源**
- [index.ts:1-34](file://packages/assets/src/index.ts#L1-L34)
- [provider.ts:1-30](file://packages/assets/src/provider.ts#L1-L30)

## 性能考量

- **共享 LRU 缓存**：`SharedImageLoader` 默认 64 项上限，避免图片内存无限增长；命中时执行 `delete` + `set` 刷新 LRU 位置，保证高频访问图片常驻。
- **in-flight 去重**：同一 URL 的多次并发调用共享一次底层下载，显著降低网络抖动导致的重复流量。
- **超时保护**：默认 15 秒超时，失败后会清除 in-flight 记录，使得 `Promise.allSettled` 场景下单个失败不影响整体，也允许外层重试。
- **消费者取消隔离**：`withCallerAbort` 确保只有当前调用者的 Promise 被 reject，不传播 `AbortSignal`，因此不会误杀其他使用者的下载。这对于 `preloadMapAssets()` 配合 `AbortController` 取消批量预加载尤为重要。
- **按需预加载**：`preloadMapAssets()` 只做 `Promise.allSettled`，失败的 URL 会进入 `failed` 而不中断其他图片加载，宿主可按需降级展示。
- **基线体积**：`radar` profile 仅包含 13 张 1024×1024 雷达 PNG + 7 个核心图标（约 1.8 MB）；`competitive` profile 额外包含 70 个 SVG 图标（约 2.5 MB）。

**本节来源**
- [image-loader.ts:120-223](file://packages/assets/src/image-loader.ts#L120-L223)
- [README.md（assets 包）:60-102](file://packages/assets/README.md#L60-L102)

## 故障排除指南

### URL 路径拼错导致 404

症状：`preloadMapAssets().failed` 中出现大量 `{url, error}`，控制台出现 `Failed to load image:`。

成因：`resolveAssetUrl()` 拼接 `baseUrl` 与 `entry.filePath`，若 `baseUrl` 尾部缺少 `/`、`filePath` 头部残留 `/` 或远端服务器重定向规则不同，就会拼出错误 URL。

排查建议：
- 确认调用 `loadAssetProvider({ baseUrl })` 时的 `baseUrl` 不含尾斜杠（会被 `normalizeBaseUrl` 去掉）；`resolveAssetUrl` 会自动补中间 `/`。
- 核对 `manifest.json` 中 `filePath` 的值与远端文件真实路径一致，例如 `maps/de_nuke/default.xxx.png`。
- 检查部署服务器的 MIME 类型（应为 `image/png`），错误的 content-type 可能导致浏览器拒绝着色。

**本节来源**
- [provider.ts:1-30](file://packages/assets/src/provider.ts#L1-L30)
- [provider.ts:160-230](file://packages/assets/src/provider.ts#L160-L230)

### base64 内联图过大

症状：使用 Node 端直读实现时，图片转为 base64 字符串导致内存峰值飙升，甚至 OOM。

成因：Node 端若无自定义 `imageLoader`，会因 `HTMLImageElement` 不可用而 reject；若自行实现 loader 并将图片转 base64 返回，大图（尤其是 1024×1024 PNG）会在 JS heap 中产生数倍于原文件的字符串开销。

排查建议：
- 优先使用 `crossOrigin` 支持的远端 URL，让浏览器侧缓存与解码。
- 若确需在 Node 端使用，避免全量 base64，改用 Canvas/ImageBitmap 流式解压；或直接提供基于 `fs` + `canvas` 的自定义 `imageLoader`，跳过 JS 层的字符串复制。
- 注意 `maxImageCacheSize` 与 `hasCached()` 的配合，避免缓存超大贴图。

**本节来源**
- [image-loader.ts:1-70](file://packages/assets/src/image-loader.ts#L1-L70)
- [image-loader.ts:120-200](file://packages/assets/src/image-loader.ts#L120-L200)

### 跨域与 MIME 类型问题

症状：图片无法绘制到 WebGL texture，报 Cross-Origin 错误或 `SecurityError`。

成因：`defaultBrowserImageLoader` 在探测到 origin 不一致时才设置 `img.crossOrigin = 'anonymous'`；若 `location.href` 不可解析（相对路径 / 自定义 scheme），则进入 catch 分支跳过设置。

排查建议：
- 确保部署服务器为图片响应添加正确的 `Content-Type: image/png` / `image/svg+xml`。
- 若跨域，确认服务器响应头包含 `Access-Control-Allow-Origin: *`（或站点同源）。
- 需要隐藏 Referer 或不携带凭证时保持默认的 `anonymous`；如需携带 Cookie，应传入 `crossOrigin` 相关配置（radar 包侧支持显式传入 `crossOrigin`，默认为 `'anonymous'`）。

**本节来源**
- [image-loader.ts:20-70](file://packages/assets/src/image-loader.ts#L20-L70)
- [assets.ts:60-120](file://packages/radar/src/assets.ts#L60-L120)

### manifest schema 校验失败

症状：`loadAssetProvider()` 抛出 `Invalid assets manifest: ...`，或 `createAssetProvider()` 抛出 `AssetProvider must bind to an explicit buildId snapshot`。

常见原因与对应信息：
- `schemaVersion` 不是 `1` —— 升级了 schema 但未更新运行时校验。
- `profile` 不是 `'competitive'` 或 `'radar'`。
- `buildId` 为空、非字符串，或为 `'latest'` —— 这是显式防回退断言。
- `sourceTier` 不是 `'valve-extracted'`。
- `rightsHolder` 为空。
- `coveredByToolkitCodeLicense` 不为 `false` —— 资产版权边界断言。
- `maps` / `icons` 不是数组。
- 雷达条目：`role` 非 `'main'`、`floor` 非法、`width/height` 非正数、`geometricTransform` 非 `'none'`、`source.sha256` 非法。
- 图标条目：`kind` 非 `'icons'`、`filePath` / `outputSha256` 非法。

另外需注意 schema 与运行时代码的差异：schema 中使用 `outputPath` 命名，而 `validateAssetsManifest` 校验的是 `filePath`——如果上游生成器输出的是 `outputPath`，将在运行时校验阶段失败。

**本节来源**
- [provider.ts:160-260](file://packages/assets/src/provider.ts#L160-L260)
- [assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)

## 结论

`AssetProvider` 与 Manifest 体系通过一组清晰的分层完成了“素材发现 — 版本溯源 — 兼容校验 — 异步加载”的完整闭环：

- **契约层**：`RadarAssetProvider` 是 radar 与 assets 之间的稳定边界，radar 只需最小接口即可工作，assets 提供扩展。
- **快照层**：`createAssetProvider` 强制显式 `buildId`，`validateAssetsManifest` 做七类强校验，彻底消除 `latest` 隐式回退带来的不可重现问题。
- **哈希溯源链**：`calibrationSha256` → `vtexSha256` → `outputSha256` 三级哈希形成从 game-data 到二进制输出的完整可验证链路。
- **语义兼容性**：`checkMapAssetCompatibility` 的五态判定（strict / semantic / custom / mismatch / incomplete）既保留了向后兼容空间，又明确了每种状态的含义。
- **加载层**：`SharedImageLoader` 用 LRU + in-flight 去重 + 超时 + 消费者取消隔离四项组合，兼顾吞吐与可靠性。
- **构建层**：`COMPETITIVE_ASSETS_MANIFEST` 作为构建期常量与 JSON Schema 共同构成生成契约，两者需保持一致（特别是 `filePath` vs `outputPath`）。

实践中最常见的陷阱集中在 URL 拼接、MIME 类型、跨域 CORS、base64 内存开销，以及 schema 与运行时字段命名不一致四个方面，排查时可依据上节逐项定位。

[No sources needed since this section summarizes without analyzing specific files]