# 事件总线

## 模块范围

- 代码目录：`src/main/events/**`
- 上游：agent、tool executor、team execution、execution domain
- 下游：chat stream helper、debug payload、renderer stream state
- 相关测试：`src/test/main/events/**`

## 职责

- 提供 execution 内部事件总线。
- 连接 agent 原始事件和 chat stream event。
- 支持 debug payload 和 runtime event 转发。

## 不负责

- 不持久化 execution record。
- 不决定 renderer UI 状态。
- 不实现具体 tool 或 agent 行为。

## 入口文件

- `ExecutionEventBus.ts`

## 主流程

```text
AgentRunner / ToolExecutor / TeamExecutionService
  -> ExecutionEventBus
  -> ChatStreamHelper
  -> IpcChannel.Chat_StreamDelta / Chat_StreamEvent
  -> renderer stream state
```

## 扩展点

- 新增 event：先确认它是 runtime 事件、debug 事件还是 UI stream 事件。
- 新增 debug payload：优先通过 builder 组装，不把 UI 拼装写进 event bus。

## 测试锚点

- `src/test/main/events/ExecutionEventBus.test.ts`

## 常见风险

- 混淆 agent event 和 renderer stream event。
- 在事件中塞入不可序列化对象。
- 让 renderer 自己推导 execution 生命周期。

## 文档同步触发点

新增事件类型、事件派发路径、debug payload 或 stream envelope 时，同步本文档、[shared-contracts.md](./shared-contracts.md) 和 [../architecture-map.md](../architecture-map.md)。

