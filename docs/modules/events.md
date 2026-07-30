# 事件总线

## 模块范围

- 代码目录：`@velaros-ai/agent` 的 `src/kernel/execution/ExecutionEventBus.ts`（住 VelarOS-Platform 单仓
  `../VelarOS-Platform/packages/agent/src/kernel/execution/ExecutionEventBus.ts`）
- 上游：`AgentRunner`、`ToolExecutor`、`ExecutionService`、`SubAgentDispatcher`
- 下游：chat stream bridge / renderer stream state

## 职责

- 在一次 execution 内广播 agent/runtime/tool/debug 事件。
- 给 chat stream bridge 提供统一事件源。
- 作为 main 内部事件总线，不直接持久化业务状态。

## 不负责

- 不注册 IPC。
- 不改变 execution record。
- 不决定 renderer 展示形状。

## 主流程

```text
AgentRunner / ToolExecutor / SubAgentDispatcher
  -> ExecutionEventBus
  -> Chat stream bridge
  -> renderer stream state
```

