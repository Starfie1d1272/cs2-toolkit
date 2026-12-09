# `cs2-assets sync` 子命令详解

<cite>
**本文档引用的文件**   
- [cs2-assets.mjs](file://packages/assets/bin/cs2-assets.mjs)
- [sync.mjs](file://packages/assets/bin/sync.mjs)
- [manifest.json](file://packages/assets/files/manifest.json)
- [assets-manifest.schema.json](file://schemas/assets-manifest.schema.json)
- [smoke-assets.mjs](file://scripts/smoke-assets.mjs)
- [extract.mjs](file://packages/assets/bin/extract.mjs)
- [manifest.ts](file://packages/assets/src/manifest.ts)
- [package.json](file://packages/assets/package.json)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖分析](#依赖分析)
7. [性能考虑](#性能考虑)
8. [故障排查指南](#故障排查指南)
9. [结论](#结论)

## 简介

`cs2-assets sync` 是 `@cs2-toolkit/assets` 包提供的命令行工具 `cs2-assets` 的核心子命令。它的作用是把打包的 CS2 radar 地图 PNG 与物品图标 SVG 复制到目标目录，并生成一份可被运行时资产提供者消费的 `manifest.json`。

该命令使用以下关键概念：

| 术语 | 含义 |
|---|---|
| profile | 资源子集，取值为 `radar` 或 `competitive`。`radar` 只保留核心雷达图标的图标条目；`competitive` 保留清单中全部图标条目。 |
| manifest | 描述 source 目录下素材来源、输出路径和校验值的数据文件。同步时读取源 `manifest.json`，并生成新的 `manifest.json` 到 target。 |
| asset | 单个素材条目，包括 radar 地图与 icons 图标两类。 |

入口分发器位于 `packages/assets/bin/cs2-assets.mjs`，实际逻辑位于同目录的 `sync.mjs`。CLI 通过 Node.js bin 字段把 `cs2-assets` 二进制名指向入口脚本。

**章节来源**
- [cs2-assets.mjs:1-10](file://packages/assets/bin/cs2-assets.mjs#L1-L10)
- [package.json:32-39](file://packages/assets/package.json#L32-L39)
- [manifest.ts:1-22](file://packages/assets/src/manifest.ts#L1-L22)

## 项目结构

```mermaid
graph TB
    CLI["cs2-assets<br/>命令入口"]
    SYNC["syncAssets<br/>同步逻辑"]
    FILES["files/manifest.json<br/>预置资产清单"]
    TARGET["target<br/>目标目录"]
    MANIFEST_OUT["manifest-out<br/>可选清单输出"]
    SCHEMA["assets-manifest.schema.json<br/>产物契约"]
    SMOKE["smoke-assets.mjs<br/>CI 冒烟测试"]

    CLI --> SYNC
    SYNC --> FILES
    SYNC --> TARGET
    TARGET --> MANIFEST_OUT
    MANIFEST_OUT --> SCHEMA
    SMOKE --> CLI
```

**图示来源**
- [cs2-assets.mjs:23-44](file://packages/assets/bin/cs2-assets.mjs#L23-L44)
- [sync.mjs:70-197](file://packages/assets/bin/sync.mjs#L70-L197)
- [smoke-assets.mjs:241-265](file://scripts/smoke-assets.mjs#L241-L265)

### 入口分发表

| 参数 | 类型 | 默认值 | 说明 |
|---|---|---:|---|
| `--profile` | 字符串 | 必填 | 可选 `radar` 或 `competitive`。未提供或在解析阶段缺失值会失败。 |
| `--target` | 字符串 | 必填 | 目标目录。必须为非空字符串。 |
| `--source` | 字符串 | 包内 `files/` | 含 `manifest.json` 的源目录。 |
| `--clean` | 布尔开关 | 不启用 | 清除目标目录中的 `maps/` 与 `icons/` 后再复制。 |
| `--manifest-out` | 字符串 | 目标目录下的 `manifest.json` | 自定义清单输出路径。 |

当 `cs2-assets --help` 或未传入命令时，入口脚本打印完整的帮助文本。帮助内容包含 `sync`、`extract` 两个命令、`sync options`、`extract options`，以及固定版本的 resource format extractor 信息。

**章节来源**
- [cs2-assets.mjs:23-44](file://packages/assets/bin/cs2-assets.mjs#L23-L44)
- [cs2-assets.mjs:46-73](file://packages/assets/bin/cs2-assets.mjs#L46-L73)
- [cs2-assets.mjs:75-88](file://packages/assets/bin/cs2-assets.mjs#L75-L88)

## 核心组件

`syncAssets` 暴露为模块导出函数，接收以下参数对象字段：

| 字段 | 是否必需 | 默认行为 |
|---|---:|---|
| `profile` | 是 | 限制为 `radar` 或 `competitive`。 |
| `target` | 是 | 必须是有效非空字符串路径。 |
| `source` | 否 | 默认回退到包根下 `files` 目录对应的解析路径。 |
| `clean` | 否 | 默认为假值，不清除目标地图与图标目录。 |
| `manifestOut` | 否 | 未给出时使用目标目录中的 `manifest.json`。 |
| `filesRoot` | 否 | 覆盖 `source` 使用的绝对基础路径。 |

返回值包含 `profile`、`buildId`、`source`、`target`、`manifestPath`、`mapsCount`、`iconsCount` 与 `totalBytes`。这些数值由调用方用于打印统计摘要。

**章节来源**
- [sync.mjs:61-79](file://packages/assets/bin/sync.mjs#L61-L79)
- [cs2-assets.mjs:83-99](file://packages/assets/bin/cs2-assets.mjs#L83-L99)

## 架构总览

```mermaid
sequenceDiagram
    participant User as "终端用户"
    participant CLI as "cs2-assets.mjs"
    participant Sync as "sync.mjs"
    participant FS as "文件系统"
    participant Schema as "assets-manifest.schema.json"

    User->>CLI: cs2-assets sync [--profile] [--target] [--source] [--clean] [--manifest-out]
    CLI->>CLI: 解析参数并构造参数对象
    CLI->>Sync: 调用 syncAssets
    Sync->>FS: 读取 source/manifest.json
    Sync->>Sync: 校验 profile 与清单结构
    Sync->>Sync: 按 profile 选择图标集合
    Sync->>FS: 验证每个素材存在、路径安全、SHA-256
    alt clean 为真
        Sync->>FS: 删除 target/maps 与 target/icons
    end
    Sync->>FS: 创建目标目录
    Sync->>FS: 复制 maps 与 icons
    Sync->>FS: 复制 ASSETS-NOTICE.md
    Sync->>FS: 写入 manifest.json
    Sync-->>CLI: 返回统计结果
    CLI-->>User: 打印 profile、构建号、radar PNG、icon SVG、KB 数与 target 路径
```

**图示来源**
- [cs2-assets.mjs:75-88](file://packages/assets/bin/cs2-assets.mjs#L75-L88)
- [sync.mjs:70-197](file://packages/assets/bin/sync.mjs#L70-L197)

## 详细组件分析

### 参数解析与错误传播

入口使用简单的手写标志解析器。所有以 `--` 开头的参数都会尝试从后续元素取值；若后续参数不存在或被解析为新选项，则抛出缺少值的错误。未识别的位置参数也会抛出意外参数错误。最终只有已知命令才会进入对应分支；未知命令抛出不包含用法提示的错误信息前缀加上完整用法文本。

异常统一由主函数捕获，仅打印错误消息并把进程退出码设置为 1。因此 CLI 失败模式的统一退出码为 `1`。

| 触发场景 | 错误表现 | 退出码 |
|---|---|---:|
| 缺少 flag 值 | 抛出缺少值的错误 | 1 |
| 出现未知位置参数 | 抛出意外参数错误 | 1 |
| 未知命令 | 抛出包含完整用法的错误 | 1 |
| `sync` 参数非法 | `syncAssets` 直接抛出错误 | 1 |
| 源清单或素材校验失败 | `syncAssets` 抛出错误 | 1 |

**章节来源**
- [cs2-assets.mjs:46-73](file://packages/assets/bin/cs2-assets.mjs#L46-L73)
- [cs2-assets.mjs:114-132](file://packages/assets/bin/cs2-assets.mjs#L114-L132)

### 执行时序与目录契约

```mermaid
flowchart TD
    Start(["syncAssets 入口"]) --> ValidateProfile["校验 profile 是否等于 radar 或 competitive"]
    ValidateProfile --> ValidateTarget["校验 target 是否为非空字符串"]
    ValidateTarget --> ResolvePaths["解析 source 与 target 绝对路径"]
    ResolvePaths --> CheckOverlap{"source 与 target 相等或互相嵌套?"}
    CheckOverlap -->|是| ThrowOverlap["抛出路径嵌套冲突错误"]
    CheckOverlap -->|否| ReadManifest["读取 source/manifest.json"]
    ReadManifest --> ValidateArray{"包含 maps 和 icons 数组?"}
    ValidateArray -->|否| ThrowInvalid["抛出无效清单错误"]
    ValidateArray --> FilterIcons["按 profile 筛选图标"]
    FilterIcons --> PlanCopy["校验每个 entry 的 filePath"]
    PlanCopy --> ExistCheck{"素材存在?"}
    ExistCheck -->|否| ThrowMissing["抛出素材缺失错误"]
    ExistCheck --> ShaCheck["计算源文件 SHA-256 并与 outputSha256 比对"]
    ShaCheck --> Clean{"clean 为真?"}
    Clean -->|是| RemoveDirs["递归删除 maps 与 icons"]
    Clean -->|否| CopyPhase["遍历计划复制文件"]
    RemoveDirs --> CopyPhase
    CopyPhase --> CopyNotice["拷贝 ASSETS-NOTICE.md"]
    CopyNotice --> WriteManifest["写入目标清单"]
    WriteManifest --> Summarize["返回统计数据"]
    Summarize --> End(["打印 CLI 摘要"])
    ThrowOverlap --> End
    ThrowInvalid --> End
    ThrowMissing --> End
```

**图示来源**
- [sync.mjs:61-197](file://packages/assets/bin/sync.mjs#L61-L197)

#### 路径拼接规则

| 规则 | 实现行为 |
|---|---|
| `source` 为空时的回退行为 | `source` 参数默认为 `DEFAULT_FILES_ROOT`，即 `bin` 所在包目录下的 `files` 绝对路径。 |
| `filesRoot` | 显式传入时可覆盖默认 source 基础目录。 |
| `target` | 相对于当前工作目录解析为绝对路径。 |
| `filePath` | 源条目中的 `maps/*` 或 `icons/*` 相对路径在 `resolvedSource` 下解析；目标目录则为 `resolvedTarget` 下相同相对路径。 |
| `manifestOut` | 转为绝对路径后写入其父目录；未指定时写入目标目录的 `manifest.json`。 |

#### 路径安全检查

`resolveInside` 拒绝以下几类路径：

1. 不是字符串或长度为 0。
2. 是绝对路径。
3. 包含反斜杠。
4. 相对段中包含 `..`。
5. 不以期望子目录开头。

复制计划中还进行符号链接检查：解析后的真实源路径仍须位于 source 基准目录内，真实目标路径仍须位于 target 基准目录内。这防止恶意或错误的 `filePath` 逃逸到预期目录之外。

此外，如果源目录存在 `ASSETS-NOTICE.md`，目标写入路径也必须位于 target 目录内。

#### `clean` 的执行时机

`--clean` 只有在前期所有清单、路径与哈希校验通过后才会真正执行。此时先删除 `target/maps` 与 `target/icons`，再确保 target 目录存在，然后逐条复制。因此：

- `--clean` 不会跳过前置校验。
- 清理发生在批量复制之前，避免旧图层残留。
- 若某个早期校验失败，不会修改目标目录内容。

**章节来源**
- [sync.mjs:22-69](file://packages/assets/bin/sync.mjs#L22-L69)
- [sync.mjs:120-161](file://packages/assets/bin/sync.mjs#L120-L161)

### 清单筛选与 profile

profile 决定最终写入目标清单的图标集合：

| profile | 图标策略 | 地图策略 |
|---|---|---|
| `radar` | 使用包内 `constants.json` 导出的 `RADAR_CORE_ICON_IDS` 过滤图标。 | 复制清单中全部 `maps` 条目。 |
| `competitive` | 复制清单中全部图标条目。 | 复制清单中全部 `maps` 条目。 |

同时，若源清单的 `profile` 为 `radar`，而命令行要求 `--profile competitive`，`syncAssets` 会阻止升级，因为只允许从 competitive 源降级到 radar，或同一 profile 的重复同步。

**章节来源**
- [sync.mjs:75-122](file://packages/assets/bin/sync.mjs#L75-L122)
- [manifest.ts:13-22](file://packages/assets/src/manifest.ts#L13-L22)

### 产物契约

`syncAssets` 输出的 `manifest.json` 由源清单扩展而来：

```mermaid
erDiagram
    SOURCE_MANIFEST {
        number schemaVersion
        string profile
        string buildId
        string sourceTier
        string rightsHolder
        boolean coveredByToolkitCodeLicense
        array maps
        array icons
    }

    OUTPUT_MANIFEST {
        number schemaVersion
        string profile
        string buildId
        string sourceTier
        string rightsHolder
        boolean coveredByToolkitCodeLicense
        array maps
        array icons
    }

    RADAR_ASSET {
        string buildId
        string kind
        string id
        string role
        string floor
        integer width
        integer height
        object source
        string filePath
        string outputSha256
        string geometricTransform
        string calibrationSha256
    }

    ICON_ASSET {
        string buildId
        string kind
        string id
        object source
        string filePath
        string outputSha256
    }

    SOURCE_MANIFEST ||--o{ RADAR_ASSET : "maps"
    SOURCE_MANIFEST ||--o{ ICON_ASSET : "icons"
    SOURCE_MANIFEST ||--|| OUTPUT_MANIFEST : "profile 重写后产出"
```

**图示来源**
- [sync.mjs:161-197](file://packages/assets/bin/sync.mjs#L161-L197)
- [assets-manifest.schema.json:1-62](file://schemas/assets-manifest.schema.json#L1-L62)
- [assets-manifest.schema.json:63-185](file://schemas/assets-manifest.schema.json#L63-L185)

需要注意两个层面的差异：

1. **字段命名差异。** 生成的清单中使用 `maps`、`icons`、`filePath`，而 JSON Schema 定义的是 `assets` 与 `outputPath`。也就是说，Schema 代表的是资产抽象模型，而 `sync` 实际产出的清单使用了键名更贴近包内部结构的字段。
2. **`checksum` 与 `hash` 字段来源。** 生成清单并不新增自定义 hash 字段；它把源清单中的 `outputSha256` 直接带入目标清单。CLI 侧还根据实际复制得到的文件大小累计 `totalBytes`，但该值不写入磁盘清单，仅用于命令行输出。

因此，对 `assets` / `outputPath` 的校验应由独立验证流程负责，不应假设 `cs2-assets sync` 的输出与 `schemas/assets-manifest.schema.json` 的顶层字段完全一致。

**章节来源**
- [sync.mjs:161-197](file://packages/assets/bin/sync.mjs#L161-L197)
- [assets-manifest.schema.json:9-25](file://schemas/assets-manifest.schema.json#L9-L25)
- [assets-manifest.schema.json:26-62](file://schemas/assets-manifest.schema.json#L26-L62)
- [assets-manifest.schema.json:63-185](file://schemas/assets-manifest.schema.json#L63-L185)

### 典型使用示例

推荐的完整等价调用形式如下：

```text
npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
```

执行过程拆解：

1. `npx` 安装并运行包名对应的 `cs2-assets` 二进制。
2. 命令进入 `cs2-assets.mjs` 的 `main`，识别子命令为 `sync`。
3. 参数对象携带 `profile=radiar`、`target=public/assets/cs2`、`source=默认 files/`、`clean=true`、`manifestOut=未设置`。
4. `syncAssets` 把 `public/assets/cs2` 作为 target，从包内 `files/manifest.json` 读取清单。
5. 由于 profile 为 `radar`，图标集合会被 `RADAR_CORE_ICON_IDS` 过滤，最终只保留核心图标。
6. `--clean` 删除目标目录下的 `maps/` 与 `icons/`，再重新复制。
7. 最后写入 `public/assets/cs2/manifest.json`，并打印形如“已同步 profile、构建号、雷达图数量、图标数量、KB 数、目标目录”的摘要行。

profile 筛选语义可归纳为：

| profile | 清单处理方式 |
|---|---|
| `radar` | `maps` 全量保留，`icons` 按核心图标 ID 过滤。 |
| `competitive` | `maps` 与 `icons` 均从清单原样保留。 |

需要注意的是，示例中的路径 `public/assets/cs2` 会被解析到当前工作目录；`--target` 本身是相对 cwd 的。若希望绝对控制 source，应显式传入 `--source`。

**章节来源**
- [cs2-assets.mjs:75-99](file://packages/assets/bin/cs2-assets.mjs#L75-L99)
- [sync.mjs:70-93](file://packages/assets/bin/sync.mjs#L70-L93)
- [sync.mjs:110-122](file://packages/assets/bin/sync.mjs#L110-L122)

### CI 衔接点

`scripts/smoke-assets.mjs` 通过实际打包与安装的方式模拟外部消费者。它的验证链路如下：

1. 除非传入 `--skip-build`，否则先构建 `game-data` 与 `assets` 包。
2. 对两个包执行 `pnpm pack`。
3. 断言 tarball 列表包含许可文件、`files/manifest.json`、`bin/cs2-assets.mjs`，且不允许出现未被白名单接受的额外文件。
4. 检查 `@cs2-toolkit/game-data` 依赖范围在源码与打包产物中保持一致，且不泄露 `workspace:` 协议。
5. 安装压缩包后运行 ESM consumer smoke，断言构建号、清单版权位、核心图标数量、地图兼容性检测结果等。
6. 运行 TypeScript 类型检查。
7. 使用 esbuild 以浏览器平台打包。
8. 执行 `cs2-assets sync --profile radar --target <临时目录>`，然后断言 `target/manifest.json` 已产生，并把 CLI 输出纳入最终 JSON 报告中。

由此可知，CLI 成功判定并不只看退出码：CI 还会确认产物目录中存在 `manifest.json`。不过当前冒烟脚本没有断言清单结构满足 `assets-manifest.schema.json`，也没有逐项校验复制文件的 `outputSha256`。

**章节来源**
- [smoke-assets.mjs:20-63](file://scripts/smoke-assets.mjs#L20-L63)
- [smoke-assets.mjs:64-119](file://scripts/smoke-assets.mjs#L64-L119)
- [smoke-assets.mjs:120-217](file://scripts/smoke-assets.mjs#L120-L217)
- [smoke-assets.mjs:218-286](file://scripts/smoke-assets.mjs#L218-L286)

## 依赖分析

```mermaid
graph LR
    PackageJSON["@cs2-toolkit/assets<br/>package.json"]
    Entrypoint["cs2-assets.mjs"]
    SyncModule["sync.mjs"]
    ExtractModule["extract.mjs"]
    ManifestTS["src/manifest.ts"]
    SchemaFile["assets-manifest.schema.json"]
    SMOKEScript["scripts/smoke-assets.mjs"]
    FilesManifest["files/manifest.json"]

    PackageJSON --> Entrypoint
    Entrypoint --> SyncModule
    Entrypoint --> ExtractModule
    SyncModule --> FilesManifest
    ManifestTS --> SchemaFile
    SMOKEScript --> Entrypoint
    SMOKEScript --> FilesManifest
```

**图示来源**
- [package.json:32-39](file://packages/assets/package.json#L32-L39)
- [cs2-assets.mjs:1-4](file://packages/assets/bin/cs2-assets.mjs#L1-L4)
- [sync.mjs:1-5](file://packages/assets/bin/sync.mjs#L1-L5)
- [smoke-assets.mjs:218-265](file://scripts/smoke-assets.mjs#L218-L265)

主要依赖特征：

- `sync.mjs` 只依赖 Node 内置模块：`node:crypto`、`node:fs`、`node:path`、`node:url`。
- 图标过滤依赖包内 `constants.json` 导出的核心图标 ID。
- `cs2-assets.mjs` 同时导入 `sync.mjs` 与 `extract.mjs`，但 `sync` 子命令不使用 `extract.mjs` 提供的功能。
- `extract.mjs` 才引入 `@cs2-toolkit/game-data`，这与 `cs2-assets sync` 的轻量职责相匹配。
- 打包清单中的 `bin.cs2-assets` 字段使 `npx cs2-assets` 可直接运行入口脚本。

**章节来源**
- [sync.mjs:1-5](file://packages/assets/bin/sync.mjs#L1-L5)
- [cs2-assets.mjs:1-4](file://packages/assets/bin/cs2-assets.mjs#L1-L4)
- [extract.mjs:1-12](file://packages/assets/bin/extract.mjs#L1-L12)
- [package.json:32-39](file://packages/assets/package.json#L32-L39)

## 性能考虑

`sync` 的实现采用同步文件系统 API：

- 先顺序计算每个素材的 SHA-256。
- 随后逐个复制文件。
- 每次复制后通过 `fs.statSync` 累加字节数。

对于预置的十余张地图与数十个图标，这一顺序同步模型在单线程 Node.js 上仍然足够快。但如果未来清单显著增长，应考虑以下优化方向：

| 场景 | 建议 |
|---|---|
| 大清单 | 将 SHA-256 与 stat 调用并发化，但需限制并发度以避免 I/O 压力。 |
| 增量更新 | 对比目标目录中已有文件的 `mtime` 或 `outputSha256`，跳过无需复制的条目。 |
| 流式写入 | 对超大媒体资源可使用可读/可写流；当前素材通常为中小图片，阻塞读写成本较低。 |
| 统计字段 | 若在发布流程中依赖清单大小，可在写入清单后再读取一次，而不是依赖运行时 `stat` 累加。 |

当前实现的最大风险不在吞吐，而在错误处理。由于所有文件操作都是同步顺序执行，遇到权限或磁盘空间错误时会立即中断，可能留下部分已复制的文件和已创建的目录。

**章节来源**
- [sync.mjs:138-190](file://packages/assets/bin/sync.mjs#L138-L190)

## 故障排查指南

### target 权限不足

**表现**：在创建目录、写入文件或复制素材时报系统权限错误。Node 会将底层错误向上抛出。

**排查步骤**：

1. 确认当前用户对 `--target` 有写权限。
2. 若 `--clean` 为真，还需确认可删除旧的 `maps/` 与 `icons/`。
3. 检查父目录是否存在及具有执行权限。

**修复建议**：使用有写权限的用户账户或目录运行命令；避免把 target 挂载到只读文件系统。

### source.manifest 缺失

**表现**：抛出 `Source runtime manifest not found`，消息中附带解析后的 `manifest.json` 完整路径。

**原因**：

1. `--source` 指向的目录不包含 `manifest.json`。
2. 包未被正确打包，`files/` 未随包发布。
3. 工作目录变化导致相对 `bin` 的默认 source 基地址与预期不一致。

**修复建议**：恢复 `files/manifest.json`；或通过 `--source` 显式指定包含清单的目录。

### 清单结构无效

**表现**：抛出 `Invalid source manifest.json: expected maps and icons arrays.`。

**原因**：源清单缺少 `maps` 或 `icons` 数组。

**修复建议**：重新生成清单，确保两个顶层数组都存在。

### 重复键冲突

当前实现按数组条目遍历，并未对 `id`、`filePath` 或 `outputPath` 做全局唯一性去重或覆盖判断。这意味着：

- 重复 `id` 会在下游消费方产生歧义，但不在此命令中被拒绝。
- 相同 `filePath` 会被复制多次，后者覆盖前者。
- CI 中的 tarball 检查不会检测清单中的重复键。

**修复建议**：在生成清单阶段保证 `id` 与 `filePath` 唯一；必要时在 `syncAssets` 中增加集合检测。

### SHA-256 不匹配

**表现**：抛出 `Source asset SHA-256 mismatch for ...`，消息同时显示期望值与实际值。

**原因**：源素材与其清单记录 `outputSha256` 不一致，可能因重新下载、转码或手动修改引起。

**修复建议**：恢复原始素材或使用重新生成的清单。

### 目录嵌套冲突

**表现**：抛出 `Sync --source and --target cannot be the same directory or nested inside each other.`。

**原因**：`--source` 与 `--target` 指向同一目录，或一个位于另一个内部。

**修复建议**：让两者保持互不重叠。这是安全保护，不建议绕过。

### 目标路径逃逸

**表现**：抛出 `Resolved target file escapes target directory` 或 `Invalid target path`。

**原因**：清单条目中的 `filePath` 含有 `..`、绝对路径、反斜杠，或不以 `maps/`、`icons/` 开头。

**修复建议**：修正清单中的 `filePath`，使其以目标子目录名称开头且不含路径穿越。

### 源路径逃逸

**表现**：抛出 `Resolved source file escapes source directory` 或 `Path traversal detected in source`。

**原因**：源清单中的 `filePath` 经真实路径解析后超出 source 基准目录，或包含路径穿越。

**修复建议**：确保 `source` 下的素材目录结构与清单严格一致。

### 不支持的 profile 切换

**表现**：抛出 `Cannot upgrade a "radar" source manifest to "--profile competitive"; only competitive -> radar or same-profile sync is allowed.`。

**原因**：源清单声明的 profile 为 `radar`，但命令行要求 `competitive`。

**修复建议**：使用来源为 competitive 的清单，或改用 `--profile radar`。

### 磁盘空间不足

**表现**：文件写入阶段抛出磁盘相关系统错误。

**行为**：由于写入是逐步执行的，可能出现部分地图与图标已存在、`manifest.json` 尚未写入的情况。

**修复建议**：预留比源清单预估体积更大的空闲空间；优先检查 `du` 或可用容量后再执行同步。

### 退出码与输出约定

| 情形 | 标准输出 | 标准错误 | 退出码 |
|---|---|---|---:|
| 同步成功 | 一行摘要，包含 profile、buildId、map、icon 数量、KB 与 target | 无 | 0 |
| 解析参数失败 | 无 | 错误消息 | 1 |
| 同步逻辑失败 | 无 | 错误消息 | 1 |
| 未知命令 | 无 | 错误消息 + 用法 | 1 |
| 用户主动输入 `--help` | 完整帮助文本 | 无 | 0 |

需要特别注意：CLI 摘要中的 “copied / skipped / errors” 并非精确计数。`totalBytes` 表示实际复制到的总字节数，`mapsCount` 与 `iconsCount` 表示本次写入清单的条目数；当前代码没有区分跳过项与失败项，也没有在成功路径中打印明确的 “skipped” 统计。

**章节来源**
- [sync.mjs:70-93](file://packages/assets/bin/sync.mjs#L70-L93)
- [sync.mjs:94-137](file://packages/assets/bin/sync.mjs#L94-L137)
- [sync.mjs:138-197](file://packages/assets/bin/sync.mjs#L138-L197)
- [cs2-assets.mjs:46-73](file://packages/assets/bin/cs2-assets.mjs#L46-L73)
- [cs2-assets.mjs:114-132](file://packages/assets/bin/cs2-assets.mjs#L114-L132)

## 结论

`cs2-assets sync` 是一个面向开发者和构建链路的静态资源装配命令。它的优点在于：

- 职责单一，只做素材复制与清单再生成。
- 依赖极轻，核心同步逻辑仅使用 Node 内置模块。
- 在写入前完成 profile、目录嵌套、路径穿越、素材存在性与 SHA-256 校验。
- `--clean` 保证目标目录中遗留的地图和图标目录被替换为权威副本。

当前实现的主要限制也值得在维护时关注：

1. 命令行摘要中的统计不包含精确的 copied / skipped / errors 分类。
2. 写入失败可能造成不完整的目标产物。
3. 清单中的重复键不会被拒绝。
4. 生成清单的字段名与 `assets-manifest.schema.json` 的顶层契约存在命名差异，不能直接假设二者等价。
5. CI 的 smoke 脚本断言了 `manifest.json` 的存在和部分 ESM 运行时属性，但没有对产物清单做完整 Schema 校验。

在生产环境中，建议把 `cs2-assets sync` 的输出视为“可消费资产快照”，并在构建链中继续追加清单 Schema 校验、目标清单哈希锁定与最小磁盘剩余空间检查。