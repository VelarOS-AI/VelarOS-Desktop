# Execution

## 模块范围

> 包位置提醒：`@velaros-ai/agent-runtime` 已随拆仓迁出至 kernel 仓 `../VelarOS-Kernel/packages/agent-runtime`，下文
> `packages/agent-runtime/**` 路径均指该仓内结构。

- Execution service / runtime / event bus（执行三件套本体，已入包）：`packages/agent-runtime/src/kernel/execution/**`（`ExecutionService.ts`、`SoloExecutionService.ts`、`ManagedExecutionRunner.ts`、`ExecutionEventBus.ts`）
- Main execution 宿主装配：`apps/desktop/src/main/execution/Runtime.ts`、`domain/KernelExecutionFacade.ts`、`sandbox/**`
- Sub-agent dispatch host：`apps/desktop/src/main/agent/SubAgentDispatcher.ts`
- 通用 execution helpers：`packages/agent-runtime/src/execution/**`
- 通用 team routing helpers：`packages/agent-runtime/src/team/**`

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

- `packages/agent-runtime/src/kernel/execution/ExecutionService.ts`
- `packages/agent-runtime/src/kernel/execution/ExecutionEventBus.ts`
- `apps/desktop/src/main/execution/Runtime.ts`
- `packages/agent-runtime/src/kernel/execution/SoloExecutionService.ts`
- `packages/agent-runtime/src/kernel/execution/ExecutionInteractionFacade.ts`
- `packages/agent-runtime/src/kernel/execution/ToolExecutionApiFactory.ts`
- `apps/desktop/src/main/execution/domain/KernelExecutionFacade.ts`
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

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
