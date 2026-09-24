# Execution

## 模块范围

> 包位置提醒：`@velaros-ai/agent` 住 **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/agent`）；
> 下文 `packages/agent/**` 路径指该仓内结构，本仓 `packages/` 下不含其源码。

- Execution service / runtime / event bus（执行三件套本体，已入包）：`packages/agent/src/kernel/execution/**`（`ExecutionService.ts`、`SoloExecutionService.ts`、`ManagedExecutionRunner.ts`、`ExecutionEventBus.ts`）
- Main execution 宿主装配：`src/main/legacy/execution/Runtime.ts`
- Node Host 工具契约门面：`@velaros-ai/agent/node` 的 `ToolContractExecutionFacade`
- Sub-agent dispatch host：`@velaros-ai/agent` 的 `SubAgentDispatcher`，在 `src/main/legacy/execution/Runtime.ts` 装配
- 通用 execution helpers：`packages/agent/src/execution/**`
- 通用 team routing helpers：`packages/agent/src/team/**`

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

- `packages/agent/src/kernel/execution/ExecutionService.ts`
- `packages/agent/src/kernel/execution/ExecutionEventBus.ts`
- `src/main/legacy/execution/Runtime.ts`
- `packages/agent/src/kernel/execution/SoloExecutionService.ts`
- `packages/agent/src/kernel/execution/ExecutionInteractionFacade.ts`
- `packages/agent/src/kernel/execution/ToolExecutionApiFactory.ts`
- `packages/agent/src/node/ToolContractExecutionFacade.ts`
- `packages/agent/src/execution/Records.ts`
- `packages/agent/src/execution/Store.ts`
- `packages/agent/src/execution/Interactions.ts`
- `packages/agent/src/execution/SessionGuard.ts`
- `packages/agent/src/execution/state-machine.ts`

## 主流程

```text
ScheduledTask / FlaggedTask / 宿主能力任务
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
