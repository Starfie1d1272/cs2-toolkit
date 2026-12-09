# `cs2-assets extract` 子命令详解

<cite>
**本文档引用的文件**
- [packages/assets/bin/cs2-assets.mjs](file://packages/assets/bin/cs2-assets.mjs)
- [packages/assets/bin/extract.mjs](file://packages/assets/bin/extract.mjs)
- [packages/assets/bin/toolchain.json](file://packages/assets/bin/toolchain.json)
- [packages/assets/constants.json](file://packages/assets/constants.json)
- [packages/assets/src/index.ts](file://packages/assets/src/index.ts)
- [packages/assets/src/types.ts](file://packages/assets/src/types.ts)
- [packages/assets/src/manifest.ts](file://packages/assets/src/manifest.ts)
- [schemas/assets-manifest.schema.json](file://schemas/assets-manifest.schema.json)
- [packages/assets/test/cli.test.ts](file://packages/assets/test/cli.test.ts)
- [scripts/smoke-assets.mjs](file://scripts/smoke-assets.mjs)
- [docs/evidence/build-26879581/extraction-manifest.json](file://docs/evidence/build-26879581/extraction-manifest.json)
</cite>

## 目录

1. [引言](#引言)
2. [项目结构与入口关系](#项目结构与入口关系)
3. [命令行参数详解](#命令行参数详解)
4. [VPK 与构建 ID 定位算法](#vpk-与构建-id-定位算法)
5. [Source2Viewer-CLI 工具链校验](#source2viewer-cli-工具链校验)
6. [提取流程时序](#提取流程时序)
7. [产出物语义与结构](#产出物语义与结构)
8. [校准验证计数与地图清单一致性](#校准验证计数与地图清单一致性)
9. [失败模式与诊断建议](#失败模式与诊断建议)
10. [调用示例与本地开发对比](#调用示例与本地开发对比)
11. [已知限制与后续改进方向](#已知限制与后续改进方向)

## 引言

`cs2-assets extract` 是 `@cs2-toolkit/assets` 提供的二进制子命令，负责从本地 CS2 VPK 资源包中提取雷达俯瞰图 PNG、生成可归档的资产清单和运行时地图清单，并对每个图层进行校准哈希验证。它不提取武器或道具 SVG；该职责由 `sync` 子命令承担。

这一设计把“从真实游戏资源中提取”与“消费已构建产物”解耦：开发者通过 `extract` 绑定具体 Steam 构建版本，得到带签名与校验信息的结果目录；上层渲染器再通过运行时刻的 `AssetsManifest` 与兼容性检查来使用这些雷达层。

## 项目结构与入口关系

```mermaid
flowchart TD
    Cli["cs2-assets CLI<br/>packages/assets/bin/cs2-assets.mjs"] --> ExtractModule["extractAssets API<br/>packages/assets/bin/extract.mjs"]
    Toolchain["toolchain.json<br/>Source2Viewer-CLI 锁定版本"] --> ExtractModule
    Constants["constants.json<br/>默认 10 张竞技地图"] --> ExtractModule
    ExtractModule --> CliExec["Source2Viewer-CLI 外部进程"]
    ExtractModule --> ManifestOut["assets-manifest.json"]
    ExtractModule --> RuntimeManifest["runtime manifest.json"]
    ExtractModule --> MapPng["maps/<mapId>/<floor>.<sha>.png"]
    Provider["createAssetProvider<br/>packages/assets/src/provider.ts"] --> Types["类型契约<br/>packages/assets/src/types.ts"]
    BundleManifest["COMPETITIVE_ASSETS_MANIFEST<br/>packages/assets/src/manifest.ts"] --> Types
```

**图表来源**
- [packages/assets/bin/cs2-assets.mjs:1-132](file://packages/assets/bin/cs2-assets.mjs#L1-L132)
- [packages/assets/bin/extract.mjs:215-387](file://packages/assets/bin/extract.mjs#L215-L387)
- [packages/assets/bin/toolchain.json:1-7](file://packages/assets/bin/toolchain.json#L1-L7)
- [packages/assets/constants.json:1-24](file://packages/assets/constants.json#L1-L24)
- [packages/assets/src/types.ts:50-123](file://packages/assets/src/types.ts#L50-L123)
- [packages/assets/src/manifest.ts:1-60](file://packages/assets/src/manifest.ts#L1-L60)

命令行入口首先解析 `command`，并将所有选项交给 `extract.mjs` 导出的 `extractAssets` 函数处理。该函数对外暴露以下导出成员，供单元测试和潜在自动化脚本直接使用：

| 导出名 | 用途 |
|---|---|
| `TOOLCHAIN` | 解析后的 Source2Viewer-CLI 锁定配置，含项目名称、二进制名称与预期版本号 |
| `DEFAULT_COMPETITIVE_MAPS` | 未指定 `--maps` 时使用的 10 张竞技地图列表 |
| `extractAssets` | 核心提取函数，接收对象形式参数并返回结果摘要 |
| `parseOverview` | 将 VPK 中的 overview text 解析为结构化元数据 |
| `computeCanonicalCalibrationSha256` | 计算可用于版本对齐的规范校准哈希 |
| `resolveOverviewTexture` | 由 material 引用推导底层 `.vtex_c` 纹理路径 |
| `readBuildIdFromAppManifest` | 从 `appmanifest_730.acf` 读取数值型 buildid |
| `normalizeOverviewText` | 清理 BOM、换行末尾空白并规范化文本 |

**节内来源**
- [packages/assets/bin/cs2-assets.mjs:1-132](file://packages/assets/bin/cs2-assets.mjs#L1-L132)
- [packages/assets/bin/extract.mjs:1-100](file://packages/assets/bin/extract.mjs#L1-L100)
- [packages/assets/constants.json:1-24](file://packages/assets/constants.json#L1-L24)

## 命令行参数详解

### 参数总览

| 参数 | 位置 | 类型 | 默认值 | 说明 |
|---|---|---|---|---|
| `--cs2-root` | `extract` | 字符串目录路径 | 无 | CS2 客户端安装目录。用于定位 `pak01_dir.vpk` 及读取 `appmanifest_730.acf` 中的 `buildid` |
| `--vpk` | `extract` | 字符串路径 | 无 | 直接指向 `pak01_dir.vpk`，跳过 `game/csgo/pak01_dir.vpk` 探测 |
| `--steam-build-id` | `extract` | 纯数字字符串 | 无 | 当前 VPK 的 Steam 构建编号。显式提供 `--vpk` 时必须使用 |
| `--output` | `extract` | 字符串目录路径 | 无 | 输出根目录；必填 |
| `--cli` | `extract` | 字符串路径 | `process.env.SOURCE2VIEWER_CLI || 'Source2Viewer-CLI'` | Source2Viewer-CLI 二进制或完整路径 |
| `--maps` | `extract` | 逗号分隔地图 ID 字符串 | 常量中的 10 张竞技地图 | 空元素会被过滤，最终保留非空 ID |
| `--allow-unpinned-cli` | `extract` | 布尔标志 | `false` | 关闭严格的 Source2Viewer-CLI 版本匹配 |
| `--help` / `-h` | 任意命令 | 标志 | 无 | 打印帮助后直接退出 |

`extract` 是唯一允许上述参数的子命令。若传入未知命令或残留的非选项参数，入口会抛出错误并使用帮助文本提示可用子命令。

### 互斥与组合规则

1. **必须提供 VPK 来源之一**  
   既不传 `--cs2-root` 也不传 `--vpk` 时，`resolveVpkAndBuild` 会报错，提示至少需要其中一个来源。

2. **显式 `--vpk` 强制要求数字版号**  
   当 `--vpk` 存在时，`--steam-build-id` 必须存在且仅包含十进制数字。否则报出类似 “需要数值型 `--steam-build-id`” 的错误。

3. **`--steam-build-id` 在隐式模式下的优先级低于 appmanifest**  
   只在提供 `--vpk` 的情况下 `--steam-build-id` 才是必选项；通过 `--cs2-root` 自动探测时，它会作为构建编号的最终来源参与判断，但此时 `vpkPath` 始终来自 `game/csgo/pak01_dir.vpk`。

4. **缺少 `--output` 无法启动**  
   `extractAssets` 在开始工作前就断言 `output` 是有效字符串；因此缺失输出目录会在解析阶段失败，而不是先访问磁盘。

5. **`--maps` 不会改变源路径解析**  
   `--maps` 只决定要处理的地图清单与输出条目数量，不影响 `--cs2-root` → `pak01_dir.vpk` 的定位分支。

6. **`--allow-unpinned-cli` 只影响工具链校验**  
   该选项不改变输入合法性检查、VPK 解析、PNG 规格校验或清单写入顺序。

7. **参数解析拒绝意外参数**  
   任何不是 `--xxx` 形式的位置参数都会触发 “Unexpected argument” 异常；带有 `--` 的前缀但没有紧随值也会触发 “Missing value for flag” 异常。

**节内来源**
- [packages/assets/bin/cs2-assets.mjs:41-104](file://packages/assets/bin/cs2-assets.mjs#L41-L104)
- [packages/assets/bin/extract.mjs:154-186](file://packages/assets/bin/extract.mjs#L154-L186)
- [packages/assets/bin/extract.mjs:215-227](file://packages/assets/bin/extract.mjs#L215-L227)

## VPK 与构建 ID 定位算法

```mermaid
flowchart TD
    Start(["extractAssets 入口"]) --> VpkMode{"是否提供 --vpk ?"}
    VpkMode --> |是| ValidateBuild["验证 --steam-build-id 是否为数字"]
    ValidateBuild --> BuildError{"合法 ?"}
    BuildError --> |否| FailBuild["抛出缺少或非法构建编号错误"]
    BuildError --> |是| UseVpk["使用绝对化后的 vpk 路径"]
    UseVpk --> DirectBuild["直接使用 --steam-build-id 作为 buildId"]
    VpkMode --> |否| CheckRoot{"是否提供 --cs2-root ?"}
    CheckRoot --> |否| FailRoot["报错：必须提供 --cs2-root 或 --vpk"]
    CheckRoot --> |是| LocatePak["拼接 game/csgo/pak01_dir.vpk"]
    LocatePak --> PakExists{"文件存在 ?"}
    PakExists --> |否| FailPak["报错：pak01_dir.vpk 不存在"]
    PakExists --> |是| ResolveBuild["取 --steam-build-id 或解析 appmanifest_730.acf"]
    ResolveBuild --> AppManifest{"找到数字 buildid ?"}
    AppManifest --> |否| FailAcf["报错：无法读取 appmanifest_730.acf 中的数字 buildid"]
    AppManifest --> |是| UseResolved["使用该 buildId 继续"]
```

**图表来源**
- [packages/assets/bin/extract.mjs:154-186](file://packages/assets/bin/extract.mjs#L154-L186)

关键实现要点如下：

1. **显式 VPK 路径优先且不扫描 common 目录。**  
   当 `--vpk` 存在时，`resolveVpkAndBuild` 不做任何目录扫描，而是把传入路径相对当前工作目录解析为绝对路径，并把 `--steam-build-id` 当作唯一构建编号。这意味着文档目标中提到的“仅指定 `cs2-root` 时扫描 common 目录”的实现实际是固定拼接 `game/csgo/pak01_dir.vpk`，而非通配搜索 `*.vpk`。

2. **隐式模式的完整候选路径包括两种 appmanifest 位置。**  
   `readBuildIdFromAppManifest` 会按序尝试 `../..` 相对 cs2 根目录的 `appmanifest_730.acf`，再回退到 cs2 根目录内的同名单文件。两个位置都找不到可读的 `buildid` 时返回 `null`，由外层 `assert` 转为明确错误。

3. **版本匹配失败会阻止后续任何提取。**  
   没有数值型 `buildid` 时，函数不会去尝试其他 VPW 或扩展 VPK，也不会静默降级；这保证了产物永远可以被归因到一个确定的 Steam 构建上。

4. **历史快照失败只是降低验证强度，不中止流程。**  
   `resolveHistoricalSnapshotForBuild` 捕获所有异常并返回 `null`。随后对每个地图执行“快照不存在 → 标记 `unverified-unknown-build`”的判断。也就是说，“maps 清单缺失”不会让提取中断，但会使该地图不再处于完全校验状态。

**节内来源**
- [packages/assets/bin/extract.mjs:121-186](file://packages/assets/bin/extract.mjs#L121-L186)

## Source2Viewer-CLI 工具链校验

`toolchain.json` 锁定了一个确定的 `valveResourceFormat.toolchain` 版本，而实际命令通过 `runCli` 调用外部二进制。二者的关系是安全护栏，而不是内部依赖。

### 锁定字段含义

| 字段 | 含义 |
|---|---|
| `project` | 上游工具项目名，当前为 `ValveResourceFormat` |
| `tool` | 被调用的二进制名称，当前为 `Source2Viewer-CLI` |
| `version` | 预期的 CLI 版本标识符；必须是检测版本的**字面量子串** |

### 校验过程

1. 入口以 `--version` 询问外部工具，得到原始标准输出。
2. 如果未设置 `--allow-unpinned-cli`，则要求检测版本包含锁定版本字符串。
3. 不满足条件时立即抛出错误，提示期望值与实际值，并告知可以使用 `--allow-unpinned-cli` 覆盖。
4. 校验成功后才执行 `--vpk_list`，因此版本不匹配不会进入 VPK 扫描。

### `--allow-unpinned-cli` 的真实行为

需要特别注意：该标志只是跳过“包含关系匹配”，并不会重新下载或降级 Source2Viewer-CLI。所谓“降级行为”在此仓库中的确切语义是：**接受与锁定版本不同、但仍能识别该 VPK 的二进制**。由于 `asset manifest`、`.vtex_c` 读取、overview 解析与 PNG 输出格式均假设特定工具行为，这个开关主要服务于兼容测试和本地快速排障，不应成为长期 CI 策略。

在本地开发中，常见场景是系统 PATH 中存在另一个较新或较旧的 `Source2Viewer-CLI`。此时应优先替换环境变量 `SOURCE2VIEWER_CLI` 或 `--cli`，而不是无条件放宽版本约束。

```mermaid
flowchart TD
    RunVersion["运行 --version"] --> Detected["读取检测到的 CLI 版本"]
    Detected --> PinnedCheck{"已启用严格锁定 ?"}
    PinnedCheck --> |否| Allow["直接放行"]
    PinnedCheck --> |是| Match{"检测版本包含锁定版本 ?"}
    Match --> |否| Reject["抛出版本不匹配错误"]
    Match --> |是| Proceed["继续使用 VPK 列表"]
    Allow --> Proceed
```

**图表来源**
- [packages/assets/bin/extract.mjs:231-242](file://packages/assets/bin/extract.mjs#L231-L242)
- [packages/assets/bin/toolchain.json:1-7](file://packages/assets/bin/toolchain.json#L1-L7)

**节内来源**
- [packages/assets/bin/extract.mjs:231-242](file://packages/assets/bin/extract.mjs#L231-L242)
- [packages/assets/bin/toolchain.json:1-7](file://packages/assets/bin/toolchain.json#L1-L7)

## 提取流程时序

```mermaid
sequenceDiagram
    participant User as "调用方或 npx 进程"
    participant Cli as "cs2-assets.mjs"
    participant Extract as "extractAssets"
    participant Tool as "Source2Viewer-CLI"
    participant Fs as "本地文件系统"

    User->>Cli: "extract 并传入 --cs2-root / --vpk / --output / --maps 等"
    Cli->>Extract: "解析 flags 并转发为对象参数"
    Extract->>Extract: "校验 output、解析 vpk 与 buildId"
    Extract->>Tool: "--version"
    Tool-->>Extract: "返回实际版本"
    alt 未启用宽松模式且版本不匹配
        Extract-->>Cli: "抛出 CLI 版本不匹配错误"
    else 版本匹配或显式忽略
        Extract->>Tool: "-i vpk --vpk_list"
        Tool-->>Extract: "列出 VPK 资源引用"
        loop maps 清单
            Extract->>Tool: "提取 resource/overviews/map.txt"
            Tool-->>Extract: "overview 文本"
            Extract->>Extract: "解析 overview 并计算校准哈希"
            Extract->>Tool: "提取 panorama overmaps .vtex_c"
            Tool-->>Extract: "压缩纹理字节"
            Extract->>Tool: "解码 .png"
            Tool-->>Extract: "PNG 输出"
            Extract->>Fs: "写入 maps/<mapId>/<floor>.<sha>.png"
        end
        Extract->>Fs: "写入 assets-manifest.json"
        Extract->>Fs: "写入 runtime manifest.json"
        Extract-->>User: "返回 count、buildId、verificationSummary"
        User->>Cli: "汇总 verified / unverified-unknown-build / calibration-mismatch"
    end
```

**图表来源**
- [packages/assets/bin/cs2-assets.mjs:88-132](file://packages/assets/bin/cs2-assets.mjs#L88-L132)
- [packages/assets/bin/extract.mjs:231-387](file://packages/assets/bin/extract.mjs#L231-L387)

### 每层地图的处理细节

对每个地图，提取流程按以下步骤推进：

1. 构造 `resource/overviews/{map}.txt` 并通过 CLI 下载到临时目录。
2. 清洗 BOM、统一 `\r\n` 换行、去除末尾空白后再解析。
3. 校验顶层键、material 引用、`pos_x`、`pos_y`、`scale`、垂直分区等结构。
4. 根据是否存在 `verticalsections.lower` 决定楼层数组是 `['default']` 还是 `['default', 'lower']`。
5. 把 material 转为 `panorama/images/overheadmaps/{stem}{_lower}_radar_psd.vtex_c`。
6. 从 VPK 读取 `.vtex_c`，再解码为 PNG。
7. 断言 PNG 签名、尺寸为 1024×1024，并记录 VTEX 哈希与输出 PNG 哈希。
8. 生成 `maps/<mapId>/<floor>.<outputSha256 前 12 位>.png`。
9. 同时追加归档资产项、运行时地图项和验证摘要项。

注意：归档清单（`assets-manifest.json`）使用的是 `scope` + `assets` 字段风格，而运行时清单（`manifest.json`）使用的是 schema 中定义的 `schemaVersion` + `profile` + `maps` + `icons` 字段。运行时清单并不具备 JSON Schema 的 `assets` 顶级属性，两者在消费者端扮演不同角色。

**节内来源**
- [packages/assets/bin/extract.mjs:201-387](file://packages/assets/bin/extract.mjs#L201-L387)

## 产出物语义与结构

### 目录归属关系

| 产出路径 | 内容 | 归属说明 |
|---|---|---|
| `output/maps/<mapId>/` | `<floor>.<outputSha256 前 12 位>.png` | 按地图与楼层分组；文件名中的哈希段使重复重建可稳定复用 |
| `output/assets-manifest.json` | 归档视图清单 | 面向发布与可追溯归档，使用 `scope` + `assets` |
| `output/manifest.json` | 运行时视图清单 | 面向 `createAssetProvider`，使用 `schemaVersion` + `profile` + `maps` + `icons` |
| `output/ASSETS-NOTICE.md` | 版权提示 | 仅在包内存在源文件时复制 |
| `icons/` | 不由 `extract` 创建 | 该子目录属于 `sync` 产物；`extract` 返回的 `icons` 数组为空 |
| `radar/` | 不由 `extract` 创建 | 该目录是打包样例产物形态，`extract` 输出位于 `output` 下 |

运行时清单中的每一项都包含 `filePath`，其值为相对于 `output` 的地图 PNG 路径。图标数组虽然保持兼容结构，但不包含任何 icon 条目，因为本命令专门声明为 radar-only。

### 清单字段对应关系

运行时清单的核心地图项符合类型契约中的雷达资产条目定义，包括构建编号、地图 id、role、floor、宽高、源 vpkPath、源资源 path、源 sha256、输出路径、输出哈希、几何变换和可选的校准哈希。

归档清单中的字段更接近 schema 草案中的 `assets` 条目模型；二者共同构成一个“可发布 + 可直接消费”的双视图结构。

```mermaid
flowchart LR
    OutputDir["output 目录"] --> AssetsManifest["assets-manifest.json"]
    OutputDir --> RuntimeManifest["manifest.json"]
    OutputDir --> MapsDir["maps/"]
    OutputDir --> Notice["ASSETS-NOTICE.md"]
    MapsDir --> DefaultLayer["<mapId>/default.<sha>.png"]
    MapsDir --> LowerLayer["<mapId>/lower.<sha>.png"]
    AssetsManifest --> ArchiveEntry["归档 asset 条目"]
    RuntimeManifest --> RuntimeEntry["运行时 map 条目"]
    RuntimeEntry --> AssetProvider["createAssetProvider 消费"]
```

**图表来源**
- [packages/assets/bin/extract.mjs:322-387](file://packages/assets/bin/extract.mjs#L322-L387)
- [packages/assets/src/types.ts:50-123](file://packages/assets/src/types.ts#L50-L123)
- [schemas/assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)

**节内来源**
- [packages/assets/bin/extract.mjs:322-387](file://packages/assets/bin/extract.mjs#L322-L387)
- [packages/assets/src/types.ts:50-123](file://packages/assets/src/types.ts#L50-L123)

## 校准验证计数与地图清单一致性

### 三类计数含义

终端统计来自 `verificationSummary` 中的 `verificationStatus`：

| 计数键 | 判定条件 | 业务含义 |
|---|---|---|
| `verified` | 历史快照存在、地图可解析、calibration 哈希完全一致 | 当前 VPK 与已知 game-data 快照在空间坐标和分段边界上保持一致 |
| `unverified-unknown-build` | 历史快照不存在或未命中目标构建 | 构建编号不在当前 game-data 快照索引中，无法完成跨版本对齐 |
| `calibration-mismatch` | 快照与地图存在，但哈希不一致 | 同一地图资源的校准语义发生偏移，可能代表 VPK 变更或快照过期 |

统计逻辑在 CLI 入口处完成：每个摘要项按其状态递增对应计数器，非 `verified` 的项目还会形成 `mapId/floor (status)` 标签集合。

### 与 maps 列表的一致性要求

一致性并非由 `extract` 硬编码断言，而是由任务约定和下游消费协议共同维持：

1. `--maps` 决定循环次数和 `verificationSummary` 长度。
2. 每张地图可能产生 1 个 default 条目或 2 个 default + lower 条目。
3. 最终 `count` 是 `archiveAssets.length`，等于验证摘要长度。
4. 运行时清单中只有 `maps` 条目，没有 `icons`；因此图标完整性应由 `sync` 单独保障。
5. 官方已验证的图层要求 `geometricTransform` 为 `'none'`，该值在归档和运行时条目中都固定写出。
6. 如果 game-data 中某地图的 `calibration.calibrationSha256` 与提取结果不同，即使其余字段正确，该项仍会计入 `calibration-mismatch`。

因此，`unverified-unknown-build` 并不一定表示资源损坏：它更常见于全新 Steam 构建尚未更新到 `@cs2-toolkit/game-data` 的历史索引。`calibration-mismatch` 则通常意味着需要重新抓取 game-data 快照或确认目标构建确属预期分支。

```mermaid
stateDiagram-v2
    [*] --> 等待地图清单
    等待地图清单 --> 获取快照 : "按 buildId 查询"
    获取快照 --> 未知构建 : "未命中"
    获取快照 --> 已定位 : "命中"
    已定位 --> 解析概述 : "读取 resource/overviews/*.txt"
    解析概述 --> 计算校准哈希 : "pos_x / pos_y / scale / 垂直分区"
    计算校准哈希 --> 已验证 : "哈希一致"
    计算校准哈希 --> 校准不匹配 : "哈希不一致"
    未知构建 --> 输出未验证层
    已验证 --> 解码纹理 : "提取 vtex_c 并生成 1024x1024 PNG"
    校准不匹配 --> 解码纹理
    解码纹理 --> 输出验证摘要
    输出未验证层 --> 输出验证摘要
    输出验证摘要 --> [*]
```

**图表来源**
- [packages/assets/bin/extract.mjs:256-312](file://packages/assets/bin/extract.mjs#L256-L312)
- [packages/assets/bin/cs2-assets.mjs:99-126](file://packages/assets/bin/cs2-assets.mjs#L99-L126)

**节内来源**
- [packages/assets/bin/extract.mjs:256-312](file://packages/assets/bin/extract.mjs#L256-L312)
- [packages/assets/bin/cs2-assets.mjs:99-126](file://packages/assets/bin/cs2-assets.mjs#L99-L126)

## 失败模式与诊断建议

| 触发场景 | 典型原因 | 用户可见错误信息特征 | 诊断与修复建议 |
|---|---|---|---|
| CS2 客户端未安装 | `--cs2-root` 指向空目录或不存在的游戏路径 | 找不到 `pak01_dir.vpk`，输出中包含具体 `vpkPath` | 先用 Steam Library 确认 `Counter-Strike Global Offensive` 所在真实根目录，再传递 `--cs2-root`；也可以改用已知的 `--vpk` |
| `--vpk` 存在但未提供 `--steam-build-id` | 参数不完整 | 提示 `--vpk` 需要数值型 `--steam-build-id` | 从相同安装的 `appmanifest_730.acf` 中取出 `buildid`，或用 `--steam-build-id <id>` 显式补充 |
| `--cs2-root` 未配合 `--vpk` 且缺少 appmanifest | 路径结构不符合预期 | 提示必须提供 `--cs2-root` 或 `--vpk` | 检查 `appmanifest_730.acf` 相对 cs2 根目录的两个候选位置，并确认其内容为应用商店元数据而非空文件 |
| appmanifest 无法解析 buildid | ACF 缺少 `buildid` 或格式不符 | 提示无法读取 `appmanifest_730.acf` 中的数字 buildid | 用 `grep` 查看 `buildid` 字段，确保其仅包含数字；如仍在 beta/dev 分支，应先同步 Steam 发行频道 |
| Source2Viewer-CLI 缺失 | PATH 未配置，或未安装 ValveResourceFormat | 外部子进程不可用 | 使用 `--cli` 指向解压后的 CLI 二进制，或通过环境变量 `SOURCE2VIEWER_CLI` 指定 |
| Source2Viewer-CLI 版本不匹配 | 系统中多个 CLI 冲突或未更新 | 指出 expected 与 detected 两个版本号 | 优先固定 CLI 版本；仅在确认下游二进制能力兼容时使用 `--allow-unpinned-cli` |
| VPK 中缺少某个 overview 或 vtex 引用 | 游戏版本差异或资源未包含 | 报告 truncated overview、overview material reference unavailable、或 texture reference unavailable | 用 CLI 的 `--vpk_list` 输出核对 VPK 实际资源；确认地图仍在当前构建 |
| 地图清单缺失或快照不命中 | game-data 索引不含该构建 | 该项计入 `unverified-unknown-build` | 重新执行 game-data 抓取或升级 `@cs2-toolkit/game-data` 快照，不要静默忽略该状态 |
| PNG 尺寸或签名异常 | 外部工具输出损坏或被截断 | 报告 PNG signature、预期 1024×1024、或分辨率不符 | 检查磁盘临时目录与 `--cli maxBuffer`；网络挂载或低内存环境容易导致 VPK 资源流被提前终止 |
| 输出目录权限不足 | 目标路径受系统保护或只读 | Node 子进程无法 `mkdirSync` / `writeFileSync` | 切换到用户拥有写权限的目录，或使用管理员权限执行；CI 中应使用临时目录 |
| 未知命令或意外参数 | 参数顺序错误或拼写错误 | 报告 unknown command 或 Unexpected argument | 先执行 `cs2-assets --help`，再逐参数验证类型与组合 |

值得注意的是，**maps 清单缺失并不是“参数错误”**。`extractAssets` 默认使用 `DEFAULT_COMPETITIVE_MAPS`，因此不传 `--maps` 反而能获得最完整的 10 张地图列表；真正可能导致部分地图失败的通常是 VPK 资源本身或 snapshot 索引缺失。

**节内来源**
- [packages/assets/bin/cs2-assets.mjs:88-132](file://packages/assets/bin/cs2-assets.mjs#L88-L132)
- [packages/assets/bin/extract.mjs:154-186](file://packages/assets/bin/extract.mjs#L154-L186)
- [packages/assets/bin/extract.mjs:231-242](file://packages/assets/bin/extract.mjs#L231-L242)
- [packages/assets/bin/extract.mjs:244-312](file://packages/assets/bin/extract.mjs#L244-L312)

## 调用示例与本地开发对比

### 基础调用

```bash
npx cs2-assets extract \
  --cs2-root ~/.local/share/Steam/steamapps/common/Counter-Strike\ Global\ Offensive \
  --output ./assets/cs2/build-$(cat ~/.local/share/Steam/steamapps/appmanifest_730.acf \
    | grep buildid | head -1 | sed 's/.*"\(.*\)"/\1/') \
  --output ./assets/cs2/build-26879581
```

这条命令的典型输出包含：

1. 一行提取总数与输出目录，例如“提取了若干 radar overview PNG …”。
2. 校准验证三态计数：`verified`、`unverified-unknown-build`、`calibration-mismatch`。
3. 若存在未验证或不匹配图层，输出一行列举所有 `mapId/floor (status)` 标签。
4. 返回值对象中的 `count` 是所有已生成归档条目的总数。

### 常用可选排列

| 场景 | 推荐参数组合 |
|---|---|
| 仅调试单个地图 | `--cs2-root <root> --output <out> --maps de_mirage` |
| 复现历史构建 | `--vpk ~/cs2-backups/pak01_dir.vpk --steam-build-id 26879581 --output <out>` |
| 不依赖 system PATH 中的 CLI | `--cs2-root <root> --output <out> --cli /opt/source2/Source2Viewer-CLI` |
| CI 中使用确定版本二进制 | `--cli "$(which Source2Viewer-CLI)"` 并由安装阶段确保 `--version` 匹配 `toolchain.json` |
| 排除某张地图 | `--maps de_dust2,de_inferno,de_nuke,de_overpass,de_train,de_vertigo,de_ancient,de_anubis,de_cache,de_mirage` |
| 本地兼容旧版本外部工具 | 仅加 `--allow-unpinned-cli`，并在日志中保留 expected 与 detected 版本 |
| 批量拉取全量 | 不使用 `--maps`，使其回落到 `constants.json` 中的 10 张竞技地图 |

### 与 `scripts/smoke-assets.mjs` 的差异

`smoke-assets.mjs` 是一个包消费级冒烟脚本，与 `extract` 子命令关注点明显不同：

| 维度 | `cs2-assets extract` | `scripts/smoke-assets.mjs` |
|---|---|---|
| 主要职责 | 从本地 VPK 提取 radar PNG 并生成清单 | 构建产物、npm pack 白名单、ESM 消费接口冒烟 |
| 是否需要真实 CS2 安装 | 是 | 否 |
| 是否需要 Source2Viewer-CLI | 是 | 否 |
| 验证重点 | VPK、CLI 版本、PNG 规格、校准哈希 | tarball 文件集合、workspace 依赖泄露、`BUILD_ID`、兼容性检查 |
| 与构建 ID 的关系 | 动态读取或显式传入 `--steam-build-id` | 断言包内 `BUILD_ID === '26879581'` |
| 适用阶段 | 构建 CS2 资源制品 | 发布前可发布性与消费契约回归 |

因此，`smoke-assets.mjs` 更适合回答“发布的 `@cs2-toolkit/assets` 能否在隔离 npm 环境中正常导入并使用映射适配”，而 `cs2-assets extract` 更适合回答“当前 VPK 与指定构建的雷达图层是否可预测地提取并签名”。

**节内来源**
- [packages/assets/bin/cs2-assets.mjs:88-132](file://packages/assets/bin/cs2-assets.mjs#L88-L132)
- [scripts/smoke-assets.mjs:1-200](file://scripts/smoke-assets.mjs#L1-L200)
- [packages/assets/constants.json:16-24](file://packages/assets/constants.json#L16-L24)

## 已知限制与后续改进方向

### 现有实现边界

1. **VPK 路径不是搜索而是固定拼接。**  
   `resolveVpkAndBuild` 在没有显式 `--vpk` 时一律采用 `game/csgo/pak01_dir.vpk`。如果用户在自定义引擎或 depot 重排路径下有额外 VPK，需要显式 `--vpk`。

2. **maps 默认值不来自运行期 game-data。**  
   默认值是 `constants.json` 中的静态地图数组。新增竞技地图需要先更新常量和对应清单，才能自然出现在默认提取范围内。

3. **历史快照命中失败不会报错。**  
   这是一个有意的健壮性选择，代价是 `unverified-unknown-build` 可能被误判为故障。诊断时应把该状态视为“需要建立版本信任基线”的告警，而非静默成功。

4. **归档清单与运行时清单字段命名不一致。**  
   前者使用 `scope` 与 `assets`，后者使用 `schemaVersion`、`profile`、`maps`、`icons`。这种双模式提高了 `extract` 与运行时代码的耦合度，也要求新增字段时同时维护两侧。

5. **资源可用性检查粒度有限。**  
   `--vpk_list` 解析的是第一列资源名，而 overview 材料名经过 `de_dust2_v2` 别名还原后才能映射为 vtex 资源。若未来引入更多 alias 表，这里需要同步更新。

6. **临时目录生命周期依赖 finally 清理。**  
   若进程被外部强杀，系统重启时的 temp 目录可能残留；生产脚本应在重试逻辑前做幂等判断，避免重复写入同名 `assets-manifest.json`。

### 改进建议

- 在 `--cs2-root` 模式下增加 `--vpk` 占位文件的权威校验项，以便在有多个 VPK 时可明确选定。
- 把默认地图列表迁移至 `game-data` 快照或独立地图注册表，使新地图随游戏数据发布。
- 在 `unverified-unknown-build` 与 `calibration-mismatch` 之间提供更明确的分类原因字段，使 CLI 输出更容易接入 CI fail-fast。
- 将归档清单与运行时清单合并为一个单源结构，避免同一份产物在不同消费者下出现 schema 漂移。
- 为 VPK 资源枚举增加校验哈希比对，以便在 `calibration-mismatch` 之外更早发现底层 VPK 内容变化。

**节内来源**
- [packages/assets/bin/extract.mjs:154-186](file://packages/assets/bin/extract.mjs#L154-L186)
- [packages/assets/bin/extract.mjs:256-387](file://packages/assets/bin/extract.mjs#L256-L387)
- [packages/assets/constants.json:16-24](file://packages/assets/constants.json#L16-L24)
- [packages/assets/test/cli.test.ts:1-200](file://packages/assets/test/cli.test.ts#L1-L200)
- [docs/evidence/build-26879581/extraction-manifest.json:120-177](file://docs/evidence/build-26879581/extraction-manifest.json#L120-L177)