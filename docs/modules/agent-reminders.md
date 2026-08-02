# Agent Reminders

## 模块范围

> 包位置提醒：`@velaros-ai/agent` 住 **VelarOS-Platform 单仓**（`../VelarOS-Platform/packages/agent`）；
> 下文 `packages/agent/**` 路径指该仓内结构，本仓 `packages/` 下不含其源码。

- 代码目录：`packages/agent/src/reminders/**`
- 上游：`SoloLoop`、`QueryLoop`、`AutoVerification`、`CodingSessionTracker`
- 下游：agent history / model follow-up turn

## 职责

- 调度宿主显式注入的 post-edit、failed-verification、finishing 等运行时提醒。
- 统一提醒渲染文案。
- 将提醒 producer 与 loop 消费时机解耦。

## 不负责

- 不决定工具执行策略。
- 不自动运行验证命令；验证只能由模型显式调用当前空间已有的执行工具。
- 不直接读取 main workspace/storage。
- 不注册 IPC。

## 入口文件

- `packages/agent/src/reminders/scheduler.ts`（`RuntimeReminderScheduler`：producer 注册与消费）
- `packages/agent/src/reminders/types.ts`（trigger、scope、`RuntimeReminderProducer` 契约）
- `packages/agent/src/agent/runner/host-ports.ts` 的 `reminderProducers`：宿主注入 producer 的端口
- `packages/agent/src/coding/AutoVerification.ts` 的 `tickLoopReminders`：loop 侧唯一消费入口

## 常见风险

- post-tool reminder 注入时机容易导致额外模型轮次；改动时同时看 `SoloLoop` 和 `QueryLoop`。
- reminder 文案不要硬编码具体工具名，优先通过工具分类和能力描述表达。
