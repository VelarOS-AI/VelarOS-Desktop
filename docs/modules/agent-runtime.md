# Agent Runtime

## 模块范围

- 代码目录：`src/main/agent/**`
- 上游：`ExecutionService`、`SoloExecutionService`、`TeamToolBroker`
- 下游：model adapter、tool registry、domain facade、event bus
- 相关测试：`src/test/main/agent/**`

## 职责

- 执行模型 loop。
- 构建 system prompt、runtime context、tool context。
- 管理角色、skills、prompt segments、工具可见性。
- 调度工具执行、写回 history、处理自动验证。
- 记录 coding session 状态。

## 不负责

- 不注册 IPC。
- 不直接依赖 renderer 状态。
- 不实现底层文件、命令、数据库读写。
- 不绕过 `ToolRegistry` 直接调用任意工具集合。

## 入口文件

- `AgentRunner.ts`：agent runtime 对外入口。
- `ToolExecutor.ts`：工具执行队列。
- `ToolExecutionPolicy.ts`：工具执行前权限和策略。
- `utils/AgentSoloModeStreamLoop.ts`：普通 stream loop。
- `utils/AgentQueryLoop.ts`：子 agent/query loop。
- `utils/AgentTurnHelper.ts`：一次模型 turn，目前偏胖，待拆分。
- `roles/**`、`skills/**`、`prompts/**`：角色、技能、prompt 组成。

## 主流程

```text
ExecutionService / TeamToolBroker
  -> AgentRunner.stream()
  -> AgentRunContextHelper
  -> AgentContextHelper.buildToolContext()
  -> AgentSoloModeStreamLoop.execute()
  -> AgentTurnHelper.executeStreamTurn()
  -> ToolExecutor.enqueue()
  -> ToolExecutionPolicy.prepareExecution()
  -> VelaTool.execute()
  -> AgentTurnHelper.appendToolResultsToHistory()
```

## 关键状态

- `ModelMessage[]`：模型历史。
- `ToolContext`：工具可见的 domain/runtime facade。
- `CodingSessionTracker`：coding 任务中的工具、文件和验证状态。
- `PromptRegistry`：prompt segment 组合结果。

## 扩展点

- 新增角色：优先改 `roles/**` 和 skill provider，不在 loop 中写分支。
- 新增 prompt 段：通过 `PromptRegistry` 和 segment catalog。
- 新增工具能力：走 `ToolRegistry`，不要在 agent 内直接 import 工具集合。
- 拆 helper：按 stream/query/diagnostics/retry/history 真实职责拆。

## 测试锚点

- `src/test/main/agent/utils/AgentTurnHelper.test.ts`
- `src/test/main/agent/utils/AgentHistoryHelper.test.ts`
- `src/test/main/agent/utils/AgentContextHelper.test.ts`
- `src/test/main/agent/utils/AutoVerificationHelper.test.ts`
- `src/test/main/agent/ToolExecutor.test.ts`
- `src/test/main/agent/ToolExecutionPolicy.test.ts`

## 常见风险

- `AgentTurnHelper` 同时承担 stream、diagnostics、retry、tool result 写回，修改时要先定位具体职责。
- prompt、role、tool visibility 三者互相影响，新增工具要同步看角色白名单。
- 自动验证可能让 loop 在没有 tool call 后继续运行。

## 文档同步触发点

修改 agent loop、角色策略、prompt 组合、工具调度、history 写回、自动验证或 coding session 规则时，同步本文档和 [../agent-role-execution.md](../agent-role-execution.md)。

