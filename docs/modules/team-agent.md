# Team Agent

## 模块范围

- Main execution host：`src/main/execution/team/**`
- 通用 team planning/runtime helpers：`packages/agent-runtime/src/team/**`
- 上游：`src/main/chat/ExecutionCoordinator.ts`
- 下游：`ExecutionService`、`AgentRunner.query()`、`ToolContextBuilder`
- 相关测试：`src/test/services/team/**`

## 职责

- 根据 chat request 启动 team-agent execution。
- 构建/执行 plan graph，处理 approval、parallel waves、workspace write lease、repair retry。
- 为每个 worker 创建隔离 session、coding tracker 和 tool context。
- 复用 agent-runtime 中的 intent、plan、model routing、worker instruction、lease helper。

## 不负责

- 不直接实现模型 loop。
- 不直接注册 IPC。
- 不绕过 ExecutionService 的 session guard / abort / confirmation。

## 入口文件

- `src/main/execution/team/Service.ts`
- `src/main/execution/team/ToolBroker.ts`
- `src/main/execution/team/WorkerNodeRunner.ts`
- `src/main/execution/team/WorkerQueryRunner.ts`
- `packages/agent-runtime/src/team/IntentClassifier.ts`
- `packages/agent-runtime/src/team/plan-builder.ts`
- `packages/agent-runtime/src/team/model-router.ts`
- `packages/agent-runtime/src/team/WriteLease.ts`

## 主流程

```text
ChatExecutionCoordinator
  -> TeamExecutionService.run()
  -> IntentClassifier / TeamPlanBuilder
  -> approval / scheduling / write lease
  -> TeamWorkerNodeRunner
  -> TeamToolBroker.executeNode()
  -> AgentRunner.query()
```

## 测试锚点

- `src/test/services/team/TeamExecutionService.test.ts`
- `src/test/services/team/TeamToolBroker.test.ts`
- `src/test/services/team/TeamModelRouter.test.ts`
- `src/test/services/team/TeamPlanBuilder.test.ts`

