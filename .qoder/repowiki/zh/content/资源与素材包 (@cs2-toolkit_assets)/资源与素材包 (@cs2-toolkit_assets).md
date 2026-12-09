# 资源与素材包（@cs2-toolkit/assets）

<cite>
**本文档引用的文件**
- [packages/assets/package.json](file://packages/assets/package.json)
- [packages/assets/README.md](file://packages/assets/README.md)
- [packages/assets/constants.json](file://packages/assets/constants.json)
- [packages/assets/bin/cs2-assets.mjs](file://packages/assets/bin/cs2-assets.mjs)
- [packages/assets/bin/sync.mjs](file://packages/assets/bin/sync.mjs)
- [packages/assets/bin/extract.mjs](file://packages/assets/bin/extract.mjs)
- [packages/assets/bin/toolchain.json](file://packages/assets/bin/toolchain.json)
- [packages/assets/src/index.ts](file://packages/assets/src/index.ts)
- [packages/assets/src/types.ts](file://packages/assets/src/types.ts)
- [packages/assets/src/manifest.ts](file://packages/assets/src/manifest.ts)
- [packages/assets/src/provider.ts](file://packages/assets/src/provider.ts)
- [packages/assets/src/compatibility.ts](file://packages/assets/src/compatibility.ts)
- [packages/assets/src/image-loader.ts](file://packages/assets/src/image-loader.ts)
- [schemas/assets-manifest.schema.json](file://schemas/assets-manifest.schema.json)
</cite>

## 目录

1. [简介](#简介)
2. [项目结构](#项目结构)
3. [核心组件](#核心组件)
4. [架构总览](#架构总览)
5. [详细组件分析](#详细组件分析)
6. [依赖分析](#依赖分析)
7. [性能考虑](#性能考虑)
8. [故障排查](#故障排查)
9. [结论](#结论)

## 简介

`@cs2-toolkit/assets` 是面向 CS2 竞技对战雷达系统的资源与素材运行时工具。它承担四个相互关联的职责：

1. 发布经过构建溯源的竞技雷达底图 PNG、图标资产清单和静态素材；
2. 借助 `@cs2-toolkit/game-data`，将运行期资产与地图校准语义做严格匹配；
3. 提供浏览器与 Node.js 双端共享的图像加载器，统一超时、取消和 LRU 缓存行为；
4. 通过 `cs2-assets` CLI 完成两类工作流：从打包素材同步到 Web 部署目录，或从本地 VPK 只提取雷达概览 PNG。

包的运行时入口导出提供者、兼容校验、预加载函数，以及内置快照常量；独立子路径 `./manifest` 暴露仅供构建脚本使用的轻量元数据；同时通过 `./files/*` 暴露打包的 `files` 静态内容，并由 Node.js `>=22.0.0` 支持。

**章节来源**
- [packages/assets/package.json:1-69](file://packages/assets/package.json#L1-L69)
- [packages/assets/README.md:1-20](file://packages/assets/README.md#L1-L20)
- [packages/assets/src/index.ts:1-34](file://packages/assets/src/index.ts#L1-L34)

## 项目结构

包使用“构建产物 + 源码 + CLI + 测试”的分层组织方式。源码按运行时职责拆分为类型、清单、提供者、图像加载器和兼容性校验；`bin` 中放置可执行的 `cs2-assets` 入口及两个子命令模块；`constants.json` 集中维护版本、地图与核心图标 ID；外部 JSON Schema 定义资产清单的结构。

```mermaid
graph TB
    Assets["包根 @cs2-toolkit/assets"]
    Bin["bin 命令行"]
    Src["src 运行时模块"]
    Files["files 静态素材"]
    Schema["schemas/assets-manifest.schema.json"]
    Constants["constants.json"]

    Assets --> Bin
    Assets --> Src
    Assets --> Files
    Assets --> Schema
    Assets --> Constants

    Bin --> SyncCmd["sync.mjs"]
    Bin --> ExtractCmd["extract.mjs"]
    Bin --> Entrypoint["cs2-assets.mjs"]
    Entrypoint --> SyncCmd
    Entrypoint --> ExtractCmd

    Src --> Provider["provider.ts"]
    Src --> Compatibility["compatibility.ts"]
    Src --> Loader["image-loader.ts"]
    Src --> ManifestConst["manifest.ts"]
    Src --> Types["types.ts"]

    SyncCmd --> Constants
    ExtractCmd --> Constants
```

**图源**
- [packages/assets/bin/cs2-assets.mjs:1-10](file://packages/assets/bin/cs2-assets.mjs#L1-L10)
- [packages/assets/bin/sync.mjs:1-20](file://packages/assets/bin/sync.mjs#L1-L20)
- [packages/assets/bin/extract.mjs:1-25](file://packages/assets/bin/extract.mjs#L1-L25)
- [packages/assets/src/index.ts:1-34](file://packages/assets/src/index.ts#L1-L34)

CLI 入口首先解析命令，再根据 `sync` 与 `extract` 分派给不同工作函数。`sync` 负责已存在素材的受保护复制与清单裁剪；`extract` 则直接操作本地游戏安装、VPK、Source2Viewer-CLI 和游戏数据历史快照。

| 目录 | 主要职责 |
|---|---|
| `bin` | `cs2-assets` 命令行、`sync` 素材同步、`extract` 本地 VPK 雷达提取、Source2Viewer-CLI 锁定配置 |
| `src` | 资产提供者、清单类型、清单常量、图像加载器与语义兼容校验 |
| `files` | 已验证的竞技素材与运行期清单副本 |
| `constants.json` | 固定 Build ID、竞技地图列表、雷达核心图标集合 |
| `schemas/assets-manifest.schema.json` | 提取产物归档清单的数据契约 |

**章节来源**
- [packages/assets/bin/cs2-assets.mjs:1-132](file://packages/assets/bin/cs2-assets.mjs#L1-L132)
- [packages/assets/constants.json:1-24](file://packages/assets/constants.json#L1-L24)
- [schemas/assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)

## 核心组件

| 组件 | 位置 | 作用 |
|---|---|---|
| `cs2-assets` 命令入口 | `bin/cs2-assets.mjs` | 打印帮助、解析标志、路由到 `sync` 或 `extract`，汇总统计并返回进程退出码 |
| `syncAssets` | `bin/sync.mjs` | 校验源清单、防止目录越界、计算 SHA-256、按 profile 复制素材、写入新清单 |
| `extractAssets` | `bin/extract.mjs` | 定位 VPK、检测并锁定 Source2Viewer-CLI、解析地图概览、解码 PNG、写归档与运行清单 |
| `SharedImageLoader` | `src/image-loader.ts` | 带超时、并发去重、调用者级 AbortSignal、LRU 限制的共享图像加载器 |
| `createAssetProvider` / `loadAssetProvider` | `src/provider.ts` | 构造声明式资产提供者，并通过 `baseUrl` 拉取远程运行时清单 |
| `checkMapAssetCompatibility` | `src/compatibility.ts` | 用 game-data 的地图信息比对实际资产维度、SHA-256 与几何声明 |
| 清单常量 | `src/manifest.ts` | 内置固定 Build ID、10 张竞技地图、70 个竞争图标及其完整资产清单 |

主包导出不再暴露内部实现类；对外能力集中在 `index.ts` 所重新导出的类型、提供者、兼容校验和构建常量中。

**章节来源**
- [packages/assets/src/index.ts:1-34](file://packages/assets/src/index.ts#L1-L34)
- [packages/assets/src/provider.ts:1-30](file://packages/assets/src/provider.ts#L1-L30)
- [packages/assets/src/image-loader.ts:1-30](file://packages/assets/src/image-loader.ts#L1-L30)
- [packages/assets/src/manifest.ts:1-15](file://packages/assets/src/manifest.ts#L1-L15)

## 架构总览

整体工作流可以划分为两条主线：

- **部署侧**：使用 `sync` 把已打包的 radar 或 competitive 素材复制到静态目录，输出可在浏览器加载的运行期清单；
- **本地构建侧**：使用 `extract` 从 VPK 提取官方雷达 PNG，计算校验哈希并与 `game-data` 历史快照交叉验证；
- **渲染侧**：应用通过 `loadAssetProvider` 或 `createAssetProvider` 绑定明确 buildId，再使用 `preloadMapAssets` 与 `checkMapAssetCompatibility` 确保可用性与语义正确性。

```mermaid
flowchart TD
    Developer["开发者或构建流程"]
    SyncCli["cs2-assets sync"]
    StaticDir["静态 assets 目录"]
    Browser["Web 应用"]
    Provider["资产提供者"]
    Preloader["资源预加载"]
    Checker["地图兼容校验"]
    RadarRenderer["CS2 竞技雷达渲染"]

    LocalGame["本地 CS2 安装"]
    ExtractCli["cs2-assets extract"]
    CliTool["Source2Viewer-CLI"]
    GameData["@cs2-toolkit/game-data"]
    LocalOutput["本地提取输出目录"]

    Developer --> SyncCli
    SyncCli --> StaticDir
    StaticDir --> Browser

    Developer --> ExtractCli
    ExtractCli --> LocalGame
    ExtractCli --> CliTool
    ExtractCli --> GameData
    ExtractCli --> LocalOutput

    Browser --> Provider
    Provider --> Preloader
    Preloader --> Checker
    Checker --> RadarRenderer
```

**图源**
- [packages/assets/bin/cs2-assets.mjs:1-132](file://packages/assets/bin/cs2-assets.mjs#L1-L132)
- [packages/assets/bin/sync.mjs:60-197](file://packages/assets/bin/sync.mjs#L60-L197)
- [packages/assets/bin/extract.mjs:201-387](file://packages/assets/bin/extract.mjs#L201-L387)
- [packages/assets/src/provider.ts:140-200](file://packages/assets/src/provider.ts#L140-L200)

## 详细组件分析

### CLI 总览

`cs2-assets` 是一个基于 Node.js 的纯符号解析 CLI，不引入第三方参数库。它在没有命令或传入 `--help`、`-h` 时输出帮助文本，并始终在当前终端显示被锁定的 Source2Viewer-CLI 工具名与版本。

| 命令 | 用途 | 关键约束 |
|---|---|---|
| `sync` | 把 `files` 中的素材复制为部署目录 | 必须提供 `--profile` 与 `--target`；不能重复或嵌套同一路径 |
| `extract` | 从本地 VPK 提取雷达概览 PNG | 必须提供 `--output`，并从 `--cs2-root` 或 `--vpk` 与 Steam build ID 中确定构建 |

`sync` 与 `extract` 的根本差异在于数据来源和可靠性级别：

| 对比项 | `sync` | `extract` |
|---|---|---|
| 输入来源 | `files` 目录中的素材和清单 | 本地游戏安装或显式 VPK |
| 外部工具 | 无 | `Source2Viewer-CLI` |
| 版本锁定 | 仅校验清单与 SHA-256 | 额外校验 CLI 插件精确版本 |
| 输出产物 | 目标目录内的 `maps`、`icons`、`manifest.json` | `assets-manifest.json`、`manifest.json`、PNG 图层 |
| 典型场景 | 预构建 Web 静态资源 | 对特定 CS2 构建做本地资源抽取与校准校验 |

当用户直接执行 `npx cs2-assets --help`，会列出命令说明、`sync` 选项、`extract` 选项，以及当前 `toolchain.json` 中锁定的 `valveResourceFormat.tool` 和 `version`。错误处理由入口统一捕获非空错误消息并以退出码 1 结束进程。

**章节来源**
- [packages/assets/bin/cs2-assets.mjs:1-132](file://packages/assets/bin/cs2-assets.mjs#L1-L132)
- [packages/assets/bin/toolchain.json:1-7](file://packages/assets/bin/toolchain.json#L1-L7)

### `sync` 命令详解

`syncAssets` 的执行顺序遵循“先全部验证、再删除与写入”的原则：

1. 验证 `profile` 只能是 `radar` 或 `competitive`；
2. 要求 `target` 为非空字符串；
3. 解析源根和目标根，并用最近可用祖先规范化真实路径；
4. 禁止 source 与 target 相同、互相包含或互为父子；
5. 校验源目录必须存在 `manifest.json`，且该文件是包含 `maps` 与 `icons` 数组的对象；
6. 不允许把 `radar` 清单升级为 `competitive`，但允许 `competitive → radar` 或同名 profile 同步；
7. radar profile 会从清单中的图标筛选出核心 7 个图标 ID；
8. 逐个解析 `maps` 与 `icons` 的 `filePath`，拒绝绝对路径、Windows 反斜杠、`..` 段落、跨子目录越界和链接解引用后跳出源目录；
9. 在真正复制前读取源文件并计算 `sha256`，与清单中的 `outputSha256` 比较；
10. 只有在所有验证通过后，才可选删除目标中的 `maps` 与 `icons`；
11. 复制每个素材、累计字节数、可选复制 `ASSETS-NOTICE.md`；
12. 生成以 `profile` 和所选条目裁剪后的新的 `manifest.json`，默认写到目标目录，也可通过 `--manifest-out` 指定。

| 选项 | 是否必需 | 含义与行为 |
|---|---|---|
| `--profile` | 是 | 选择 `radar` 或 `competitive` 素材子集 |
| `--target` | 是 | 复制目标目录 |
| `--source` | 否 | 含有 `manifest.json` 的源目录，默认指向包内 `files` |
| `--manifest-out` | 否 | 覆盖写入的清单路径 |
| `--clean` | 否 | 复制前先递归删除目标中的 `maps` 与 `icons` |

示例如下：

```text
npx cs2-assets sync --profile radar --target public/assets/cs2 --clean
npx cs2-assets sync --profile competitive --target public/assets/cs2 --clean
npx cs2-assets sync --source ./extracted --profile radar --target public/assets/cs2 --clean
npx cs2-assets sync --profile radar --target public/assets/cs2 --manifest-out deploy/manifest.json
```

成功时控制台报告 profile、buildId、地图数量、图标数量和总字节数。失败时可能抛出以下异常：

- 无效的 profile；
- 未提供 target；
- source 与 target 重复或互相嵌套；
- 源缺少 `manifest.json`；
- 清单缺少 `maps` 或 `icons` 数组；
- 尝试从 radar 升级成 competitive；
- 源素材路径越界或被判定为路径遍历；
- 源文件缺失；
- 源文件的实际 sha256 与清单不一致；
- 解引用目标文件后仍跳出目标目录。

```mermaid
flowchart TD
    Start["开始 sync"]
    ProfileCheck{"profile 合法？"}
    TargetCheck{"有 target？"}
    PathSafety{"source 与 target 安全？"}
    ManifestCheck{"清单格式合法？"}
    UpgradeCheck{"不是 radar 升 competitive？"}
    ValidateFiles["逐条校验 src/dst 与 sha256"]
    CleanTarget{"需要 clean？"}
    CopyFiles["复制素材与通知文件"]
    WriteManifest["写入裁剪后的 manifest.json"]
    Return["输出统计结果"]

    Start --> ProfileCheck
    ProfileCheck -->|否| Fail1["抛出无效 profile"]
    ProfileCheck -->|是| TargetCheck
    TargetCheck -->|否| Fail2["抛出缺少 target"]
    TargetCheck -->|是| PathSafety
    PathSafety -->|否| Fail3["抛出目录安全问题"]
    PathSafety -->|是| ManifestCheck
    ManifestCheck -->|否| Fail4["清单格式无效"]
    ManifestCheck -->|是| UpgradeCheck
    UpgradeCheck -->|是| Fail5["禁止 radar 升级到 competitive"]
    UpgradeCheck -->|否| ValidateFiles
    ValidateFiles --> CleanTarget
    CleanTarget --> CopyFiles
    CopyFiles --> WriteManifest
    WriteManifest --> Return
```

**图源**
- [packages/assets/bin/sync.mjs:60-197](file://packages/assets/bin/sync.mjs#L60-L197)

**章节来源**
- [packages/assets/bin/sync.mjs:1-197](file://packages/assets/bin/sync.mjs#L1-L197)

### `extract` 命令详解

`extractAssets` 是一个面向 CS2 本地构建的离线提取流程。它只关注 `role: "main"` 的雷达概览 PNG，不提取武器与物品的 SVG 图标。

#### 输入选项

| 选项 | 作用 |
|---|---|
| `--cs2-root` | 指定 CS2 安装目录，用于查找 `pak01_dir.vpk` 与 `appmanifest_730.acf` |
| `--vpk` | 直接给出 VPK 文件路径 |
| `--steam-build-id` | Steam 数值构建 ID；若只用 `--vpk` 或缺失 appmanifest 时必须显式提供 |
| `--output` | 输出目录，最终写入 `assets-manifest.json` 与运行清单 |
| `--cli` | Source2Viewer-CLI 可执行路径，也支持 `SOURCE2VIEWER_CLI` 环境变量 |
| `--maps` | 逗号分隔地图 ID，默认使用 10 个竞技地图 |
| `--allow-unpinned-cli` | 跳过 Source2Viewer-CLI 精确版本检查 |

示例如下：

```text
npx cs2-assets extract --cs2-root "/path/to/Counter-Strike Global Offensive" --output ./extracted
npx cs2-assets extract --vpk "/games/csgo/pak01_dir.vpk" --steam-build-id 26879581 --output ./extracted
npx cs2-assets extract --vpk "./pak01_dir.vpk" --steam-build-id 26879581 --cli ./node_modules/.bin/Source2Viewer-CLI --output ./extracted --maps de_dust2,de_mirage
npx cs2-assets extract --cs2-root "/games/csgo" --output ./extracted --allow-unpinned-cli
```

#### VPK 与构建号定位

如果直接传入 `--vpk`，则强制要求 `--steam-build-id` 为数字。否则要求 `--cs2-root`，并按规则推导 `game/csgo/pak01_dir.vpk`。当未传 `steamBuildId` 时，依次尝试从安装目录上一层的 `appmanifest_730.acf` 和安装目录下的 `appmanifest_730.acf` 解析 `"buildid"`。无法得到数字构建 ID 时会抛出错误，提示显式传入 `--steam-build-id`。

#### CLI 版本锁定与历史快照

提取开始时先调用 `Source2Viewer-CLI --version`，并把返回值与 `toolchain.json` 中的 `version` 进行匹配。只有传入 `--allow-unpinned-cli` 时才绕过此检查。随后它会用 `--vpk_list` 列出 VPK 内文件，作为后续纹理映射的可用品质表。

对于 `--maps` 中的每个地图，提取步骤如下：

1. 从 `resource/overviews/<mapId>.txt` 读取概览文本；
2. 去除 UTF-8 BOM、回车换行与注释，再标准化结尾；
3. 解析出材质路径、坐标、缩放和垂直楼层信息；
4. 按 canonical 规则重新排序键并计算 `calibrationSha256`；
5. 用 `game-build=buildId` 的模式查询 `@cs2-toolkit/game-data` 历史快照；
6. 根据快照是否存在与哈希是否一致，标记 `verified`、`unverified-unknown-build` 或 `calibration-mismatch`；
7. 针对 `default` 与可能的 `lower` 楼层解析 vtex_c 纹理；
8. 解码为 PNG，检查 PNG 魔数和宽高；
9. 记录 VTK 原始文件的 sha256 与输出 PNG 的 sha256；
10. 写出文件名含 outputSha256 前缀的 PNG；
11. 向归档清单和运行清单追加对应条目；
12. 清理临时目录。

```mermaid
sequenceDiagram
    participant Caller as "用户或构建脚本"
    participant Extract as "extractAssets"
    participant GameRoot as "CS2 安装目录"
    participant GameData as "@cs2-toolkit/game-data"
    participant Cli as "Source2Viewer-CLI"
    participant Output as "输出目录"

    Caller->>Extract: "传入 cs2-root/vpk/steam-build-id/maps/output"
    Extract->>GameRoot: "定位 pak01_dir.vpk 与 appmanifest_730.acf"
    Extract->>Cli: "--version"
    Cli-->>Extract: "插件版本号"
    Extract->>GameData: "按精确 buildId 查历史快照"
    GameData-->>Extract: "地图校准信息或空"
    Extract->>Cli: "列举 VPK 文件"
    Cli-->>Extract: "可用纹理资源集合"
    loop 每张地图
        Extract->>Cli: "取出 resource/overviews/map.txt"
        Cli-->>Extract: "概览文本"
        Extract->>Extract: "解析并计算 calibrationSha256"
        Extract->>Cli: "解码 vtex_c 为 PNG"
        Cli-->>Extract: "PNG 二进制"
        Extract->>Output: "写入 maps/map/floor.png"
        Extract->>Output: "追加资产与运行清单条目"
    end
    Extract-->>Caller: "buildId、count、verificationSummary"
```

**图源**
- [packages/assets/bin/extract.mjs:1-195](file://packages/assets/bin/extract.mjs#L1-L195)
- [packages/assets/bin/extract.mjs:201-387](file://packages/assets/bin/extract.mjs#L201-L387)

#### 两种清单

`extract` 输出两份清单：

| 清单 | 名称 | 用途 |
|---|---|---|
| 归档清单 | `assets-manifest.json` | 描述 Valve 提取来源、版权、范围、buildId 和每个资源文件 |
| 运行清单 | `manifest.json` | 供运行时 `loadAssetProvider` 消费，包含 `schemaVersion`、`profile`、`buildId` 和 `maps` 等字段 |

归档清单要求 `sourceTier` 为 `valve-extracted`、`rightsHolder` 为 `Valve Corporation and applicable licensors`，并把 `coveredByToolkitCodeLicense` 设为 `false`。这意味着这些 PNG 不在 toolkit 代码许可范围内，而 TypeScript 代码本身采用 MIT OR Apache-2.0。

**章节来源**
- [packages/assets/bin/extract.mjs:1-387](file://packages/assets/bin/extract.mjs#L1-L387)

### `toolchain.json` 中 Source2ResourceFormat 工具版本的锁定意义

`toolchain.json` 通过 `valveResourceFormat.project`、`tool` 和 `version` 三个字段，把 `Source2Viewer-CLI` 的来源、名称和具体版本固化为构建依赖。这一设计有三层意义：

1. **可复现性**：同一份 VPK 与同一份游戏数据快照，在任何机器上都会使用预期版本的纹理解析器，降低因 CLI 行为差异导致的 PNG 尺寸或像素变化；
2. **可诊断性**：CLI 报错消息会把期望版本与实际 `--version` 输出都打印出来，便于快速定位上游工具更新带来的破坏性变更；
3. **可控降级策略**：`--allow-unpinned-cli` 只为临时兼容或 CI 调试放行，默认仍要求精确包含锁定版本号。

该对象也由 `cs2-assets` 帮助文本与版本校验分支共同消费，而不是由运行时包导入，因此其变更属于工具链发布边界，而非 API 发布边界。

**章节来源**
- [packages/assets/bin/toolchain.json:1-7](file://packages/assets/bin/toolchain.json#L1-L7)
- [packages/assets/bin/extract.mjs:10-18](file://packages/assets/bin/extract.mjs#L10-L18)
- [packages/assets/bin/extract.mjs:215-227](file://packages/assets/bin/extract.mjs#L215-L227)

### 校准校验报告

`extract` 每次处理一个楼层都会产生一个校验状态。CLI 最终汇总三类计数：

| 状态 | 触发条件 | 建议 |
|---|---|---|
| `verified` | 能命中 `game-data` 历史快照，并且从 VPK 解析出的 canonical 校准哈希完全相等 | 视为可信任的官方校准层 |
| `unverified-unknown-build` | 无法通过 buildId 解析到历史快照，或 snapshot 里没有该地图 | 不要盲目用于生产校验；应确认 `--steam-build-id`、VPK 版本、game-data 索引是否来自同一个构建 |
| `calibration-mismatch` | 历史快照存在且可解析，但 canonical 校准哈希不相等 | 通常意味着 VPK 纹理、游戏数据快照或工具链解析不一致，需要重建而非重试 |

校验状态会在 CLI 输出中以 `verified=`、`unverified-unknown-build=`、`calibration-mismatch=` 的形式汇总，并在有非 `verified` 项时列出所有 `mapId/floor (status)`。这使 `verify` 成为判断构建产物是否可进入下一步流程的断言层。

**章节来源**
- [packages/assets/bin/extract.mjs:201-387](file://packages/assets/bin/extract.mjs#L201-L387)
- [packages/assets/bin/cs2-assets.mjs:80-115](file://packages/assets/bin/cs2-assets.mjs#L80-L115)

### `checkMapAssetCompatibility()` 判定逻辑

该函数接收 `gameDataMap` 和一个可以是 `RadarAssetProvider` 或地图楼层记录的输入。它的目标是回答“这个地图的已加载资源是否与 game-data 定义的校准语义一致”，并返回 `verifiedAssets`。

判定流程如下：

```mermaid
flowchart TD
    Start["开始兼容性检查"]
    HasAssets{"gameDataMap 有 radarAssets？"}
    RequiredFloors["按 splitZ 决定 default 与 lower"]
    ResolveFloor["从 provider 或 records 获取 floor 资产"]
    IdentityCheck{"mapId/floor 一致？"}
    Dimensions{"宽高有效且等于 1024？"}
    Calibration{"calibrationSha256 合法？"}
    CalibrationMatch{"与 game-data 校准哈希相等？"}
    CustomOrigin{"origin 是否为 custom？"}
    OfficialConstraints{"official 资产是否满足 geometricTransform 与 vtexSha256 约束？"}
    OutputHash{"official 资产 outputSha256 是否可校验？"}
    ResultType{"custom-declared / semantic-match / strict-match / 不兼容"}
    End["返回 MapAssetCompatibilityResult"]

    Start --> HasAssets
    HasAssets -->|否| Incomplete1["状态 incomplete"]
    HasAssets -->|是| RequiredFloors
    RequiredFloors --> ResolveFloor
    ResolveFloor --> IdentityCheck
    IdentityCheck -->|否| Mismatch1["状态 mismatch"]
    IdentityCheck -->|是| Dimensions
    Dimensions -->|否| Incomplete2["状态 incomplete"]
    Dimensions -->|是| Calibration
    Calibration -->|否| Incomplete3["状态 incomplete"]
    Calibration -->|是| CalibrationMatch
    CalibrationMatch -->|否| Mismatch2["状态 mismatch"]
    CalibrationMatch -->|是| CustomOrigin
    CustomOrigin -->|是| VerifiedCustom["custom-declared，compatible"]
    CustomOrigin -->|否| OfficialConstraints
    OfficialConstraints -->|否| Mismatch3["状态 mismatch"]
    OfficialConstraints -->|是| OutputHash
    OutputHash -->|不等且可校验| Semantic["semantic-match，compatible"]
    OutputHash -->|相等| Strict["strict-match，compatible"]
    Semantic --> End
    Strict --> End
    VerifiedCustom --> End
```

| 判定阶段 | 不兼容原因 | 结果状态 |
|---|---|---|
| 缺少 `radarAssets` | game-data 中没有地图雷达元数据 | `incomplete` |
| game-data 缺少某个楼层的 `radarAssets` | 元数据不完整 | `incomplete` |
| 无法解析所需 floor 的 asset | 提供者中没有对应地图或楼层 | `incomplete` |
| 资产 identity 不符 | `mapId`/`floor` 不一致 | `mismatch` |
| 宽高非法 | width/height 不为有限正值 | `incomplete` |
| 宽高与 1024 或 game-data 期望不符 | 纹理比例不一致 | `mismatch` |
| `calibrationSha256` 缺失或非法 | 缺少哈希或不是标准 SHA-256 | `incomplete` |
| `calibrationSha256` 与 game-data 不一致 | 校准语义不一致 | `mismatch` |
| official 资产缺少或使用了非 `none` 的几何变换 | 形状变形不被接受 | `incomplete` 或 `mismatch` |
| official 资产的 `vtexSha256` 或 `pngSha256` 不一致 | 原始纹理或输出像素不匹配 | `mismatch` |
| official 资产 `outputSha256` 存在但与快照不一致 | PNG 字节内容与快照不同，但其他语义仍可解释 | `semantic-match` |

若至少一个楼层为 `custom`，只要其余约束成立就返回 `custom-declared`；若所有楼层都是 official 且最终字节校验通过，则返回 `strict-match`。这个五态模型让上层渲染系统可以根据 `compatible` 决定是否继续绘制，并区分“数据不完整”“哈希冲突”和“正式匹配”三种失败语义。

**章节来源**
- [packages/assets/src/compatibility.ts:1-208](file://packages/assets/src/compatibility.ts#L1-L208)

### 浏览器与 Node.js 双端图像加载实现

`SharedImageLoader` 是连接提供者与图像的中间层。它的职责不仅是下载一张图，还要保证多消费者共享、超时隔离和所有权清晰。

| 行为 | 实现要点 |
|---|---|
| 默认加载器 | `defaultBrowserImageLoader` 使用 `HTMLImageElement`；环境无 `Image` 时立即失败，提示注入自定义 `imageLoader` |
| 跨域策略 | 解析 `globalThis.location.href`，仅当 URL origin 与原站点不同时设置 `crossOrigin='anonymous'` |
| 解码时机 | 优先调用 `img.decode()`，浏览器不支持时回退直接 resolve |
| 超时 | 默认 15000ms，超过时间后拒绝 Promise，并清空 in-flight 记录 |
| 调用者取消 | `withCallerAbort` 只会取消等待当前用户的 Promise，不会中止共享底层下载 |
| 并发去重 | 相同 URL 的第一次请求写入 `inFlight`，后续使用者复用同一 Promise |
| 缓存 | LRU Map，默认最多 64 张图；`get` 时刷新最近使用位置 |
| 零缓存容量 | `maxCacheSize` 为 0 时禁用写入缓存，但仍保留 in-flight 去重 |
| 所有权 | 渲染器只能借用 `HTMLImageElement` 或 `ImageBitmap`，不得销毁或修改 |

Node.js 使用者应当通过 `options.imageLoader` 提供基于 `fetch`、`fs` 或缓冲流的 `Promise<RadarImageSource>`。由于默认实现依赖浏览器 API，直接在新实例中使用默认 `imageLoader` 可能立即失败。

```mermaid
classDiagram
    class SharedImageLoader {
        -number maxCacheSize
        -number timeoutMs
        -ImageLoadFunction loader
        -Map cache
        -Map inFlight
        +constructor(options)
        +load(url, signal) Promise
        +hasCached(url) boolean
        +cacheSize number
        +clear() void
        -putCache(url, image) void
    }

    class RadarAssetProvider {
        +buildId string
        +getMapAsset(mapId, floor) Descriptor
        +getItemIconAsset(itemId) IconDescriptor
        +loadImage(url, signal) Promise
    }

    class ImageLoadFunction {
        +(url, signal) Promise
    }

    SharedImageLoader ..> ImageLoadFunction : "代理实际下载"
    RadarAssetProvider --> SharedImageLoader : "创建并使用"
```

**图源**
- [packages/assets/src/image-loader.ts:1-223](file://packages/assets/src/image-loader.ts#L1-L223)
- [packages/assets/src/provider.ts:60-140](file://packages/assets/src/provider.ts#L60-L140)
- [packages/assets/src/types.ts:1-176](file://packages/assets/src/types.ts#L1-L176)

**章节来源**
- [packages/assets/src/image-loader.ts:1-223](file://packages/assets/src/image-loader.ts#L1-L223)
- [packages/assets/src/provider.ts:1-200](file://packages/assets/src/provider.ts#L1-L200)
- [packages/assets/src/types.ts:1-176](file://packages/assets/src/types.ts#L1-L176)

### AssetProvider 与 Manifest 机制

`createAssetProvider` 会把 manifests 的 `maps` 和 `icons` 构建为内部索引。它对 `buildId` 有两个强约束：必须是字符串，且不能为空或 `latest`；同时对 `coveredByToolkitCodeLicense` 强制要求为 `false`。这样做的目的是避免代码误用未声明版权边界的清单，以及避免隐式回退最新构建。

`loadAssetProvider` 适合部署场景：它根据 trimmd baseUrl 拉取远端运行时 `manifest.json`，并做一次 schema 校验。校验包括：

- 根必须是对象；
- `schemaVersion` 必须是 `1`；
- `profile` 必须是 `competitive` 或 `radar`；
- `buildId` 不能为空或 `latest`；
- `sourceTier` 必须为 `valve-extracted`；
- `rightsHolder` 必须是非空字符串；
- `coveredByToolkitCodeLicense` 必须为 `false`；
- `maps` 和 `icons` 必须都是数组；
- 雷达条目必须包含 `kind`、`role`、`id`、`floor`、`filePath`、`width`、`height`、`geometricTransform`、`outputSha256` 和合法的 `source.sha256`；
- 校验失败的条目会被丢弃，而不是让整个加载失败。

提供者返回的每张 map 资产包含以下关键信息：

| 字段 | 说明 |
|---|---|
| `mapId` / `floor` | 地图标识与楼层 |
| `url` | 经 baseUrl 拼接的资源地址 |
| `width` / `height` | 纹理尺寸，官方应为 1024×1024 |
| `origin` | 官方资产为 `official`，自定义覆盖为 `custom` |
| `outputSha256` | 输出 PNG 的 sha256 |
| `vtexSha256` | 官方资产来源纹理的 sha256 |
| `calibrationSha256` | 参与语义校验的校准哈希 |
| `geometricTransform` | 官方资产必须是 `'none'` |

内置清单常量 `COMPETITIVE_ASSETS_MANIFEST`、`BUILD_ID`、`COMPETITIVE_MAP_IDS` 和 `COMPETITIVE_ICON_IDS` 主要用于全量打包场景。`./manifest` 子路径导出这些轻量常量，供不需要完整运行时能力的构建工具使用。

**章节来源**
- [packages/assets/src/provider.ts:1-200](file://packages/assets/src/provider.ts#L1-L200)
- [packages/assets/src/manifest.ts:1-1176](file://packages/assets/src/manifest.ts#L1-L1176)
- [packages/assets/src/types.ts:90-176](file://packages/assets/src/types.ts#L90-L176)
- [packages/assets/constants.json:1-24](file://packages/assets/constants.json#L1-L24)

### 资产清单字段与溯源信息

运行时 `manifest.json` 与提取归档清单 `assets-manifest.json` 承担不同职责，但它们共享相同的溯源约定。归档清单由 JSON Schema 定义，关键字段如下：

| 顶层字段 | 值约束 | 溯源意义 |
|---|---|---|
| `buildId` | 正则 `^[0-9]+$` | 唯一对应一次 CS2 构建 |
| `sourceTier` | 字符串字面量 `valve-extracted` | 说明资源来自 Valve 游戏包提取流程 |
| `rightsHolder` | 字符串字面量 | 明确版权归属方 |
| `coveredByToolkitCodeLicense` | 布尔字面量 `false` | 排除打包 PNG/SVG 的 toolkit 代码许可证范围 |
| `scope` | 非空字符串 | 描述本次资源集合的范围 |
| `assets` | 非空数组 | 每个元素要么是雷达资源，要么是对话框或物品图标资源 |

单个雷达资产的必填字段包括 `buildId`、`kind`、`id`、`role`、`source`、`outputPath`、`outputSha256`、`width`、`height`、`floor`、`geometricTransform` 和 `calibrationSha256`。其中：

- `kind` 必须是 `radar`；
- `role` 限定为 `main`、`alternate`、`historical`、`spectator`、`placeholder`、`volume`；
- `source` 包含 `vpkPath`、`path` 和 `sha256`；
- `geometricTransform` 被限制为字符串字面量 `none`；
- `floor` 可以是 `default`、`lower` 或 `null`；
- `calibrationSha256` 可以是 64 位十六进制字符串或 `null`；
- `sha256`、`outputSha256` 必须为小写十六进制 SHA-256。

运行时清单则强调 `schemaVersion`、`profile`、`buildId`、`sourceTier`、`rightsHolder`、`coveredByToolkitCodeLicense`、`maps` 和 `icons`。这种分离使得运行时加载器只需关心可用资源 URL 与 hash，而构建审计工具可以查看完整的 VPK 溯源。

**章节来源**
- [schemas/assets-manifest.schema.json:1-185](file://schemas/assets-manifest.schema.json#L1-L185)
- [packages/assets/bin/extract.mjs:300-360](file://packages/assets/bin/extract.mjs#L300-L360)
- [packages/assets/src/provider.ts:140-200](file://packages/assets/src/provider.ts#L140-L200)

## 依赖分析

包的直接运行时依赖只有 `@cs2-toolkit/game-data`；CLI 使用 Node.js 内置模块。

```mermaid
graph LR
    Subpackage["@cs2-toolkit/assets"]
    GameData["@cs2-toolkit/game-data"]
    NodeCrypto["node:crypto"]
    NodeFs["node:fs"]
    NodeChild["node:child_process"]
    NodeOs["node:os"]
    ExternalCli["Source2Viewer-CLI"]

    Subpackage --> GameData
    Subpackage --> NodeCrypto
    Subpackage --> NodeFs
    Subpackage --> NodeChild
    Subpackage --> NodeOs
    GameData --> ExternalCli
```

**图源**
- [packages/assets/package.json:40-60](file://packages/assets/package.json#L40-L60)
- [packages/assets/bin/extract.mjs:1-15](file://packages/assets/bin/extract.mjs#L1-L15)
- [packages/assets/bin/sync.mjs:1-5](file://packages/assets/bin/sync.mjs#L1-L5)

依赖关系具有明确的单向边界：

- `sync` 不依赖 `game-data`，也不调用外部 CLI；
- `extract` 是唯一同时依赖 `game-data` 和 `Source2Viewer-CLI` 的路径；
- `game-data` 的历史快照查询只做 exact `gameBuild` 匹配，不会隐式降级到 `latest`；
- 运行时 `RadarAssetProvider` 与 `game-data` 之间只通过兼容性函数建立语义对照。

**章节来源**
- [packages/assets/package.json:40-60](file://packages/assets/package.json#L40-L60)
- [packages/assets/bin/extract.mjs:245-260](file://packages/assets/bin/extract.mjs#L245-L260)

## 性能考虑

图像加载器的设计刻意避免每帧重复解码或重复网络请求：

1. **并发去重**：同一 URL 的多次调用共享同一个 in-flight Promise；
2. **LRU 缓存**：默认最多 64 条记录，频繁访问的地图层级会保持在内存末尾；
3. **调用者隔离取消**：AbortSignal 只影响当前等待 Promise，不会中断其他消费者共享的下載；
4. **可配置超时**：默认 15 秒，适用于弱网加载场景，超时后清除 in-flight 记录以便下次重试；
5. **按需解码**：浏览器支持 `decode()` 时先完成图片解码，可减少后续绘图时的突发延迟；
6. **零缓存模式**：`maxCacheSize` 设置为 0 时可禁用持久缓存，有利于内存敏感或短生命周期页面；
7. **只读资源**：提供者返回的图片元素归属 Provider 缓存，渲染层只做借用，避免随机销毁导致的其他使用者挂起；
8. **同步批量复制**：`sync` 在全部验证完成后一次性拷贝与清理，避免部分写入导致的目标目录处于中间状态；
9. **仅提取雷达 PNG**：`extract` 不处理 70 个物品图标 SVG，因此体积和 I/O 显著小于全量 competitive profile。

对于大量地图的场景，应在应用启动阶段使用 `preloadMapAssets(provider, mapDef)` 提前获取 `mapId`、楼层和图片资源，而不是在渲染过程中串行等待。

**章节来源**
- [packages/assets/src/image-loader.ts:1-223](file://packages/assets/src/image-loader.ts#L1-L223)
- [packages/assets/README.md:60-90](file://packages/assets/README.md#L60-L90)

## 故障排查

| 现象 | 可能原因 | 排查方法 |
|---|---|---|
| `build not matched` 或校验失败 | VPK、game-data 快照和 Source2Viewer-CLI 来自不同构建 | 显式传入 `--steam-build-id`；确认 `assets-manifest.json.buildId` 与 CS2 构建一致；核对 `extract` 输出的 `calibrationSha256` 与游戏数据快照 |
| `Source2Viewer-CLI version mismatch` | 环境中安装的 CLI 与 `toolchain.json` 不一致 | 使用 `--cli` 指定锁定版本工具，或临时使用 `--allow-unpinned-cli` 并修复工具链 |
| `pak01_dir.vpk not found` | CS2 路径不正确或目录结构不符合预期 | 检查 `--cs2-root` 是否能找到 `game/csgo/pak01_dir.vpk` |
| `Could not read numeric buildid from appmanifest_730.acf` | 缺少 appmanifest 或其格式不符 | 改用 `--vpk` 并显式传 `--steam-build-id` |
| `Missing value for flag` | 标志缺少值或下一个参数本身以 `--` 开头 | 检查命令中 `--key` 后面确实紧跟有效值 |
| `Unexpected argument` | 出现了未被识别的位置参数 | 确认只使用 `--name value` 形式 |
| `Sync --source and --target cannot be the same directory or nested inside each other` | 源目录与目标目录重合或包含 | 分别使用不同的输出目录，例如 `public/assets/cs2` |
| `Invalid sync profile` | profile 不是 `radar` 或 `competitive` | 使用支持的 profile 名称 |
| `Cannot upgrade a radar source manifest to competitive` | radar 清单不能向上扩展图标范围 | 切换到 source 中包含 full competitive 资源，或在提取流程中生成独立清单 |
| `Invalid source manifest.json` | 源清单缺少 `maps` 或 `icons` | 检查 CLI 同步或 extract 生成的清单结构 |
| `Source asset SHA-256 mismatch` | `files` 中的实际文件与清单中的 `outputSha256` 不一致 | 重新生成 `files` 或检查是否有手动修改 |
| `Invalid source path` / `Path traversal detected` | 清单中出现绝对路径、Windows 反斜杠、`..` 或越界路径 | 检查清单的 `filePath` 是否只在 `maps/` 或 `icons/` 下 |
| `Expected PNG signature` / `Expected 1024x1024 radar PNG` | VPK 纹理损坏、工具链解码错误或地图不可用 | 检查 `--maps` 列表、`Source2Viewer-CLI` 版本和 VPK 完整性 |
| 运行时报错找不到清单 | 部署目录没有 `manifest.json` 或 baseUrl 拼接失败 | 使用 `loadAssetProvider({ baseUrl })` 并确保目录结构与清单中 `maps.filePath` 一致 |
| 运行时报错 `must bind to an explicit buildId snapshot` | 传入清单的 `buildId` 为空或为 `latest` | 使用 `sync` 或 `extract` 输出的固定 buildId 清单 |
| 运行时报错 `must explicitly declare coveredByToolkitCodeLicense: false` | 清单未声明版权边界 | 使用工具生成的清单，不要在发布前手工移除该字段 |
| 加载图片抛 `HTMLImageElement is not available` | 当前 Node.js 环境使用默认浏览器加载器 | 在 `CreateAssetProviderOptions.imageLoader` 中提供 Node 可用实现 |
| `Image load timed out after ...` | 网络或静态服务器过慢 | 调大 `imageTimeoutMs`，检查 CDN、代理和相对路径是否正确 |

`extract` 的非 `verified` 条目还会以 `mapId/floor (status)` 的形式列明具体楼层，可以直接定位哪张地图的哪个楼层无法通过校准校验。`sync` 的错误则集中在路径安全和素材一致性方面，适合在提交仓库前用构建脚本提前拦截。

**章节来源**
- [packages/assets/bin/cs2-assets.mjs:20-132](file://packages/assets/bin/cs2-assets.mjs#L20-L132)
- [packages/assets/bin/sync.mjs:60-197](file://packages/assets/bin/sync.mjs#L60-L197)
- [packages/assets/bin/extract.mjs:201-387](file://packages/assets/bin/extract.mjs#L201-L387)
- [packages/assets/src/provider.ts:140-200](file://packages/assets/src/provider.ts#L140-L200)
- [packages/assets/src/image-loader.ts:1-120](file://packages/assets/src/image-loader.ts#L1-L120)

## 结论

`@cs2-toolkit/assets` 用清晰的边界把“静态素材管理”“VCK 提取”“构建溯源”“语义兼容”和“跨端图像加载”整合为一个包。它的核心思想是：**构建产出必须可验证，运行期必须绑定明确 buildId，运行时必须把图片资源所有权交给提供者，地图像素与 game-data 校准必须一致**。

对于生产环境，推荐的工作流是：

1. 使用 `cs2-assets extract` 从准确的游戏构建与 VPK 中提取雷达 PNG；
2. 依据 `toolchain.json` 锁定工具链版本；
3. 检查 `verified` 与 `calibrationSha256`；
4. 使用 `sync` 把经过验证的 radar 或 competitive 素材复制到静态目录；
5. 用 `loadAssetProvider` 拉取部署清单，再用 `preloadMapAssets` 与 `checkMapAssetCompatibility` 完成启动期验证；
6. 仅在确有需要时使用 `--allow-unpinned-cli`，并在工具链稳定后再恢复到精确版本锁定。