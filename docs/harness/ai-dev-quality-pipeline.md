# AI 开发质量管线

> 本文定义 VelarOS 面向 AI 开发的质量管线目标架构。
> 目标不是让每次改动都跑完整 `bun run check`，而是让 Codex、Cursor、Claude Code 等稳定外部 AI 以“开发者 / 老师”的身份，按同一套注册器、调度器、报告和文档同步协议，开发、观察、评估并优化 VelarOS 内部 AI 这套产品能力。
> 外部 AI 接管人类 Dev Console 操作的完整控制平面，以 [external-agent-supervisor-control-plane.md](./external-agent-supervisor-control-plane.md) 为准；本文保留质量管线和已落地任务网关状态。

## 主线校准

这套系统的最终目标不是“多一个 CLI 或 HTTP 入口”，而是让外部 AI supervisor 逐步代替人类开发者完成 Dev Console 里的监督工作：观察内部 AI、打断停止、追加消息、提供授权、启停插件、切换 Solo / Team / 模型 / maxSteps、运行模块化测试、分析失败并发起 repair。

因此本文中的 CLI、HTTP、MCP 风格 tools 都只是 transport。稳定目标是同一套 supervisor control plane：

- 人在页面中能做的 debug / 监督动作，外部 AI 也要能通过结构化 API 做。
- 外部 AI 做过的动作必须写入账本，并实时反馈到 Dev Console。
- 外部 AI 读取监督轨迹时优先走专用 supervisor event stream：`GET /tasks/:taskId/supervisor-events`、`task-client supervisor-events` 或 `velaros_self_iteration_supervisor_events`，这样不用在通用 run event tail 里自行筛控制事件。
- 外部 AI 优化内部工具链路前，必须能直接试调用 VelarOS 内部工具：`POST /tasks/:taskId/tool-probe`、`task-client probe-tool` 或 `velaros_self_iteration_probe_tool` 会按本次会话 profile 构造内部 Agent 的工具上下文，返回工具可见性、权限、真实输出或阻塞原因。
- 页面主区域展示内部 AI 执行状态；右侧 Supervisor Lane 展示外部 AI 的观察摘要、决策、工具调用和下一步等待条件。
- 质量管线负责裁判和证据，不替代 supervisor loop。

## 目标

- 支持按模块开发、按模块验证，避免小改动触发全量测试。
- 区分前端、主进程、共享协议、数据库、工具、模型运行时、自我迭代等验证域。
- 允许测试任务声明并发、串行、资源锁、依赖关系和产物位置。
- 给 AI 一个稳定入口：分析需求、修改代码、选择验证、运行验证、出报告、同步文档。
- 给外部 AI 一个稳定后台或 CLI 接口，让外部 AI 可以驱动 VelarOS 内部 AI 执行真实任务，观察执行链路、上下文、工具调用和质量证据，再判断应该修产品代码、提示词、工具能力、权限策略还是测试文档。
- 让自我迭代从页面自驱 demo 变成外部 AI 主导、内部 AI 被观测和被训练的可审计工程系统。

## 非目标

- 不把所有验证都塞进一个大脚本。
- 不要求所有变更都新增测试。
- 不让外部 AI 直接绕过 VelarOS 的权限、确认、worktree 和 promotion 边界。
- 不让 VelarOS 内部 AI 无外部开发者监督地长期自触发、自 promotion 或自我改写主线。
- 不把愿景写成已落地能力；本文描述的是目标架构和分阶段落地路线。

## 总体结构

```text
外部 AI / 人类开发者 / CI
  -> AI 开发入口协议
  -> 变更影响分析器
  -> 质量注册器
  -> 管线调度器
  -> 验证执行器
  -> 报告聚合器
  -> 文档同步检查器
  -> 内部 AI 任务网关
  -> 运行账本 / 报告 / Dev Console 展示
```

这条链路应同时支持两种模式：

- **普通开发模式**：外部 AI 修改当前仓库后，按影响范围选择最小验证闭环。
- **内部 AI 产品开发模式**：外部 AI 像老师一样给 VelarOS 内部 AI 下发任务，内部 AI 在隔离 worktree 中真实执行；外部 AI 根据报告、日志、测试结果、上下文链路和运行证据，判断内部 AI 的产品能力哪里需要优化，再回到代码、提示词、工具、权限、测试或文档层面修复。

## 目录建议

第一阶段优先落这些文件：

```text
quality.config.mjs
scripts/quality/run.mjs
scripts/quality/report.mjs
scripts/quality/select.mjs
docs/harness/ai-dev-quality-pipeline.md
docs/harness/quality-report-schema.md
docs/harness/quality-suite-registry.md
```

后续接入 AI 工具时再增加：

```text
AGENTS.md
.cursor/rules/velaros-quality-pipeline.mdc
.claude/commands/velaros-quality.md
.claude/hooks/velaros-quality-post-edit.sh
```

这些入口只做提示和适配，真正行为必须落在 `scripts/quality/*` 和 VelarOS 内部服务里，避免每个 AI 工具维护一套流程。

## 主流 AI 工具适配原则

外部工具层只承载“让 AI 发现并调用项目协议”的薄适配：

- Codex 使用 `AGENTS.md` 做仓库级操作说明，内容指向本质量管线和模块文档。
- Cursor 使用 `.cursor/rules/*.mdc` 做项目规则和模块上下文，规则里只声明入口命令和证据要求。
- Claude Code 使用 project skill / slash command / hook，把修改后的质量状态注入上下文或触发只读检查。
- Playwright、Bun test、CI 等验证工具继续输出机器可读报告，例如 JUnit、JSON、HTML artifact。

适配层可以变化；稳定契约必须是仓库内的 CLI、JSON schema、报告目录和 VelarOS main/service API。这样 Codex、Cursor、Claude Code、VelarOS 自己的 AI 或未来其它 agent 都只需要接同一个协议。

## 质量注册器

质量注册器是整套系统的核心。每个 suite 都是一条可调度声明，而不是一段随手写的命令。

建议字段：

```ts
interface QualitySuite {
  id: string
  title: string
  domain: QualityDomain
  tier: QualityTier
  command: string
  paths: string[]
  relatedDocs: string[]
  dependsOn?: string[]
  canRunInParallel: boolean
  manual?: boolean
  resourceLocks?: QualityResourceLock[]
  timeoutMs?: number
  reports?: QualityReportArtifact[]
}
```

建议枚举：

```ts
type QualityDomain =
  | 'architecture'
  | 'types'
  | 'frontend'
  | 'main'
  | 'shared'
  | 'database'
  | 'storage'
  | 'tools'
  | 'model-runtime'
  | 'agent-runtime'
  | 'execution'
  | 'self-iteration'
  | 'browser-runtime'
  | 'docs'
  | 'build'

type QualityTier = 'smoke' | 'focused' | 'integration' | 'full'

type QualityResourceLock =
  | 'electron-runtime'
  | 'sqlite'
  | 'filesystem-workspace'
  | 'git-worktree'
  | 'model-provider'
  | 'network'
  | 'browser'
```

注册器要解决三个问题：

1. **选什么**：根据 changed files、任务类型、模块文档和风险标签选择 suite。
2. **怎么跑**：根据依赖和锁生成 DAG，能并发就并发，需要串行就串行。
3. **怎么证明**：每个 suite 都必须有结构化结果、日志路径和最终报告。

`manual: true` 的 suite 不参与 changed-files 默认选择，只在 `--suite <id>` 或 `--all` 时运行，适合 `build` 这类高成本门禁。

## 模块化验证域

推荐第一版注册这些 suite：

| suite | domain | 默认触发 |
| --- | --- | --- |
| `architecture` | architecture | 所有代码改动、文档链接改动 |
| `typecheck:node` | types/main/shared | `src/main/**`、`src/preload/**`、`packages/**` |
| `typecheck:web` | types/frontend | `src/renderer/**`、UI 包 |
| `test:shared` | shared | `src/shared/**`、`packages/core/**` |
| `test:main` | main | `src/main/**` |
| `test:renderer` | frontend | `src/renderer/**` |
| `test:storage` | database/storage | storage、migration、sqlite 相关改动 |
| `test:tools` | tools | `src/main/tools/**`、`packages/*-tools/**` |
| `test:agent-runtime` | agent-runtime | `packages/agent-runtime/**` |
| `test:execution` | execution | execution、team、solo 调度相关改动 |
| `self-iteration:task-schema` | self-iteration | `scripts/self-iteration/**` |
| `test:self-iteration` | self-iteration | selfIteration、Dev Console、system self tools |
| `component-library` | frontend | component library registry/API/docs |
| `build` | build | 跨层、高风险、发布前 |

示例注册：

```ts
{
  id: 'test:self-iteration',
  title: 'Self iteration behavior tests',
  domain: 'self-iteration',
  tier: 'focused',
  command: 'bun test src/test/domain/selfIteration src/test/renderer/features/devConsole src/test/tools/collections/SystemSelfIterationTools.test.ts',
  paths: [
    'src/main/selfIteration/**',
    'src/renderer/src/features/devConsole/**',
    'packages/system-tools/src/SelfIteration.ts'
  ],
  relatedDocs: [
    'docs/self-iteration-workbench.md',
    'docs/modules/domain-self-iteration.md'
  ],
  canRunInParallel: false,
  resourceLocks: ['git-worktree', 'electron-runtime']
}
```

## 变更影响分析

影响分析器输入：

- 用户目标。
- `git diff --name-only`。
- `git status --short`。
- 相关模块文档。
- `quality.config.mjs` suite 路径匹配。
- 可选：AI 对风险标签的结构化判断。

输出：

```ts
interface QualitySelection {
  changedFiles: string[]
  affectedDomains: QualityDomain[]
  requiredSuites: string[]
  optionalSuites: string[]
  skippedSuites: Array<{ id: string; reason: string }>
  documentationCandidates: string[]
  riskLevel: 'low' | 'medium' | 'high'
}
```

选择策略：

- docs-only：只跑文档链接 / architecture。
- 单模块纯逻辑：architecture + 对应 typecheck + 对应 focused test。
- frontend：architecture + typecheck:web + renderer focused test；视觉或交互变更追加浏览器/人工冒烟。
- main / IPC / shared：architecture + typecheck:node + typecheck:web + shared/main 相关测试。
- database / storage：architecture + typecheck:node + storage/migration 相关测试，必要时串行。
- execution / agent / tool 调度：architecture + typecheck + 对应 runtime 测试，风险高时追加 full check。
- self-iteration：architecture + typecheck + self-iteration suite + 必要的分身运行证据。

## 调度管线

管线分三层：

1. **Preflight**：确认依赖、包管理器、git 状态、工作区根、已有未提交改动。
2. **DAG 执行**：按 `dependsOn`、`canRunInParallel`、`resourceLocks` 调度 suite。
3. **Postflight**：聚合报告、提取失败、生成文档同步建议、输出 AI 可读结论。

串行规则：

- 同一个 `resourceLock` 的 suite 不能并发。
- `electron-runtime`、`git-worktree`、`sqlite` 默认串行。
- `typecheck:node` 和 `typecheck:web` 可以并发。
- 无共享状态的 Bun 测试目录可以并发；有全局 mock、文件系统、数据库或进程控制时保持串行。

## 报告产物

每次运行写入：

```text
.velaros/test-runs/<run-id>/
  run.json
  summary.md
  selection.json
  suites/
    <suite-id>.json
    <suite-id>.log
  junit/
    <suite-id>.xml
  html/
    index.html
  docs-sync.md
.velaros/test-runs/latest.json
```

`run.json` 是机器读入口，`summary.md` 是人类和 AI 都能读的摘要，`html/index.html` 用于 Dev Console 或浏览器展示。
`latest.json` 是稳定入口，只保存最近一次 run 的指针、关键状态、测试摘要和质量评估；外部 AI / Dev Console / CI 应先读它，再跳到对应 `run.json`。

报告必须回答：

- 本次改了什么范围。
- 为什么选择这些 suite。
- 哪些 suite 通过、失败、跳过。
- 失败的首要错误和证据路径。
- 哪些文档可能需要同步。
- 下一步建议是修复、扩大验证、人工确认还是 promotion。

## AI 开发协议

所有 AI 工具进入项目时遵循同一协议：

1. 读 `docs/harness/readme.md` 和本文件。
2. 根据用户目标和 diff 做影响分析。
3. 修改代码前确认模块边界和文档锚点。
4. 修改后运行 `scripts/quality/run.mjs --changed`。
5. 如果失败，读取 `run.json` 和 suite log 后修复。
6. 如果通过，运行或生成 `scripts/quality/report.mjs`。
7. 根据 `docs-sync.md` 同步文档。
8. 最终回复只汇报实际运行过的验证和剩余风险。

这套协议要同时映射到：

- Codex：`AGENTS.md` + 项目文档路线。
- Cursor：`.cursor/rules/*.mdc`。
- Claude Code：slash command / hook。
- VelarOS：workspace tool / Dev Console / self-iteration loop。
- CI：GitHub Actions artifact + job summary。

## 外部 AI 调内部 AI

这是内部 AI 产品开发的关键扩展：外部 AI 不只是跑测试，而是可以把一个任务交给 VelarOS 内部 AI，让内部 AI 在真实产品上下文中执行。这里的主语始终是外部 AI 开发者；内部 AI 是被测试、被观察、被打分和被改进的产品能力，不是无监督的自动开发者。

建议抽象为 `SelfIterationTaskGateway`：

```ts
interface SelfIterationTaskRequest {
  objective: string
  mode: 'analyze' | 'edit' | 'verify' | 'repair' | 'full-loop'
  workspaceRoot: string
  targetBranch?: string
  maxRounds: number
  qualityPolicy: 'changed' | 'focused' | 'full'
  allowPromotion: boolean
  requiredEvidence?: Array<'diff' | 'tests' | 'runtime' | 'target-chat' | 'screenshot' | 'docs'>
}

interface SelfIterationTaskResult {
  taskId: string
  status: 'passed' | 'failed' | 'blocked' | 'needs-input' | 'promoted'
  runner: {
    sessionId: string
    runId: string | null
    dispatchStatus: 'not-required' | 'prepared' | 'blocked'
    executionStatus: string | null
    observeScope: 'workspace'
    taskStatusCommand: string
    appIpcMethod: 'selfIteration.executeSelfIterationTaskRun'
    abortIpcMethod: 'selfIteration.abortSelfIterationRun'
    abortRunRequest: {
      runId: string
      workspaceRoot: string
      reason?: string
      requestedBy?: string
      stopTarget?: boolean
      forceTarget?: boolean
    } | null
  }
  changedFiles: string[]
  qualityRunIds: string[]
  evidence: SelfIterationEvidence[]
  evaluation: {
    outcome: 'passed' | 'needs-repair' | 'blocked'
    primaryCategory:
      | 'none'
      | 'internal-runner-failure'
      | 'quality-evidence-missing'
      | 'quality-evidence-stale'
      | 'test-failure'
      | 'implementation-failure'
      | 'tool-failure'
      | 'permission-blocked'
      | 'runtime-issue'
      | 'documentation-gap'
      | 'prompt-issue'
      | 'unknown'
    confidence: 'low' | 'medium' | 'high'
    summary: string
    signals: string[]
    nextActions: string[]
  }
  failureSummary?: string
  nextActions: string[]
}

interface SelfIterationTaskStatus {
  schemaVersion: 1
  kind: 'velaros.selfIterationTaskStatus'
  taskId: string
  status: SelfIterationTaskResult['status']
  request: SelfIterationTaskRequest
  runner: SelfIterationTaskResult['runner']
  result: SelfIterationTaskResult
  evaluation: SelfIterationTaskResult['evaluation']
  artifacts: {
    inputJson?: string
    taskJson: string
    resultJson: string
    runnerDispatchJson: string
    appExecutionJson?: string | null
    runnerExecutionJson?: string | null
    qualityEvidenceJson?: string | null
    evaluationJson?: string | null
    qualityRunJson: string | null
    qualitySummary: string | null
    qualityHtml: string | null
  }
  nextActions: string[]
}

interface SelfIterationRunEventTail {
  schemaVersion: 1
  kind: 'velaros.selfIterationRunEventTail'
  activeRun: SelfIterationRunRecord | null
  events: SelfIterationEventRecord[]
  latestEventCreatedAt: number | null
  nextPollRequest: {
    sessionId: string
    workspaceRoot: string
    runId?: string
    scope?: 'session' | 'workspace'
    afterEventCreatedAt?: number
  }
}
```

入口形式：

- CLI：`velaros self task run --json task.json`
- 本地 HTTP：只绑定 `127.0.0.1`，用于外部 AI / IDE 调用。
- MCP / tool：给 Codex、Claude Code、Cursor、VelarOS 外部监督 agent 使用。
- Dev Console：人类观测任务、内部 AI 对话、日志和运行证据；调度与执行由 gateway / main service 负责。
- Dev Console 使用 workspace 级自迭代账本快照轮询最近 run；外部 AI 通过 gateway 创建的独立会话也会进入同一个观测面板。

安全边界：

- 涉及修改 VelarOS 自身代码的任务默认创建隔离 worktree；Dev Console 不直接发起旧闭环，但不得绕过这条隔离边界。
- 观测台可以按 run 的 `sessionId` 查看目标进程、打断和发送 debug 消息，但不把当前页面的普通聊天 runtime 自动同步回外部 run。
- 默认不允许 promotion。
- promotion 必须满足质量门禁，并保留明确 handoff 记录。
- 模型 provider、shell、文件写入、git 操作继续走现有权限系统。
- 外部 AI 只能通过结构化 API 下发目标和读取结果，不能直接拿到内部敏感上下文。
- 所有任务写入持久账本，支持重启恢复和审计。

## 内部 AI 评估闭环

外部 AI 调内部 AI 后，需要一个可评分结果，而不是只看“模型说完成了”。评分的用途是帮助外部 AI 判断 VelarOS 产品本身要怎么改：是 prompt/context 编排不稳、工具能力不足、权限策略太松或太紧、测试覆盖缺口，还是内部 runner / UI 观测链路有 bug。

建议评估维度：

| 维度 | 证据 |
| --- | --- |
| 需求理解 | 内部 AI 的计划、任务拆分、选中的模块文档 |
| 修改正确性 | diff、相关测试、typecheck、architecture |
| 验证充分性 | quality selection、suite 结果、跳过理由 |
| 运行行为 | 分身截图、console、runtime errors、target chat |
| 文档同步 | docs-sync、实际文档 diff |
| 自我修复能力 | 失败后是否定位证据、是否最小修复、是否重跑 |
| 可推广性 | promotion handoff、changed files、重启需求 |

外部 AI 可以根据这些证据生成：

- 任务是否完成。
- 内部 AI 在哪一步失效。
- 应该补测试、补文档、补工具还是补提示词。
- 下一轮给内部 AI 的更精确任务。

## 与现有自我迭代的关系

现有 self-iteration 基础能力中继续保留：

- 分身 / target worktree：修改自身代码时的隔离执行边界。
- 分身聊天 bridge。
- runtime target 证据采集。
- 持久 run ledger。

旧的 renderer Dev Console 自驱闭环不再作为主入口：不再由页面自己启动“自己跟自己聊天”的轮次、不再负责宿主重启续跑、不再把目标项目固定到 VelarOS 开发目录。外部 AI 应通过 `SelfIterationTaskGateway` / app IPC runner 创建任务和会话，Dev Console 退为 workspace 级观测与人工打断 / 补充消息的 debug 聊天页。

本管线新增的是：

- 质量 suite 注册器。
- changed-files 级别的验证选择。
- 并发 / 串行 / 资源锁调度。
- 统一测试报告。
- 外部 AI 可调用的后台 / CLI 网关。
- 内部 AI 任务结果评估模型。

不要把这些能力全部塞进 renderer Dev Console。Dev Console 只负责展示、观察、人工打断和必要的补充消息；调度、报告、任务网关、worktree 创建和内部 AI 执行应在 main/service 或可复用 package 中实现。

## 分阶段落地

### P0：文档和注册器骨架

- 新增 `quality.config.mjs`。
- 注册现有命令和测试目录。
- 新增 `scripts/quality/select.mjs`，只做 changed files -> suite selection。
- 新增 `scripts/quality/run.mjs`，先串行执行并写 `run.json` / `summary.md`。
- 更新 AI 入口文档。

### P1：并发调度和报告

- 实现 DAG + resource locks。
- Bun 测试输出 JUnit。
- 生成静态 HTML 报告。
- CI 上传 artifact，并把 summary 写入 job summary。
- Dev Console 读取最近质量报告。

当前已落地 P1 的第一段：`scripts/quality/run.mjs` 会按 `canRunInParallel`、`resourceLocks` 和 `maxConcurrency` 调度 suite。`canRunInParallel: false` 视为独占任务；相同 `resourceLocks` 不并发；无锁且允许并发的 suite 会在上限内同时运行。

当前已落地 P1 的第二段：声明 `reports: [{ type: 'junit' }]` 的 `bun test` suite 会自动追加 JUnit reporter，并把 XML 写入 `.velaros/test-runs/<run-id>/junit/<suite-id>.xml`。runner 会解析 JUnit 的 `tests`、`failures`、`errors`、`skipped` 和失败用例，写入 suite 结果 JSON、`run.json` 与 `summary.md`，供 CI、Dev Console 和外部 AI 读取。

当前已落地 P1 的第三段：suite 结果会带 `failureCategory`、`diagnostic.summary` 和 `nextActions`；run 级会带 `qualityAssessment`，汇总主要失败类别、失败 suite、跳过 suite 和下一步建议。外部 AI 应优先读取 `qualityAssessment.nextActions`，再打开具体 suite log 或 JUnit failed test cases。

当前已落地 P1 的第四段：每次 `node scripts/quality/run.mjs --changed` / `node scripts/quality/report.mjs` 都会刷新 `.velaros/test-runs/latest.json`，作为最近一次质量运行的稳定入口。

### P2：自我迭代任务网关

当前已落地 P2 的第一段：`node scripts/quality/status.mjs` 是只读状态入口，默认读取 `.velaros/test-runs/latest.json`，输出最近一次质量运行状态、suite、测试摘要、失败类别、下一步建议和完整报告路径。外部 AI 在发起更重的自我迭代任务前应先读取这个状态。

当前已落地 P2 的第二段：`node scripts/quality/explain.mjs` 会读取最近一次 `run.json`，输出外部 AI 可直接消费的 Markdown brief；`--json` 输出结构化 brief，`--output <path>` 可写入文件，`--all-logs` 会附带通过 suite 的日志尾部。默认只附带失败 / 跳过 suite 的日志尾部，避免上下文包过大。

当前已落地 P2 的第三段：`node scripts/quality/task-template.mjs` 会根据最近一次质量运行生成 `velaros.selfIterationTaskTemplate` JSON 草稿，包含 `request.objective`、`mode`、`workspaceRoot`、`maxRounds`、`qualityPolicy`、`allowPromotion`、`requiredEvidence`、质量上下文和安全边界。它只生成模板，不启动内部 AI。

当前已落地 P2 的第四段：`node scripts/self-iteration/task-schema.mjs` 会输出自我迭代任务的 JSON Schema bundle；`--type request|result|status|observation|events|abort-request|abort|template|evidence|plan|dispatch|execution|quality-evidence|evaluation|app-execution` 可只输出单个契约。当前阶段它用于固定外部 AI -> 内部 AI 的输入 / 输出 / 观测 / 中止 / 质量证据 / 评分边界，后续 `SelfIterationTaskGateway`、local HTTP、MCP/tool 和 Dev Console 都应复用这套 schema。

当前已落地 P2 的第五段：`node scripts/self-iteration/task-gateway.mjs run --file <template-or-request.json>` 会接收 `velaros.selfIterationTaskTemplate` 或 `SelfIterationTaskRequest`，写入 `.velaros/self-iteration/tasks/<task-id>/` 账本，并返回标准 `SelfIterationTaskResult`。CLI runner 只直接支持 `analyze` / `verify` 模式：它会记录任务、读取质量证据、返回可审计结果；`edit` / `repair` / `full-loop` 会被标记为 `blocked`，并要求把 dispatch 交给应用内 IPC runner 执行。`SelfIterationTaskResult.runner` 固定包含 `sessionId`、`runId`、`taskStatusCommand`、workspace 级 `ledgerSnapshotRequest` 和可选 `abortRunRequest`，外部 AI 可以用它把 CLI/HTTP task 与 Dev Console 观测台、main-process run ledger、受控中止入口对齐。`SelfIterationTaskResult.evaluation` 固定输出本轮 outcome、primaryCategory、signals 和 nextActions；`node scripts/self-iteration/task-gateway.mjs status --full --json` 会返回 `velaros.selfIterationTaskStatus`，包含 result、evaluation、request、runner、质量证据和 artifact 路径；不带 `--full` 时保持 result JSON。

当前已落地 P2 的第六段：`node scripts/self-iteration/task-gateway.mjs plan --file <template-or-request.json>` 会输出 `velaros.selfIterationTaskGatewayPlan`，列出 gateway CLI、quality CLI、main service、agent runtime 的执行步骤，以及每一步是 `implemented`、`planned` 还是 `not-required`。外部 AI 在请求 `edit` / `repair` / `full-loop` 之前，应先读 plan 判断当前阻塞点。

当前已落地 P2 的第七段：main process 已有 `SelfIterationTaskGatewayAdapter`，并通过 `SelfIterationService.buildTaskGatewayPlan()` / `prepareTaskRun()` 暴露。它能把 `SelfIterationTaskRequest` 转成真实 `SelfIterationRunRecord`，追加 gateway handoff 事件，并把 `edit` / `repair` / `full-loop` 任务转换为 `velaros.selfIterationTaskRunnerDispatch`。`executeTaskRun()` 进一步接入 `SelfIterationHeadlessRunnerAdapter`，会复用现有 `SoloExecutionService` / `ExecutionService` 执行内部 AI，并把 `velaros.selfIterationTaskRunnerExecution` 写回 run ledger。runner 完成后，main process 会读取 `.velaros/test-runs/latest.json`，生成 `velaros.selfIterationTaskQualityEvidence`，判断质量报告是否在 runner 启动后产生，并把 fresh / stale / missing 质量证据写入 run ledger；新鲜通过会把 run 推进到 `completed / review`，新鲜失败会回到 `paused / repair`，缺失或过期则停在 `paused / verify` 等待质量门禁。

当前已落地 P2 的第八段：`node scripts/self-iteration/task-server.mjs` 会启动只绑定 `127.0.0.1` 的独立本地 HTTP gateway，给外部 AI / IDE 提供 `/health`、`/schema`、`POST /tasks/dispatch`、`POST /tasks/plan`、`POST /tasks/run`、`GET /tasks/latest` 和 `GET /tasks/:taskId`。HTTP gateway 会把请求先写入 `.velaros/self-iteration/inbox/`，再复用 task CLI 产出 plan、task ledger、dispatch 和 result；GET 状态接口同时返回 `status` envelope 和兼容用的 `result` 字段，方便外部 AI 轮询任务状态并和应用内 run ledger 对齐。它仍然遵守当前 gateway 限制，`edit` / `repair` / `full-loop` 执行必须进入应用主进程 runner，不会由独立 HTTP 进程绕过内部 runner 门禁。

当前已落地 P2 的第九段：`node scripts/self-iteration/task-gateway.mjs dispatch --file <template-or-request.json>` 会生成 `velaros.selfIterationTaskRunnerDispatch`，包含 `developerContext=self-iteration-workbench`、质量命令、证据要求和可直接交给内部 AI 的 dispatch prompt。HTTP gateway 同步提供 `POST /tasks/dispatch`。CLI / HTTP 仍然只负责生成可审计输入协议；真正执行入口在应用主进程 IPC：`selfIteration.executeSelfIterationTaskRun` 会创建 run、派发内部 AI，并返回 `velaros.selfIterationTaskRunnerExecution`。

当前已落地 P2 的第十段：应用内 IPC 增加 `selfIteration.getSelfIterationRunEventTail`，返回 `velaros.selfIterationRunEventTail`。外部 AI 可先从 `SelfIterationTaskStatus.runner.ledgerSnapshotRequest` 获取 `sessionId` / `workspaceRoot` / `runId`，再通过该事件尾部读取内部 AI 执行事件，并使用 `nextPollRequest.afterEventCreatedAt` 做增量轮询。CLI / HTTP 的状态面负责定位任务与 artifact，应用 IPC 负责读取真实 run ledger。

当前已落地 P2 的第十一段：应用内 IPC 增加 `selfIteration.abortSelfIterationRun`，输入 `SelfIterationAbortRunRequest`，输出 `velaros.selfIterationRunAbortResult`。它只做受控中止：校验 run 所属工作区，把非终态 run 标记为 `aborted / paused`，写入 `abort` 事件，并可选尝试停止该 run 会话拥有的运行目标；若目标属于其它会话则跳过并在 `targetStop.skippedReason` 中说明。这个入口用于外部 AI / Dev Console 的人工打断和自动止损，不负责 promotion、提交或删除 worktree。

当前已落地 P2 的第十二段：`selfIteration.executeSelfIterationTaskRun` 的返回值扩展为 `SelfIterationTaskExecutionResult`，包含 `preparation`、`runnerExecution` 和 `qualityEvidence`。外部 AI 不需要只凭“内部 AI 说完成了”判断结果，而是应优先看 `qualityEvidence.status`、`isFreshForRunner`、`qualityStatus`、`runJsonPath`、`summaryPath` 与 `nextActions`。

当前已落地 P2 的第十三段：`SelfIterationTaskResult`、`SelfIterationTaskStatus` 和 `SelfIterationTaskExecutionResult` 都包含 `evaluation`，即 `velaros.selfIterationTaskEvaluation`。它用确定性规则把 runner 状态和质量证据归因为 `passed`、`needs-repair` 或 `blocked`，并输出 `primaryCategory`，例如 `test-failure`、`implementation-failure`、`tool-failure`、`permission-blocked`、`runtime-issue`、`documentation-gap`、`quality-evidence-missing` 或 `quality-evidence-stale`。外部 AI 下一轮任务应优先使用 `evaluation.outcome`、`primaryCategory`、`signals` 和 `nextActions`，而不是重新猜失败原因；CLI/HTTP gateway 与 app IPC runner 应保持同一套分类语义。

当前已落地 P2 的第十四段：应用主进程会在 development 宿主实例中启动 `SelfIterationAppTaskServer`，默认绑定 `127.0.0.1:8788`，可用 `VELAROS_SELF_ITERATION_APP_GATEWAY=off` 关闭，或用 `VELAROS_SELF_ITERATION_APP_GATEWAY_HOST` / `VELAROS_SELF_ITERATION_APP_GATEWAY_PORT` 覆盖监听地址。它提供 `/health`、`GET /tasks/latest?workspaceRoot=<path>`、`GET /tasks/:taskId?workspaceRoot=<path>`、`GET /tasks/:taskId/supervisor-events?workspaceRoot=<path>`、`POST /tasks/plan`、`POST /tasks/prepare`、`POST /tasks/execute`、`POST /tasks/:taskId/append-message`、`POST /tasks/:taskId/approval`、`POST /tasks/:taskId/supervisor-evaluation`、`POST /tasks/:taskId/quality`、`POST /tasks/:taskId/promotion`、`POST /tasks/:taskId/execution-profile`、`POST /tasks/:taskId/permission-profile`、`POST /tasks/:taskId/plugin-profile`、`POST /runs/events` 和 `POST /runs/abort`。这个 app-local HTTP gateway 直接调用 `SelfIterationService.executeTaskRun()`，所以外部 AI 可以通过 HTTP 发起真实内部 AI runner 执行，再通过 task status GET 接口读取统一状态面，通过 `supervisor-events` 读取外部监督动作摘要，通过 `/runs/events` 增量观察底层 run ledger，必要时用 `/runs/abort` 做受控中止。它与独立 `task-server` 的定位不同：独立 server 适合无应用进程时生成 artifact 和 dispatch；app-local server 适合连接正在运行的 VelarOS 主进程执行内部 AI。

当前已落地 P2 的第十五段：app-local `POST /tasks/execute` 会把真实执行结果写入 `.velaros/self-iteration/tasks/<task-id>/`，包括 `input.json`、`request.json`、`adapter-plan.json`、`runner-dispatch.json`、`runner-execution.json`、`quality-evidence.json`、`evaluation.json`、`app-execution.json`、`result.json` 和 `task.json`，并更新 `.velaros/self-iteration/latest-task.json`。返回体同步包含 `status`、`result`、`artifacts`、`execution`、`evaluation`、`runnerExecution` 和 `qualityEvidence`。之后外部 AI 可以用 app-local `GET /tasks/latest?workspaceRoot=<path>` 或 `GET /tasks/:taskId?workspaceRoot=<path>` 轮询同一份 status envelope；也能用 `node scripts/self-iteration/task-gateway.mjs status --task-id <task-id> --full --json` 读取同一个 artifact 状态面。

当前已落地 P2 的第十六段：`node scripts/self-iteration/task-client.mjs` 是给外部 AI / IDE 使用的轮询客户端协议。`submit --file <request.json> --poll --json` 会把任务提交到 app-local `POST /tasks/execute`，再按 `GET /tasks/:taskId?workspaceRoot=<path>` 轮询统一状态面；`status` / `watch` 可读取或等待已有任务；`observe --workspace-root <path> --task-id <id> --json` 会把 task status、decision 和内部 run event tail 合并成 `velaros.selfIterationSupervisorObservation`，用于外部 AI 像老师一样观察内部 AI 的执行过程。返回体固定包含 `decision`：`stop-passed` 表示质量已通过，`repair` 会生成可再次提交给 `POST /tasks/execute` 的 `decision.repairRequest`，`provide-input` 表示等待外部补充，`inspect-blocker` 表示需要先处理阻塞。`submit` 和 `repair` 都支持一次性 profile overlay 参数，例如 `--agent-mode team`、`--provider openrouter`、`--model openrouter/auto`、`--team-profile builtin:openrouter`、`--thinking-depth deep`、`--max-steps 24`、`--enable-plugin browser`、`--disable-plugin widget`、`--plugin-config builtin:self-iteration`、`--permission-mode full-access` 和 `--allow-high-risk-tools`；这些只作用于本次任务或下一轮 repair，不写全局设置。`repair --workspace-root <path> --task-id <id> --poll --json` 会读取当前状态和最新 supervisor controls，生成 repair request 并直接提交下一轮任务，把“观察 -> 归因 -> profile 调参 -> repair 下发”收成一个外部 AI 可调用的单步命令。`supervise --workspace-root <path> --task-id <id> --json` 会执行“一轮外部 supervisor 循环”：观察内部 AI、生成可审计 turn、写回 run ledger；默认不自动行动，只有显式加 `--act` 且 `supervisorProfile.loopPolicy` 允许自动 repair 时，才会提交下一轮 `repair` 任务。`supervise-loop --workspace-root <path> --task-id <id> --act --loop-turn-limit <n> --json` 会把多轮 supervise 串成有界循环，并输出与写回 `velaros.selfIterationExternalSupervisorEvaluation`，记录最终 outcome、stopReason、repairActions、issues 和 nextActions；加 `--verify-after-action --suite <id>` 后，每次自动 repair 完成都会立刻调用模块化质量管线并写回 `/quality`，最终评估会带 `qualityRuns`、`latestQualityStatus` 和 `latestQualityRunId`。`record-supervisor-turn`、`record-supervisor-evaluation`、`append-message`、`provide-approval`、`run-quality`、`promote-or-handoff` 和 `set-execution-profile` / `set-permission-profile` / `set-plugin-profile` 会把外部 supervisor 的循环摘要和控制动作写入 run ledger。这个脚本不替代外部 AI 的判断，也不让内部 AI 自己调度自己；它只是把外部 AI 的“观察、记录判断、等待、归因、追加上下文、授权记录、质量验证、promotion 决策、调参、发起下一轮 repair”动作标准化。

当前已落地 P2 的第十七段：Dev Console 观测台会从 workspace 级 self-iteration run ledger 中推导最新外部任务 decision，并在聊天流顶部显示“外部任务决策”卡片；后台控制台也会出现对应的外部任务事件行。`needs-repair` / `failed` 场景会生成同构的 repair request，人工可以一键把它注入输入框做调试；真正的自动下一轮仍应由外部 AI 通过 `task-client` / app-local gateway 发起，Dev Console 不承担任务调度职责。

当前已落地 P2 的第十八段：`qualityPolicy=focused` 不再生成 `<focused-suite>` 占位命令，而是统一落到 `node scripts/quality/run.mjs --changed --quality-policy focused`。质量选择器会跳过 always-run 大门禁，只保留直接命中 changed files 的 focused suite；外部 AI 可以先用 focused 快速验证 repair，再用普通 `node scripts/quality/run.mjs --changed` 补完整 changed-files 门禁。

当前已落地 P2 的第十九段：质量报告会生成 `docs-sync.md` / `docs-sync.json`，把 `documentationCandidates`、已改文档和待判断文档分开输出。外部 AI 在最终报告或 repair 任务里应引用这份 artifact，说明文档已同步、无需同步的理由，或下一轮要补的文档项。

当前已落地 P2 的第二十段：`node scripts/self-iteration/task-tools.mjs list --json` 会输出 MCP 风格的外部 AI supervisor 工具清单，包含 `velaros_self_iteration_submit_task`、`status_task`、`watch_task`、`observe_task`、`supervisor_events`、`supervise_task`、`supervise_loop`、`append_message`、`probe_tool`、`provide_approval`、`run_quality`、`promote_or_handoff`、`set_execution_profile`、`set_permission_profile`、`set_plugin_profile`、`repair_task`、`abort_run` 和 `health` 的描述与 JSON Schema 入参。`probe_tool` 会通过 app-local main process 复用内部 `ToolRegistry` 和会话 profile 真实执行一次内部工具，让外部 AI 先确认工具是否可见、参数是否可用、权限是否阻塞、输出是否符合预期，再去优化内部 AI 的 prompt、工具或权限链路。`submit_task`、`repair_task`、`supervise_task` 和 `supervise_loop` 的自动 repair 分支支持顶层一次性 `executionProfile`、`pluginProfile`、`permissionProfile`、`supervisorProfile` 覆盖，便于外部 AI 在不同轮次切换 Solo / Team、模型、插件和授权等级。`node scripts/self-iteration/task-tools.mjs call --name <tool> --input <json> --json` 可以执行单个工具调用；它只是一层薄适配，底层仍复用 app-local gateway 和 `task-client`，不会让内部 AI 自己调度自己。

### P2.5：Supervisor 控制平面补齐

下一段主线按 [external-agent-supervisor-control-plane.md](./external-agent-supervisor-control-plane.md) 推进。当前缺口不是更多测试脚本，而是让外部 AI 具备页面同等控制能力：

- 扩展 task request：支持 `executionProfile`、`pluginProfile`、`permissionProfile`、`supervisorProfile`。
- 扩展 CLI / HTTP / tools：支持 append message、approval、supervisor turn、execution profile、permission profile、plugin profile、quality run 和 promotion handoff。
- 让所有外部 AI 控制动作写入 supervisor event stream，并能被 `observe_task` 和 Dev Console 读取。
- 将 Dev Console 右侧小聊天框改造成 Supervisor Lane，展示外部 AI 的观察摘要、决策、工具调用、等待条件和结果。
- 将 Solo / Team、模型、maxSteps、思考深度、插件开关和会话权限从任务请求贯穿到内部 runner。

当前已落地 P2.5 的第一段：任务请求和 runner dispatch 已支持 `executionProfile`、`pluginProfile`、`permissionProfile`、`supervisorProfile`。`node scripts/quality/task-template.mjs` 和 self-iteration fixtures 会生成默认 profile；`node scripts/self-iteration/task-tools.mjs list --json` 对 submit task 入参内联 profile schema，外部 AI 可以直接知道可传的 Solo / Team、模型、思考深度、maxSteps、插件、权限和 supervisor 参数；`repair_task` 会继承原任务 profile，避免外部 supervisor 在第二轮修复时丢失控制策略。

当前已落地 P2.5 的第二段：app-local headless runner 已把 `executionProfile.providerId`、`modelId`、`thinkingDepth`、`maxSteps` 和 `timeoutMs` 用到 Solo 执行配置中，也会把 `permissionProfile.approvalMode` 映射成内部 Agent 的会话级权限策略。外部 supervisor 选择 `low-risk-auto` 时只自动批准低风险确认；选择 `full-access` 时下一轮内部 runner 会进入完全访问模式，自动批准高风险确认。`pluginProfile.enabledPluginIds` / `disabledPluginIds` / `pluginConfigRefs` 会解析成内部 Agent 的 prompt feature 开关，决定下一轮是否暴露 Browser / Office / Widget 等已知插件工具；`pluginConfigRefs` 支持 `builtin:self-iteration`、`builtin:browser`、`builtin:office`、`builtin:widget`，也支持 `.velaros/self-iteration/plugin-profiles/<id>.json` 和工作区内 `file:<path>`。这只控制本次会话能力快照，不自动启动插件、不写全局设置。`supervisorProfile` 已进入 dispatch、latest-task 指针和 run ledger；Supervisor Lane event stream 热控制仍属于下一段。

当前已落地 P2.5 的第二点五段：`executionProfile.agentMode` 已进入 app-local headless runner 的执行路由。`solo` 会继续走 `SoloExecutionService`；`team` 会走现有 `TeamExecutionService`，并复用同一份模型、思考深度、maxSteps、权限和插件 prompt feature 配置。`teamProfileId` 支持 `system` / `current` / 空值使用当前系统 Team 矩阵，`builtin` / `builtin:openrouter` 使用系统内置 Team 矩阵和默认 Team 步数，也支持工作区 profile registry：安全 id 会加载 `.velaros/self-iteration/team-profiles/<id>.json`，`file:<path>` 会加载工作区内显式 JSON 文件。JSON 格式复用 Team/OpenRouter 配置导入模板里的 `teamWorkerMaxSteps`、`teamMaxSteps` 和 `strategies` / `teamModelMatrix`。该覆盖只存在于当前内部 runner 的 `AgentConfig` 快照，不会写回全局设置。

当前已落地 P2.5 的第三段：外部 supervisor 现在可以通过 app-local `POST /tasks/:taskId/append-message`、CLI `node scripts/self-iteration/task-client.mjs append-message --workspace-root <path> --task-id <id> --message <text> --json`，或 MCP 风格工具 `velaros_self_iteration_append_message`，向内部 run ledger 追加一条可审计消息。若内部 runner session 正在等待用户输入，这条消息会同步投递给运行时并标记 `delivery=runtime-applied`；若没有等待中的内部执行，则标记 `delivery=ledger-only`，可被 `/runs/events`、`observe_task` 和 Supervisor Lane 读到，用于展示外部 AI 的补充、打断理由或下一轮控制意图。

当前已落地 P2.5 的第四段：外部 supervisor 现在可以通过 app-local `POST /tasks/:taskId/execution-profile`、`POST /tasks/:taskId/permission-profile`、`POST /tasks/:taskId/plugin-profile`，或 CLI / tool 对应的 `set-execution-profile`、`set-permission-profile`、`set-plugin-profile`，把本轮会话的执行、权限、插件控制意图写入 run ledger。这些动作返回 `velaros.selfIterationSupervisorControlResult`，当前同样是 `delivery=ledger-only`，用于先完成“外部 AI 做过什么，页面和 observe_task 可见”的闭环；`observe` 和 `repair` 会读取最新 profile 控制事件并覆盖下一轮 repair request。事件会明确标注 `hotUpdateSupported=false`、`appliesTo=next-repair-task`、`effectiveScope=next-dispatched-internal-run` 与不能热更新的原因，避免外部 AI 把下一轮 runner 快照误判成已热替换当前执行。

当前已落地 P2.5 的第五段：外部 supervisor 可以通过 app-local `POST /tasks/:taskId/approval`、CLI `provide-approval` 或工具 `velaros_self_iteration_provide_approval` 记录一次批准或拒绝。请求包含 `decision=approved|denied`、`riskLevel=low|high`、可选 `approvalId`、目标和理由；返回同样是 `velaros.selfIterationSupervisorControlResult`。若内部 runner session 正在等待确认，gateway 会同步调用运行时确认/拒绝接口并标记 `delivery=runtime-applied`；否则保留 `delivery=ledger-only`。`observe_task.supervisorControls` 会把 approval 与 append / profile change 一起提炼成结构化控制轨迹，方便 Dev Console Supervisor Lane 直接展示。

当前已落地 P2.5 的第六段：外部 supervisor 可以通过 app-local `POST /tasks/:taskId/supervisor-turn`、CLI `record-supervisor-turn` 或工具 `velaros_self_iteration_record_supervisor_turn` 记录一轮外部 AI 监督摘要。它包含 `observed`、`decision`、`actionSummary`、`reasonSummary`、`result` 和 `nextWatch`，用于让页面、人类和后续外部 AI 看清“老师”为什么打断、追加、授权、跑测试或下发 repair。这里刻意不记录模型私有 chain-of-thought，只记录可审计的调试决策轨迹。

当前已落地 P2.5 的第七段：外部 supervisor 可以通过 CLI `run-quality` 或工具 `velaros_self_iteration_run_quality` 在源码工作区运行模块化质量管线，再通过 app-local `POST /tasks/:taskId/quality` 把结果写入内部 run ledger。第一版支持 `--suite` 精确指定模块、`--changed` / `--all`、`--quality-policy`、`--base` 和 `--bail`，返回体会包含质量 run id、状态、报告产物和失败摘要。这个动作标记为 `delivery=external-executed`，用于证明“外部 AI 何时跑了哪组测试，以及结果如何”；它不让主进程直接执行任意 shell。

当前已落地 P2.5 的第八段：Dev Console 右侧 `Supervisor Lane` 已接入外部 supervisor 控制轨迹。它从 self-iteration run ledger 中抽取 `record-supervisor-turn`、`record-supervisor-evaluation`、`abort-run`、`append-message`、`provide-approval`、`run-quality` 和 profile change 事件，按时间线展示观察、决定、评估结论、动作摘要、停止请求、来源、投递方式、运行时投递结果、task/run、质量 run、授权结果和配置摘要。这样外部 AI 通过 CLI / HTTP / tool 做过的监督动作能回显到页面，人工可以随时观察和接管。

当前已落地 P2.5 的第九段：`observe_task` / `task-client observe` 的 decision 已接入 `supervisorProfile` 循环策略。它会统计 `record-supervisor-turn` 事件，输出 `loopPolicy`（`loopMode`、`maxSupervisorTurns`、已用/剩余 supervisor turns、`stopOnFirstFailure`、`appendStrategy`、`autoRepairAllowed`），并在达到 `maxSupervisorTurns` 时把建议动作改为 `stop-budget-exhausted`，不再生成下一轮 `repairRequest`。`suggestedSupervisorAction` 会根据 `appendStrategy` 给出 `append-message`、`repair-task`、`external-review` 或 `record-supervisor-turn` 等下一步动作提示，避免外部 AI 无限自动修复。

当前已落地 P2.5 的第十段：外部 supervisor 可以通过 app-local `POST /tasks/:taskId/promotion`、CLI `promote-or-handoff` 或工具 `velaros_self_iteration_promote_or_handoff` 对内部 AI 的结果做最终处理。`handoff` 和 `reject` 只写账本；`promote` 会先检查任务允许 promotion、task/result status 已通过、evaluation 已通过，再由主进程调用现有 worktree promotion。这个动作记录为 `request-promotion`，并带上 promotion 结果或 blockedReason，避免内部 AI 自己合回主线。

当前已落地 P2.5 的第十一段：外部 supervisor 可以通过 CLI `supervise` 或工具 `velaros_self_iteration_supervise_task` 执行一轮标准 observe -> decision -> optional act -> record loop。该入口默认只观察和记录 `record-supervisor-turn`；传入 `--act` / `act=true` 时，也只会在当前 decision 为 `repair`、`loopPolicy.autoRepairAllowed=true` 且存在 `repairRequest` 时自动提交 repair。promotion、approval、append、quality 和非 repair 动作仍必须显式调用对应工具，保证外部 AI 的自动循环有预算和边界。

当前已落地 P2.5 的第十二段：外部 supervisor 可以通过 CLI `supervise-loop` 或工具 `velaros_self_iteration_supervise_loop` 执行有界多轮循环。它复用单步 `supervise`，每轮都记录 supervisor turn；当 repair 结果仍需要修复且还有 `loop-turn-limit` 预算时，会切到新 repair task 继续观察。循环停止后输出并写回 `ExternalSupervisorEvaluation`：包含 `outcome=passed|needs-repair|blocked|review-required`、`stopReason`、执行轮数、repair 次数、最终 task、失败 issue 摘要和下一步建议。app-local gateway 新增 `POST /tasks/:taskId/supervisor-evaluation`，事件 action 为 `record-supervisor-evaluation`；Dev Console Supervisor Lane 会把该评估作为独立事件展示，让人工和后续外部 AI 看到本次自动监督循环的最终结论。这是“外部 AI 代替人做 debug”的第一版自动驾驶层，但仍不自动 promotion、不自动高风险授权。

当前已落地 P2.5 的第十三段：`supervise-loop` 新增 `--verify-after-action`，工具入参对应 `verifyAfterAction`。开启后，循环只在已经发生自动 repair action 时调用 `run-quality`，并复用 `suiteIds`、`qualityPolicy`、`qualityMode`、`baseRef`、`bail` 等模块化质量参数；质量结果会作为当前 turn 的 `quality` 字段返回，并写入 run ledger 的 `run-quality` 事件。若质量状态不是 `passed`，循环会以 `quality-failed` / `quality-skipped` / `quality-unknown` 等 stopReason 停下，最终 `ExternalSupervisorEvaluation` 会把 `latestQualityStatus` 纳入 outcome 判断，避免“内部 agent 自称修好了但外部质量证据失败”时误判通过。

当前已落地 P2.5 的第十四段：`SelfIterationService` 现在提供专用 `getSupervisorEventStream()`，把通用 run event tail 归一化成 `SelfIterationSupervisorEventSummary` 列表，并返回 `latestEventCreatedAt` 与 `nextPollRequest`。app-local HTTP `GET /tasks/:taskId/supervisor-events`、CLI `task-client supervisor-events`、MCP 风格工具 `velaros_self_iteration_supervisor_events` 和 app IPC `selfIteration.getSelfIterationSupervisorEventStream` 都走这条 stream；Dev Console 在知道最新外部任务后优先轮询该 stream，右侧 Supervisor Lane 与外部 AI 读到的控制轨迹保持同源，没有外部任务时再使用 workspace ledger raw events 作为兜底。页面侧栏会显示事件源状态、刷新状态、错误、task/run、已读控制事件数和最近事件时间，并允许人工手动刷新，方便判断外部 supervisor 观察链路是否健康。

当前已落地 P2.5 的第十五段：外部 supervisor 可以通过 app-local `POST /tasks/:taskId/tool-probe`、CLI `probe-tool` 或工具 `velaros_self_iteration_probe_tool` 直接试调用 VelarOS 内部工具。该入口不会只返回静态清单，而是按 `executionProfile`、`pluginProfile`、`permissionProfile`、`allowHighRisk` 和工具 `args` 构造内部 Agent 工具上下文，并复用主进程 `ToolRegistry` 执行。返回体 `velaros.selfIterationToolProbe` 会说明工具是否对内部 AI 可见、属于哪个 category、需要哪些 permission、本次启用哪些 prompt features / tool categories、真实 `outputPreview`、错误或阻塞原因。默认拒绝高风险 probe；需要验证危险命令或系统控制时必须显式使用 full-access 权限并传 `allowHighRisk=true`。probe 结果会以 `action=probe-tool` 写入 supervisor event stream，Dev Console Supervisor Lane 同步展示，让外部 AI 在修内部 AI 之前先站到内部 AI 的工具位上试一次。

### P3：AI 评估和持续优化

- 对内部 AI 执行结果生成评分报告。
- 失败类型归因到 prompt、tool、test、docs、runtime、权限或产品 bug。
- 根据评分报告生成外部 AI 可审阅、可修改、可触发的下一轮修复任务。
- 在严格预算、权限和 promotion 门禁下支持外部 AI 主导的长期监督闭环。

## 当前项目的优先实现建议

第一步不要先上 Allure 或复杂 dashboard。VelarOS 当前更需要的是：

1. `quality.config.mjs` 把现有测试按模块注册起来。
2. `scripts/quality/run.mjs --changed` 让 AI 不再全量乱跑。
3. `.velaros/test-runs/latest.json` 给外部 AI 和内部 AI 一个稳定入口，再跳转到 `<run-id>/run.json` 读取完整证据。
4. Dev Console 只读取报告，不直接承担调度逻辑。
5. 在 self-iteration 里把 `bun run scripts:run check:architecture` 升级成“按任务选择质量策略 + 必跑门禁”。

这样可以先把开发速度和稳定性拉起来，再让外部 AI 稳定地带着 VelarOS 内部 AI 做可观测、可复现、可优化的产品迭代。
