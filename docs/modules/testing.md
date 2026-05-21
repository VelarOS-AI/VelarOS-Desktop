# 测试体系

## 模块范围

- 代码目录：`src/test/**`
- 运行命令：`bun test`、`bun run typecheck`、`bun run scripts:run check:architecture`、`bun run check`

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
      "@velaros/memory-knowledge": ["./packages/memory-knowledge/src/index.ts"],
      "@velaros/model-runtime": ["./packages/model-runtime/src/index.ts"],
      "@velaros/office-tools": ["./packages/office-tools/src/index.ts"],
      "@velaros/system-tools": ["./packages/system-tools/src/index.ts"],
      "@velaros/ui-foundation": ["./packages/ui-foundation/src/index.ts"],
      "@velaros/ui-foundation/*": ["./packages/ui-foundation/src/*"],
      "@velaros/ui-velar": ["./packages/ui-velar/src/index.ts"],
      "@velaros/ui-velar/*": ["./packages/ui-velar/src/*"],
      "@velaros/workspace": ["./packages/workspace/src/index.ts"],
      "@velaros/workspace/*": ["./packages/workspace/src/*"],
      "@velaros/workspace-tools": ["./packages/workspace-tools/src/index.ts"]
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

## 测试分布

| 范围 | 路径 |
| --- | --- |
| domain | `src/test/domain/**` |
| main agent/events/model/services | `src/test/main/**`、`src/test/services/**` |
| storage | `src/test/storage/**` |
| tools | `src/test/tools/**` |
| renderer | `src/test/renderer/**` |
| shared | `src/test/shared/**` |

## 默认验证策略

AI 修改代码时的长期目标架构见 [AI 开发质量管线](../harness/ai-dev-quality-pipeline.md)。该管线会把测试按模块注册，按 changed files 和风险选择最小验证闭环，并把验证结果写成机器可读报告。当前手动验证策略仍按下文执行。

当前 P0 入口：

```text
node scripts/quality/select.mjs --changed   # 只根据当前 git changes 输出将要运行的 suite
node scripts/quality/run.mjs --changed  # 运行 changed-files 选择出的 suite，并写入 .velaros/test-runs/<run-id>/
node scripts/quality/run.mjs --changed --quality-policy focused # 只跑直接命中改动的 focused suite，跳过 always-run 大门禁
node scripts/quality/run.mjs --all      # 按资源锁调度注册器中的全部 suite
node scripts/quality/report.mjs   # 重建最近一次质量报告的 summary / html
node scripts/quality/status.mjs   # 读取 latest.json，输出给外部 AI 使用的质量状态
node scripts/quality/explain.mjs  # 输出最近一次质量运行的 Markdown brief
node scripts/quality/task-template.mjs # 生成自我迭代任务请求 JSON 草稿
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
- 能力加载自动批准场景用 `能力自动批准卡片` 条目验证：开启全局自动批准后触发 `enable_tool_categories`，应出现“已自动批准能力请求”卡片。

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
