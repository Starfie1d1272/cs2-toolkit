# AGENTS.md

本仓库唯一的架构、数据契约与迁移规范事实来源为 [SPEC.md](./SPEC.md)。本文件仅约定工程执行约束：

1. **不可突破的红线**
   - 严禁反向依赖下游产品包（如 `@cs2dak/*`、`@mizar/*`），严禁把产品业务逻辑、策略阈值或数据库模型迁入 `cs2-toolkit`。
   - **双层依赖边界**：游戏基础设施层（`game-data`、`assets`、`radar`、`gsi`）中，`assets` 与 `radar` 各自在运行时依赖 `game-data`，`radar` 对 `assets` 仅保留开发与集成测试依赖（不建立运行时或公开类型契约依赖），`gsi` 零内部依赖；分析 SDK 层（`stats`、`replay`）可依赖游戏基础设施层，基础设施不得反向依赖分析 SDK。`replay` 只依赖 `game-data` 与 `radar`，全仓保持零下游产品反向依赖。
   - 按需生长，严禁提前创建空包、空 `crates/`、空 `data/`/`schemas/` 目录或大而全的通用 `utils` 包。
   - 自有代码仅使用 `MIT OR Apache-2.0`；未核清来源的第三方代码或素材（以及赛事品牌资产）严禁迁入。

2. **Mac 本地轻量检查**
   - 本地默认只跑格式与轻量校验（`pnpm format`、`pnpm check`），以及当前改动相关的定向单测。
   - 全量构建、完整测试矩阵与跨平台校验交给 PR CI（[ci.yml](./.github/workflows/ci.yml) 的 `Gatekeeper` 作业，不加 `paths` 过滤）。

3. **分支与 Squash PR 流程**
   - 所有改动通过短生命周期分支（如 `chore/...`、`feat/...`）发起单个 PR 合入 `main`，采用 **Squash merge** 并在合并后删除源分支。
   - 合并前必须等待 `Gatekeeper` 通过，严禁跳过必需检查。

4. **包独立可用性要求**
   - **通用要求**：每个后续落地的包必须可独立安装与按边界消费，不得依赖仓库内部未声明路径或隐式全局状态。
   - **npm 包（TypeScript / ESM）**：支持树摇消费，正确声明 `exports`、`files`、`types`，且通过 `pnpm pack` tarball 独立消费者冒烟测试（覆盖 Node.js ESM、TS 类型解析与浏览器目标打包）。
   - **内部依赖兼容范围与版本纪律**：运行时内部依赖统一使用显式 caret 工作区范围（如 `"@cs2-toolkit/game-data": "workspace:^1.0.0"`），禁止使用会打包成精确锁版的 `workspace:*`；`game-data` 的向后兼容数据修正（中文名、价格/经济参数、兼容 schema 的新快照）走 `patch`，不触发下游包级联发版；向后兼容的公开 API 新增走 `minor`；不兼容的公开 API、schema 或持久化契约变更走 `major`（同步评估下游兼容范围）。包各自独立发版。
   - **公共包文档同步**：只要公共包的导出 API、配置项或默认行为发生变化，必须在同一个 PR 中同步更新对应包的 `README.md`（以及受影响的根文档与迁移说明）。
   - **Rust Crates（仅在 Track 4 性能门禁通过或出现真实 Rust 消费者时按需引入；Track 5 已取消）**：保持最小 feature 与独立 `Cargo.toml` 边界，并通过 `cargo test` 与 `cargo package` / 下游真实集成验证。

5. **7 步跨仓库迁移闭环**
   - 公共模块不以“仓库内测试通过”为终点，须走完 [SPEC.md](./SPEC.md) §7.3 的 7 步闭环：核对原行为与许可 → 沉淀 Golden Fixtures → `pnpm pack` 独立冒烟 → 正式发版（或候选联调后发版）→ 下游锁版完成真实集成与回归 → **删除下游旧重复实现（但保留产品级集成与行为回归测试）** → 冻结或薄转发旧公开包。

6. **生成的 Repo Wiki**
   - `.qoder/repowiki/` 由 Qoder Repo Wiki 依据代码与提交历史生成，随 Git 提交共享，供智能体检索仓库实现。
   - 它是面向智能体的派生快照：[SPEC.md](./SPEC.md) 与各包 `README.md` 仍是唯一权威出处，冲突时以代码和这些文档为准；不手工维护，修订通过 Qoder 的 `/knowledge` 进行（人工修改会被标记保护）。
