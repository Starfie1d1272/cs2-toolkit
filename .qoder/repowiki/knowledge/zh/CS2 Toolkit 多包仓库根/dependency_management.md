## 1. 使用的系统

本仓库是一个 **pnpm workspace** 类型的 TypeScript monorepo，使用 `@cs2-toolkit/*` 作为内部包前缀。
- 根 `package.json` 声明 `"name": "cs2-toolkit"`、`"private": true`，并通过 `pnpm-workspace.yaml` 注册 `packages/*` 下的子包。
- 依赖统一由 pnpm 管理：根 `package.json` 的 `dependencies`/`devDependencies` 仅用于全局脚本（如 ajv、esbuild、prettier、typescript、vitest），子包各自的 `package.json` 声明其真实运行时与开发依赖。
- 版本号通过 pnpm 生成的锁文件 `pnpm-lock.yaml` 锁定；仓库中不存在 `yarn.lock` / `package-lock.json` / `node_modules` 提交。
- 版本更新通过 **Renovate** 驱动，根目录 `renovate.json` 继承上游配置 `github>Starfie1d1272/.github`。

## 2. 关键文件

| 文件 | 作用 |
| --- | --- |
| `package.json` | 根工作区、`pnpm` 引擎约束 (`>=24.0.0`)、全局 devDeps、scripts |
| `pnpm-workspace.yaml` | 工作区范围、安全策略与构建开关 |
| `pnpm-lock.yaml` | 依赖锁定快照 |
| `renovate.json` | Renovate Bot 扩展配置入口 |
| `packages/*/package.json` | 5 个子包的依赖、`engines.node`、`publishConfig.access="public"`、导出字段 |

## 3. 架构与约定

### (1) 内包依赖使用 workspace protocol
`packages/radar/package.json` 依赖同级 `@cs2-toolkit/game-data` 使用 `workspace:^0.2.2` 协议（尖号 caret）；开发时又用 `@cs2-toolkit/assets` + `@cs2-toolkit/stats` 等通过 `workspace:*` 引用。这使 pnpm 在 workspace 内解析为符号链接，而非从 npm registry 安装，避免发布产物意外被覆盖。

### (2) peerDependency 模式
`packages/radar` 将 `react >=18.0.0` 放在 `peerDependencies` 并标记 `optional: true`，实现“可选 React 包装”：不装 react 仍可独立使用 WebGL 核心；安装 react 后自动暴露 `./react` 次入口。

### (3) 各包无第三方运行时依赖（除雷达依赖 game-data）
`packages/gsi`、`packages/stats`、`packages/game-data` 均为零运行时依赖；`packages/assets` 只含二进制脚本与静态数据。这意味着风险面集中在根 devDependencies 上（ajv、esbuild、prettier、typescript、vitest）。

### (4) ESM-only 输出
每个 `package.json` 均设 `"type": "module"`，并使用 `exports` 双字段映射 `types` / `import` / `default`，配合 `sideEffects: false` 与 `main` 指向构建产物 `./dist/index.js`。

## 4. 规范与约束（p npm 层真正强加的规则）

这些行为直接来自 `pnpm-workspace.yaml` 和 pnpm 文档化语义，属于**可验证的强制约束**，而非单纯约定：

- `allowBuilds.esbuild: false` — 禁止任何依赖在安装期执行 `esbuild` 编译钩子；若某依赖声明了预编译脚本会直接失败。
- `minimumReleaseAge: 1440` —— 新发布的 npm 包需等待至少 1440 分钟（约 2 天）才被允许安装到本仓库。
- `minimumReleaseAgeExcludePrune: true` —— 该等待时间不作用于 `pnpm prune`。
- `trustPolicy: no-downgrade` —— 升级已安装依赖时不允许降级（如从 `^1.2.0` 回退到 `1.1.x`）；违反则报错。
- `blockExoticSubdeps: true` —— 阻止 `file:` / `git:` / `npm:` 等非标准来源的间接子依赖进入安装图。
- `verifyDepsBeforeRun: error` —— 每次运行脚本前先校验已安装的 tree 是否与 `pnpm-lock.yaml` 一致，不一致即中止。

此外，根 `package.json` 声明 `"packageManager": "pnpm@12.25.1"` 与 `engines.node >=24.0.0`，确保 pnpm 版本与 Node 版本在 CI 中被固定（CI 中的 `check` 脚本通过 `pnpm --filter @cs2-toolkit/<pkg> build && test` 逐包触发）。

## 5. 与版本更新的协作

`renovate.json` 仅扩展共享配置，不在此 repo 维护详细规则；实际 PR 生成、version range 更新策略由 `github>Starfie1d1272/.github` 定义。`pnpm-lock.yaml` 是 Renovate 同步更新的目标文件。

## 6. 小结

| 维度 | 实践 |
| --- | --- |
| 包管理器 | pnpm（版本 pinned 在 `packageManager` 字段） |
| 多包编排 | `pnpm-workspace.yaml` → `packages/*` |
| 锁文件 | `pnpm-lock.yaml`（CI 校验开启 `verifyDepsBeforeRun: error`） |
| 版本更新 | Renovate Bot（继承上游 `.github` 配置） |
| 内包引用 | `workspace:*` / `workspace:^x.y.z` |
| 外部依赖范围 | 仅根 `devDependencies`；发布包自身零运行时依赖（雷达除外，仅依赖 game-data） |
| 私源/缓存 | 未在本仓库发现 `.npmrc`、`.pnpmrc` 或私有 registry 配置，默认走官方 npm registry |
