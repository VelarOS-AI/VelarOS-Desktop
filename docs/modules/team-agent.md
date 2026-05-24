# Team Agent

## 模块范围

- Main execution host：`src/main/execution/team/**`
- 通用 team planning/runtime helpers：`packages/agent-runtime/src/team/**`
- 上游：`src/main/chat/ExecutionCoordinator.ts`
- 下游：`ExecutionService`、`AgentRunner.query()`、`ToolContextBuilder`
- 相关测试：`src/test/services/team/**`

## 职责

- 根据 chat request 启动 team-agent execution。
- 构建/执行 plan graph，处理 approval、parallel waves、非 workspace 写租约、repair retry。
- 为每个 worker 创建隔离 session、coding tracker 和 tool context。
- 复用 agent-runtime 中的 intent、plan、model routing、worker instruction、lease helper。

## 不负责

- 不直接实现模型 loop。
- 不直接注册 IPC。
- 不绕过 ExecutionService 的 session guard / abort / confirmation。

## 入口文件

- `src/main/execution/team/Service.ts`
- `src/main/execution/team/ToolBroker.ts`
- `src/main/execution/team/WorkerNodeRunner.ts`
- `src/main/execution/team/WorkerQueryRunner.ts`
- `packages/agent-runtime/src/team/IntentClassifier.ts`
- `packages/agent-runtime/src/team/plan-builder.ts`
- `packages/agent-runtime/src/team/model-router.ts`
- `packages/agent-runtime/src/team/WriteLease.ts`

## 主流程

```text
ChatExecutionCoordinator
  -> TeamExecutionService.run()
  -> IntentClassifier / TeamPlanBuilder
  -> approval / scheduling / write lease
  -> TeamWorkerNodeRunner
  -> TeamToolBroker.executeNode()
  -> AgentRunner.query()
```

## Workspace 写入并发

Team mutate 节点如果写的是 workspace 文件，不再通过 team 层粗粒度租约串行化同一 root 的所有写入。调度器可以让多个 workspace mutate 节点并行进入 worker，真正的同文件冲突交给 workspace kernel 的 per-file apply queue 处理。

责任边界：

- `WriteLeaseCoordinator` 仍用于 system/browser 等非 workspace 文件事务范围。
- Workspace 文件写入由 workspace kernel transaction 和文件锁负责；模型默认使用 `velaros_workspace_commit_edit`，需要分步审阅时才显式走 `velaros_workspace_prepare_edit` / `velaros_workspace_apply_edit`。
- Worker 自检发现事务里某个点有问题时，优先用 `velaros_workspace_amend_edit` 给原 transaction 补局部修复，不把整批事务交给统一线程重做。
- 同一文件的多个 apply 会在 kernel 中排队；不同文件可以并行。
- 如果排队期间 revision 变化，kernel 尝试安全重放可重放操作；失败时返回 `BASE_REVISION_MISMATCH`，由拥有该任务的 worker 重新 read/prepare。
- 不再把“某个文件正在被别的 worker 修改”转交给某个统一线程处理；自己的事务由自己的 worker 负责。

Worker 提示与工具说明必须保持同一原则：只有已知同文件并发时，才建议优先使用唯一 `oldText`、`anchorText`、符号名、import 语义或 append/prepend 这类更适合排队重放的操作；普通单 worker 编辑仍按语义选择最合适的工具。

## 测试锚点

- `src/test/services/team/TeamExecutionService.test.ts`
- `src/test/services/team/TeamToolBroker.test.ts`
- `src/test/services/team/TeamModelRouter.test.ts`
- `src/test/services/team/TeamPlanBuilder.test.ts`
