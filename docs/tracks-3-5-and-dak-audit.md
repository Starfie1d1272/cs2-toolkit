# Track 3–5 跨仓审计收敛与 DAK 专项适配基线

> **状态**：**调研与架构裁决已收敛**——作为 `cs2-toolkit` 路线重排、Track 3a 实施与结案、DAK 专项适配及生态其他仓库领域 Issues 规划的正式依据；长期架构红线以 [SPEC.md](../SPEC.md) 为准。  
> **文档性质**：历史跨仓审计与路线裁决记录；当前公开 API 与接入方式以 [packages/gsi/README.md](../packages/gsi/README.md) 等各包 README 为准，长期规范以 [SPEC.md](../SPEC.md) 为准。
> **规范依据**：[SPEC.md](../SPEC.md)、[AGENTS.md](../AGENTS.md)、[track-1-game-data-design.md](./track-1-game-data-design.md)、[track-2-radar-design.md](./track-2-radar-design.md)  
> **上游已完成状态**：Track 0 退役完成；Track 1（`@cs2-toolkit/game-data@0.1.1`）已闭环；Track 2B/2C（`@cs2-toolkit/assets@0.1.0`、`@cs2-toolkit/radar@0.1.0`）已正式发布（2D 已完成）；Track 3a（`@cs2-toolkit/gsi@0.1.0`）已正式发布并完成双仓迁移闭环（Mizar #1072、RoundSense #30 已合并）。  
> **更新日期**：2026-11-30

---

## 1. 总体裁决与三轨推进节奏

基于对 `cs2-toolkit`、`Mizar`、`cs2-roundsense`、`cs2-demo-analysis-kit`（DAK）、`cs2-demo-format`（`cs2df`）五仓的只读源码实查，以及 267 场赛事包 + 12 场原始 `.dem` 的经济实证，原 SPEC 中 Track 3a / 3b / 4 / 5 与 DAK 接入的裁决高度收敛：

| 轨道 / 专项                            | 最终裁决                      | 核心依据                                                                                                                                                                                         | 下一步归属                                                                                   |
| -------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| **Track 3a（`@cs2-toolkit/gsi`）**     | **已完成（`0.1.0` 已闭环）**  | 存在 Mizar + RoundSense 双真实消费者，零依赖双入口已净删两仓重复协议/解析代码并统一 Valve GSI 协议演进                                                                                           | **已完成**：toolkit #17/#18 + `gsi-v0.1.0`；Mizar #1072 & RoundSense #30 已合并              |
| **Track 3b（`@cs2-toolkit/economy`）** | **缩减范围 · 暂缓独立发包**   | `game-data@0.1.1` 已消除 ~80% 重复，当前仅 RoundSense 有可删代码（其他仓减法为 0）；已实证打通连败赢回合降档规则                                                                                 | RoundSense 内部先解耦 `src/mechanics/`；`cs2-toolkit` 留档待第二消费者                       |
| **Track 4（`crates/spatial`）**        | **No-Go · 改道 DAK 内部优化** | DAK 为唯一消费者且非 Tauri 2 宿主（`pywebview` + Web Worker + Node CLI），无法享零 FFI 红利；现役 TS 有 2 个正确性 Bug 与明显数据结构低效，且尚无耗时/内存基线                                   | **并入 DAK 专项**（修 Bug → B0 基线 → B1 扁平 TypedArray 纯 TS 优化 → 实测裁决）             |
| **Track 5（`crates/desktop`）**        | **正式取消（No-Go）**         | 两仓 `src-tauri` Rust 代码仅重合 90–150 行，原假设的 Steam 发现与 GSI CFG 在 Rust 侧均为 **0 行**（Mizar 用 PowerShell，RoundSense 用 Node/TS）；引入首个 Rust Workspace + Windows CI 净收益为负 | **取消 Rust crate**；将 Steam/CS2 发现 + 结构化 VDF 解析 + GSI CFG 冲突检测改道 Node/TS 评估 |
| **Track 2E（DAK 雷达与底图迁移）**     | **Go · 整合为 DAK 专项**      | 10/10 地图校准与 3/3 楼层阈值完全一致，可删约 3.6 MB 冗余底图与旧 DOM/SVG 动态雷达；以真实 Demo 反哺 `@cs2-toolkit/radar@0.1.1`                                                                  | **DAK 专项适配**（与 Track 4 合并统筹，分阶段推进）                                          |

由此确立**三条清晰的推进节奏**：

1. **`cs2-toolkit` 本仓库主线（保持纯 pnpm/TS 轻量 Monorepo）**：
   - 短期**不引入** `Cargo.toml`、Rust 工具链或 `windows-latest` CI；
   - 已完成极简版 **Track 3a（`@cs2-toolkit/gsi@0.1.0`）**落地与发版闭环；
   - 按 DAK 专项实测反馈条件触发 **`@cs2-toolkit/radar@0.1.1`** 小补丁，以及按需评估 Node/TS Steam 发现与 CFG 冲突检测小能力。
2. **DAK 专项适配（自洽架构优化 + 反哺 Toolkit）**：
   - 将原分散在 Track 1 尾项、Track 2E 与 Track 4 的工作整合为一个分阶段的 DAK 专项：先完成地图事实/素材/静态几何统一与 WebGL 2 回放雷达迁移，再做空间模块正确性修复、B0 实测基线与 B1 纯 TS 优化，并把真实 Demo Golden Fixtures 与 `radar@0.1.1` 需求反哺 `cs2-toolkit`。
3. **其他生态仓库按领域整理 Issues，择机小步落地**：
   - 随着 Track 3a 闭环的 RoundSense #30 / Mizar #1072 合并，其余单仓高性价比改进（RoundSense 经济机制内部解耦与 ≤100 行轻量壳加固、Mizar 恢复防覆盖与减法降阻断、`cs2df` 版本元数据补齐）按领域整理为 Issues，按需推进。

---

## 2. 源码审计与实证基线

### 2.1 源码快照基线

| 仓库                           | 审计参考提交                                                             | 许可证边界                          | 审计性质                               |
| ------------------------------ | ------------------------------------------------------------------------ | ----------------------------------- | -------------------------------------- |
| `cs2-toolkit`                  | `5e247dc`（及已发布 `game-data@0.1.1` / `assets@0.1.0` / `radar@0.1.0`） | `MIT OR Apache-2.0`                 | 源码与产物实查                         |
| `Mizar`                        | `b9e0e3f0`                                                               | `AGPL-3.0`                          | 源码实查（迁入代码前须核对再许可权限） |
| `cs2-roundsense`               | `c4b3ef9`                                                                | `MIT`                               | 源码实查                               |
| `cs2-demo-analysis-kit`（DAK） | `37fad9e`                                                                | 子包 `MIT` / Studio `AGPL-3.0-only` | 源码实查 + 本地 `_bench` 语料统计      |
| `cs2-demo-format`（`cs2df`）   | `095b299`                                                                | `MIT`                               | 源码实查（经济导出与边界核对）         |

### 2.2 实证与未实测边界声明

- **已完成实证**：
  - 经济连败机制：扫描 **267 场** v3 赛事包（11,042 队-回合中筛出 4,310 个干净输回合）+ 解包 **12 场**原始 `.dem`（`demoparser2` 验证 404 个回合转换），**0 例反例**。
  - DAK 地图校准与覆盖场参数：逐项核对 10 图校准与 3 图楼层分界一致；实查 `fixtures/_bench/map-control-reference/maps` 7 图 202 场 / 2,206 长枪局的网格数（438–652 格，均 ~542 格）与单场覆盖场输出体积（3.9–4.8 MB）。
- **尚未实测（后续对应阶段须补齐）**：
  - Track 4 的 DAK B0 毫秒级耗时拆分与 Windows Studio 4-Worker 内存峰值基线；
  - Track 2E 的 DAK 迁移前后同设备 A/B 回放性能实测与 Python PyInstaller 离线打包实测；
  - Track 5 提及的 Windows 真机焦点/混合 DPI/WebView2 隐藏态功耗实测；
  - 2026-11-17 更新（`health_c4_preview`）后的普通玩家真实脱敏 GSI 样本（不阻塞 `0.1.0` 发布，可作为后续补丁样本）。

---

## 3. Track 3a（`@cs2-toolkit/gsi`）极简实施基线与闭环结果（已完成）

### 3.1 定位与反过度防御分级原则

`@cs2-toolkit/gsi` 定位为**零外部运行时依赖、单一协议、仅 2 个导出入口（根入口 10 个值导出 + `/node` 7 个运行时导出）**的小而可靠基础包，核心价值是让生态只有一处跟进 Valve GSI 协议变更。全包严格执行四级异常分层：

- **L1（安全边界）**：错误 Token、非法 JSON、非对象根、超大请求体 → 拒绝并返回 4xx；
- **L2（协议异常）**：单字段坏值、未知枚举 → 块级/字段级局部降级，**保留 HTTP 204**，不因 Valve 新增或异常字段拖垮整包；
- **L3（运行异常）**：产品侧自动恢复，不阻断主功能；
- **L4（正常变化）**：主菜单空包、心跳帧、重复帧、死后观战切换 → 正常状态，无需防御。

### 3.2 公开导出边界（仅 2 个入口）

1. **`@cs2-toolkit/gsi`（根入口，纯 JS，浏览器 / Node 通用，严禁 `node:*`）**：
   - **Valve 原始 `snake_case` 协议类型**：不造中间 `camelCase` 领域层；完整覆盖 `health_c4_preview`（`0` 为有效致死值，不得被 falsy 吞掉）、`defusekit`（位于 `player.state`，未购买时缺省）、`round_totaldmg`、`timeouts_remaining` / `timeouts_used`、Bot 短数字字符串 ID（如 `"309"`，不得强校验 17 位 SteamID64 或转 `number`）、`previously`/`added` 可能为布尔 `true` 等真实形态。
   - **`parseGsiPayload(raw)`**：字段级容错解析，返回判别联合 `GsiParseResult`、三态块级覆盖 `GsiCoverage`（`present` / `absent` / `degraded`）与有界扁平诊断数组（仅 4 个诊断码：`invalid_root`、`invalid_block`、`invalid_field`、`unknown_enum`；固定上限 64 条、`path` 截断至 64 字符 + 精确 `suppressedCount: number`，超限后仍须正确将受损块标为 `degraded`）。直接 `JSON.parse`，不做正则预处理。
   - **`sanitizeGsiPayload(raw)`**：浅拷贝剥离 `auth` 字段。
   - **`toPlayerView(payload)` & `isLocalPlayer(payload)`**：运行时白名单剥离观战双边块（不搞泛型视角系统，不回流至接收器）；校验 `player.steamid === provider.steamid`。
   - **`renderGsiCfg(options)` + `PLAYER_COMPONENTS` / `OBSERVER_COMPONENTS`**：无 UTF-8 BOM 输出、`timeout` 默认 `1.1`；对引号/反斜杠/控制字符与非法 `uri`、越界时间参数直接抛错而非静默改写。
2. **`@cs2-toolkit/gsi/node`（Node.js 24+）**：
   - **`createGsiReceiver(options)`**：原生 `node:http`，默认回环绑定、强制显式配置 token 或显式声明无鉴权、默认 64 KiB body 限流与请求超时、入口即脱敏 `auth` 并交付 `rawPayload`（录制用）与已校验 `result.payload`（消费用）、默认接受 `POST /` 与 `/gsi`（可用 `path` 覆盖，其余 POST 返回 `404`）、提供 `/health`、同步回调异常经 `onError`（缺省 `console.error`）隔离、**不做自动去重**、不接受 `perspective` 参数。
   - **`verifyGsiToken(provided, expected)` & `generateGsiToken(bytes?)`**：SHA-256 + `timingSafeEqual`（消除长度提前返回侧信道）。
   - **`captureGsiTimestamps()`**：墙钟 ISO + 单调纳秒 `receivedMonotonicNs: bigint`（Mizar 保留本地 4 行 `performance.now()`，因两者原点不同且全仓统一用 `performance.now()`）。

### 3.3 实施顺序与双消费者闭环（已完成）

1. **Task 3a-A（`cs2-toolkit` PR #17 & #18）**：落地 `packages/gsi` + 8 组跨视角 Golden Fixtures（观战全量、Bot 短 ID、`health_c4_preview: 0`、主菜单空包、局部坏字段、超 64 条诊断截断、普通玩家帧、`rc25-holstered-c4` 原始态），通过 `pnpm check` 与 `scripts/smoke-gsi.mjs` 独立消费者冒烟（验证浏览器打包根入口零 `node:*` 引用），产出候选 tarball 并补齐 `.github/workflows/release-gsi.yml` 自动化发版工作流。
2. **正式发版（`gsi-v0.1.0`）**：完成双仓候选 tarball 验证与 `suppressedCount` 收口后，通过 `release-gsi.yml` OIDC Trusted Publishing 正式发布 `@cs2-toolkit/gsi@0.1.0` 至 npm 并生成不可变 GitHub Release。
3. **Task 3a-B（`cs2-roundsense` PR #30，已合并）**：锁定正式依赖 `@cs2-toolkit/gsi@0.1.0`，**整体删除 `packages/gsi-protocol`** 与 `zod` 依赖；入口调用 `toPlayerView`，补齐 CLI `engine.ts` 缺失的 `isLocalPlayer` 守卫；更新原断言 `400` 的旧 Zod 单测为 L2 局部降级（`204`）；在 `apps/gsi-recorder` 本地修复 `NdjsonWriter`；`onboarding.ts` 切用 `renderGsiCfg`。
4. **Task 3a-C（`Mizar` PR #1072，已合并）**：锁定正式依赖 `@cs2-toolkit/gsi@0.1.0`，删除 `packages/telemetry-gsi/src/{parse,blocks,diagnostics}` 重复解析/诊断文件，瘦身为薄 `adapter.ts`（保留 `rc25-holstered-c4` 业务修正）+ `production-config.json`；`gsi-ingress.ts` 切用 `verifyGsiToken` 与 `sanitizeGsiPayload`，保留 Fastify 宿主、`performance.now()`、业务闸门与 `capture-recorder.ts`；`scripts/qualification/build.mjs` 改用 `renderGsiCfg` 生成 `.cfg.template`。

> **明确移出 0.1.0**：不建 `./cfg` / `./recording` 子入口；不提供公共 `createJsonlWriter` 与 `createGsiIngress` 状态对象；不在公共解析器中默认改写 `rc25-holstered-c4`；不依赖 `@cs2-toolkit/game-data`；不纳入桌面端落盘与自动修复。

---

## 4. Track 3b（`economy`）收敛与暂缓结论

### 4.1 暂缓独立发包的依据

- `@cs2-toolkit/game-data@0.1.1` 已收口武器价格、击杀奖励、携带上限、互斥关系与 `getLossBonus` 查表，消除 ~80% 跨仓重复。
- 五仓实查结果：仅 `cs2-roundsense` 有立即可删的确定性经济规则代码；`Mizar` 仅调用 `getLossBonus()` 一行并直读 GSI `equip_value`；`cs2df` 与 `DAK` 全部消费 Demo 客观经济事实，**代码减法均为 0**。
- 严格区分三类金额，严禁混用或覆盖：`observedEquipmentValue`（客观事实）、`catalogValue`（目录价合计）、`purchaseCost`（结合护甲状态的实际增量扣款）。

### 4.2 连败计数器与赢回合降档双层实证（关键新结论，0 反例）

通过 267 场赛事包（4,310 干净输回合）与 12 场原始 `.dem`（404 回合转换）验证，推翻了早期“赢回合降档未标定须输出 `UNKNOWN`”的误判：

- **业务发钱档位** `L ∈ {0, 1, 2, 3, 4}`（半场起始 `L = 1`）：
  - 输回合：按当前 `L` 发钱，下一档 `min(4, L + 1)`；
  - 赢回合：**严格为 `max(0, L - 1)`**（满层连输 4 局或 5+ 局后赢 1 局，下回合再输固定领档位 3 `$2,900`，113 样本 + 30 纯 5~8 连败样本，0 反例）。
- **原生计数器** `c`（GSI `consecutive_round_losses` / `m_iNumConsecutive*Loses`，记录下一回合若输球用于查表的预递增计数，`freeze_end` 发钱档位为 `min(c, 4)`）：
  - 输回合：`c_next = c + 1`（无上限递增，实测可达 `9`）；
  - 赢回合：若上一回合刚输（`prev_lost === true`），`c_next = max(0, min(c, 5) - 2)`（`2→0, 3→1, 4→2, 5+→3`）；若上一回合刚赢或半场首局（`prev_lost === false`），`c_next = max(0, c - 1)`。

### 4.3 执行路径与未来抽取门禁

1. **当前动作**：不在 `cs2-toolkit` 创建 `packages/economy`。由 `cs2-roundsense` 内部先行拆出 `src/mechanics/` + JSON Golden Fixtures，并解除 `policy-v3.ts`（L619–638）中 `winIndex` 的 `UNKNOWN` 限制。
2. **未来抽取门禁**：待出现**第 2 个真实消费者**（如 Mizar 立项“观战下回合保底现金条”或 DAK 立项“赛后 What-if 经济复盘沙盘”）时，将已验证的最小 **3+1 纯函数**（`calculateRoundMoney`、`calculatePurchaseCost`、`validatePurchaseConstraints` + `advanceLossLevel`；单情景、单人单方阵营、显式传入 `GameDataSnapshot`）抽取为 `@cs2-toolkit/economy@0.1.0`。抽取前须补齐破甲（如 `armor = 99`）补全甲收费的实机/Demo 证据。

---

## 5. Track 4（`spatial`）改道结论（No-Go Rust，转入 DAK 专项）

### 5.1 不立项 `crates/spatial` 的决定性事实

1. **非 Tauri 2 宿主**：DAK 是当前唯一空间重计算消费者，且 DAK Studio 运行在 `pywebview` + 浏览器前端 + Web Worker（`RADAR_FIELD_LOAD_CONCURRENCY = 4`）+ Node CLI，无法享受 Tauri 2 零 FFI 红利。
2. **WASM 路线两处硬伤**：
   - **接口三难困境**：`markVision` 含早停 `break` 嵌套循环，纯客观 `line_of_sight_batch` 要么退化为逐条跨边界调用，要么放弃短路令射线量膨胀 1.5–3×，要么把视锥/烟雾/短路业务搬进 Rust 破坏 `cs2-toolkit` 红线；
   - **WASM 线性内存只增不减**：4 并发 Worker 切图后线性内存页滞留，反而比可 GC 的 TS TypedArray 更难释放，且标准 `wasm-bindgen` 无法跨 Worker 共享。
3. **TS 优化空间大且尚无基线**：`parseAwpyTri()` 单图（~30 MB / ~83 万三角）分配约 330 万 JS 对象，建树每层 `slice()` 且为指针递归树；现有 `fixtures/_bench/` 日志仅有统计分位数，**零毫秒级耗时与内存峰值基线**。

### 5.2 改道执行与最终裁决门禁

- **不创建 `crates/spatial`，不创建 `@cs2-toolkit/spatial`，严禁迁入 DAK 战术研究模型**（`callout-grid`、`default-positions`、`site-entry-*`、`lineups`、`radar-grid`、`radar-field`、`player-geometry`、`routes`、`zones`），也不打包未核清 `awpy`/Valve 分发许可的 `.tri` 与 `map-nav`。
- **转入 DAK 专项执行**「先修 2 个已核实正确性 Bug → 跑 B0 实测基线 → 落地 B1 扁平 TypedArray 纯 TS 优化」（详见 §7.2）。
- **重评 / 正式取消门禁**：仅当 B1 完成后仍存在显著绝对等待卡顿（如单场 >1.5–2s 或 30 场冷算 >60s）、能以不污染边界的接口带来高端到端净收益（≥2–3×）且保持 `f64` 求交数值一致时，才立项最小 Rust 原型；否则**正式取消 `crates/spatial`**。

---

## 6. Track 5（`desktop`）正式取消与 Node/TS 改道评估

### 6.1 取消 `crates/desktop` 的源码审计事实

- 两仓 `src-tauri` 体量差距约 **32 倍**：Mizar 59 文件 / 28,659 行（`AGPL-3.0`，精确锁版本 `tauri = "=2.12.1"` / `windows = "=0.62.2"`）；RoundSense 4 文件 / 900 行（`MIT`，`tauri = "2"` / `windows-sys = "0.59"`）。
- 原 SPEC 预设的两大复用点（Steam/CS2 路径发现、GSI CFG 安装）在两仓 Rust 侧均为 **0 行**：Mizar 在 PowerShell（`scripts/qualification/bundle/*.ps1` + `gsi_host.rs` 合计 1,105 行），RoundSense 在 Node/TS Sidecar（`onboarding.ts` 609 行）。
- 真实 Rust 原生重合仅 **90–150 行**（Win32 只读窗口/进程探测 50–100 行 + Windows Job Object `KILL_ON_JOB_CLOSE` 40–50 行），远不足以抵消引入首个 Rust Workspace、`windows-latest` CI 与跨许可/锁版本协调的固定成本。
- **确立双仓共同演进准绳**：「**全自动自愈优先，减法优先，轻量底线兜底**」——明确拒绝把 Mizar 历史上的重阻断防御移植给 RoundSense。

### 6.2 改道 Node/TS 评估的公共小能力

将真正具备跨仓价值的 **Steam / CS2 自动发现 + 结构化 VDF/ACF 解析 + GSI CFG 端口冲突检测**改道至 Node/TS 评估（先核查 DAK 资产提取与 `cs2-toolkit` `packages/assets` 工具是否同源复用，并验证能真正删除 Mizar `gsi-discovery.ps1` / `gsi-status.ps1` 与 RoundSense `onboarding.ts` 重复代码后再决定并入 `@cs2-toolkit/gsi/node` 或独立极薄模块，不提前建包）。

---

## 7. DAK 专项适配蓝图（架构优化 + 反哺 `cs2-toolkit`）

明确生态三层分层：**`cs2-toolkit`（底层客观事实/素材/2D 雷达）→ `@cs2dak/*`（中间层 MIT 赛后分析 SDK，保留 `@cs2dak/presentation` 与 `@cs2dak/react` 公开边界）→ 产品应用层（Mizar / RivalHub / DAK Studio / RoundSense）**。DAK 专项按两个阶段推进，严禁将 Bug 修复与重构混在同一 PR：

### 7.1 阶段 A：Track 2E（地图事实、底图素材与 WebGL 2 回放雷达）

1. **DAK PR 1（`refactor/toolkit-map-foundation`）**：
   - `@cs2dak/maps/calibration` 瘦身为薄封装委托 `@cs2-toolkit/game-data@0.1.1`（10 图校准与 3 图楼层分界已核实 10/10 一致；新回放路径显式消费已解析 `MapDefinition`）；`map-pool` 将 `ACTIVE_DUTY_MAPS` 对齐 `game-data`，保留 `SPATIAL_ASSET_MAPS`。
   - `apps/dak-studio` 接入 `@cs2-toolkit/assets@0.1.0`，通过 `cs2-assets sync --profile radar --target apps/dak-studio/public/vendor/cs2-assets --clean` 接入构建与 `scripts/package.sh`，迁移 6 处 Studio 硬编码路径 + 3 处离线脚本，**删除约 3.6 MB 两份冗余 PNG 底图**（`public/maps/radars/` 与 `studio_web/maps/radars/`）。
   - 直接复用 `loadAssetProvider()`（不外包进程级 Promise 单例以免缓存失败），实现宿主地图 **`Verified / Reference / Unavailable`** 三态策略（严禁改写 `resolveSnapshot()` 历史模式静默回退）。
   - 删除 `ReplayViewer.tsx` 与 `RadarTrails.tsx` 的无校准伪坐标兜底；静态视图保留 Canvas 2D/SVG，统一底图与坐标（注意 `MapAnnotationCanvas` 为满铺 `<img>`，须显式传满幅 placement 避免因 `RADAR_CANVAS_GEOMETRY` 的 `inset: 10` 造成 Playbook 标注偏移 ~1%）；规划 `RadarField` 缓存键向 `calibrationSha256` + 算法版本 + 空间资产身份演进。
2. **DAK PR 2（`refactor/deterministic-replay`）**：
   - 替换 `ReplayViewer.tsx` 的 `setInterval(Math.max(35, ...))`（修复 8 Hz 4× 被钳制为 3.57×、损失 10.71% 速率）、`Math.round()` Seek 吸附与未来存活帧泄漏；改为 `performance.now()` 单一权威连续逻辑时钟（UI 节流派生，不做双向同步）。
   - 在 `packages/react/src/replay/` 按单回合构建 `ReplaySampler` Adapter：`facing` 必须 Y 轴取反 `{ x: Math.cos(yawRad), y: -Math.sin(yawRad) }`、`boundary` 含 Demo 身份 `${demoId}:${round.roundNumber}`、`sampleGapMs` 基于真实 `tickStep / tickrate`、严格区分 `teamA/teamB` 与 `ct/t`、不追加虚拟尾样本。
   - 在 `analytics/src/workspace.ts` 与 `presentation/src/models/workspace.ts` 按需补齐稳定道具实体 ID、投掷者 ID、`firePoints`、`shots`/`damages` 视觉事件（先核对 `cs2df` 上游实际产出字段）。
3. **条件性反哺 `cs2-toolkit`（`@cs2-toolkit/radar@0.1.1`）**——仅按 PR 2 实测缺口触发：
   - **P1**：`RadarUtility` 新增可选 `effectDurationSeconds?: number | null` 并核验提前驱散（真实 `destroyTick`）终止语义；
   - **P1**：`renderer.ts` `drawInferno` 在 `flames.length === 0 && position != null` 时绘制近似燃烧圈（不在 DAK Adapter 伪造假火焰点）；
   - **反哺 Golden Fixtures**：沉淀 DAK 真实离线 Demo 样本（双向 Seek、提前驱散烟雾、无 `firePoints` 燃烧弹、双层跨层、多同类并发道具）。
   - _明确不加_：`activeMotion` 公共 API（宿主在 `RadarRenderSource.getState()` 覆盖 `{ ...state, activeMotion: clock.playing }` 即可）、通用播放控制器或硬编码 10s 回溯上限。
4. **DAK PR 3（`refactor/toolkit-replay-renderer`）**：
   - `ReplayViewer.tsx` 切至 `@cs2-toolkit/radar/react` `<RadarView>`，删除旧 DOM 玩家节点、`GrenadeEffectLayer`、`BombMarker`、`GRENADE_EFFECT_DEFAULTS`；透明 SVG 叠加层按 `viewBox="0 0 1000 1000"` + `worldToCanvasPoint` 严格对齐 `[10, 990]` artwork 区域；完成 WebGL 2 L0 降级、同设备 A/B 性能对比与 Python 离线打包实测。

### 7.2 阶段 B：Track 4 改道（DAK 空间正确性修复 + B0 基线 + B1 纯 TS 优化）

1. **P1 正确性修复（独立 PR + 冻结 Golden Fixture）**：
   - 修复 `packages/tactics/src/radar-field.ts`（L269–294）`Aim` 覆盖场早停漏计 Bug（改为 `screenHit` / `aimHit` 双布尔标记，皆真才 `break`）；
   - 修复 `packages/maps/src/radar-grid.ts`（L22–46）多层地图仅按 `(x, y)` 分桶导致 Nuke 上下层质心平均到夹层的缺陷（引入 Z / `lowerLevelMaxUnits` 分层）。
2. **B0 极简实测基线**：复用本地 `fixtures/_bench/map-control-reference/maps` 3 图各 5 场（Mirage、Nuke、Overpass 共 15 场）跑现役 `buildMatchRadarField()` 与 Studio Worker 路径，拆分记录 `T_tri_load` / `T_bvh_build` / `T_zip_decode` / `T_field_total` / `T_los` / `T_nav` / `T_e2e`、短路后实际射线数，以及 `heapUsed` / `arrayBuffers` / RSS / 多 Worker 峰值。
3. **B1 高性价比纯 TS 优化（不新拆 DAK 子包，维持 15 包边界）**：
   - `packages/maps/src/visibility.ts`：扁平 TypedArray BVH（`Float32Array` 视图 + 扁平节点数组 + 复用 `Int32Array(64)` 显式迭代栈，保持 `f64` 求交）+ `(lo, hi)` 原地建树消除 `slice()` 与临时数组；
   - `packages/demo-io/src/loader.ts`：新增只解 `replay` + `rounds` + `grenades` 的窄 `'radar'` profile 供 `radarField` Worker 使用；
   - `apps/dak-studio/src/lib/pkg-worker.ts` & `radar-field.ts`：对 3.9–4.8 MB 覆盖场结果使用 `postMessage` Transfer List；
   - `packages/maps/src/nav.ts`：缓存 `byId` 映射消除 `findNavPath()` 每次重建 `Map`，并收敛 `utility-geometry.ts` 重复索引。

### 7.3 DAK 独立收尾轻 PR（不在 Track 2E / Track 4 主 PR 内夹带）

- **Track 1 尾项**：清理 `packages/core/src/utils.ts` 与 `packages/presentation/src/weapons.ts` 中的标准武器 ID/别名重复维护（保留 DAK Rating 武器分组与原始字段）；
- **技术债清理**：评估归档/删除已冻结的 legacy `routes` / `zones` 及过时基准脚本 `coverage-compute.mts`；
- **历史保真守卫**：`timeline.ts` / `EconomyPanel.tsx` 等继续直读 `cs2df` 原始经济字段，严禁用静态规则覆盖。

---

## 8. 生态其他仓库按领域整理的后续 Issues 清单

随着 Track 3a 双仓迁移 PR（Mizar #1072、RoundSense #30）完成闭环，其余单仓高性价比改进按仓库与领域整理为待办 Issues，择机小步推进：

### 8.1 `cs2-roundsense`

- **[经济 · P1] 解除连败赢回合 `UNKNOWN` 限制并内部解耦 `src/mechanics/`**：更新 `rules/cs2-competitive-2026-08.json` 注释，解除 `policy-v3.ts`（L619–638）`winIndex` 限制并落地 `max(0, L - 1)`；剥离 `projection.ts` / `rules.ts` / `advisor.ts` 中的纯机制计算到 `src/mechanics/` + JSON Golden Fixtures，消除 `advisor.ts` 三处重复道具上限/燃烧弹互斥校验；清理 `policy-v3.ts` 对全局 `DEFAULT_RULES` 的隐式依赖。
- **[桌面壳 · P1，总改动 ≤100 行，守住 900 行轻量定位]**：
  1. `overlay.rs`（~5 行）：仅在 `set_position` 与 `set_size` 均成功后更新 `last_geometry`，避免失败后永久错位；
  2. `overlay.rs`（~30 行）：用 `SetWindowPos(..., SWP_NOACTIVATE | SWP_SHOWWINDOW)` 替代反复 `window.show()` 防抢焦点；tracker 线程补 `SetThreadDpiAwarenessContext(-4)`；`find_cs2_window()` 过滤 `GW_OWNER` 与 `WS_EX_TOOLWINDOW`；
  3. `onboarding.ts`（~50 行）：用小型递归 KeyValues 解析替代 VDF 正则，补旧版 `config/libraryfolders.vdf` 支持；保持路径失效自动重发现，manifest 损坏时备份重建而非阻断。
- **[桌面壳 · P2 · 按实测触发]**：Windows 真机验证混合 DPI、Alt+Tab、异常退出 Job 回收，以及隐藏态 WebView2 功耗后再决定是否补 `SetIsVisible(false)`。

### 8.2 `Mizar`

- **[桌面安全 · P1] `common.ps1` 恢复防覆盖保护（~5 行）**：`Restore-InstalledGsiConfig` 恢复前校验当前 CFG SHA-256，若被外部修改则先归档或保留，与 `Read-GsiConflictJournal` 安全语义对齐。
- **[桌面减法 · P1] 提升自动发现命中率并降低过度阻断**：补充 `Uninstall\Steam App 730` 注册表源；探索优先按运行中 `cs2.exe` 路径自动决策；随后续 Node/TS 共享实现评估，用内置 `node.exe` 方案替代 `gsi-discovery.ps1` / `gsi-status.ps1`。
- **[经济回放核查 · P1]**：排查历史回放路径是否会触发 `equipment.ts` 模块级实时快照解析，确保回放入口显式使用历史快照或录制事实。
- **[原生架构清理 · P2]**：评估退役历史 `gamestate_integration_rivalhub_broadcast.cfg` 迁移逻辑；审计非制播空闲态原生轮询与多余 `epoch`/`generation` 门禁；后续修改 Win32 模块时渐进用现有 `windows` crate 替换手写 `extern "system"` 裸 FFI。

### 8.3 `cs2-demo-format`（`cs2df`）

- **[元数据 · P1] 补齐 v3/v5 ZIP 中的 `gameBuild` / `patchVersion`**：支撑 DAK 历史地图匹配从 `Reference` 升级为 `Verified`。
- **[字段核对 · P1] 核对 v5 上游导出字段清单**：确认 `firePoints`、稳定道具实体 ID、`shots`/`damages` 事件的实际产出形态，供 DAK PR 2 透传。
- **[架构边界 · 长期]**：`cs2df` 保持纯粹 `.dem → ZIP` 确定性导出职责，**不耦合** `.tri`/BVH/控图覆盖场或经济策略包；后续单独审计 `@cs2dak/demo-io` 归属及 `economy_type()` 胜手枪次局标 `Full` 的约定语义。

### 8.4 `RivalHub`

- 保持独立赛事平台定位，按需消费 `cs2-toolkit` 与 `@cs2dak/*`（`@cs2dak/tournament` 暂维持原包不动）；当前无 Track 3–5 迫切代码改造项。

---

## 9. 已纠正的跨轮误判与明确排除方案速查

为避免后续推进重踩讨论中已被推翻的坑，统一记录如下：

| 轨道         | 已纠正误判 / 排除方案                                                                                                                                                                                                                              | 最终定论                                                                                                                                             |
| ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Track 3a** | 3–4 个子入口、公共 `createJsonlWriter`、新建 `camelCase` 中间模型、泛型视角系统、正则改写 `JSON.parse`、公共层默认改写 `rc25-holstered-c4`、强迁 Mizar 时钟                                                                                        | 仅保留 `.` 与 `./node` 2 入口、原始 `snake_case`、纯函数 `toPlayerView`，通过独立冒烟校验后正式发布 `0.1.0` 并完成 Mizar / RoundSense 双仓迁移闭环。 |
| **Track 3b** | 认为赢回合连败降档未标定须输出 `UNKNOWN`；绑定 RoundSense 4 分支输出；强行统一 RoundSense 与 `cs2df` 回合经济分档；把动态结算塞进 `game-data`                                                                                                      | 267 场 + 12 `.dem` 零反例实证 `max(0, L - 1)`；未来公共 API 仅单情景纯函数；不统一经济分档；暂缓发包                                                 |
| **Track 4**  | 提前上 `SharedArrayBuffer` / `.bvh` 缓存；把 WASM 当作解决 Windows OOM 银弹；把 `player-geometry.ts` 当客观事实；拆碎 `zones.ts` 或新拆 DAK 子包；复用口径过时的 `coverage-compute.mts`                                                            | 先修 2 Bug → B0 基线 → B1 扁平 TypedArray 纯 TS 优化；WASM 线性内存只增不减且有早停三难；维持 DAK 15 包边界                                          |
| **Track 5**  | 误以为两仓 Rust 侧实现了 Steam 发现与 GSI CFG；主张把 Mizar 严密阻断式防御移植给 RoundSense；建极小 Rust OS crate（仅 90–150 行重合）                                                                                                              | Rust 侧 0 行 Steam/CFG，正式取消 `crates/desktop`；坚持全自动自愈优先；Steam/VDF/CFG 冲突改道 Node/TS 评估                                           |
| **DAK 专项** | 删除 `@cs2dak/map-assets` 或收回 `@cs2dak/presentation`/`react` 为私有；提前发 PR 0；在 Adapter 伪造假 `firePoints` 或追加虚拟尾样本；`boundary` 仅用 `round:${n}`；直接对满铺 `MapAnnotationCanvas` 用带 `inset: 10` 的默认拾取；把热力图改 WebGL | 保留 MIT SDK 边界与 `map-assets` 空间数据；先做 DAK PR 1–2 再按需触发 `radar@0.1.1`；`boundary` 含 `demoId`；静态图层留 Canvas 2D/SVG                |
