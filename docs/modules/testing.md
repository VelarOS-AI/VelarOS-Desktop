# 测试体系

## 模块范围

- 代码目录：`src/test/**`（App 测试，Bun runner）、`packages/*/test/**`（各发布型包自测，node:test）、`tests/eval/**`（App 级 Agent eval）
- 共享支撑：`src/test/support/**`（App 级 helper/factory/fake，不跨发布边界）、`tests/eval/support/**`（eval harness）
- 人用入口：`bun run quality:console`（本地网页控制台，浏览器里点击运行 suite / changed / Agent eval）、`bun run check`、`bun run typecheck`、`bun run lint`
- 内部命令（不在 `package.json`，经 `scripts:run` 调用）：`bun run scripts:run test`（= `test:app` + `test:packages`）、`scripts:run test:app`、`scripts:run test:tools:matrix`、`scripts:run test:packages`、`scripts:run test:eval:mock`、`scripts:run eval:dry-run`、`scripts:run eval:real`、`scripts:run check:architecture`
- 说明：测试/eval 这些命令不是给人直接敲的，已从 `package.json` 隐藏到 `scripts/package-scripts/full-root-scripts.mjs`；日常请用上面的控制台，CI 用 `scripts:run` 或 `node scripts/quality/run.mjs` 调用。

## 模块解析规则（关键基础设施）

`bun test` 默认通过 `node_modules/@velaros/<pkg>` 这个 workspace symlink 走 `package.json` 的 `main` 字段，会指向 `packages/<pkg>/dist/index.js`。如果 dist 不是最新构建，测试会**静默地**跑老代码——typecheck 走 src 一切正常，运行时 vite alias 也走 src，但 bun test 看到的是 stale dist，导致"测试通过 ≠ 当前源码可工作"。

为了消除这条裂缝，根 `tsconfig.json` 必须把所有 workspace 包都加到 `paths`，让 bun 解析时优先走 src：

```json
{
  "compilerOptions": {
    "paths": {
      "@velaros/agent-runtime": ["./packages/agent-runtime/src/index.ts"],
      "@velaros/browser-runtime": ["./packages/browser-runtime/src/index.ts"],
      "@velaros/browser-tools": ["./packages/browser-tools/src/index.ts"],
      "@velaros/core": ["./packages/core/src/index.ts"],
      "@velaros/core/*": ["./packages/core/src/*"],
      "@velaros/memory": ["./packages/memory/src/index.ts"],
      "@velaros/model-runtime": ["./packages/model-runtime/src/index.ts"],
      "@velaros/office-tools": ["./packages/office-tools/src/index.ts"],
      "@velaros/system-tools": ["./packages/system-tools/src/index.ts"],
      "@velaros/ui": ["./packages/ui/src/index.ts"],
      "@velaros/ui/*": ["./packages/ui/src/*"],
      "@velaros/workspace": ["./packages/workspace/src/index.ts"],
      "@velaros/workspace/*": ["./packages/workspace/src/*"],
      "@velarosDesktop workspace collection": ["./src/main/tools/collections/workspace/index.ts"]
    }
  }
}
```

新增 workspace 包时必须同步加 path alias，否则它的测试会落到 stale dist。`tsconfig.node.json` / `tsconfig.web.json` 各自也维护 alias，但根 `tsconfig.json` 的 paths 是 bun:test 唯一吃的那一份。

冒烟办法：写一个最小测试 `import * as Mod from '@velaros/<pkg>'` 后 `console.log(Object.keys(Mod).length)`，比较加 alias 前后导出数量是否变化。一旦数量变化就说明之前在跑 dist。

## 职责

- 覆盖 domain、storage、agent、tools、services、renderer hooks/features、shared utils。
- 为重构提供行为锁。
- 对架构边界提供脚本护栏。

## 不负责

- 不替代文档说明模块职责。
- 不通过快照掩盖行为变化。
- 不用脆弱测试固化实现细节，除非实现细节本身就是契约。

本地网页控制台（`bun run quality:console`）提供两层视图：

- **套件**：按 `quality.config.mjs` suite 与根测试脚本（`test:app`、`test:packages`、Agent eval）运行。
- **单文件**：扫描 `src/test/**`、`packages/*/test/**`、`tests/eval/**` 全部测试文件，按目录分组展示说明，支持搜索与 `node scripts/quality/run-test-file.mjs <path>` 单独运行。

单文件说明来自文件头 `@test-meta`（见 `src/test/README.md`）或首个 `test('…')` 标题；定点覆盖在 `scripts/quality/test-catalog.overrides.mjs`。

## 测试分布

| 范围 | 路径 |
| --- | --- |
| domain | `src/test/domain/**` |
| main agent/events/model/services | `src/test/main/**`、`src/test/services/**` |
| storage | `src/test/storage/**` |
| tools | `src/test/tools/**` |
| renderer | `src/test/renderer/**` |
| shared | `src/test/shared/**` |

## 双轴测试结构与 runner 边界（关键）

测试不靠目录分类，而靠两个正交的轴描述：

- **轴一 · 物理归属**：测试放在靠近被测代码的位置（`src/test/**` / `packages/*/test/**` / `tests/eval/**`）。
- **轴二 · 执行属性**：由 `quality.config.mjs` 的标签统一表达，不另起平行目录或平行脚本：
  - `testType`：`static | unit | contract | integration | regression | smoke | e2e | agent-eval | build`
  - `cost`：`free`（默认，可无限跑）| `paid`（调用真实模型，必须人工同意 + 预算闸门）
  - 既有 `tier`（`smoke | focused | full | manual`）/ `domain` / `resourceLocks` 继续有效。

两个 runner 走两条不同的模块解析路径，**绝不能混**：

| runner | 内部命令 | 解析 | 测什么 |
| --- | --- | --- | --- |
| Bun | `scripts:run test:app`（`bun test src/test`） | tsconfig `paths` → **源码 src** | App 逻辑 |
| Bun | `scripts:run test:tools:matrix`（`bun --conditions=source scripts/tool-execution-matrix.mjs`） | 源码 + package CLI runner | AI 可见工具面、安全工具真执行、host-required 错误码 |
| node:test | `scripts:run test:packages`（`bun run --filter './packages/*' test`） | 各包 `test` 脚本先 **build** 再 import `../dist` | 发布产物契约 |
| Bun | `scripts:run test:eval:mock`（`bun test tests/eval/mock`） | 源码 + cassette 回放 | 确定性 Agent eval |

边界规则：

- `test:app` 只扫 `src/test`；该目录下统一用 `bun:test`（断言用 `node:assert/strict`，类型经 `src/test/bun-test.d.ts`）。不要在 `src/test` 放 `node:test` 文件。
- `test:packages` 永远委托各包自己的 `test`（先 build 再 `node --test test/*.mjs`）。**绝不**在根写 `node --test packages/*/test/*.mjs`——那会跳过 build 命中 stale dist（见上文“模块解析规则”）。
- 各发布型包按独立发布对待：node:test 是设计选择（零依赖、匹配包 `engines.node`），不是技术债。包的测试支撑留在 `packages/*/test/`，不从 `src/test/support` 共享。

## Agent eval（确定性 + 真模型 nightly）

`tests/eval/` 是 App 级 Agent eval harness，分两层（详见 `tests/eval/README.md`）：

| 层 | 内部命令 | 何时跑 | 成本 | 阻塞 |
| --- | --- | --- | --- | --- |
| `mock`（确定性回放） | `scripts:run test:eval:mock` | 每个 PR | 免费 | 阻塞 |
| `real`（真模型，默认 AirJelly） | `scripts:run eval:real` | nightly，人工触发 | 付费 | 非阻塞 |

真模型路径是 **deny-by-default**，任何一道闸门失败都只会“跳过、不花钱”：

1. **人工同意**：付费 real 跑需 `VELAROS_EVAL_ENABLED=true`；CI 下还需受保护 Environment 注入 `VELAROS_EVAL_APPROVED=true`；本地需显式 `--i-understand-this-costs-money`。
2. **预算硬护栏**：`maxCases / maxOutputTokensPerCase / maxTotalTokens / maxWallClockMs`，每次请求前刹车。
3. **强制 dry-run 估算**：`scripts:run eval:dry-run` 只估算，不调用模型。
4. **账号级兜底**：AirJelly eval 专用账号在网关侧设独立额度（代码之外的终极防线）。

密钥归属：harness 不持有裸 LLM key；AirJelly 走签名网关，唯一秘密是 eval 专用账号的 `VELAROS_EVAL_AIRJELLY_REFRESH_TOKEN`。无头 real eval 经 `AirJellyGatewayClient.configureHeadlessSession()` 注入 refresh token（不写桌面 session cache、禁止 OAuth 回落）；缺少 token 或网关失败时返回 `infra-error`（非质量回退），绝不静默花钱。

## CI 门禁分层

`.github/workflows/`：

- `pr.yml`（阻塞）：`lint` + 基于 changed-files 的 `quality/run.mjs`（arch + typecheck + 命中测试）+ `test:eval:mock`。全免费。
- `nightly.yml`：`nightly-full`（定时+手动，全量 + `test:packages` + `eval:mock` + `eval:dry-run`，免费）；`real-llm-eval`（仅手动 + 受保护 Environment 批准，付费、非阻塞）。
- `release.yml`：现有 `release:1.0` 根门禁 + `test:packages` + `eval:mock`。

CI 一律调用 `scripts/quality/run.mjs` 与既有根脚本，不在 YAML 里重写 suite 清单。

## 默认验证策略

AI 修改代码时按 changed files、模块风险和用户可见面选择最小验证闭环，并把验证结果写成可复核的报告。当前手动验证策略仍按下文执行。

当前 P0 入口：

```text
node scripts/quality/select.mjs --changed   # 只根据当前 git changes 输出将要运行的 suite
node scripts/quality/run.mjs --changed  # 运行 changed-files 选择出的 suite，并写入 .velaros/test-runs/<run-id>/
node scripts/quality/run.mjs --changed --quality-policy focused # 只跑直接命中改动的 focused suite，跳过 always-run 大门禁
node scripts/quality/run.mjs --all      # 按资源锁调度注册器中的全部 suite
node scripts/quality/report.mjs   # 重建最近一次质量报告的 summary / html
node scripts/quality/status.mjs   # 读取 latest.json，输出给外部 AI 使用的质量状态
node scripts/quality/explain.mjs  # 输出最近一次质量运行的 Markdown brief
```

最近一次运行的稳定入口是 `.velaros/test-runs/latest.json`。外部 AI、Dev Console 或 CI 应优先读取它，再跳转到对应 `<run-id>/run.json`。

`node scripts/quality/run.mjs --changed` 已支持基础资源锁调度：独占 suite 先单独运行，允许并发且没有共享锁的 suite 会在 `quality.config.mjs` 的 `maxConcurrency` 限制内并发运行。

声明了 JUnit 报告的 `bun test` suite 会把 XML 产物写入 `.velaros/test-runs/<run-id>/junit/`，并在 `summary.md` 与 `run.json` 中记录路径、测试总数、失败数、跳过数和失败用例摘要。每次报告还会生成 `docs-sync.md` / `docs-sync.json`，列出候选文档、已改文档和仍需人工判断的文档同步项。

失败报告会额外写入 `failureCategory`、`diagnostic.summary`、`nextActions` 和 run 级 `qualityAssessment`。AI 处理失败时先读 `qualityAssessment.nextActions`，再打开对应 suite log / JUnit 失败用例。

小改动默认跑最小闭环：

```text
bun run scripts:run check:architecture
bun run typecheck
相关测试
```

跨层或高风险改动再跑完整闭环：

```text
bun run check
```

文档-only 改动：

```text
bun run scripts:run check:architecture
```

## 测试新增策略

测试是风险护栏，不是每次改动的默认产物。AI 修改代码时必须先问：

1. 这个行为是否已经被相邻测试覆盖？
2. 能否扩展现有测试文件，而不是新增测试文件？
3. 这次改动是否改变了 public contract、状态机、权限、安全边界或跨层协议？
4. 如果不加测试，未来最可能回归的具体行为是什么？

只有满足下面条件之一，才建议新增或扩展测试：

- 修复了明确 bug，需要防回归。
- 新增用户可见行为、IPC/shared DTO、tool schema、权限规则或状态机状态。
- 修改路径安全、文件写入、命令执行、模型/tool 调度、execution 生命周期等高风险逻辑。
- 大重构改变了模块内部结构，但必须证明外部行为不变。
- 现有测试没有覆盖新增分支，且该分支失败后影响明显。

以下情况默认不新增测试：

- 文档-only、注释-only、纯格式化。
- 只改类型导入、命名或内部拆文件，且已有行为测试覆盖。
- UI 文案、样式、布局微调，除非影响关键交互状态。
- 薄 adapter / façade 的简单转发，除非涉及参数归一化、权限、错误包装或 session 解析。
- 为了“看起来完整”给每个小 helper 单独建测试。

## 人工冒烟提示词

部分模型/tool 调用效果只能通过真实聊天运行确认，例如工具选择、权限卡片、非阻塞建议卡片、stream 状态和用户确认流程。Chat composer 提供 debug-only 人工冒烟入口：

- 配置表：`src/renderer/src/features/chat/models/chatManualTestPrompts.ts`
- UI 入口：开启 Settings debug 开关后，聊天框 `+ -> 测试`
- 消费方式：点击测试标题只把最小提示词填入输入框，不自动发送
- 能力加载自动批准场景用 `能力自动批准卡片` 条目验证：开启全局自动批准后触发 `tool_space` 的 `replace` page-in 能力页，应出现“已自动批准能力请求”卡片。

AI 修改代码后，如果静态测试无法覆盖真实模型调用效果，应在 `ChatManualSmokeTestConfig` 中新增或更新一条最小冒烟提示词，并在最终回复里告知用户具体点击路径和期望观察结果。提示词必须稳定、短小、可人工判断，不包含破坏性写入、秘密信息或依赖随机外部服务的步骤。

## 测试文件新增规则

- 优先扩展相邻已有测试文件。
- 新增测试文件前必须确认没有合适的同模块测试文件。
- 新测试文件名必须对应源码模块或 feature model，不按单个小函数碎片化命名。
- 不为 private implementation detail 单独建长期测试，除非该 detail 是稳定算法契约。
- 不用大快照替代明确断言。
- 不复制已有场景；新增断言必须覆盖新的风险或行为。

## 验证选择矩阵

| 改动类型 | 默认验证 |
| --- | --- |
| docs-only | `bun run scripts:run check:architecture` |
| shared 类型/常量 | `bun run scripts:run check:architecture`、`bun run typecheck`、相关 shared 测试 |
| IPC / preload | `bun run scripts:run check:architecture`、`bun run typecheck`、相关 service/renderer 调用测试 |
| domain/storage 行为 | `bun run scripts:run check:architecture`、`bun run typecheck`、对应 domain/storage 测试 |
| agent/tools 行为 | `bun run scripts:run check:architecture`、`bun run typecheck`、对应 agent/tools 测试 |
| renderer hook/feature model | `bun run scripts:run check:architecture`、`bun run typecheck`、对应 renderer 测试 |
| 跨层重构 | 相关测试先跑，风险高再 `bun run check` |

最终回复里要写清楚跑了哪些验证。没有新增测试时，不需要道歉；只要说明现有测试覆盖点或本次不新增的原因。

## Architecture Check 覆盖范围

`bun run scripts:run check:architecture` 当前覆盖：

- 源码分层导入边界。
- 禁止特定外部依赖和 package dependency。
- IPC handler 注册边界：新增 `ipcMain.handle` 应放在 `src/main/*/Ipc.ts`。
- Service handler 边界：不允许新增 Service `registerHandlers()`。
- renderer style 文件重名。
- `@velaros-no-tailwind` 样式文件不得使用 `@reference` / `@apply`。
- docs 文件名小写、相对链接有效。
- `docs/modules/readme.md` 必须索引所有模块文档。

## 扩展点

- 新增 domain 行为：优先扩展对应 domain 测试。
- 新增 storage helper：优先扩展对应 storage 测试。
- 新增 tool：优先扩展 tools collection/registry/visibility 测试。
- 新增 renderer hook/feature model：优先扩展 renderer hook/feature 测试。
- 新增 IPC DTO：优先扩展 shared 或调用链测试。

## 常见风险

- 只跑 typecheck，不跑相关行为测试。
- 大重构没有先补行为锁。
- 测试命名路径和源码模块不对应，后续 AI 找不到验证点。
- AI 为低风险改动机械新增测试文件，拖慢开发节奏。
- 大量测试覆盖同一条薄转发路径，真正风险点反而不清楚。

## 文档同步触发点

新增长期测试分类、验证命令、架构检查规则或模块测试锚点时，同步本文档和对应模块文档。
