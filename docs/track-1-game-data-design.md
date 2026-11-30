# Track 1（Game Data）跨仓库事实调查与 2B 设计基线

> **状态**：**Track 1（M1：单一事实来源）已全部闭环完成**——`@cs2-toolkit/game-data@0.1.1` 已通过 GitHub Actions OIDC Trusted Publishing 正式发布（附 SLSA Provenance），`Mizar`（PR #1068）与 `cs2-roundsense`（PR #25）均已锁定精确版本并删除旧重复事实表。  
> **文档性质**：历史跨仓调查与设计决策记录；当前公开 API 与接入方式以 [packages/game-data/README.md](../packages/game-data/README.md) 为准。
> **规范依据**：[SPEC.md](../SPEC.md)（v1.0 冻结基线）与 [AGENTS.md](../AGENTS.md)  
> **调查范围**：`Mizar`、`cs2-demo-analysis-kit`（DAK）、`cs2-roundsense`、`RivalHub`、`cs2-demo-format`（`cs2df`）  
> **更新日期**：2026-11-30

---

## 1. 调查总体结论与源码基线

### 1.1 调查结论

跨 5 个仓库的源码实查表明，部分仓库在内部已经具备较高质量的单一事实源（尤其是 Mizar 的 Valve VPK 地图校准与素材校验体系、RoundSense 的 `weapons.vdata` 生成体系，以及 `cs2df` 的数字 `itemDefinitionId` 映射表）。因此 Track 1 的目标不是重造一套 CS2 百科全书，而是：

1. **继承高质量上游来源**，建立语言中立、三轴版本化、不可变快照的公共事实源（`@cs2-toolkit/game-data`）；
2. **消除跨仓库重复维护与已发生的语义漂移**；
3. **补齐版本解析契约与历史保真防线**，在真实下游完成集成并删除旧重复实现。

核心原则：**现有仓库中的常量表是调查证据，不天然等于当前 Valve Build 的正确游戏事实**。数值一致不代表已与最新游戏版本核验；数值不同也不一定是 Bug，可能源于坐标单位、数据时期或产品用途差异。

### 1.2 调查源码基线

| 仓库                           | 调查定位                                                | 源码提交参考 |
| ------------------------------ | ------------------------------------------------------- | ------------ |
| `Mizar`                        | 地图校准与 Valve 提取证据、GSI 物品语义目录、连败公式   | `b2ec0869`   |
| `cs2-demo-analysis-kit`（DAK） | 地图校准与地图池、武器名称规范化、空间研究参数          | `37fad9ec`   |
| `cs2-roundsense`               | 武器价格与击杀奖励、竞技经济常数、购买策略              | `c45a8919`   |
| `RivalHub`                     | 地图目录/池、埋点过滤、展示名称、消费 Mizar/DAK         | `8f85c522`   |
| `cs2-demo-format`（`cs2df`）   | Demo 地图/版本头解析、数字 Item Definition ID、经济分类 | `095b2994`   |

---

## 2. 跨仓库重复清单与已证实问题

### 2.1 五仓现状盘点

| 仓库           | 地图校准 / 楼层分界 / 地图池                                                                                                                                                                                                                                                     | 武器 / 道具 / 装备静态属性                                                                                                                                                                                                      | 竞技模式经济常数                                                                                                 |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| **Mizar**      | `packages/radar/src/cs2-overview-calibrations.ts`（10 图校准，修订 `cs2-overview/2026-09-16`）；`map-geometry.ts` & `default-map-geometry-provider.ts`（0–1 归一化投影、`EXPECTED_SPLIT_Z`）；`core/src/map-name.ts`；`cs2-assets/generated/radar-maps.json`（Build `25218825`） | `packages/cs2-assets/catalog/items.json` & `catalog.ts`（Build `25218825`，含 `canonicalKey`、`gsiWeaponNames`、`aliases`、`kind`、`family`、`ammoPresentation`、`.vsvg_c` 路径；无价格/击杀奖励）                              | `packages/core/src/projection/equipment.ts:166` 内联硬编码连败公式 `1400 + Math.min(consecutiveLosses, 4) * 500` |
| **DAK**        | `packages/maps/src/calibration.ts`（10 图校准，`MAP_CALIBRATION_VERSION = '2'`，1024px 像素输出 + `pad = 96`）；`map-pool.ts`（`ACTIVE_DUTY_MAPS` 与 `SPATIAL_ASSET_MAPS`）                                                                                                      | `packages/presentation/src/weapons.ts` & `weapon-utils.ts`；`packages/core/src/utils.ts`（武器规范化）；`packages/tactics/src/mechanics.ts`（移速/急停研究参数）                                                                | 无客观经济常数（消费 Demo 原始数据 + 展示标签）                                                                  |
| **RoundSense** | 无独立校准表                                                                                                                                                                                                                                                                     | `packages/economy-advisor/rules/weapons.v2026-08-06.json`（基于 GameTracking `2e606a0b`）；`scripts/generate-weapons.ts`；`src/rules.ts`（`ITEM_TO_WEAPON`、`BUY_SIDE`、`GRENADE_CAP`、`MAX_GRENADE_CARRY = 4`、`CLASS_AWARD`） | `rules/cs2-competitive-2026-08.json`（完整经济常数，但混入 `roundTypeThresholds` 与重复的道具/电击枪价格）       |
| **RivalHub**   | `src/lib/config/cs2-maps.ts`（10 图目录 + 7 图 Active Duty）；`src/lib/telemetry/protocol.ts:183,218`（硬编码 9 图，**漏掉 `de_cache`**）；`MatchRadar.tsx` 消费 `@mizar-hud/radar-view` 并校验 `calibrationRevision`                                                            | `src/lib/stats/presentation.ts`（中英文展示名称，无价格/击杀奖励）                                                                                                                                                              | 消费 `cs2df` / DAK 原始经济数据 + 展示标签                                                                       |
| **cs2df**      | `crates/demoparser/src/first_pass/parser.rs:318` 已读取 `patch_version`，但 `crates/cs2df/src/package.rs` 与 `events.rs` 未透传至输出                                                                                                                                            | `crates/csgoproto/src/maps.rs:13425`（`WEAPINDICIES` 数字 `itemDefinitionId` 映射）；`crates/cs2df/src/enums.rs`（道具/武器规范化）                                                                                             | 导出 Demo 原始经济数据；`events.rs:1224-1257` 硬编码 MR12 手枪局（1 / 13）与经济分档阈值                         |

### 2.2 地图校准与坐标语义对比

Mizar（运行时校准表与 `radar-maps.json`）和 DAK（`MAP_CALIBRATIONS`）的 10 张地图校准数值与 3 张双层地图 Z 轴分界（`de_nuke: -495`、`de_train: -50`、`de_vertigo: 11700`，参考分辨率 `1024 × 1024`）**目前完全一致**，不存在已证实的校准数值漂移。真正存在的是**坐标与楼层语义差异**以及**未来 Valve 更新后的多仓同步风险**：

| 行为维度   | Mizar                        | DAK               | `@cs2-toolkit/game-data` 规范                                    |
| ---------- | ---------------------------- | ----------------- | ---------------------------------------------------------------- |
| 输出坐标   | 归一化 `0–1`（不自动 clamp） | 参考像素 `0–1024` | 遵循 SPEC §8：输出未钳制归一化 `0–1`，提供无状态参考像素换算函数 |
| 越界容忍   | 严格 `[0, 1]`                | 额外 `pad = 96px` | 公共函数不做容忍与 clamp；`96px` 留在 DAK 调用方 adapter         |
| 单层图楼层 | `single`                     | `upper`           | 保留显式 `single` 与缺失 Z 的 `unknown`，DAK adapter 自行映射    |
| 修订标识   | `cs2-overview/2026-09-16`    | `'2'`             | 通过地图校准内容与资源哈希表达底图兼容（见 §3.5）                |

> **地图池与产品能力区分**：官方地图目录与官方 Active Duty 地图池（2026-07-08 `de_cache` 替换 `de_overpass`）属于 Game Data；DAK 的 `SPATIAL_ASSET_MAPS`（仍含 `de_overpass`）属于产品空间资源覆盖列表，RivalHub 的赛事模板与 BP 规则属于业务配置，严禁混同。

### 2.3 已证实的核心缺陷与漂移清单

| 优先级 | 问题                                                                                                                                                                                                | 实证位置                                                                                        | 处理时机                                                                                       |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **P0** | `cs2df` 底层已解析 `patch_version`，但导出 `manifest.json` / `match.json` 丢弃了该字段                                                                                                              | `crates/demoparser/src/first_pass/parser.rs:318` vs `crates/cs2df/src/package.rs` & `events.rs` | Track 1 闭环后的独立 `cs2df` 兼容性任务（注意 `patch_version` 与 Steam Build ID 不可直接混比） |
| **P0** | RoundSense 可替换规则对象与全局静态武器表可能产生混版                                                                                                                                               | `packages/economy-advisor/src/rules.ts`（`loadRules` 与静态 `WEAPON_PRICE`/`WEAPON_AWARD`）     | 2B 契约彻底杜绝全局隐式状态，2D 删除旧实现                                                     |
| **P0** | RoundSense 生成器脏数据：`weapon_c4.killAward = 1500`（继承刀杀）、混入基类 `weapon_cs_base`、`weapon_c4`/`weapon_taser`/`weapon_healthshot` 分类落入 `unknown:WEAPONTYPE_*`                        | `packages/economy-advisor/rules/weapons.v2026-08-06.json`                                       | 2B 同 Build 重新提取并清洗，未核实字段使用 `null`                                              |
| **P1** | 武器规范 ID 三套并行（Mizar 点分、RoundSense 双键桥接、DAK/RivalHub/cs2df 去前缀），且 DAK 内部 `core/utils.ts:62` 与 `presentation/weapon-utils.ts` 语义已漂移                                     | 各仓武器表与规范化函数                                                                          | 2B 统一 Valve 原生 ID 主键；DAK 内部漂移在后续 DAK 迁移时收敛                                  |
| **P1** | 匕首与特殊别名跨仓漂移（`weapon_knife_twinblade`、`weapon_knifegg`、`weapon_m4a1_silencer_off`、`weapon_p2000`；`inferno` 被误等同于 CT 燃烧弹）                                                    | Mizar `items.json`、RoundSense `weapons.json`、RivalHub `presentation.ts`                       | 2B 按目标 Build 核验并区分实体身份与经济规则身份                                               |
| **P1** | RoundSense 仓内手雷与电击枪价格在 `weapons.v2026-08-06.json` 与 `cs2-competitive-2026-08.json` 重复维护；`ctTeamKillReward: 50` 来源备注误写为 `Casual only`（2025-07-15 Valve 更新已确认竞技有效） | RoundSense `rules/*.json`                                                                       | 2B 用统一 `items.json` 收容所有可购买物品，并修正来源备注                                      |
| **P1** | RivalHub 埋点过滤器硬编码 9 图，漏掉 `de_cache`，与同仓 `cs2-maps.ts` 漂移                                                                                                                          | `RivalHub/src/lib/telemetry/protocol.ts:183,218`                                                | 可在 RivalHub 独立小修，不必阻塞 Track 1                                                       |

---

## 3. 事实边界与实现前锁定的六项契约收紧

### 3.1 事实 vs 策略切分（严格对照 SPEC.md §4.2）

| 维度               | 进入 `cs2-toolkit`（客观事实 + 来源层级）                                                                                                                                                         | 严禁迁入（留在产品或后续上层包）                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **地图与校准**     | 官方地图 ID（`de_*`）、官方英文名与显式别名、`posX`/`posY`/`scale`/`referenceSize: 1024`、`verticalSections`/`splitZ`、底图 `sourceSha256` 兼容锚点（纯 JSON，不含 PNG）、官方 Active Duty 轮换池 | DAK `pad = 96px` 越界容忍、`SPATIAL_ASSET_MAPS`、报点/站位/战术角色/烟雷点位；RivalHub 赛事自定义地图池、BP 规则、地图熟练度                                                                                                |
| **武器/道具/装备** | Valve 原生规范 ID、数字 `itemDefinitionId`、GSI/Demo/投射物/短别名、客观分类、`buyable`、官方价格、击杀奖励、阵营可买限制、携带上限与燃烧类互斥规则                                               | Mizar HUD 视觉属性（`.vsvg_c` 路径、`assetId`、`tintMode`、`ammoPresentation`）；DAK/RivalHub 本地化展示名与兜底文案；RoundSense 策略分组与 `CLASS_AWARD` 众数估算；DAK 移速/急停/烟火半径/玩家几何研究模型（首版暂缓）     |
| **竞技经济**       | 标准爆破模式（Competitive / Premier）客观常数：`startMoney`、`maxMoney`、回合胜负奖励、5 档连败奖励表、T 下包全队奖励、个人下包/拆包奖励、CT 团队击杀奖励（`$50`）、TK 罚金、满甲升级头盔差价规则 | RoundSense `roundTypeThresholds`、购买策略 `policy-v3.ts`、道具组合、对手经济估计；下回合现金预测与购买合法性计算（留待 Track 3b `packages/economy`）；`cs2df` 经济分档阈值；人质模式奖励；尚未完全验证的获胜连败递减状态机 |

### 3.2 2B 实现前锁定的六项契约修正（P0 / P1）

1. **所有依赖版本数据的查询 API 必须显式传入 `snapshot`（P0）**  
   包括 `resolveMapId(snapshot, name)` 与 `resolveItemId(snapshot, id, source?)`，禁止任何隐式全局别名表，杜绝混版漏洞。仅 `worldToNormalized(pos, calibration)`、`normalizedToReferencePixel(pt, calibration)`、`classifyMapLayer(z, calibration)` 等纯计算函数直接接收最小必要校准字段（兼容完整 `map.calibration`）。
2. **区分“游戏实体身份 / 数字物品身份 / 经济规则身份”（P0）**  
   以 Valve 原生 ID 为规范主键（如 `weapon_ak47`、`weapon_m4a1`、`weapon_m4a1_silencer`、`item_kevlar`），不假设 weapon class 与数字 `itemDefinitionId` 永远一一对应（例如 `weapon_knife_karambit` / `507` / 通用刀具经济规则）。对 `inferno`、`planted_c4`、`knifegg`、`knife_twinblade` 按目标 Build 实证标注语义，**不硬编码“22+ 种匕首”数量断言**。
3. **禁止用未经验证的精确数字替换错误值（P0）**  
   严格区分 `price: 0`（确认免费可购）与 `price: null`（不适用购买价格），以及 `killAward: 0`（确认击杀奖励为零）与 `killAward: null`（不适用或尚无可靠奖励数据）。`buyable` 仅表达标准竞技模式购买资格，不等同于完整购买合法性。
4. **收紧 4 态版本解析状态机与冲突语义（P0）**  
   `resolveSnapshot(context)` 仅保留四态：`exact`、`known-build-missing`、`realtime-fallback`、`unknown`。
   - `exact` 必须附带 `matchedBy: 'revision' | 'gameBuild'`，区分“手动指定快照”与“已验证实际游戏 Build”。
   - 若调用方同时传入 `revision` 与 `gameBuild` 且二者冲突，**显式报错拒绝**，不静默择一。
   - 实时场景命中 `known-build-missing` 且显式允许回退时，返回 `realtime-fallback`，并保留 `reason: 'known-build-missing'` 与原始 `requestedBuild`。
   - 历史模式（`mode: 'historical'`）下缺少版本或 Build 未收录时，返回 `snapshot: null`，严禁静默套用最新规则覆盖 Demo 原始经济事实。
5. **地图底图兼容性按地图校准/资源内容哈希判定，而非绑定全局 Game Data `revision`（P0）**  
   枪价或经济常数更新产生新 `revision` 时，只要地图校准与底图内容哈希未变，既有雷达底图仍保持兼容，避免引发 Mizar / RivalHub 无效重打包或直播雷达拒绝渲染。
6. **支持字段级 `sourceRef` 覆盖（P1）**  
   每条数据支持记录级默认 `sourceRef`（指向 `manifest.json` 中标注 `valve-extracted` / `verified-mechanic` / `community-maintained` 的来源项），并允许对来源不同的个别字段（如 GSI 别名、Demo 别名、机制验证的奖励）附加少量字段级 `sourceRef` 覆盖。

---

## 4. 上游核验策略与 2B 设计基线

### 4.1 上游数据来源策略（Windows 首版实机核验 + GameTracking 长期维护）

- **同 Build 对齐红线**：Mizar 现有数据来自 Steam Build `25218825`，RoundSense 枪价来自 2026-08-06 GameTracking `2e606a0b`。2B 严禁将不同时期的旧数据直接拼接为单一 Build 快照。
- **首版基准（2B）**：优先使用本机 Windows 当前正式版 CS2 的同一 Build 完成原始文件提取与核验（读取 `appmanifest_730.acf`、`steam.inf`、`pak01_dir.vpk` 内的 `overviews/*.txt`、雷达底图哈希、`items_game.txt`、`weapons.vdata_c`、`gamemode_competitive.cfg`），并同步锁定 `SteamDatabase/GameTracking-CS2` 对应同一 `ClientVersion` / Build 的固定 commit。
- **长期维护**：以 `GameTracking-CS2` 固定 commit 为主要可复现提取入口，CI 与日常更新不强制依赖 Windows 在线；遇到地图重制、雷达素材哈希核验或游戏机制歧义时再在 Windows 做定向复核。
- **不提前建自动化更新平台**：2B 只提供维护者可重复执行的确定性提取与校验入口，不建设自动抓取 Bot 或远程更新服务。

### 4.2 2B 目标目录与契约（按需创建，不建空壳）

```text
cs2-toolkit/
├── data/
│   ├── index.json                        # latestRevision、revisions[]、buildMap（防歧义）
│   └── snapshots/
│       └── <revision>/
│           ├── manifest.json             # schemaVersion: 1, revision, gameBuilds, patchVersions, effectiveFrom, provenance, contentSha256
│           ├── maps.json                 # 官方地图校准、楼层分界、别名、Active Duty 池、底图兼容哈希锚点
│           ├── items.json                # 统一武器/道具/装备/刀具目录（实体身份、数字 ID、经济属性、多源别名）
│           └── competitive.json          # 标准爆破模式（Competitive/Premier）客观经济常数
├── schemas/
│   ├── index.schema.json
│   ├── manifest.schema.json
│   ├── maps.schema.json
│   ├── items.schema.json
│   └── competitive.schema.json
└── packages/
    └── game-data/                        # @cs2-toolkit/game-data，零运行时依赖纯 TS/ESM
        ├── package.json                  # exports / files / types，支持独立安装与树摇
        ├── tsconfig.json
        ├── README.md
        ├── src/
        │   ├── index.ts
        │   ├── types.ts
        │   ├── resolve.ts                # 4 态解析状态机 resolveSnapshot()
        │   ├── maps.ts                   # resolveMapId / getMap / worldToNormalized / normalizedToReferencePixel / classifyMapLayer
        │   ├── items.ts                  # resolveItemId / getItem
        │   └── competitive.ts            # getCompetitiveRules / getLossBonus
        └── test/
```

> 2B 首个 PR 同步完成两项文档清理：① 清理 `SPEC.md` §6.1 / §7.2 过时措辞；② 将 `AGENTS.md` 第 4 条拆分为通用要求与 npm / Rust 各自要求。

---

## 5. 推进节奏、首批迁移与删代码计划

### 5.1 四阶段闭环

| 阶段   | 范围                                                                                                                       | 状态                                                       |
| ------ | -------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| **2A** | 五仓事实调查、契约收紧与设计基线冻结                                                                                       | **已完成**                                                 |
| **2B** | Windows 同 Build 核验 + `data/` + `schemas/` + `packages/game-data` + Golden Fixtures / 单测 / `pnpm pack` 冒烟 + 文档清理 | **已完成（`@cs2-toolkit/game-data@0.1.1` OIDC 正式发布）** |
| **2C** | **Mizar** 接入 `@cs2-toolkit/game-data@0.1.1` + 删除旧重复表与公式 + 直播/雷达回归                                         | **已完成（Mizar PR #1068 已合并）**                        |
| **2D** | **RoundSense** 接入 `@cs2-toolkit/game-data@0.1.1` + 删除旧规则/武器表 + 策略回归（完成 SPEC §7.3 闭环）                   | **已完成（RoundSense PR #25 已合并）**                     |

> （历史 2A 规划注记：当时采用先候选 tarball 验证再发版；现行仓库发版惯例以 [SPEC.md](../SPEC.md) §7.3 为准，公共包自身校验与独立冒烟通过后即可正式发版，再由下游锁版完成真实集成与旧代码退役。）DAK 迁移（含调整 `scripts/maps-package-smoke.mjs:69` 的零 import 断言）与 `cs2df` 透传 `patch_version` 安排在闭环之后独立推进。注：当前 `buildMap` 校验要求目标快照的 `manifest.gameBuilds` 已声明该 Build，未来遇到「新 Build 但游戏事实未变化、直接复用旧快照」时再按需扩展登记机制。

### 5.2 首批消费者删代码清单与必须保留的回归测试

| 首批消费者        | 迁移后删除 / 瘦身的旧代码                                                                                                                                                                                                                                                                                                                                                                                             | 必须保留的产品级集成与行为回归测试                                                                                                                                                                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **1. Mizar**      | 删除 `packages/radar/src/cs2-overview-calibrations.ts`；瘦身 `default-map-geometry-provider.ts`（去 `EXPECTED_SPLIT_Z`）、`map-geometry.ts`（去同义投影函数）、`core/src/map-name.ts`（去重复别名表）、`core/src/projection/equipment.ts:166`（去内联连败公式）、`cs2-assets/catalog/items.json`（去重复游戏事实字段，保留素材绑定）。**保留** `radar-maps.json`、`assets.generated.ts` 与素材哈希校验。              | `packages/radar-view/test/radar-webgl.test.ts`、`packages/telemetry-gsi/test/fixtures/real-derived.ts`、`packages/core/test/series-progress-round-backfill.test.ts`、`packages/core/test/observer-assist-clock.test.ts`、`tests/diagnostics/` 及 `calibrationRevision` 兼容校验            |
| **2. RoundSense** | 删除 `rules/weapons.v2026-08-06.json`、`rules/cs2-competitive-2026-08.json`（客观常数迁入 Toolkit，`roundTypeThresholds` 留在产品）、`scripts/generate-weapons.ts`（通用提取逻辑核对许可后迁入 Toolkit）；删除 `src/rules.ts` 中重复的 `WEAPON_PRICE`、`WEAPON_AWARD`、`BUY_SIDE`、`GRENADE_CAP`、`MAX_GRENADE_CARRY`。**保留** `projection.ts`、`round-type.ts`、`policy-v3.ts`、对手经济模型与 `CLASS_AWARD` 估算。 | `packages/economy-advisor/src/advisor.test.ts`、`policy-v3.test.ts`、`policy-v3-sweep.test.ts`、`opponent-economy.test.ts`、`apps/roundsense/src/engine.test.ts`、`policy-state.test.ts`（注意：若上游真实改价，需验证“同事实输入下策略不变”，并单独记录因修正上游事实带来的预期输出变化） |

---

## 6. Task 2B–2D 验收清单

- [x] Windows 实机同 Build 提取与 GameTracking commit 交叉对齐完成。[Build 26879581 核验报告](./evidence/build-26879581/REPORT.md)
- [x] `index.schema.json` 及 4 份快照 Schema 校验与引用完整性检查通过
- [x] 10 张核心地图校准与 3 张双层地图楼层阈值 Golden Fixtures 通过
- [x] `0–1` 归一化坐标、参考像素换算、越界不 clamp、缺失 Z 值处理通过
- [x] 地图校准内容哈希与底图兼容判定通过（非地图变更不破坏底图兼容）
- [x] 武器原生 ID、数字 `itemDefinitionId`、GSI/Demo 别名一致性通过
- [x] 未知物品不自动回退为普通武器或 `price: 0`；未核实字段保留 `null`
- [x] 逐物品价格、击杀奖励、购买阵营与手雷携带上限通过
- [x] 4 态解析状态机（`exact` / `known-build-missing` / `realtime-fallback` / `unknown`）与参数冲突拒绝通过
- [x] 快照不可变性与内容哈希校验通过
- [x] `pnpm pack` 独立安装、类型检查与外部消费者冒烟测试通过
- [x] Mizar 与 RoundSense 真实集成、产品回归通过并删除旧重复常量表（`@cs2-toolkit/game-data@0.1.1`）
