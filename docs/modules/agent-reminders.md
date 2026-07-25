# Agent Reminders

## 模块范围

> 包位置提醒：`@velaros-ai/agent-runtime` 已随拆仓迁出至 kernel 仓 `../VelarOS-Kernel/packages/agent-runtime`，下文
> `packages/agent-runtime/**` 路径均指该仓内结构。

- 代码目录：`packages/agent-runtime/src/reminders/**`
- 上游：`SoloLoop`、`QueryLoop`、`AutoVerification`、`CodingSessionTracker`
- 下游：agent history / model follow-up turn

## 职责

- 生成 post-edit、failed-verification、finishing/remind 等运行时提醒。
- 统一提醒渲染文案。
- 将提醒 producer 与 loop 消费时机解耦。

## 不负责

- 不决定工具执行策略。
- 不直接读取 main workspace/storage。
- 不注册 IPC。

## 入口文件

- `packages/agent-runtime/src/reminders/scheduler.ts`
- `packages/agent-runtime/src/reminders/producers.ts`
- `packages/agent-runtime/src/reminders/renderers.ts`
- `packages/agent-runtime/src/reminders/types.ts`

## 常见风险

- post-tool reminder 注入时机容易导致额外模型轮次；改动时同时看 `SoloLoop` 和 `QueryLoop`。
- reminder 文案不要硬编码具体工具名，优先通过工具分类和能力描述表达。

