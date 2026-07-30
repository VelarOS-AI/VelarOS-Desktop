# Sub-Agent Dispatch (Team Mode v2)

## 模块范围

> 包位置提醒：`@velaros-ai/agent`、`@velaros-ai/core` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/{agent,core}`）；下文 `packages/**` 路径指该仓内结构，本仓 `packages/` 下不含其源码。

- 派发器：[`apps/desktop/src/main/agent/SubAgentDispatcher.ts`](../../apps/desktop/src/main/agent/SubAgentDispatcher.ts)
- 子 Agent 模块：`packages/agent/src/sub-agent/`
- 工具：`packages/agent/src/tool-library/builtin/DispatchAgent.tool.ts`
- 类型描述符：Agent 主干不内置 worker 分类学，宿主经 `SubAgentTypeProvider` 注入；契约与解析视图在 `packages/agent/src/sub-agent/SubAgentTypeRegistry.ts`，Desktop 内置单表在 `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的 `DesktopSubAgentDescriptors`（mod 贡献走 `apps/desktop/src/main/agent/sub-agents/**`）
- 子 Agent 循环：`packages/agent/src/agent/QueryLoop.ts` + `apps/desktop/src/main/agent/AgentRunner.query()`
- 模型路由 / 写租约：`packages/agent/src/team/model-router.ts`、`WriteLease.ts`
- 上游：`SoloStreamLoop`（主 Agent 始终在主控）

## 职责

- 主 Agent 通过 `dispatch_agent` 工具按需并行派发子 Agent。
- 每个子 Agent 有独立上下文、工具白名单与模型；无可调步数预算，仅受运行软上限（时间/步数）与执行墙钟兜底约束。
- 子 Agent 完成后返回 **结构化结果**（summary + `<subagent-result>` JSON）；主 Agent 负责综合与收口。
- 支持 **session 续跑**（`thread_id`）、**async 后台**、**单 worker 中断**（`interrupt`）。
- 通过 `ExecutionEventBus.forWorkerExecution()` 向 UI 投影 worker-thread 面板。

## 不负责

- 不再预生成静态 DAG（旧 `TeamExecutionService` / `TeamPlanBuilder` 主路径已停用）。
- 子 Agent 不能递归派发（`dispatch_agent` 不在子 Agent 工具白名单内）。
- 不绕过 `ExecutionService` 的 session guard / abort / confirmation。

## 子 Agent 类型

Desktop 内置单表见 `apps/desktop/src/main/agent/DesktopAgentRuntimePolicy.ts` 的 `DesktopSubAgentDescriptors`：

| 类型 | 用途 | 默认角色（路由） | 默认只读 | 写租约 |
| --- | --- | --- | --- | --- |
| `explore` | 只读探索/搜索 | operator (scout) | 是 | 无 |
| `edit` | 代码修改 | coder (writer) | 否 | `workspace-mutate` |
| `verify` | 测试/校验 | coder (verifier) | 是 | 无 |
| `general` | 通用子任务 | chat (synthesizer) | 否 | 无 |
| `browser` | 浏览器任务 | browser | 否 | 无 |
| `shell` | 终端/命令专精 | operator (writer) | 否 | 无 |
| `review` | 只读代码审查 | coder (verifier) | 是 | 无 |

### dispatch schema v2（对标 Cursor Task）

- `thread_id`：续跑 / 中断已有 worker
- `mode`：`sync`（默认）或 `async`（后台运行，立即返回 `running`）
- `readonly`：强制只读（覆盖类型默认）
- `model` / `route_category`：覆盖团队模型路由
- `attachments`：注入指令的上下文路径列表
- `interrupt`：配合 `thread_id` 中断运行中 worker

结构化回传：`formatSubAgentToolResult` → 人类可读 summary + `<subagent-result>` JSON。
Session 内存：`SubAgentSessionStore`（history + results，按 execution 清理）。

> 当前只有 `edit` 持 `workspace-mutate` 租约；`verify` / `review` / `explore` 默认只读、不持租约，
> 因此与 `edit` 可并行（早期"edit 与 verify 共享同一把租约"的串行口径已废止）。
> 此外，`role: 'control'` 类工具（如 `dispatch_agent`）不会暴露给任何子 Agent，子 Agent 无法再派发下游。

## 主流程

```text
ChatExecutionCoordinator
  -> SoloExecutionService.run()
  -> SoloStreamLoop (main agent)
  -> dispatch_agent tool (可同一轮并行多次)
  -> SubAgentDispatcher (semaphore + per-type budget)
  -> AgentRunner.query() / QueryLoop
  -> worker-thread events -> renderer 面板
  -> 摘要作为 tool result 回到主 Agent
```

## 并发与预算

- 默认最多 **4** 个并发子 Agent（semaphore，`advancedRuntime.maxConcurrentSubAgents` 可配；见 `packages/agent/src/kernel/dispatch/concurrency.ts`）。
- 单次执行有派发次数安全阀（见 `packages/agent/src/kernel/dispatch/SubAgentDispatcher.ts`）。
- **删除了可调 maxSteps**（不再暴露为配置/prompt 信号）；子 Agent 跑到模型自主收手为止。两道运行软上限**先到先触发、均不硬杀**：①子 Agent 软期限（`subAgentSoftDeadlineMs`）；②轮次软线（`subAgentMaxTurns` 减 `AgentTurnCapWindDownMargin`，隐藏步数熔断，兜「快转」）。触发后子 Agent 被要求收尾并带当前进展返回父 Agent，由父 Agent 决定续派或接手；整次执行墙钟到 `standardExecutionWallClockTimeoutMs`（目标模式用 `goalExecutionWallClockTimeoutMs`）才硬中断整条链路。目标模式的完成/受阻判定由父 Solo 收尾门和 `get_goal` / `create_goal` / `update_goal` 生命周期工具负责；父模型确认存在真实阻碍时可自行标记目标受阻，不需要多轮审计，也不会关闭子 Agent 软上限。中断权在父线程，人类只控制父。
- 上述阈值的默认值单源在 `packages/agent/src/agent/ExecutionLimits.ts` 的 `DefaultAgentExecutionLimits`（Desktop 可由 `apps/desktop/src/main/EnvSchema.ts` 的环境变量覆盖），不要在本文写死分钟数/轮数。
- Workspace 文件写入仍由 workspace kernel per-file queue 协调；非 workspace 写范围使用 `WriteLeaseCoordinator`。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

## 遗留 / 后续

旧静态 DAG Team 实现已移除。子 Agent 共享逻辑在 `packages/agent/src/sub-agent/` 与 `packages/agent/src/team/`。

**后续（非阻塞）：**
- Renderer IPC：`abortWorker` / 直连 `relayGuidance` 暴露给 UI
- WorkerThreadPanel：停止按钮、结构化 `result` / model trace 展示
