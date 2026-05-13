# 事件总线

## 模块范围

- 代码目录：`src/main/execution/Events.ts`
- 上游：`AgentRunner`、`ToolExecutor`、`ExecutionService`、`TeamExecutionService`
- 下游：chat stream bridge / renderer stream state
- 相关测试：`src/test/main/events/ExecutionEventBus.test.ts`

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
AgentRunner / ToolExecutor / TeamExecutionService
  -> ExecutionEventBus
  -> Chat stream bridge
  -> renderer stream state
```

