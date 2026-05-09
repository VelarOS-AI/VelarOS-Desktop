# Execution Domain

## 模块范围

- 代码目录：`src/main/domain/execution/**`
- 上游：`SoloExecutionService`、`TeamExecutionService`、`ChatService`
- 下游：`AgentRunner`、`WorkspaceRootService`、`ExecutionEventBus`
- 相关测试：`src/test/domain/execution/**`

## 职责

- 管理一次 execution 的生命周期。
- 维护同 source session 的互斥执行。
- 处理 abort、awaiting input、awaiting confirmation。
- 维护 execution record、任务图、状态迁移、agent event ledger 和 debug payload。
- 提供 ask user / request confirmation 工具。
- 为工具提供普通确认和显式人工确认两种语义；显式人工确认不能被全局自动批准短路。

## 不负责

- 不构建 renderer UI。
- 不实现 agent loop。
- 不直接执行 workspace 文件写入。
- 不直接注册 IPC。

## 入口文件

- `ExecutionService.ts`
- `ExecutionStateMachine.ts`
- `ExecutionStore.ts`
- `ExecutionRecordManager.ts`
- `ExecutionPlanLedgerHelper.ts`
- `ExecutionRecordSummaryHelper.ts`
- `ExecutionRecordSeverityHelper.ts`
- `ExecutionTaskLedgerHelper.ts`
- `ExecutionAgentEventLedger.ts`
- `ExecutionInteractionCoordinator.ts`
- `ExecutionRoutingCoordinator.ts`
- `ExecutionWorkflowRouteHelper.ts`
- `ExecutionPlanStateHelper.ts`
- `ExecutionRoutingTypes.ts`
- `ExecutionDebugPayloadBuilder.ts`
- `SourceSessionExecutionGuard.ts`
- `askUserTool.ts`
- `requestConfirmationTool.ts`

## 主流程

```text
SoloExecutionService / TeamExecutionService
  -> ExecutionService.runManagedExecution()
  -> SourceSessionExecutionGuard
  -> ExecutionRecordManager
  -> AgentRunner / TeamExecutionService callback
  -> ExecutionEventBus
  -> ExecutionAgentEventLedger
  -> ExecutionStore update
```

## 关键状态

- execution status
- source session guard
- interaction resolver
- task record / plan view
- execution debug payload
- agent event ledger mapping
- plan ledger merge / manual plan update
- task ledger status event / plan step linkage
- workflow route defaults / recommended action
- execution summary and event severity mapping

## 扩展点

- 新增 execution 状态：同步 state machine、store、debug payload、renderer 消费。
- 新增等待交互：优先扩展 `ExecutionInteractionCoordinator`。
- 新增需要跳过全局自动批准的工具确认：通过 `ToolExecutionApi.awaitConfirmationDecision(..., { requireManualApproval: true })` 表达，不要新增平行确认通道。
- 新增 agent event 到 execution ledger 的映射：优先改 `ExecutionAgentEventLedger`。
- 新增任务图字段：确认它是运行时决策还是 UI/debug 展示；优先把纯计划合并逻辑放在 `ExecutionPlanLedgerHelper`，把 task 状态事件和 plan step 联动放在 `ExecutionTaskLedgerHelper`。
- 新增 workflow/role 默认计划或推荐动作：分别优先扩展 `ExecutionWorkflowRouteHelper` 和 `ExecutionPlanStateHelper`，保持 `ExecutionRoutingCoordinator` façade 稳定。

## 测试锚点

- `src/test/domain/execution/ExecutionService.test.ts`
- `src/test/domain/execution/ExecutionRecordManager.test.ts`
- `src/test/domain/execution/ExecutionStore.test.ts`
- `src/test/domain/execution/SourceSessionExecutionGuard.test.ts`

## 常见风险

- execution graph 同时服务运行和调试 UI，字段新增要避免职责混乱。
- `ExecutionService` 已拆出 agent event ledger 映射；继续修改 agent event 展示时不要把 compact/debug payload 逻辑带回生命周期 façade。
- abort/input/confirmation 与 session 绑定，不能只按 executionId 处理。
- 不要把所有确认都视为可自动批准；自我迭代主机-分身验证这类 dev 专属审批必须保留人工点击。
- team-agent 和 solo 模式共用 managed execution，改生命周期要同时验证两条路径。

## 文档同步触发点

修改 execution 生命周期、状态机、任务图、输入确认机制、debug payload 或 session guard 时，同步本文档和 [../agent-role-execution.md](../agent-role-execution.md)。
