# CS2 Toolkit — 架构与迁移规格书（v1.0 冻结基线）

> **状态**：v1.0 正式冻结架构基线  
> **适用范围**：服务于 `Mizar`、`cs2-demo-analysis-kit`（DAK）、`cs2-roundsense`、`RivalHub`、`cs2-demo-format`（`cs2df`）及第三方 CS2 开发者的跨仓库公共基础设施（`cs2-toolkit`）。  
> **非目标（Non-Goal）**：本规格书约束的是架构边界、数据契约、许可证与素材合规红线，以及各阶段的验收与停止条件；**不提前锁死**后续各模块的具体 API 设计或实现细节。

---

## 1. 核心目标与第一性原理

当前 CS2 生态在单仓库内的模块化已经相当成熟（DAK、Mizar、RoundSense 各自均已拆包），真正的痛点是**同一套游戏事实与通用能力在多个仓库间各自漂移**（地图校准、武器与经济常数、雷达绘制、GSI 接收、Tauri 原生集成），且持续拆分小仓库会迅速击穿个人维护的注意力上限（3–5 个主仓库）。

本方案确立五条第一性原理：

1. **产品独立，底座收敛**：4 个主产品与 2 个专业原生运行时（`cs2df`、`cs2-headless-observer`）保持独立仓库；跨产品共享底座统一收敛至唯一的 `cs2-toolkit` Monorepo。
2. **按层实现语言中立，不搞“全盘 Rust 化”**：每一层落在跨语言摩擦成本最低的介质里——游戏事实用 JSON，轻量规则用 TS + 共享测试样本，重计算与 OS 原生能力用 Rust，2D 雷达绘制保留 Canvas / WebGL。
3. **减法优先，官方已有不再造轮子**：Valve 官方已经提供的事实直接消费（因此 `cs2-c4-damage` 正式退役）；任何公共模块的迁入，只有当消费仓库中**删除了旧重复代码**才算真正完成。
4. **历史数据保真**：实时产品消费最新规则，历史分析产品（DAK、RivalHub）必须能按比赛时期解析历史快照，且绝不拿静态规则覆盖 Demo 已记录的客观事实。
5. **证据驱动与可取消机制**：任何 Rust 化或共享 crate 提案（特别是 Track 4、Track 5），如果基准测试或源码审计证明净收益不足，**允许正式取消**，绝不为统一而迁移。

---

## 2. 生态仓库拓扑与归属

| 仓库 | 定位 | 许可证边界 | 本次规划动作 |
| --- | --- | --- | --- |
| **`cs2-toolkit`**（新建） | 跨产品 CS2 开发者基础设施 Monorepo | **`MIT OR Apache-2.0`**（仅限自有代码；素材严格分离） | 承接版本化游戏事实、雷达渲染核、GSI/经济底座，以及经验证的 Rust 计算/原生系统层 |
| **`Mizar`** | 实时观战与赛事制播 | 保持 `AGPL-3.0` | 消费 `game-data`、`radar`、`gsi` 及（待验证的）`desktop`；OBS 编排、节目包与品牌资产留在 Mizar |
| **`cs2-demo-analysis-kit`（DAK）** | 赛后分析与战术研究 | 保持现状（`@cs2dak/*` 为 `MIT`，`apps/dak-studio` 为 `AGPL-3.0-only`） | 消费 `game-data`、`radar`、`economy`；作为 Rust 空间引擎的首个性能基准与验证宿主 |
| **`cs2-roundsense`** | 玩家局内经济助手 | 保持 `MIT` | 剥离确定性经济规则与 GSI 协议；职业拟合购买策略与玩家 HUD 留在 RoundSense |
| **`RivalHub`** | 赛事运营与数据平台 | 保持 `AGPL-3.0` | 消费 `game-data` 与 `radar`；赛事业务、数据库与 Next.js 后端保持独立 |
| **`cs2-demo-format`（`cs2df`）** | 离线 Demo Rust 导出 CLI | 保持 `MIT` | 保持独立仓库，后续按需消费 `game-data` 快照 |
| **`cs2-headless-observer`** | GOTV 实时采集原生运行时 | 保持 `AGPL-3.0` + Steamworks 例外 | 保持独立仓库（原生 DLL 与 Steamworks 生命周期独立） |
| **`cs2-c4-damage`** | 独立 C4 伤害预测库 | 保持 `Apache-2.0` 归档 | **正式退役**（官方字段已满足需求，不迁入 toolkit） |

> 注：`@cs2dak/tournament` 目前仅在公共包清单中登记，暂不列入本次迁移任务，未来有明确独立复用需求时再评估。

---

## 3. 技术架构：语言中立四级阶梯

所有模块按性能收益、跨语言漂移成本与分发成本落入以下四层，且**各模块必须可独立安装消费**（例如：只查武器价格的网页绝不拉取 WASM 或 React；只用 Rust 做空间计算的开发者绝不需要安装 Node.js）。

| 层级 | 介质与实现 | 适用模块 | 多语言接入方式 | 设计依据 |
| --- | --- | --- | --- | --- |
| **L1 数据中立** | 版本化 `JSON` + `JSON Schema` | 地图、校准参数、楼层 Z 轴阈值、武器 ID/别名/价格/击杀奖励、经济常数 | 零依赖 TS 包；按需代码生成 Rust/Python 结构 | 数据本身天然跨语言，零 FFI / 零二进制分发税 |
| **L2 语义中立** | 明确算法规范 + 跨语言 Golden Fixtures + 轻量 TS 实现 | 坐标投影、简单经济公式、GSI 校验与接收器 | npm 直接安装；其他语言通过共享测试样本对齐一致性。**是否升级到 L3 取决于实际算法复杂度与跨语言维护成本，而非固定语言数量** | 微秒级计算若强行套 WASM/FFI，跨边界开销反而大于计算本身 |
| **L3 实现中立** | **Rust Crates**（粗粒度批量接口） | BVH 碰撞与批量射线、Nav Mesh 查询、热力图/覆盖场栅格、回放流解码、Steam/窗口/DPI/GSI-CFG 桌面集成 | Tauri 2 宿主（Mizar / RoundSense）直接 `Cargo.toml` 依赖（零 FFI）；离线批处理走 CLI；**仅在出现明确外部消费者时**按需提供 `NAPI-RS` / `wasm-bindgen` / `PyO3` | 单次计算耗时远大于跨边界开销，或直接复用 Tauri 2 原生运行时 |
| **L4 进程中立** | 独立可执行文件 / CLI / JSONL | `cs2df`、`cs2-headless-observer`、未来 `gsi-recorder` | 文件、stdin/stdout、JSONL 流 | 最干净的跨语言隔离边界 |

### 雷达渲染层边界
2D 雷达保持 **TypeScript + Canvas / WebGL**（浏览器底层已是 C++/GPU 加速），不强行重写为全 Rust GPU 引擎：
- **核心抽象**：**数据源无关、时间显式传入、绘制行为可复现**（同时适配实时观战、离线回放、静态截图与战术板）。
- **状态切分**：公共雷达包负责**渲染资源内部状态**（Canvas/WebGL 生命周期、纹理与图标缓存、尺寸管理、绘制逻辑与可选插值工具），**不负责**业务与时钟状态（Mizar 比赛生命周期、RivalHub 重连状态、DAK 回放时钟或战术分析计算）。
- **资源注入可插拔**：渲染核必须允许宿主自行注入底图、图标和加载器（同时支持开箱即用的独立素材包与自定义覆盖），不为素材问题建设独立 CDN 或复杂资产平台。
- **Adapter 归属宿主**：DAK 专用 Demo adapter 留在 DAK，Mizar 专用实时 adapter 留在 Mizar，`cs2-toolkit` **严禁反向依赖** `@cs2dak/*` 或 `@mizar/*`。

---

## 4. Game Data 架构：版本化与事实边界（P0）

### 4.1 三轴版本模型（兼容实时与历史比赛）
`game-data` 不能只有一份可变的最新数据，否则 Valve 每次调整枪价、连败奖励或重制地图（如 Train、Cache），都会静默破坏 DAK 与 RivalHub 的历史 Demo 分析。

为避免元数据膨胀，版本体系收敛为**三个正交维度**：

1. **`packageVersion`**（SemVer）：npm / Cargo 软件包自身的发布版本。
2. **`schemaVersion`**（整数）：JSON 数据结构的契约版本（仅在破坏性结构变更时递增）。
3. **不可变数据快照（`revision` + `effectiveFrom` / `gameBuild` + `provenance` / `hash`）**：
   - 仅当 Valve 游戏事实实际发生变化时新增快照，不因无关小补丁全量复制数据库。
   - 地图校准与雷达底图的兼容关系直接通过资源清单中的 `revision` / `hash` 表达，不再额外增设第四个版本轴。
   - **第一版边界**：**只建立支持历史版本的机制与当前基准快照，不回溯 CS2 开服以来的全部历史数据**；后续按 DAK / RivalHub 实际分析需求按需补充历史快照。

**解析与防伪精确规则**：
- **已知游戏版本时**：无论实时还是历史产品，均优先匹配对应的数据快照；**已知 Build 但找不到对应快照，不等于版本未知**，需显式区分状态。
- **实时产品未知游戏版本（如 CS2 刚更新、toolkit 尚未跟进，或观战服版本与本地不一致）**：允许回退到当前包内最新快照，但必须在结果元数据中显式标注为回退匹配，**不能宣称精确匹配**。
- **历史 Demo 约束**：比赛日期不一定精确等同服务器游戏版本，当前基准快照不可默认适用于更早比赛；无法确定规则时期时显式标记 **`unknown`**，且地图校准与底图版本不匹配时不得静默混用最新底图。
- **修订与事实保护铁律**：发现旧快照数据错误时发布可追溯修订，不静默覆盖；对 Demo 内已经记录的客观经济数据，**严禁用静态规则重新推算并覆盖原始事实**。

### 4.2 严格区分“客观游戏事实”与“产品研究/策略”
`game-data` 只收容游戏客观事实与经验证的机制常数；策略阈值、研究模型和赛事配置留在各自产品：

| 归属 `game-data`（客观事实） | 留在外部（计算 / 策略 / 产品配置） |
| --- | --- |
| 武器/道具标准 ID、GSI 名称、别名、分类 | 全起 / 半起 / 强起分类阈值（分析层或策略层） |
| 官方购买价格、击杀奖励、装备携带上限 | 下回合现金预测与购买合法性计算（`packages/economy`） |
| 连败奖励表、下包/拆包/回合胜负收益常数 | CT 是否买头盔、道具优先级、职业习惯拟合（RoundSense Policy） |
| 官方地图 ID、坐标校准、楼层 Z 轴分界、Active Duty 地图池 | 赛事自定义地图池（RivalHub）、默认站位 / 战术角色 / 报点研究模型（DAK） |

所有数据条目标注来源层级（`valve-extracted` / `verified-mechanic` / `community-maintained`），避免混淆权威性与更新周期。

---

## 5. 许可证与素材合规红线（P0）

### 5.1 代码许可与轻量迁入核对
- `cs2-toolkit` 所有自有代码采用 **`MIT OR Apache-2.0`** 双许可（根目录放置 `LICENSE-MIT` 与 `LICENSE-APACHE`），符合 Rust 生态惯例，同时兼容 MIT 与 AGPL-3.0 下游产品。
- 下游产品保持原有许可证不变（Mizar、RivalHub、DAK Studio 保持 `AGPL-3.0`；RoundSense、`cs2df`、`@cs2dak/*` 保持 `MIT`）。
- **轻量迁入核对（从 AGPL 仓库如 Mizar 抽离代码前执行，无需引入企业级 CLA）**：
  1. 确认待迁代码由你本人独立编写（拥有完整重新授权权利），或清晰衍生自宽松许可代码；
  2. 保留第三方宽松许可代码的原始署名（如参考自 `M3MONs/CS2-HUD` 的雷达 rAF/平滑机制，在 `THIRD-PARTY-NOTICES.md` 保留其 MIT 声明）；
  3. 权利状态不明的代码**一律不迁入**，需要时独立重写。

### 5.2 游戏素材与第三方资源隔离
**硬约束**：代码许可证（`MIT OR Apache-2.0`）永远不覆盖 Valve 游戏美术资产或第三方赛事素材；**仅附带 `NOTICE` 文件并不等于获得第三方素材的分发授权**。

| 素材类别 | `cs2-toolkit` 处理策略 |
| --- | --- |
| 自绘矢量图形 / 程序化 Canvas 绘制 | 直接随代码以 `MIT OR Apache-2.0` 分发 |
| 明确拥有开源许可的素材（如 OFL 字体、MIT 图标） | 保留原许可与署名后分发 |
| Valve / CS2 官方提取素材（雷达底图、`vsvg_c` 武器图标） | **核心 `game-data` 保持纯 JSON**；为照顾未安装 CS2 的消费者（RivalHub、DAK、网页端），**允许在独立的 `assets` / 雷达默认素材包中沿用 Mizar 现有模式集成随包底图与图标**，同时配套本地 VPK 提取脚本；每份素材记录 `buildId` 与 SHA-256 provenance，并在 `ASSETS-NOTICE.md` 中明确排除出 `MIT OR Apache-2.0` 代码许可 |
| 赛事品牌资产（ESL 字体、战队 Logo、内置音乐）及权利不明的第三方图（如 LexoRadar `overlay4.zip` 来源的 `playerBg.png`、`shootFire.png`） | **严禁迁入 `cs2-toolkit`**。迁移雷达前必须替换掉权利不明的素材（具体采用程序化 Canvas、原创 SVG 或其他方案由实现阶段决定，架构不提前锁死） |

---

## 6. Monorepo 目录演进（按需生长，不建空壳）

### 6.1 Day-1 极简初始化骨架
初始化阶段只建工程底座，**不建任何空包、空 crate 或多余发布流水线**；`data/`、`schemas/`、`packages/game-data/` 等目录随 Track 1 调查结果落地时再创建：

```text
cs2-toolkit/
├── .github/
│   └── workflows/
│       └── ci.yml
├── README.md
├── SPEC.md
├── AGENTS.md
├── LICENSE-MIT
├── LICENSE-APACHE
├── THIRD-PARTY-NOTICES.md
├── ASSETS-NOTICE.md
├── .gitignore
├── package.json
└── pnpm-workspace.yaml
```

### 6.2 稳态扩展结构（仅在出现真实消费者时追加）
- `packages/{game-data, assets, radar, gsi, economy}`：随 Track 1–3 按需加入。
- `crates/{game-data, spatial, desktop}` + 根目录 `Cargo.toml`：仅在进入 Track 4 / Track 5 或出现真实 Rust 消费者时引入。
- `bindings/{wasm, napi, python}`：**仅在有明确非 Rust 消费者时**建设，每个目标语言统一维护一个绑定入口，不为每个 crate 各自建绑定工程。
- `tools/`：本地 VPK 提取工具、`gsi-recorder`、统一性能基准套件。

---

## 7. 工程护栏、CI 策略与跨仓库迁移闭环

### 7.1 防膨胀护栏（停止条件）
- **不收容产品业务逻辑**：不放 Mizar OBS 编排、RivalHub 报名/数据库模型、DAK Studio 工作台状态、RoundSense 购买策略。
- **不强抽跨产品 React UI**：`kill-feed`、`scoreboard`、`loadout` 受各产品视觉规范强约束，只共享纯数据模型与 ViewModel。
- **信息可见性边界**：经济计算为纯函数，严禁将 Mizar 观战双边数据混入 RoundSense 普通玩家视角。
- **时间域隔离**：离线 Demo tick、GOTV 事件时间、GSI 接收时间与节目播出时间保持显式独立类型，不强行合并为单一时钟。

### 7.2 按依赖影响面触发的 CI
- **避开 GitHub Actions `paths` 陷阱**：不对必需检查使用 workflow 级 `paths` 过滤（被跳过的 workflow 会永久停在 Pending 并阻塞 PR 合并）。
- **按依赖影响范围执行**：通过统一入口计算变更影响面（例如修改 `data/*.json` 时，必须同时触发 Schema 校验、TS 测试，以及未来依赖该 JSON 生成的 Rust 验证）。
- **Day-1 轻量 CI**：初期只跑基础格式/lint 与结构检查；随 `game-data` 落地再补 Schema 校验、快照一致性检查、TS 单测及 `pnpm pack` 消费者冒烟测试。

### 7.3 跨仓库迁移 7 步闭环
公共包绝不以“在 `cs2-toolkit` 内部跑通测试”作为完成标志，必须走完真实下游闭环：
1. 核对原实现行为、边界条件与许可/素材来源；
2. 在 `cs2-toolkit` 中实现并沉淀 Golden Fixtures；
3. 打包候选制品（`pnpm pack` tarball / 本地 crate）并跑独立消费者冒烟测试；
4. 在真实下游仓库（Mizar / DAK / RoundSense / RivalHub）中集成验证；
5. 发布正式版本，下游仓库锁定精确依赖版本；
6. **删除**下游仓库中的旧重复实现、过时资源与冗余底层单元测试，**但必须保留产品级集成与行为回归测试**（公共库正确不等于产品集成正确）；
7. 对已有公开 npm 包（如 `@mizar-hud/radar-view`、`@cs2dak/maps`），保留历史发布版本（不删包），明确采用薄转发过渡或冻结声明，不永久维护两套实现。

---

## 8. 依赖驱动路线图与弹性验收标准

各 Track 按**实际依赖关系**并行推进，互不强行阻塞：

| Track | 范围 | 前置依赖 | 验收与停止标准（Exit Criteria） |
| --- | --- | --- | --- |
| **Track 0：退役与清理** | 正式退役 `cs2-c4-damage`；盘点现有公开包清单 | **无**（不阻塞 Track 1） | **Mizar 切换官方字段 + 删除旧 C4 预测链路与资源 + 保留 npm 历史版本 + GitHub 仓库 Archive** |
| **Track 1：`game-data`（P0）** | 落地 `data/`、`schemas/` 与 `packages/game-data/`；实现三轴版本化快照（地图校准采用 0–1 归一化交换语义 + 参考像素换算，DAK 96px 越界容忍保留为调用方绘制策略）、武器与经济常数 | 仓库初始化完成 | 至少 **2 个真实消费者**切到 `@cs2-toolkit/game-data`，通过 tarball 冒烟测试，并删除旧重复常量表 |
| **Track 2：`radar`（P1）** | 移除权利不明素材（`playerBg.png`、`shootFire.png`）并改为原创绘制；解耦渲染核与宿主时钟/Adapter，支持资源注入与独立素材包；以 `MIT OR Apache-2.0` 发布 | Track 1（地图校准契约） | **Mizar 与 RivalHub 完成迁移且直播行为零回归即形成首个闭环**；DAK 在兼容性验证通过后随后迁移并删除重复绘制逻辑 |
| **Track 3a：`gsi`（P1）** | 收敛 Mizar `telemetry-gsi` 与 RoundSense `gsi-protocol` 的公共接收、认证、录制与原始协议校验层 | **无**（可独立于 `game-data` 开展） | 通过 Golden Fixtures 校验，至少 2 个真实消费者切换并删除重复接收器代码 |
| **Track 3b：`economy`（P1）** | 将 RoundSense 确定性经济规则引擎与购买策略解耦，独立发布 | Track 1（经济规则常数） | 规则层与策略层边界清晰，具备跨语言测试样本，支持 Mizar / DAK 复用 |
| **Track 4：`crates/spatial`（P2）** | 先在 DAK 建立真实负载性能基线（耗时、内存峰值、边界拷贝与分发成本），定位真实热点后再决定是否 Rust 化 | **性能基线前置门禁**（可提前测，不必等 Track 1） | 在真实 DAK 负载上以**端到端净收益**证实价值且与原 TS 数值一致——**若实测无明显端到端净收益，则正式取消该 Rust 化提案** |
| **Track 5：`crates/desktop`（P2）** | 审计 Mizar 与 RoundSense 的 `src-tauri` 原生代码（Steam 发现、CS2 窗口/DPI、GSI CFG 安装） | **重复边界审计门禁**（独立开展） | 证实重复边界值得跨仓维护并被两个 Tauri 2 宿主复用——**若重合度过薄，则正式取消或缩减范围** |
