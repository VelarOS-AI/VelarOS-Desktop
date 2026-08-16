# 哈吉米主动陪伴系统

## 目标

哈吉米不是一个固定频率弹话的聊天机器人，而是 VelarOS Kernel 上的本地主动 Agent：持续消费系统已经拥有的任务、执行、工作区和记忆信号，判断现在是否值得打扰，再通过宠物气泡、本地语音或正式任务行动。

系统默认不持续录音、不轮询截图、不读取 VelarOS 以外的前台应用内容。观察边界是 Kernel 已经结构化持有的本地状态。

## 架构

```mermaid
flowchart LR
  subgraph Producers[Signal Producers]
    Scheduler[Scheduler]
    Execution[Execution lifecycle]
    Workspace[Workspace activity]
    Memory[Memory Tree]
    Conversation[Hajimi conversation]
  end

  Producers --> Bus[Typed companion events]
  Bus --> Observer[Observers and normalizers]
  Observer --> Candidate[Intervention candidates]
  Candidate --> Policy[Attention policy]
  Policy -->|deliver| Presenter[Bubble and local voice]
  Policy -->|suppress or defer| Ledger[Decision ledger]
  Presenter --> Ledger
  Ledger --> Policy
  Memory --> Soul[Persona, human, open-loop blocks]
  Soul --> Realtime[Realtime voice session]
  Soul --> Butler[Text Hajimi]
```

### 1. 信号层

信号生产者只报告事实，不决定是否提醒：

- Scheduler：任务即将触发、完成、失败、长期停用。
- Execution：正式任务完成、失败、等待用户输入。
- Workspace：项目切换、长时间持续工作、近期活跃项目。
- Memory Tree：用户身份、偏好、目标，以及带“未完成/下一步”语义的开放事项。
- Conversation：哈吉米最近对话窗口与被沉淀的长期片段。

事件必须有稳定 `id`、`topicKey`、时间、来源和结构化 payload。稳定键用于跨重启去重；生产者不得直接让宠物开口。

### 2. Observer 与候选生成

Observer 把不同领域信号归一为 `PetProactiveCandidate`：

- `scheduled-task-upcoming`
- `scheduled-task-completed`
- `scheduled-task-failed`
- `execution-awaiting-input`
- `memory-open-loop`
- `focus-break`

每个候选包含 `id / topicKey / kind / score / message / action`。第一版用确定性规则生成，避免每五分钟调用一次模型；只有未来需要合并多个模糊信号时才允许调用低成本辅助模型。

### 3. 注意力策略

Policy 是唯一允许产生打扰的入口，按以下顺序判断：

1. `velaros.pet` Mod 激活态、主动陪伴开关、桌宠常驻开关和账号生命周期。
2. 哈吉米是否正在听、说或处理用户请求。
3. 安静时段。
4. 每日打扰预算。
5. 全局冷却。
6. 主题冷却与事件去重。
7. 候选最低分数。

策略失败不是异常，不触发模型重试。它写入 `suppressed + reason` 后结束本轮。一次观察周期最多交付一条最高分候选。

默认策略：23:00–08:00 安静、每日最多 6 次、全局冷却 30 分钟、同主题冷却 6 小时。所有数值落在 `mods.velaros.pet.*` 设置分片，运行时再解析为主动陪伴配置。

### 4. 灵魂与记忆

灵魂上下文分为三个块：

- `persona`：哈吉米稳定人格、关系原则和行为边界。
- `human`：用户称呼、身份、偏好和长期习惯。
- `open-loops`：最近项目、目标、未完成事项和近期相处片段。

`persona` 稳定；`human/open-loops` 每次会话从 Memory Tree 的 Claim 摘要重建，限制在 3600 字符。Evidence 原文、密钥、命令输出和截图不进入语音提示词。记忆关闭时保留稳定人格，但不召回个人上下文。

### 5. 呈现与发声

主动提醒先唤醒桌宠，显示同文气泡，并可用 Chromium 本地 TTS 直接开口。这个通道不打开麦克风、不建立 Realtime 会话，也不产生云端语音费用。用户主动进入语音会话时，仍使用 Velar Realtime 与 coral 音色。

### 6. 持久化与可观测性

`storage/mod-data/velaros.pet/proactive-state.json` 是本地决策账本，保存：

- 上次交付时间与当日交付次数。
- 每个 topic 的上次交付时间。
- 最近 100 条 delivered/suppressed 决策及原因。

账本使用临时文件后原子替换；损坏时退回空账本，绝不阻塞 Desktop 启动。后续调试页可以直接消费这份稳定结构展示“为什么提醒/为什么没提醒”。

## 当前端到端链路

1. `ScheduledTaskService` 在运行结束时发布结构化完成事件。
2. `PetProactiveCompanionService` 同时每五分钟观察 Scheduler 与 Memory Tree。
3. 候选通过安静时段、预算、忙碌、全局和主题冷却策略。
4. 决策写入本地账本。
5. 通过 `openPetWindow` 唤醒哈吉米，气泡显示，并按设置使用本地 TTS 开口。
6. 文本哈吉米与 Realtime 哈吉米都注入同一份有界灵魂上下文。

## 外部架构参考

- Home Assistant：事件驱动的 Trigger–Condition–Action 分层。
- ProactiveAgent：把“是否响应”和“多久后再观察”分为两个策略。
- Letta：persona/human 常驻记忆块与后台整理。
- LangGraph：长运行任务的持久化、恢复、人类介入与可观测性。

VelarOS 不引入这些框架作为运行依赖；只吸收边界清晰的模式，复用现有 Kernel、Memory Tree、Scheduler、Hooks 和宠物窗口。
