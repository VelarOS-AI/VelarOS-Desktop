# 执行与 Workflow 接入边界

主聊天从 `src/main/platform/conversation/index.ts` 进入当前 Platform ScriptAct Runtime。
工作区、项目操作、shell 和授权由 `WorkspaceSession.ts` 装配，模型生成的脚本通过 Platform 的执行边界运行。
当前 Desktop 主聊天装配设为 `agents: false`，子 Agent 编排要随相应能力的正式接入一起验证。

## 宿主任务执行栈

定时任务、标记任务以及其他宿主调用仍使用 `src/main/legacy/execution/Runtime.ts` 装配的
`@velaros-ai/agent` 执行栈。它通过 ToolContext 注入宿主能力，具体可用工具受空间和执行策略约束。
该执行栈中的 Workflow 工具与子 Agent 调度属于这条链路；不能据此认定主聊天已有同样能力。

Workflow 规则、调度与执行语义由 Platform 包维护。Desktop 负责模型选择、工作区、权限、产品状态和结果展示。
整理前先从实际调用者核对运行路径，完成对应 Platform 接入后再清理宿主适配。

## 目标、计划和归档

计划模式通过 Platform 工作笔记先列计划再执行，已有笔记支持版本化归档、恢复及重开查看。目标生命周期、结构化计划步骤和历史上下文归档有各自的身份与状态，继续接入时需要覆盖模型操作、用户控制、持久化、重开恢复和界面订阅。
不能用一次回复完成推导目标完成，也不能以收起界面代替上下文归档。
当前入口与接入顺序见 [主进程整理](architecture/main-cleanup.md)，运行主线见 [Platform 主链](architecture/platform-core-integration.md)。
