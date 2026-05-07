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
- 维护 execution record、任务图、状态迁移和 debug payload。
- 提供 ask user / request confirmation 工具。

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
- `ExecutionInteractionCoordinator.ts`
- `ExecutionRoutingCoordinator.ts`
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
  -> ExecutionStore update
```

## 关键状态

- execution status
- source session guard
- interaction resolver
- task record / plan view
- execution debug payload

## 扩展点

- 新增 execution 状态：同步 state machine、store、debug payload、renderer 消费。
- 新增等待交互：优先扩展 `ExecutionInteractionCoordinator`。
- 新增任务图字段：确认它是运行时决策还是 UI/debug 展示。

## 测试锚点

- `src/test/domain/execution/ExecutionService.test.ts`
- `src/test/domain/execution/ExecutionRecordManager.test.ts`
- `src/test/domain/execution/ExecutionStore.test.ts`
- `src/test/domain/execution/SourceSessionExecutionGuard.test.ts`

## 常见风险

- execution graph 同时服务运行和调试 UI，字段新增要避免职责混乱。
- abort/input/confirmation 与 session 绑定，不能只按 executionId 处理。
- team-agent 和 solo 模式共用 managed execution，改生命周期要同时验证两条路径。

## 文档同步触发点

修改 execution 生命周期、状态机、任务图、输入确认机制、debug payload 或 session guard 时，同步本文档和 [../agent-role-execution.md](../agent-role-execution.md)。

