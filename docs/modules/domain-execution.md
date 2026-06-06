# Execution

## 模块范围

- Main execution service：`src/main/execution/domain/ExecutionService.ts`
- Main execution runtime：`src/main/execution/Runtime.ts`、`Solo.ts`、`Events.ts`
- Sub-agent dispatch host：`src/main/agent/SubAgentDispatcher.ts`
- 通用 execution helpers：`packages/agent-runtime/src/execution/**`
- 通用 team routing helpers：`packages/agent-runtime/src/team/**`
- 相关测试：`src/test/domain/execution/**`、`src/test/services/team/**`

## 职责

- 管理一次 execution 的生命周期。
- 维护同 source session 的互斥执行。
- 处理 abort、awaiting input、awaiting confirmation。
- 维护 execution record、计划图、状态迁移、agent event ledger 和 debug payload。
- 通过 `ExecutionInteractions` 提供等待用户输入/确认的运行时交互，并由 request confirmation 工具接入。

## 不负责

- 不构建 renderer UI。
- 不实现 agent loop。
- 不直接执行 workspace 文件写入。
- 不注册 IPC。

## 入口文件

- `src/main/execution/domain/ExecutionService.ts`
- `src/main/execution/Events.ts`
- `src/main/execution/Runtime.ts`
- `src/main/execution/Solo.ts`
- `src/main/execution/domain/ExecutionInteractionFacade.ts`
- `src/main/execution/domain/ToolExecutionApiFactory.ts`
- `packages/agent-runtime/src/execution/Records.ts`
- `packages/agent-runtime/src/execution/Store.ts`
- `packages/agent-runtime/src/execution/Interactions.ts`
- `packages/agent-runtime/src/execution/SessionGuard.ts`
- `packages/agent-runtime/src/execution/state-machine.ts`

## 主流程

```text
ChatExecutionCoordinator
  -> SoloExecutionService
  -> ExecutionService.runManagedExecution()
  -> SourceSessionGuard
  -> ExecutionRecords / ExecutionStore / ExecutionStateMachine
  -> AgentRunner / SubAgentDispatcher
  -> ExecutionEventBus
```

## 测试锚点

- `src/test/domain/execution/ExecutionService.test.ts`
- `src/test/domain/execution/ExecutionRecordManager.test.ts`
- `src/test/domain/execution/ExecutionStore.test.ts`
- `src/test/main/events/ExecutionEventBus.test.ts`
