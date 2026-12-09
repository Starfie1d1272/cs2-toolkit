## 1. 系统/工具总览

本仓库是一个 pnpm workspace monorepo，所有 `packages/*` 子包（`assets`、`game-data`、`gsi`、`radar`、`stats`）统一通过根 `package.json` + `pnpm-workspace.yaml` 管理依赖与脚本。构建采用 **TypeScript → tsc** 编译产出 `dist/index.js`，测试采用 **vitest**，代码格式化采用 **prettier**。外部构建产物由 Node ESM 脚本（`scripts/*.mjs`）生成，并通过 **GitHub Actions** 工作流执行 CI 检查与基于 npm OIDC Trusted Publishing 的 tag 触发式发布。

- 版本锁定：`pnpm@12.25.1`（`packageManager`），锁文件 `pnpm-lock.yaml`，CI 使用 `--frozen-lockfile`。
- 运行时约束：根 `engines.node >= 24.0.0`；各子包声明 `>=22.0.0`；`devEngines.runtime.name=node, version=26.x, onFail=download`。
- Workspace 安全策略（`pnpm-workspace.yaml`）：`blockExoticSubdeps: true`、`verifyDepsBeforeRun: error`、`trustPolicy: no-downgrade`，且显式 `allowBuilds: esbuild: false` 关闭 esbuild 的原生模块构建（esbuild 仅作为 devDependency 引入给其它用途）。

## 2. Key Files

- 根编排：`package.json`、`pnpm-workspace.yaml`、`pnpm-lock.yaml`、`.gitignore`。
- CI 检查流水线：`.github/workflows/ci.yml`（gatekeeper + node22-consumer-smoke）。 
- 通用发布模板：`.github/workflows/_release-package.yml`（被 4 个 release-* 工作流复用）。
- Tag 触发式发布入口：`.github/workflows/release-assets.yml`、`release-gsi.yml`、`release-radar.yml`、`release-stats.yml`、`release-game-data.yml`、`release-game-data.yml`、`release-assets.yml`。
- 资源/数据生成脚本：`scripts/generate-assets.mjs`、`scripts/generate-game-data.mjs`、`scripts/validate-assets.mjs`、`scripts/validate-game-data.mjs`、`scripts/smoke-*.mjs`、`scripts/lib/canonical.mjs`。
- 各子包入口：`packages/*/package.json`（含 `type: "module"`、`main`、`exports`、`files`、`scripts.build = "tsc -p tsconfig.json"`）。

## 3. 架构与约定

### 3.1 workspace + 子包构建约定
每个子包结构一致：`src/*.ts` → 编译到 `dist/`，`test/*.test.ts` 经 vitest 运行，`package.json` 中统一暴露 `build / typecheck / test` 三个 script，并在根 `pnpm check` 中以 `--filter @cs2-toolkit/<pkg>` 依次遍历 5 个子包。

### 3.2 生成型产物 vs 编译型产物
- **静态游戏数据**：`data/snapshots/YYYY-MM-DD-build-<BUILD_ID>/{competitive|items|maps}.json` + `schemas/*` JSON Schema；`scripts/generate-game-data.mjs` + `validate-game-data.mjs` 负责拉取并校验。
- **雷达地图与装备图标资产**：从 `assets/cs2/build-<BUILD_ID>/assets-manifest.json` 与快照派生，输出 `packages/assets/files/manifest.json`、`packages/assets/files/...`（PNG/SVG）以及 `packages/assets/src/manifest.ts`（含 BUILD_ID、COMPETITIVE_MAP_IDS 等编译期常量），由 `scripts/generate-assets.mjs` 完成复制与写入，并由 `scripts/validate-assets.mjs` 校验 SHA 与清单一致性。

### 3.3 Node 消费端冒烟矩阵
CI 中两个阶段：
1) `gatekeeper`：安装依赖 → `pnpm check` → 收集 5 个子包的 tarball（`dist/cs2-toolkit-<pkg>-*.tgz`）→ 上传 artifact。
2) `node22-consumer-smoke`：在纯 Node 22 环境下载 tarball → 执行 `scripts/smoke-node22-consumer.mjs --tarballs-dir dist`，用于验证发布包在较低 Node LTS 上的可消费性。

### 3.4 Tag 驱动发布流程（OIDC 可信发布）
发布工作流通过 `workflow_call` 复用 `_release-package.yml`，每个 `release-*.yml` 传入 `package_name`、`package_dir`、`tag_prefix`、`tarball_prefix`。

关键约束链：
- 分支前缀校验：`if [[ "$GITHUB_REF_NAME" != "$TAG_PREFIX"* ]] ... exit 1`，例如 assets 要求 tag 以 `assets-v` 开头。
- 语义化版本号推导：`VERSION="${GITHUB_REF_NAME#\"$TAG_PREFIX\"}"`。
- 包版本与 tag 必须严格相等：读取 `package_dir/package.json` 的 `version` 字段与 `VERSION` 比较，不等则退出。
- ancestry 检查：`git merge-base --is-ancestor HEAD origin/main`，tag 提交必须是 main 的祖先。
- 依赖安装：`pnpm install --frozen-lockfile` → `pnpm check`（完整 CI 检查通过后才可发布）。
- 发布方式：`npm publish "./$TARBALL" --access public --provenance`，即 **npm provenance / OIDC Trusted Publishing**，不使用持久化的 `NPM_TOKEN`。
- 发布后创建 GitHub Release：`gh release create "$TAG" "$TARBALL" --title "$TAG" --generate-notes`。

### 3.5 tarball 命名约定
格式为 `<tarball_prefix>-<semantic-version>.tgz`，例如 `cs2-toolkit-assets-0.1.2.tgz`、`cs2-toolkit-radar-0.2.3.tgz`，CI 与发布步骤通过 glob 匹配同一前缀进行产物传递。

## 4. 约束与规则

以下规则在源码/配置中有体现或已被实现强制校验：

- **Node 版本**：根包声明 `engines.node >= 24.0.0`，CI 使用 `.node-version` 指定构建用 Node（setup-node 读取该文件）；消费方冒烟固定在 Node 22 执行，说明发布的包需向下兼容至 Node 22。
- **lockfile 不可变性**：`pnpm install --frozen-lockfile`，任何变更会直接失败。
- **依赖安装前置检查**：`pnpm-workspace.yaml` 中 `verifyDepsBeforeRun: error` 与 `blockExoticSubdeps: true`、`trustPolicy: no-downgrade`，依赖树在安装阶段即被拒绝不合法项。
- **禁止 esbuild 原生构建**：`pnpm-workspace.yaml` 中 `allowBuilds: esbuild: false` 阻止 workspace 中的 esbuild 构建钩子执行。
- **Tag 与包版本一致**：`_release-package.yml` 中 `node -p "JSON.parse(require('node:fs').readFileSync(process.env.PACKAGE_DIR + '/package.json', 'utf8')).version"` 与 tag 去除 prefix 后的值比对，不一致即 abort。
- **Tag 必须在 main 上**：同上步骤 `git merge-base --is-ancestor HEAD origin/main`。
- **Tag 前缀校验**：如 `assets-v*`、`gsi-v*`、`radar-v*`、`stats-v*`、`game-data-v*`，不符合则报错。
- **构建产物完整性**：`ci.yml` 通过 `actions/upload-artifact` 并以 `if-no-files-found: error` 保证 5 个 tarball 均存在。
- **完整质量门禁**：`pnpm check` 串联了 format:check、validate(game-data)/validate(assets)、对所有子包顺序执行 build + test，以及全部 smoke 脚本，任一失败即阻断 CI 与发布。
- **Prettier 规范化**：生成脚本通过 `lib/canonical.mjs` 的 `formatWithRootPrettier` 写入 `packages/assets/files/manifest.json` 与 `packages/assets/src/manifest.ts`，确保生成内容与仓库 Prettier 配置（`printWidth: 100`、`semi: true`、`singleQuote: true`、`trailingComma: all`）一致。
- **子包 entry 固定约定**：各 `package.json` 统一使用 `main: "./dist/index.js"`、`types: "./dist/index.d.ts"`，构建命令统一为 `tsc -p tsconfig.json`，新增包应遵循此约定。

## 5. 不适用项

- 无 Dockerfile / Makefile / shell 构建脚本；无 cross-compile 配置；打包完全依赖 pnpm workspace 与 npm publish --provenance。
