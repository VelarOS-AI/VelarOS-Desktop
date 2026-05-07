# Team Agent

## 模块范围

- 代码目录：`src/main/services/team/**`
- 上游：`ChatExecutionCoordinator`
- 下游：`ExecutionService`、`AgentRunner`、domain facade、tool registry
- 相关测试：`src/test/services/team/**`

## 职责

- 判断任务 intent。
- 构建 plan graph。
- 按 discover、prepare、mutate、verify、synthesize 阶段调度节点。
- 对写入节点加写租约。
- 通过 `TeamToolBroker` 调用 worker agent。
- verify 失败时构建修复计划。

## 不负责

- 不直接管理 execution record 底层状态。
- 不绕过 `ExecutionService.runManagedExecution()`。
- 不直接写文件，写入仍通过工具和 workspace domain。
- 不实现底层模型 provider。

## 入口文件

- `TeamExecutionService.ts`
- `TeamIntentClassifier.ts`
- `TeamPlanBuilder.ts`
- `TeamToolBroker.ts`
- `TeamWriteLeaseCoordinator.ts`
- `TeamModelRouter.ts`
- `utils/TeamExecutionScheduler.ts`

## 主流程

```text
ChatExecutionCoordinator
  -> TeamExecutionService.run()
  -> TeamIntentClassifier.classify()
  -> TeamPlanBuilder.buildPlan()
  -> TeamExecutionScheduler
  -> TeamToolBroker.executeNode()
  -> AgentRunner.stream()
  -> ExecutionService events/debug graph
```

## 关键数据

- `TeamStrategy`
- plan node
- worker routing
- write lease
- verification repair patch

## 扩展点

- 新增节点类型：同步 scheduler、plan builder、broker 和 tests。
- 新增 worker 策略：优先改 routing/model router。
- 新增写入约束：通过 write lease 和 workspace domain 表达。

## 测试锚点

- `src/test/services/team/TeamExecutionService.test.ts`
- `src/test/services/team/TeamPlanBuilder.test.ts`
- `src/test/services/team/TeamToolBroker.test.ts`
- `src/test/services/team/TeamWriteLeaseCoordinator.test.ts`
- `src/test/services/team/utils/TeamExecutionScheduler.test.ts`

## 常见风险

- plan graph 既服务运行又服务 UI/debug，字段新增要确认用途。
- worker 上下文隔离，不应依赖未授权的共享临时状态。
- mutate 节点并发必须经过 write lease。

## 文档同步触发点

修改 intent、plan、节点阶段、调度、write lease、worker routing 或 repair 策略时，同步本文档和 [../agent-role-execution.md](../agent-role-execution.md)。

