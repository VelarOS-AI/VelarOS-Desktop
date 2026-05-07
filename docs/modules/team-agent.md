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
- 运行 worker node task lifecycle，并在 retry / write lease 下调用 broker。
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
- `TeamIntentEvidenceBuilder.ts`
- `TeamIntentMessageTextExtractor.ts`
- `TeamPlanBuilder.ts`
- `TeamPlanNodeFactory.ts`
- `TeamPlanRepairHelper.ts`
- `TeamToolBroker.ts`
- `TeamNodeInstructionBuilder.ts`
- `TeamExecutionPlanSyncHelper.ts`
- `TeamExecutionSchedulingHelper.ts`
- `TeamPlanApprovalHelper.ts`
- `TeamWorkerNodeRunner.ts`
- `TeamWorkerQueryRunner.ts`
- `TeamWriteLeaseCoordinator.ts`
- `TeamModelRouter.ts`
- `TeamModelSelectionHelper.ts`
- `utils/TeamExecutionScheduler.ts`

## 主流程

```text
ChatExecutionCoordinator
  -> TeamExecutionService.run()
  -> TeamIntentClassifier.classify()
  -> TeamPlanBuilder.buildPlan()
  -> TeamExecutionScheduler
  -> TeamWorkerNodeRunner.runNodeWithRetry()
  -> TeamToolBroker.executeNode()
  -> AgentRunner.stream()
  -> ExecutionService events/debug graph
```

## 关键数据

- `TeamStrategy`
- intent message text / evidence
- plan node
- plan node factory
- worker routing
- worker instruction / approval copy
- approval state / confirmation gate
- execution plan sync / repair merge
- ready-node scheduling / phase mapping / lease root
- worker node execution / retry / task lifecycle
- worker query routing / route fallback
- model selection / OpenRouter routing
- write lease
- verification repair patch

## 扩展点

- 新增节点类型：同步 scheduler、plan builder/node factory、broker 和 tests。
- 新增 intent pattern、evidence 或 scoring：优先改 `TeamIntentEvidenceBuilder`；新增 message content 提取规则时改 `TeamIntentMessageTextExtractor`；workflow 决策阈值仍放 `TeamIntentClassifier`。
- 新增 repair 策略：优先改 `TeamPlanRepairHelper`，并验证 repair 后 reverify/synthesize 路径。
- 新增 worker 策略：优先改 routing/model router；模型打分和 OpenRouter routing 细节放在 `TeamModelSelectionHelper`。
- 新增 worker 指令/审批文案：优先改 `TeamNodeInstructionBuilder`，并验证 approval、browser artifact 和 repair 路径。
- 新增 approval 批处理、拒绝处理或确认门控：优先改 `TeamPlanApprovalHelper`。
- 新增 execution plan 同步或 repair merge 规则：优先改 `TeamExecutionPlanSyncHelper`。
- 新增 ready-node 调度、phase 映射或 lease root 规则：优先改 `TeamExecutionSchedulingHelper`。
- 新增 worker 执行、retry、task lifecycle 或 write lease wrapper：优先改 `TeamWorkerNodeRunner`。
- 新增 worker 模型调用、relaxed route 或 provider fallback：优先改 `TeamWorkerQueryRunner`；模型候选和打分仍放 `TeamModelSelectionHelper`。
- 新增写入约束：通过 write lease 和 workspace domain 表达。

## 测试锚点

- `src/test/services/team/TeamExecutionService.test.ts`
- `src/test/services/team/TeamModelRouter.test.ts`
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
