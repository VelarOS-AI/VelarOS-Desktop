# Agent Runtime

## 模块范围

- Main 宿主装配：`src/main/agent/**`
- 可独立包：`packages/agent-runtime/src/**`
- 上游：`src/main/execution/**`、`src/main/chat/**`
- 下游：`packages/model-runtime`、`src/main/tools`、各 domain/runtime facade
- 相关测试：`src/test/main/agent/**`、`src/test/services/team/**`

## 职责

- 执行 solo/query loop、stream turn、tool turn、history 写回和 compaction。
- 构建 prompt/runtime state/reminder/coding memory context。
- 执行工具队列、工具策略和 orchestrator policy。
- 管理角色路由、skills、coding session 状态和自动验证。
- 在 main 层把 workspace/system/browser/execution/memory/knowledge 能力装进 `ToolContext`。

## 不负责

- 不注册 IPC。
- 不直接实现 Electron browser session、文件系统、数据库或模型 provider。
- 不绕过 `ToolRegistry` 直接调用工具集合。

## 入口文件

- `src/main/agent/AgentRunner.ts`：main 侧 agent 执行入口和宿主上下文装配。
- `src/main/agent/context/ToolContext.ts`：构建工具可见的 main facade。
- `src/main/agent/context/RunContext.ts`：准备 system prompt、turn context 和 coding signals。
- `src/main/agent/runtime/ModelRuntime.ts`：组合 model-runtime 与 agent-runtime event helper 的 main bridge。
- `src/main/agent/CodingSessionTracker.ts`：给包内 tracker 注入 main 工具分类和 workspace path 规则。
- `src/main/agent/RoleRegistry.ts`：内置角色、工具白名单和 role prompt。
- `packages/agent-runtime/src/agent/SoloLoop.ts`：solo stream loop。
- `packages/agent-runtime/src/agent/QueryLoop.ts`：子 agent query loop。
- `packages/agent-runtime/src/agent/TurnRunner.ts`、`StreamTurn.ts`、`QueryTurn.ts`：turn 执行。
- `packages/agent-runtime/src/tools/Executor.ts`、`ExecutionPolicy.ts`：工具队列与执行策略。
- `packages/agent-runtime/src/prompts/**`、`reminders/**`、`agent/history/**`、`agent/memory/**`：prompt、提醒、history、coding memory。

## 主流程

```text
ExecutionService / TeamToolBroker
  -> AgentRunner.streamSoloWorker() 或 AgentRunner.query()
  -> RunContext
  -> ToolContextBuilder.buildToolContext()
  -> SoloStreamLoop / QueryLoop                       packages/agent-runtime
  -> TurnRunner / StreamTurn / QueryTurn              packages/agent-runtime
  -> ToolExecutor.enqueue()                           packages/agent-runtime
  -> ToolExecutionPolicy.prepareExecution()           packages/agent-runtime
  -> VelaTool.execute()
  -> history / events / reminders / verification
```

## 扩展点

- 新增角色：改 `src/main/agent/RoleRegistry.ts` 和 skill provider。
- 新增 prompt 段：改 `packages/agent-runtime/src/prompts/**`。
- 新增 runtime prompt facts：改 `packages/agent-runtime/src/agent/PromptState.ts`。
- 新增工具能力：走 `ToolRegistry`、`ToolCollections` 和对应 tool package。
- 新增工具上下文能力：改 `src/main/agent/context/*Tools.ts` 或 `ToolContext.ts`。
- 新增动态提醒：改 `packages/agent-runtime/src/reminders/**`。
- 新增或收紧 solo coding 阶段编排：先读 [../solo-coding-workflow-orchestrator-v3.md](../solo-coding-workflow-orchestrator-v3.md)，再改 `packages/agent-runtime/src/tools/**` 和 loop/turn 入口。

## 测试锚点

- `src/test/main/agent/ToolExecutor.test.ts`
- `src/test/main/agent/utils/AgentContextHelper.test.ts`（历史测试名，目标实现为 `ToolContextBuilder`）
- `src/test/main/agent/utils/AgentHistoryHelper.test.ts`
- `src/test/main/agent/utils/AgentTurnHelper.test.ts`
- `src/test/services/team/**`

## 常见风险

- main 的 `AgentRunner` 只做宿主装配，不要把通用 loop 再搬回 main。
- `ToolContext` 外部形状会影响所有工具，改动要跑 tools/team/agent 相关测试。
- prompt、role、tool visibility 相互影响，新增工具要同步角色白名单和分类映射。
