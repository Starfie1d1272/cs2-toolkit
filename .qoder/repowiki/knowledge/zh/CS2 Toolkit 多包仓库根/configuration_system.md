## 1. 本仓库使用的配置体系

CS2 Toolkit 是一个纯 ESM TypeScript monorepo，没有传统意义上的「应用运行时配置文件」（无 `.env`、无 `application.properties`、无 `settings.yml`）。整个项目的「配置」被拆成四类，职责明确且互相隔离：

| 类型 | 载体 | 用途 | 作用域 |
|---|---|---|---|
| 工作区 / 包清单 | `pnpm-workspace.yaml`、各 `package.json` | 依赖解析、ESM 构建策略、Node 引擎版本、脚本入口 | 工程级 |
| 游戏数据契约 | `schemas/*.schema.json` | 用 JSON Schema draft-2020-12 描述快照/索引/物品/地图等数据结构 | 构建与校验期 |
| 静态常量 | `packages/assets/constants.json`、`packages/*/tsconfig.json` | 资产映射表、TS 编译选项 | 包级 |
| 运行时参数 | `RenderGsiCfgOptions`、`CreateGsiReceiverOptions` 等接口 | GSI CFG 生成、接收器、雷达渲染的配置 | 调用方传入的 JS 对象 |

**结论：本项目采用「声明式配置（Schema/JSON）+ 显式选项对象（typed options）」的模式，运行时不读取环境变量。**

## 2. 关键文件

- `pnpm-workspace.yaml` — 顶层工作区声明；禁用 `esbuild` 直接构建、要求 `minimumReleaseAge: 1440`、启用 `trustPolicy: no-downgrade`、`blockExoticSubdeps: true`、`verifyDepsBeforeRun: error`。
- `package.json`（根） — `type: "module"`、`packageManager: "pnpm@12.25.1"`、`engines.node >=24.0.0`；统一格式化工具（Prettier）、`devEngines.runtime` 指定 Node 26.x 开发环境。
- `scripts/lib/canonical.mjs` — 通过 `REPO_ROOT = path.resolve(__dirname, '..', '..')` 定位仓库根，并从根 `package.json` 中读取 Prettier 配置，实现跨包格式化一致。
- `renovate.json` — 仅继承上游 Renovate 规则（`extends: ["github>Starfie1d1272/.github"]`），依赖更新完全由外部集中管理。
- `context7.json` — 记录包的使用约定与最佳实践（例如「始终通过 `resolveSnapshot({ mode: 'historical', gameBuild })` 获取历史数据」）。
- `schemas/index.schema.json`（及 `assets-manifest.schema.json`、`competitive.schema.json`、`items.schema.json`、`manifest.schema.json`、`maps.schema.json`）— 所有生产数据的唯一契约；`$id` 指向 `https://cs2-toolkit.dev/schemas/...`。
- `packages/gsi/src/cfg.ts` — `renderGsiCfg(options)` 是唯一对外配置入口，内部有 `assertSafeVdfString`、`assertValidUri`、`formatPositiveFloat`、`formatNonNegativeFloat`、`formatInt` 五个校验器。
- `packages/gsi/src/receiver.ts` — 定义 `DEFAULT_GSI_HOST = '127.0.0.1'`、`DEFAULT_GSI_MAX_BODY_BYTES = 65536`、`DEFAULT_GSI_REQUEST_TIMEOUT_MS = 5000`，并在 `createGsiReceiver` 中以 `options.host ?? DEFAULT_GSI_HOST` 等形式合并。默认值全部在 Node 侧导出并通过 `node.ts` 重新暴露。
- `packages/assets/bin/extract.mjs` — 从同目录下的 `toolchain.json` 与 `constants.json` 加载静态常量（`TOOLCHAIN`、`CONSTANTS.competitiveMapIds`）；无 `.env` 读取逻辑。
- `scripts/validate-game-data.mjs`、`scripts/validate-assets.mjs` — 使用 `ajv` + `ajv-formats` 依据 `schemas/*.schema.json` 验证输出。
- `.editorconfig`、`.prettierignore` — 编辑器 / 格式化层面的全局行为开关。

## 3. 架构与设计约定

### 3.1 配置即代码（Typed Options）
几乎所有需要「调参」的能力都以函数形参的形式暴露。例如 GSI CFG 生成只接受 `RenderGsiCfgOptions`：

```ts
interface RenderGsiCfgOptions {
  name?: string;
  uri: string;
  timeout?: number;
  buffer?: number;
  throttle?: number;
  heartbeat?: number;
  token?: string;
  precisionTime?: number;
  precisionPosition?: number;
  precisionVector?: number;
  components?: readonly string[];
}
```
每个字段都有对应的校验器（长度、非空、范围、协议白名单 `http:`/`https:`），非法时直接抛错，而不是静默降级。

### 3.2 默认值就近声明，不在环境变量里查找
`receiver.ts` 中的三个 `DEFAULT_*` 常量是唯一的默认值来源；`createGsiReceiver` 用 `??` 短路合并。这意味着：**调用方必须显式传参才能覆盖**——而测试可以通过 `--skip-build --out-dir dist` 等真实 flag 来驱动。

### 3.3 静态配置以 JSON + Schema 形式提交
- `packages/assets/constants.json`、`packages/assets/files/manifest.json`、`data/index.json`、`data/snapshots/*/*.json` 都是已提交的不可变数据。
- 这些 JSON 由 `scripts/generate-assets.mjs` / `scripts/generate-game-data.mjs` 生成，再由 `schemas/*.schema.json` + AJV 约束结构。
- `scripts/lib/canonical.mjs.sortKeysDeep` + `sha256Hex` 保证 JSON 键顺序稳定，从而哈希可复现（这是发布流程可断言的前提）。

### 3.4 环境变量只在 CI / 发布脚本中被消费
对代码库的检索显示 `process.env` 仅在以下三处出现：
- `scripts/validate-game-data.mjs` — 校验脚本可能通过环境变量控制输出路径或跳过逻辑；
- `packages/assets/bin/extract.mjs` — 提取命令可能读取环境变量决定 Steam 内容路径；
- `.github/workflows/_release-package.yml` — 流水线凭据与 tag 推导。
**业务包本身（`game-data`、`radar`、`gsi`、`stats`）均不含 `process.env` 读取逻辑**，因此运行时代码与部署环境解耦。

### 3.5 安全边界
`cfg.ts` 中的 `UNSAFE_VDF_RE = /["\\\x00-\x1f\x7f]/` 对所有会写入 CSGO cfg 的字符串（name、token、uri、component）都做二次校验，防止 VDF 注入。`uri` 进一步限制为 `new URL()` 成功且协议为 `http:` / `https:`。

## 4. 观察到的约定与约束

1. **新增运行时调参一律做成带默认值的函数选项，不要引入新的 `process.env` 名。** 证据：`cfg.ts`、`receiver.ts` 的 `CreateGsiReceiverOptions`、`GsiReceiverAuthOptions` 全部采用此模式。
2. **任何 JSON 产出物都要对应一个 Schema，并以 `additionalProperties: false` 开启严格匹配。** 证据：`schemas/index.schema.json` 的完整属性定义。
3. **JSON 必须可序列化到稳定哈希。** 证据：`canonical.mjs` 提供 `sortKeysDeep` / `canonicalJson` / `sha256Hex`，且 `extract.mjs` 注释写明「Computes canonical calibrationSha256 identically to scripts/generate-game-data.mjs」。
4. **包内常量放在包的 `constants.json` 或 `package.json` 中，而不是 `.env`。** 证据：`packages/assets/constants.json`、根 `package.json` 的 `prettier` 区块被 `canonical.mjs` 反序列化后复用。
5. **Prettier / TS / ESLint 等横切工具配置集中在根 `package.json` → `pnpm-workspace.yaml` → `scripts/lib/canonical.mjs` 这一链路中共享，不在子包重复定义。**
6. **依赖治理由 Renovate 集中管理，本地不写版本号偏好。** 证据：`renovate.json` 仅 `extends` 上游配置。
7. **pnpm trust-policy 强制禁止降低依赖版本、拒绝 exotic subdeps。** 证据：`pnpm-workspace.yaml` 的 `trustPolicy: no-downgrade`、`blockExoticSubdeps: true`、`verifyDepsBeforeRun: error`。
8. **GSI 令牌与回调地址由 `renderGsiCfg(token)` / `uri` 显式传入，绝不从环境变量或注册表隐式发现。** 这保证了生成结果可重现、可在单元测试中构造。
9. **Node 运行时版本受双重锁定：** 根 `engines.node >=24.0.0` 与 `devEngines.runtime.version = "26.x"`（缺失时自动 `download`）。