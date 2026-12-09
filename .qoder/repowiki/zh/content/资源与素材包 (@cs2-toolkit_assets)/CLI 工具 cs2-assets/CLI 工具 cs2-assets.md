# CLI 工具 cs2-assets

<cite>
**本文引用的文件**   
- [cs2-assets.mjs](file://packages/assets/bin/cs2-assets.mjs)
- [sync.mjs](file://packages/assets/bin/sync.mjs)
- [extract.mjs](file://packages/assets/bin/extract.mjs)
- [toolchain.json](file://packages/assets/bin/toolchain.json)
- [manifest.json](file://packages/assets/files/manifest.json)
- [package.json](file://packages/assets/package.json)
- [README.md](file://packages/assets/README.md)
- [smoke-assets.mjs](file://scripts/smoke-assets.mjs)
- [ci.yml](file://.github/workflows/ci.yml)
- [release-assets.yml](file://.github/workflows/release-assets.yml)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [全局入口与命令解析](#全局入口与命令解析)
4. [sync 子命令](#sync-子命令)
5. [extract 子命令](#extract-子命令)
6. [执行时序](#执行时序)
7. [退出码与错误信息](#退出码与错误信息)
8. [命令行调用示例](#命令行调用示例)
9. [CI 流水线衔接点](#ci-流水线衔接点)
10. [常见问题排查](#常见问题排查)
11. [结论](#结论)

## 简介

`cs2-assets` 是 `@cs2-toolkit/assets` 包暴露的 Node.js 命令，用于处理 Counter-Strike 2 雷达资源。它提供两个职责清晰的子命令：

- `sync`：把已打包或本地提取的资源复制到一个目标目录，并生成可供运行时加载的 `manifest.json`。
- `extract`：从本机安装的 CS2 VPK 中提取雷达俯瞰图 PNG，生成可验证的资源清单和产出文件。

该命令由 `bin/cs2-assets.mjs` 作为 npm 二进制入口注册，依赖 Node.js `>=22.0.0`，不依赖任何浏览器、UI 框架或游戏运行时。

**本节来源**
- [package.json:1-69](file://packages/assets/package.json#L1-L69)
- [README.md:1-102](file://packages/assets/README.md#L1-L102)

## 项目结构

`@cs2-toolkit/assets` 将 CLI 逻辑、资源清单和常量放在同一包中：

```mermaid
graph TB
    A["packages/assets"] --> B["bin/cs2-assets.mjs<br/>命令解析与分发"]
    A --> C["bin/sync.mjs<br/>同步子命令"]
    A --> D["bin/extract.mjs<br/>提取子命令"]
    A --> E["bin/toolchain.json<br/>Source2Viewer-CLI 锁定版本"]
    A --> F["files/manifest.json<br/>预置 radar/competitive 清单"]
    A --> G["constants.json<br/>雷达图标 ID 与默认地图"]
    A --> H["package.json<br/>npm bin 与 files 字段"]
    I["scripts/smoke-assets.mjs<br/>tarball + CLI 冒烟测试"] --> J[".github/workflows/_release-package.yml<br/>发布工作流"]
    K["GitHub Actions CI"] --> L["release-assets.yml"]
    K --> M["ci.yml"]
```

**图示来源**
- [cs2-assets.mjs:1-132](file://packages/assets/bin/cs2-assets.mjs#L1-L132)
- [sync.mjs:1-197](file://packages/assets/bin/sync.mjs#L1-L197)
- [extract.mjs:1-387](file://packages/assets/bin/extract.mjs#L1-L387)
- [toolchain.json:1-7](file://packages/assets/bin/toolchain.json#L1-L7)
- [package.json:1-69](file://packages/assets/package.json#L1-L69)
- [smoke-assets.mjs:1-286](file://scripts/smoke-assets.mjs#L1-L286)
- [ci.yml:1-107](file://.github/workflows/ci.yml#L1-L107)
- [release-assets.yml:1-20](file://.github/workflows/release-assets.yml#L1-L20)

`package.json` 通过 `bin.cs2-assets` 把 `bin/cs2-assets.mjs` 安装为可执行命令，并通过 `files` 字段限制发布产物包含 `dist`、`bin`、`files`、`constants.json`、`README.md`、许可证说明和资源许可声明。

**本节来源**
- [package.json:1-69](file://packages/assets/package.json#L1-L69)
- [README.md:1-102](file://packages/assets/README.md#L1-L102)

## 全局入口与命令解析

全局入口负责三件事：显示用法、解析命令行标志、把参数分发给 `syncAssets` 或 `extractAssets`。

### 可用命令

| 命令 | 作用 | 关键行为 |
|---|---|---|
| `sync` | 复制雷达或 competitive 资源到目标目录 | 校验源清单、校验 SHA-256、可选清理目标目录、写入 `manifest.json` |
| `extract` | 从本地 CS2 VPK 提取雷达 PNG | 检查 `Source2Viewer-CLI` 版本、列出 VPK 条目、提取并解码纹理 |
| `--help`、`-h` | 直接打印用法并退出 | 无需后续参数 |

### 标志解析规则

`parseFlags` 从左到右扫描 `argv`，遇到以下情形立即报错：

- 未知位置参数会触发 `Unexpected argument`。
- 以 `--` 开头但没有下一个值，或下一个值也是 `--xxx`，会触发 `Missing value for flag <arg>`。
- `--clean`、`--allow-unpinned-cli` 被当作布尔标志。
- `--help`、`-h` 设置 `flags.help`。
- 其他 `--name value` 会把键去掉前两个字符后保存为字符串。

### 返回值差异

`sync` 返回一个进度摘要对象，终端输出包括 profile、build id、radar PNG 数、icon SVG 数和字节数。  
`extract` 返回提取摘要和每个地图层的验证状态；如果存在未验证或校准哈希不匹配的层，会额外列出 `mapId/floor`。

```mermaid
flowchart TD
    Start(["Node 启动 cs2-assets.mjs"]) --> ReadArgv["读取 process.argv[2..]"]
    ReadArgv --> HasCommand{"存在命令且不是 --help/-h?"}
    HasCommand -->|否| PrintUsage["打印 usage()"]
    PrintUsage --> Exit([结束])
    HasCommand -->|是| ParseFlags["parseFlags(rest)"]
    ParseFlags --> HelpFlag{"flags.help"}
    HelpFlag -->|是| PrintUsage
    HelpFlag -->|否| SyncCheck{"command === 'sync'?"}
    SyncCheck -->|是| RunSync["调用 syncAssets"]
    RunSync --> SyncPrint["输出同步摘要"]
    SyncPrint --> Exit
    SyncCheck -->|否| ExtractCheck{"command === 'extract'?"}
    ExtractCheck -->|是| RunExtract["调用 extractAssets"]
    RunExtract --> ExtractPrint["输出提取与校验结果"]
    ExtractPrint --> Exit
    ExtractCheck -->|否| UnknownError["抛出 Unknown command 并附带 usage()"]
    UnknownError --> Catch["捕获并 exit(1)"]
```

**图示来源**
- [cs2-assets.mjs:15-132](file://packages/assets/bin/cs2-assets.mjs#L15-L132)

**本节来源**
- [cs2-assets.mjs:1-132](file://packages/assets/bin/cs2-assets.mjs#L1-L132)

## sync 子命令

`sync` 的核心目标是：用受信任的 `files/manifest.json` 作为可信清单，安全地把选中资源复制到构建输出目录。

### 参数

| 参数 | 是否必需 | 默认值 | 含义 |
|---|---:|---|---|
| `--profile` | 是 | 无 | 资源子集：`radar` 仅保留 7 个核心雷达图标；`competitive` 保留全部 icons |
| `--target` | 是 | 无 | 绝对或相对输出目录 |
| `--source` | 否 | `packages/assets/files` | 含 `manifest.json` 的源目录 |
| `--manifest-out` | 否 | `<target>/manifest.json` | 自定义清单输出路径 |
| `--clean` | 否 | `false` | 在复制前删除 `maps/` 与 `icons/` |

### 路径拼接规则

内部先对 `source` 和 `target` 做 `path.resolve`，再用 `realpathWithNearestAncestor` 探测实际根目录。这可以容忍目标目录尚未创建的情况，但会在后续步骤里拒绝越权路径。

清单中的每个条目使用形如 `maps/<map>/<file>` 或 `icons/<id>.svg` 的相对路径。`resolveInside` 要求：

- 不能为空字符串。
- 不能是绝对路径。
- 不能包含反斜杠。
- 不能出现 `..`。
- 必须位于预期子目录前缀下。
- 解析结果必须在源目录或目标目录范围内。

如果符号链接指向源目录外部，`sync` 会拒绝。这使清单成为唯一合法索引，无法通过相对路径绕出 `--target`。

### manifest-out 的产出位置与覆盖语义

当未指定 `--manifest-out` 时，输出路径固定为：

```
<resolved-target>/manifest.json
```

调用方应把它部署为静态资源，再由运行时的 `loadAssetProvider({ baseUrl: '/assets/cs2' })` 加载。

当显式提供 `--manifest-out` 时，工具会：

1. 将该路径按当前工作目录解析为绝对路径。
2. 强制要求解析后的目录位于 `--target` 之内。
3. 递归创建输出父目录。
4. 以缩进两空格加末尾换行写入 JSON。
5. 使用清单中已选 map 和 icon 数组重写输出内容，并把顶层 `profile` 设为命令行 profile。
6. 保留清单原有条目，例如 `schemaVersion`、`buildId`、`sourceTier`、`rightsHolder` 等元数据。

### 校验顺序

校验在写入之前完成：

1. profile 必须是 `radar` 或 `competitive`。
2. target 必须是非空字符串。
3. source 与 target 不得相同，也不能相互嵌套。
4. `<source>/manifest.json` 必须存在。
5. 清单必须包含 `maps` 和 `icons` 数组。
6. 不允许把 `radar` 清单升级为 `competitive` profile。
7. 所有源资源路径必须存在于磁盘。
8. 所有源文件的 SHA-256 必须等于清单中的 `outputSha256`。
9. 所有符号链接必须留在各自目录内。
10. 生成的清单不得逃逸 `--target`。

只有全部通过后才会执行 `--clean` 和文件复制。

```mermaid
sequenceDiagram
    participant User as "用户或脚本"
    participant Entry as "cs2-assets.mjs"
    participant Sync as "sync.mjs"
    participant FS as "文件系统"

    User->>Entry: cs2-assets sync --profile ... --target ...
    Entry->>Sync: syncAssets(parsed)
    Sync->>FS: 读取源 manifest.json
    Sync->>Sync: 校验 profile、目录关系、manifest 结构
    Sync->>FS: 遍历 maps/icons 并校验输出 SHA-256
    alt 配置 --clean
        Sync->>FS: 删除 maps/ 和 icons/
    end
    Sync->>FS: 创建 maps/ 和 icons/
    Sync->>FS: 逐个复制资源
    Sync->>FS: 写入 manifest.json
    Sync-->>Entry: { profile, buildId, mapsCount, iconsCount, totalBytes }
    Entry-->>User: 输出统计摘要
```

**图示来源**
- [cs2-assets.mjs:58-81](file://packages/assets/bin/cs2-assets.mjs#L58-L81)
- [sync.mjs:65-197](file://packages/assets/bin/sync.mjs#L65-L197)

**本节来源**
- [sync.mjs:1-197](file://packages/assets/bin/sync.mjs#L1-L197)
- [cs2-assets.mjs:58-81](file://packages/assets/bin/cs2-assets.mjs#L58-L81)

## extract 子命令

`extract` 的目标是从本地 CS2 安装中的 VPK 只提取雷达俯瞰图 PNG，同时生成可与 `@cs2-toolkit/game-data` 历史快照对照的清单。

### 参数

| 参数 | 是否必需 | 默认值 | 含义 |
|---|---:|---|---|
| `--cs2-root` | 需满足至少一项 | 无 | CS2 安装目录；VPK 位于 `<root>/game/csgo/pak01_dir.vpk` |
| `--vpk` | 需满足至少一项 | 无 | 直接指定 `pak01_dir.vpk` |
| `--steam-build-id` | VPK 模式时需传，或未找到 appmanifest 时需传 | 无 | Steam 数字 build id |
| `--output` | 是 | 无 | 写入 `assets-manifest.json` 与 `manifest.json` 的输出目录 |
| `--cli` | 否 | `SOURCE2VIEWER_CLI` 环境变量，否则 `Source2Viewer-CLI` | Source2Viewer-CLI 可执行文件 |
| `--maps` | 否 | 默认 competitive 地图 ID 列表 | 逗号分隔地图 ID |
| `--allow-unpinned-cli` | 否 | `false` | 跳过 pinned 版本次校验 |

### VPK 定位规则

| 输入组合 | VPK 来源 | steam-build-id 要求 |
|---|---|---|
| 只提供 `--vpk` | 直接使用给定绝对路径 | 必须提供纯数字 build id |
| 只提供 `--cs2-root` | `<cs2-root>/game/csgo/pak01_dir.vpk` | 优先解析 `appmanifest_730.acf` 中的 `buildid`，否则失败 |
| 同时提供两者 | 使用 `--vpk`，忽略 `--cs2-root` 中的 VPK | 必须提供纯数字 build id |

因此 `--vpk` 不要求安装完整 CS2，只要对应版本的 `pak01_dir.vpk` 可用即可；而仅使用 `--cs2-root` 时必须能找到对应的 appmanifest。

### Source2Viewer-CLI 版本锁定

`extract` 读取 `bin/toolchain.json` 中的 `valveResourceFormat.version`，并以 `Source2Viewer-CLI --version` 的实际输出进行比较。比较方式是检测实际输出是否包含锁定版本号。如果不匹配，且没有传入 `--allow-unpinned-cli`，命令立即失败。

| 场景 | 默认行为 | 如何绕过 |
|---|---|---|
| CLI 版本完全匹配 | 正常提取 | 不需要操作 |
| CLI 版本缺失或被替换 | 抛出版本不匹配错误 | 添加 `--allow-unpinned-cli` |
| CI 环境安装新 CLI 但未更新 toolchain | 构建失败 | 更新 `toolchain.json` 或显式传递允许选项 |

### 地图层与输出文件

对每个地图：

1. 调用 `-i vpk -o out.txt -f resource/overviews/<map>.txt` 取出概览文本。
2. 解析 `pos_x`、`pos_y`、`scale`、`material` 及垂直楼层信息。
3. 计算规范化的 `calibrationSha256`。
4. 若有 game-data 快照，判断是否为 `verified`、`unverified-unknown-build` 或 `calibration-mismatch`。
5. 确定楼层：有垂直分区时为 `default` 和 `lower`，否则只有 `default`。
6. 用纹理路径提取 `.vtex_c`，再解码为 PNG。
7. 校验 PNG 签名和 `1024×1024` 尺寸。
8. 使用 PNG 哈希前 12 位构造输出路径：

```
<output>/maps/<mapId>/<floor>.<12 位十六进制>.png
```

每个层级同时追加到归档资产集合和运行时地图集合，并记录 `verificationStatus`。

### 输出目录产物

| 文件 | 用途 |
|---|---|
| `<output>/assets-manifest.json` | 归档清单，含 `buildId`、`sourceTier`、`rightsHolder`、`coveredByToolkitCodeLicense`、`scope` 和 `assets` |
| `<output>/manifest.json` | 运行时清单，含 `schemaVersion: 1`、`profile: radar`、`maps`、`icons: []` |
| `<output>/ASSETS-NOTICE.md` | 若包中存在则复制 |
| `<output>/maps/<mapId>/<floor>.<hash>.png` | 单个雷达层级 PNG |

### 校验摘要语义

```mermaid
flowchart TD
    Start(["处理单个地图"]) --> ReadOverview["提取 resource/overviews/<map>.txt"]
    ReadOverview --> Parse["解析地图坐标、缩放、材质、垂直楼层"]
    Parse --> Calibrate["计算 calibrationSha256"]
    Calibrate --> HaveSnapshot{"是否存在历史快照?"}
    HaveSnapshot -->|否| Unknown["标记 unverified-unknown-build"]
    HaveSnapshot -->|是| Match{"哈希等于快照?"}
    Match -->|是| Verified["标记 verified"]
    Match -->|否| Mismatch["标记 calibration-mismatch"]
    Verified --> Floors["选择 default 或 default + lower"]
    Unknown --> Floors
    Mismatch --> Floors
    Floors --> ExtractTexture["提取 .vtex_c 并解码 PNG"]
    ExtractTexture --> ValidatePng{"PNG 签名和 1024×1024?"}
    ValidatePng -->|否| Fail(["抛出 PNG 校验错误"])
    ValidatePng -->|是| WriteOutput["写出 maps/<map>/<floor>.<hash>.png"]
    WriteOutput --> Summary["加入 verificationSummary"]
    Summary --> NextMap{"还有地图吗?"}
    NextMap -->|是| Start
    NextMap -->|否| End(["输出 assets-manifest.json 与 manifest.json"])
```

**图示来源**
- [extract.mjs:208-387](file://packages/assets/bin/extract.mjs#L208-L387)

**本节来源**
- [extract.mjs:1-387](file://packages/assets/bin/extract.mjs#L1-L387)
- [toolchain.json:1-7](file://packages/assets/bin/toolchain.json#L1-L7)

## 执行时序

两个子命令都遵循“读取清单 → 定位资源 → 复制/提取 → 写清单 → 输出统计”的总体流程。区别在于：`sync` 基于已有受信清单进行复制；`extract` 需要借助外部 CLI 打开 VPK，并从游戏资源重建清单。

### sync 时序

```mermaid
sequenceDiagram
    participant U as "用户"
    participant E as "cs2-assets.mjs"
    participant S as "syncAssets"
    participant M as "source manifest.json"
    participant O as "target 目录"

    U->>E: npx cs2-assets sync --profile radar --target ...
    E->>S: 解析 profile、target、source、clean、manifestOut
    S->>M: 读取 manifests/maps/icons
    S->>S: 校验目录、SHA-256、符号链接、清单结构
    alt --clean
        S->>O: 删除 maps/、icons/
    end
    S->>O: 复制地图 PNG 与图标 SVG
    S->>O: 写出 manifest.json
    S-->>E: { profile, buildId, mapsCount, iconsCount, totalBytes }
    E-->>U: 统计摘要与目标路径
```

**图示来源**
- [cs2-assets.mjs:58-81](file://packages/assets/bin/cs2-assets.mjs#L58-L81)
- [sync.mjs:65-197](file://packages/assets/bin/sync.mjs#L65-L197)

### extract 时序

```mermaid
sequenceDiagram
    participant U as "用户或 CI"
    participant E as "cs2-assets.mjs"
    participant X as "extractAssets"
    participant C as "Source2Viewer-CLI"
    participant V as "本地 VPK"
    participant O as "output 目录"

    U->>E: npx cs2-assets extract --output ...
    E->>X: 解析 VPK、build id、地图列表和 CLI 路径
    X->>C: Source2Viewer-CLI --version
    C-->>X: CLI 版本字符串
    X->>V: VPK 文件列表
    V-->>X: panorama/images/... 纹理清单
    loop 每张地图
        X->>C: 提取 overview.txt 与 .vtex_c
        C-->>X: 原始纹理数据
        X->>X: 解码 PNG、校验签名和尺寸
        X->>O: 写入 maps/map/layer.png
        X->>X: 累积 verificationSummary
    end
    X->>O: 写入 assets-manifest.json
    X->>O: 写入 manifest.json
    X-->>E: { buildId, output, count, verificationSummary }
    E-->>U: 提取数量与校准校验统计
```

**图示来源**
- [cs2-assets.mjs:83-120](file://packages/assets/bin/cs2-assets.mjs#L83-L120)
- [extract.mjs:208-387](file://packages/assets/bin/extract.mjs#L208-L387)

**本节来源**
- [cs2-assets.mjs:58-120](file://packages/assets/bin/cs2-assets.mjs#L58-L120)
- [sync.mjs:65-197](file://packages/assets/bin/sync.mjs#L65-L197)
- [extract.mjs:208-387](file://packages/assets/bin/extract.mjs#L208-L387)

## 退出码与错误信息

全局入口统一进入异步主函数，并把异常交给 `.catch` 分支：

- 把非 `Error` 值转为字符串。
- 通过 `console.error` 打印错误消息。
- 调用 `process.exit(1)`。

因此，**所有抛出异常的异常情况都会让进程以退出码 1 结束**。成功执行时不会显式设置退出码，由 Node.js 默认返回 `0`。

| 错误信息模式 | 产生位置 | 原因与处置 |
|---|---|---|
| `Missing value for flag <arg>` | 全局标志解析器 | 使用了形如 `--target` 但没有值的写法 |
| `Unexpected argument: <arg>` | 全局标志解析器 | 传入了不被识别的位置参数 |
| `Unknown command "<cmd>"` | 全局命令分发器 | 命令不存在；返回值附带 `usage()` |
| `Invalid sync profile "<x>". Expected "radar" or "competitive".` | sync 入口 | `--profile` 取值无效 |
| `Sync requires a non-empty --target directory.` | sync 入口 | `--target` 缺失或为空 |
| `Sync --source and --target cannot be the same directory or nested inside each other.` | sync 校验 | 源目录和目标目录重合或互相嵌套 |
| `Source runtime manifest not found: <path>` | sync 校验 | `<source>/manifest.json` 不存在 |
| `Invalid source manifest.json: expected maps and icons arrays.` | sync 校验 | 清单缺少数组字段 |
| `Cannot upgrade a "radar" source manifest to "--profile competitive"...` | sync 校验 | 不允许升级 profile |
| `Invalid source path: <relPath>` / `must reside under "maps/"` | sync 路径校验 | 清单中出现非法或超出预期子目录的路径 |
| `Path traversal detected in source: <relPath>` | sync 路径校验 | 路径试图逃出源目录 |
| `Resolved source file escapes source directory: <relPath>` | sync 符号链接校验 | 源文件符号链接指向外部 |
| `Resolved target file escapes target directory: <relPath>` | sync 符号链接校验 | 目标文件符号链接指向目标外 |
| `Missing source asset file: <path>` | sync 资源校验 | 清单指向的文件不存在 |
| `Source asset SHA-256 mismatch for <path>: expected ..., got ...` | sync 完整性校验 | 文件内容已被修改 |
| `Source2Viewer-CLI version mismatch: expected "<pinned>", got "<detected>". Pass --allow-unpinned-cli to override.` | extract 版本检查 | CLI 版本未锁定；可在安全评估后使用 `--allow-unpinned-cli` |
| `Must provide --cs2-root or --vpk` | extract VPK 解析 | 未提供任何游戏来源 |
| `--vpk requires numeric --steam-build-id` | extract VPK 解析 | 传了 `--vpk` 但未传合法的数字 build id |
| `pak01_dir.vpk not found at <path>` | extract VPK 解析 | 标准 CS2 VPK 路径不存在 |
| `Could not read numeric "buildid" from appmanifest_730.acf; pass --steam-build-id <id> explicitly.` | extract VPK 解析 | appmanifest 缺失 build id |
| `Must provide --output <dir>` | extract 入口 | 缺少 `--output` |
| `Truncated overview for <mapKey>` / `Overview map identity mismatch` | extract 概览解析 | VPK 中的地图概览损坏或格式变更 |
| `Invalid overview material reference for <mapKey>` | extract 概览解析 | `material` 不符合预期正则 |
| `Non-contiguous floors for <mapKey>` | extract 概览解析 | 垂直楼层的 altitude 不连续 |
| `Overview texture reference unavailable: <resource>` | extract 纹理解析 | VPK 列表中缺少所需 `.vtex_c` |
| `Expected PNG signature for <mapKey>/<floor>` | extract PNG 校验 | 解码产物不是有效 PNG |
| `Expected 1024x1024 radar PNG for <mapKey>/<floor>, got WxH` | extract PNG 校验 | 渲染尺寸偏离 1024×1024 |

注意：即使某个地图层验证为 `unverified-unknown-build` 或 `calibration-mismatch`，`extract` 仍会继续处理其余地图并在最后输出摘要，除非遇到文件级致命错误。

**本节来源**
- [cs2-assets.mjs:21-39](file://packages/assets/bin/cs2-assets.mjs#L21-L39)
- [cs2-assets.mjs:96-132](file://packages/assets/bin/cs2-assets.mjs#L96-L132)
- [sync.mjs:28-64](file://packages/assets/bin/sync.mjs#L28-L64)
- [sync.mjs:65-197](file://packages/assets/bin/sync.mjs#L65-L197)
- [extract.mjs:208-387](file://packages/assets/bin/extract.mjs#L208-L387)

## 命令行调用示例

以下示例均来自仓库文档和消费端冒烟测试。路径中的 `~` 属于 Shell 展开语义，实际执行时需要 Shell 支持。

### 典型开发工作流：同步 radar profile

把 `files/manifest.json` 中定义的 `radar` 子集写入项目的静态资源目录，并删除旧的地图与图标目录：

```bash
npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
```

此调用会：

1. 使用 `packages/assets/files` 作为源。
2. 仅保留 core radar 图标。
3. 在同步前删除 `public/assets/cs2/maps` 与 `public/assets/cs2/icons`。
4. 输出 `public/assets/cs2/manifest.json`。

### 同步 competitive profile

适用于需要全部武器与道具 SVG 的场景：

```bash
npx cs2-assets sync --profile competitive --target public/assets/cs2 --clean
```

### 从本地 extract 输出再次生成精简 manifest

`sync` 可通过 `--source` 指向 `extract` 的 `output`：

```bash
npx cs2-assets sync --source ./extracted --profile radar --target public/assets/cs2 --clean
```

此时源清单来自 `./extracted/manifest.json`。

### 从 VPK 提取雷达资源

```bash
npx cs2-assets extract \
  --cs2-root ~/.local/share/Steam/steamapps/common/Counter-Strike\ Global\ Offensive \
  --output ./assets/cs2/build-26879581
```

如果 Steam 目录中没有可用的 `appmanifest_730.acf`，需要显式提供 build id：

```bash
npx cs2-assets extract \
  --vpk ./pak01_dir.vpk \
  --steam-build-id 26879581 \
  --output ./assets/cs2/build-26879581
```

### 限定地图

```bash
npx cs2-assets extract \
  --cs2-root ~/.local/share/Steam/steamapps/common/Counter-Strike\ Global\ Offensive \
  --maps de_dust2,de_mirage \
  --output ./assets/cs2/build-de_dust2-mirage
```

### 跳过 Pinned CLI 版本检查

仅在明确评估风险后使用：

```bash
npx cs2-assets extract \
  --cs2-root ~/.local/share/Steam/steamapps/common/Counter-Strike\ Global\ Offensive \
  --output ./assets/cs2/build-latest \
  --allow-unpinned-cli
```

### CI 消费者路径

CI 通过 `node scripts/smoke-assets.mjs` 间接调用安装完成的 CLI：

```bash
node scripts/smoke-assets.mjs
```

该脚本会构建 `@cs2-toolkit/assets`、打 tarball、解压到临时消费工程，并执行：

```bash
<consumer>/node_modules/.bin/cs2-assets sync --profile radar --target <consumer>/public-radar
```

随后断言 `public-radar/manifest.json` 存在，并把 CLI 输出纳入测试 JSON 摘要。

**本节来源**
- [README.md:30-102](file://packages/assets/README.md#L30-L102)
- [smoke-assets.mjs:243-266](file://scripts/smoke-assets.mjs#L243-L266)

## CI 流水线衔接点

### GitHub Actions 中的 package 发布

`.github/workflows/release-assets.yml` 监听 `assets-v*` 标签，复用共享发布工作流 `_release-package.yml`，并将包名、包目录和 tag 前缀传给该工作流。

```mermaid
graph LR
    Tag["git push assets-v*"] --> ReleaseWorkflow["release-assets.yml"]
    ReleaseWorkflow --> PackageJob["_release-package.yml"]
    PackageJob --> Build["pnpm build"]
    PackageJob --> Pack["pnpm pack"]
    Pack --> Publish["发布 @cs2-toolkit/assets"]
```

**图示来源**
- [release-assets.yml:1-20](file://.github/workflows/release-assets.yml#L1-L20)

### 主 CI 流程

主 CI 在 `main` 分支推送和 pull request 时运行 gatekeeper job，安装依赖、运行 `pnpm check`、列举 workspace，然后上传五个包的 tarball 产物。Node 22 consumer smoke job 下载这些 tarball，并执行 `scripts/smoke-node22-consumer.mjs`。虽然 `ci.yml` 本身不直接调用 `smoke-assets.mjs`，但 release 工作流会驱动资产包构建与发布；`smoke-assets.mjs` 则承担了 tarball 内容、ESM 导入、TS 类型检查和 `cs2-assets sync` 输出的综合冒烟任务。

| 流水线阶段 | 职责 | 与 CLI 的关系 |
|---|---|---|
| `pnpm check` | 仓库级一致性检查 | 可能触发相关脚本，但不直接运行 `cs2-assets` |
| `pnpm -r list --depth -1` | 验证 workspace | 确保 `@cs2-toolkit/assets` 声明正确 |
| upload artifacts | 上传各包 tarball | 为下游 consumer smoke 提供可安装产物 |
| smoke assets | 构建、pack、tarball 审计、ESM、TSC、browser bundle、CLI sync | 直接安装并调用 `npx cs2-assets sync --profile radar` |
| release-assets | 根据 tag 发布包 | 最终产出带 `bin/cs2-assets.mjs` 的发布包 |

**本节来源**
- [ci.yml:1-107](file://.github/workflows/ci.yml#L1-L107)
- [release-assets.yml:1-20](file://.github/workflows/release-assets.yml#L1-L20)
- [smoke-assets.mjs:1-286](file://scripts/smoke-assets.mjs#L1-L286)

## 常见问题排查

### 本地 build 和游戏版本不一致

若 `extract` 报出校准哈希不匹配，说明当前 `asset`s 所依赖的历史 game-data 快照与实际 VPK 内容已经偏离：

```
Calibration verification: verified=N, unverified-unknown-build=M, calibration-mismatch=K
Unverified or mismatched layers: de_dust2/default (calibration-mismatch)
```

建议按下列顺序排查：

1. 确认 CS2 或 `pak01_dir.vpk` 与期望的 `--steam-build-id` 一致。
2. 重新运行 `extract`，让代码基于新版游戏资源重新计算 `calibrationSha256`。
3. 若 `game-data` snapshot 仍未覆盖该 build，状态会保持 `unverified-unknown-build`。
4. 在 CI 中不要使用 `--allow-unpinned-cli`；应在工具链稳定后再更新 `toolchain.json`。

### CLI 版本不匹配

当 `Source2Viewer-CLI --version` 的输出不包含 `toolchain.json` 中锁定的完整标识时，会拒绝继续。修复方式包括：

- 使用锁定版本安装 `Source2Viewer-CLI`。
- 将新版本安装到 `SOURCE2VIEWER_CLI` 指向的位置。
- 更新 `bin/toolchain.json`。
- 在非正式环境中使用 `--allow-unpinned-cli`。

### 权限不足

常见失败点包括：

- `<cs2-root>/game/csgo/pak01_dir.vpk` 不可读。
- `--output` 所在目录不可写。
- `--clean` 尝试删除 `<target>/maps` 和 `<target>/icons` 时被操作系统或只读挂载阻止。
- `--manifest-out` 指定到 `<target>` 之外的目录会被提前拒绝。

推荐做法是把 `--output` 指定到当前用户可写的缓存目录，例如 `~/.local/cache/cs2-assets`，再通过构建脚本移动到只读构建树。

### tarball 内容与发布范围

冒烟脚本会检查发布的资产包 tarball：

- 只允许 `package.json`、`constants.json`、`README.md`、许可证文件和资源许可声明。
- 允许 `dist/`、`bin/`、`files/` 开头的内容。
- 要求 `bin/cs2-assets.mjs`、`files/manifest.json`、`ASSETS-NOTICE.md`、许可证文件都在 tarball 中。
- 要求 `dependencies['@cs2-toolkit/game-data']` 不使用 `workspace:` 协议。
- 要求打包后的依赖范围与源码一致。

这些约束意味着：新增任意包内文件、改变 `files` 字段或缺失 CLI 入口，都会在 CI tarball 审计阶段失败。

**本节来源**
- [extract.mjs:208-387](file://packages/assets/bin/extract.mjs#L208-L387)
- [toolchain.json:1-7](file://packages/assets/bin/toolchain.json#L1-L7)
- [smoke-assets.mjs:41-123](file://scripts/smoke-assets.mjs#L41-L123)
- [package.json:38-55](file://packages/assets/package.json#L38-L55)

## 结论

`cs2-assets` 的设计把“受信清单 + 输出路径校验 + SHA-256 校验”作为 `sync` 的核心安全边界，把“Pinned 工具 + VPK 白名单 + 资源解码签名 + 尺寸校验 + calibration 比对”作为 `extract` 的核心可靠性边界。

- `sync` 适合把预制品稳定导出到 Web 静态目录，供 `loadAssetProvider` 消费。
- `extract` 适合从指定 build 的游戏资源重生成雷达层，并用 `assets-manifest.json` 和 `manifest.json` 共同表达归档信息与运行时契约。
- 两个命令均通过全局入口统一错误处理和退出码，方便脚本和 CI 判断成功与失败。
- 发布产物经过 tarball 内容审计和消费者冒烟测试，保证 CLI、清单、依赖范围和 TypeScript 类型在真实安装环境下仍可满足要求。

在实际生产中，应始终通过 `npx cs2-assets` 或安装后的 `.bin/cs2-assets` 调用，避免直接执行 `bin/cs2-assets.mjs`；在自动化环境中固定 Node.js 22 及以上、CS2 build id、Source2Viewer-CLI 版本和 `--output` 缓存目录，可以避免多数环境漂移问题。

**本节来源**
- [cs2-assets.mjs:1-132](file://packages/assets/bin/cs2-assets.mjs#L1-L132)
- [sync.mjs:1-197](file://packages/assets/bin/sync.mjs#L1-L197)
- [extract.mjs:1-387](file://packages/assets/bin/extract.mjs#L1-L387)
- [README.md:1-102](file://packages/assets/README.md#L1-L102)