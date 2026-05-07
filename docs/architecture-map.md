# VelarOS Desktop 架构地图

> 本文件回答“从哪里开始读、一次行为经过哪些模块、哪些概念容易混在一起”。
> 规则约束仍以 [rules.md](./rules.md)、[service-rules.md](./service-rules.md)、[engineering.md](./engineering.md) 为准。
> 具体模块职责见 [modules/readme.md](./modules/readme.md)，AI 修改流程见 [harness/readme.md](./harness/readme.md)。

## 先看结论

这个仓库当前的问题不是分层失效，而是主路径已经变长。依赖方向基本还在：

```text
renderer -> preload -> IPC -> main/services -> main/domain -> main/storage
                              main/tools ----^             -> main/storage
shared 可被 main / preload / renderer 依赖
```

真正需要人类重新掌控的是五条行为链：

1. 主进程对象图如何装配。
2. 一次聊天请求如何进入 execution。
3. 普通 agent loop 如何调用模型和工具。
4. team-agent 模式如何把一次请求拆成计划节点。
5. workspace edit 如何从工具调用落到文件、预览、回退。

后续任何代码改动如果改变这些行为链，必须同步本文档和对应模块文档。

## 目录入口

| 目录                  | 人类入口                                                                     | 职责                                                         | 不该承担                   |
| --------------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------ | -------------------------- |
| `src/main/bootstrap/` | `MainProcessComposition.ts`                                                  | 创建主进程对象图，集中装配 runtime、service、store、provider | 业务规则、SQL、工具 schema |
| `src/main/services/`  | `ChatService.ts`、`SystemService.ts`、`ToolService.ts`                       | 应用 façade，做请求级编排并调用 domain/runtime               | IPC 注册、具体业务策略     |
| `src/main/domain/`    | `ExecutionService.ts`、`WorkspaceDomainService.ts`、`SystemDomainService.ts` | 业务编排、状态机、权限边界附近的决策                         | 低层文件实现、UI 展示      |
| `src/main/storage/`   | 各 feature store/helper                                                      | 文件、Git、命令、数据库、向量库等基础设施                    | agent 决策、角色策略       |
| `src/main/tools/`     | `ToolCollections.ts`、`ToolRegistry.ts`                                      | LLM 可见工具契约、分类、注册和可用性过滤                     | 直接持有业务状态           |
| `src/main/agent/`     | `AgentRunner.ts`                                                             | 模型 loop、上下文、角色、工具执行编排                        | IPC、renderer、存储细节    |
| `src/shared/`         | `types/`、`constants/`                                                       | 跨端协议、事件、常量、纯工具                                 | 依赖 main 或 renderer      |
| `src/renderer/`       | `pages/ChatPage.tsx`、chat hooks                                             | 产品 UI、stream 状态归并、工具结果展示                       | 直接读写 main/domain       |
| `docs/modules/`       | `readme.md`                                                                  | 各模块职责、入口、主流程、测试锚点                           | 取代源码阅读               |

## 对象图装配

主进程的组合入口是 `src/main/bootstrap/MainProcessComposition.ts`。它创建：

- `ConfigService`
- `ToolRegistry`、`ToolBootstrap`
- `workspaceRuntime`
- `systemRuntime`
- `memoryRuntime`
- `knowledgeRuntime`
- `executionRuntime`
- 对外 IPC service bundle

`src/main/bootstrap/MainProcessServices.ts` 只做四件事：

- `warmup()`：注册内建工具，预热 knowledge 和 memory。
- `registerHandlers()`：通过 IPC adapter 注册所有 handler。
- `dispose()`：关闭需要释放的 service。

读启动链时不要从某个 feature service 反推全局对象图，直接从 `MainProcessComposition` 往下走。

## 聊天执行主路径

普通聊天请求的入口：

```text
renderer
  -> IpcChannel.Chat_Send
  -> ChatIpcAdapter.register()
  -> ChatService.handleSend()
  -> ChatExecutionCoordinator.run()
  -> ExecutionEventBus
  -> ExecutionService.runChatExecution()
  -> AgentRunner.stream()
```

关键职责：

- `ChatIpcAdapter`：注册 IPC handler，拿到 `BrowserWindow`，委托给 service。
- `ChatService`：只暴露可单测的 handle 方法，交给 coordinator 或 execution service。
- `ChatExecutionCoordinator`：把 request 归一化成 `RunExecutionParams`，读取 chat/system config，创建 `ChatStreamHelper` 和 `ExecutionEventBus`。
- `ExecutionService`：创建 execution record、处理同 session 互斥、管理 abort/complete/fail、暴露 `ToolExecutionApi`。
- `AgentRunner`：进入模型 loop，构建工具上下文，决定普通直连模式或 query 模式。

事件回 UI 的路径：

```text
AgentRunner / ToolExecutor / TeamExecutionService
  -> ExecutionEventBus
  -> ChatStreamHelper
  -> IpcChannel.Chat_StreamDelta / Chat_StreamEvent
  -> renderer chat stream state
```

`ChatStreamHelper` 是 main 到 renderer 的事件桥。renderer 只消费事件，不应该自己推导 execution 的业务状态。

## 普通 Agent Loop

普通直连模式的核心路径：

```text
AgentRunner.stream()
  -> workspaceRootService.runWithSessionContext()
  -> SingleModeAgentProfile.resolve()
  -> AgentContextHelper.buildToolContext()
  -> AgentSoloModeStreamLoop.execute()
  -> AgentTurnHelper.executeStreamTurn()
  -> ai.streamText()
  -> ToolExecutor.enqueue()
  -> ToolExecutionPolicy.prepareExecution()
  -> VelaTool.execute()
  -> AgentTurnHelper.appendToolResultsToHistory()
```

不变式：

- 一次 turn 等于一次模型调用。
- 模型产生 tool call 时，工具会尽早入队执行。
- 并发安全工具可以并行；有副作用工具串行。
- 工具结果按接收顺序写回 history。
- 如果没有 tool call，普通 loop 进入自动验证门禁，然后结束或追加 follow-up 继续。

需要区分的两个 helper：

- `AgentContextHelper` 负责把 domain/service 能力包装成 `ToolContext`。
- `AgentTurnHelper` 负责一次模型 turn、stream 消费、tool call 捕获和 tool result 回写。

## Team Agent 模式

`systemConfig.agentExperienceMode === 'team-agent'` 时，`ChatExecutionCoordinator` 不调用普通 chat execution，而是进入：

```text
TeamExecutionService.run()
  -> TeamIntentClassifier.classify()
  -> TeamPlanBuilder.buildPlan()
  -> executePlan()
  -> runParallelNodes(discover / prepare)
  -> runSequentialNodes(mutate)
  -> runVerificationNodes(verify)
  -> runSequentialNodes(synthesize)
  -> TeamToolBroker.executeNode()
```

team-agent 和普通模式共用 `ExecutionService.runManagedExecution()`，所以它们共享：

- execution 生命周期
- source session 互斥
- abort/input/confirmation 机制
- execution graph/debug event

team-agent 自己额外负责：

- 把任务归类成 intent。
- 生成 plan graph。
- 根据节点类型安排并行或串行执行。
- 对 mutate 节点加 `TeamWriteLeaseCoordinator` 写入租约。
- verify 失败时通过 `TeamPlanBuilder.buildRepairPatch()` 追加修复计划。
- synthesize 节点负责面向最终用户收口。

## 工具系统

工具注册链：

```text
ToolService.warmup()
  -> ToolBootstrap.registerDefaults()
  -> BuiltinToolProvider.listTools()
  -> ToolCollectionsByCategory
  -> ToolRegistry.registerProvider()
```

工具可见性过滤链：

```text
ToolRegistry.toAiTools(ctx, allowList)
  -> ToolRegistryHelper.listAvailableEntries()
  -> category available?
  -> system enabled?
  -> tool.isAvailable?
  -> codingSession category enabled?
  -> permissions granted?
```

工具相关概念不要混用：

| 概念                        | 位置                                        | 含义                                                      |
| --------------------------- | ------------------------------------------- | --------------------------------------------------------- |
| `ToolCategoryDefinitions`   | `src/main/tools/ToolCatalog.ts`             | 分类元数据：标签、描述、默认是否启用                      |
| `ToolCollectionsByCategory` | `src/main/tools/ToolCollections.ts`         | 内建工具实际属于哪个分类                                  |
| `ToolRegistry`              | `src/main/tools/ToolRegistry.ts`            | 运行时注册表，负责 provider、descriptor、AI SDK tool 转换 |
| `AgentRoleRegistry`         | `src/main/agent/roles/AgentRoleRegistry.ts` | 角色默认能看到哪些工具                                    |
| `CodingSessionTracker`      | `src/main/agent/CodingSessionTracker.ts`    | 一次 coding session 中工具使用、改动、验证状态            |
| `toolRendering`             | `src/shared/constants/toolRendering.ts`     | renderer 如何识别工具结果展示类型                         |

判断一个工具为什么不可见时，按这个顺序查：

1. 它是否在 `ToolCollectionsByCategory`。
2. 它是否被 `BuiltinToolProvider` 注册进 `ToolRegistry`。
3. 当前角色或 single-mode profile 是否允许它。
4. 当前 session 是否有 workspace root 或 browser 限制。
5. `systemConfig.disabledToolNames` 是否禁用了它。
6. 当前 granted permissions 是否包含它声明的 permissions。
7. 工具自己的 `isAvailable(ctx)` 是否返回 false。

## Workspace Edit 链路

文件修改从工具到磁盘的主路径：

```text
workspace-edit tool
  -> ctx.workspace.*
  -> AgentContextHelper.workspace facade
  -> WorkspaceDomainService
  -> WorkspaceFileStore
  -> fs/promises
```

`write_file`：

```text
CodingTools.writeFile
  -> WorkspaceDomainService.writeFile()
  -> readTextContentIfExists()
  -> WorkspaceFileStore.writeFile()
  -> WorkspaceFileChangeStore.capture()
```

`apply_patch`：

```text
CodingTools.applyPatch
  -> WorkspaceDomainService.applyPatch()
  -> WorkspaceEditHelper.parsePatchDocument()
  -> buildPatchPreviewInput()
  -> WorkspaceFileStore.applyPatch()
  -> WorkspaceEditHelper.applyPatchDocumentHunks()
  -> WorkspaceFileChangeStore.capture()
```

回退和恢复不走工具，而是 system IPC：

```text
SystemService
  -> WorkspaceDomainService.getFileChangePreview()
  -> rollbackFileChange() / restoreFileChange()
  -> WorkspaceFileChangeStore snapshot
```

边界：

- `WorkspaceRootService` 维护 session root、active root、browser site workspace、root override。
- `WorkspacePathHelper` 负责把路径限制在当前可见 root 内。
- `WorkspaceFileStore` 只做文件读写和 patch 应用。
- `WorkspaceDomainService` 负责把修改结果变成可预览、可回退的 change descriptor。

## 状态与事件

当前存在三类状态，不要混在一起：

| 状态                    | 位置                                       | 用途                                       |
| ----------------------- | ------------------------------------------ | ------------------------------------------ |
| execution record        | `src/main/domain/execution`                | 一次运行的生命周期、任务图、确认/输入等待  |
| coding session snapshot | `CodingSessionTracker`                     | 工具使用、文件修改、验证提醒               |
| renderer runtime state  | `src/renderer/src/hooks/chat/state/stream` | UI 展示当前流、phase、turn、错误、完成状态 |

事件有两层：

- `AgentEvent`：agent/runtime/tool 的原始运行事件。
- `ChatStreamEvent`：发给 renderer 的流事件。

`ExecutionEventBus` 是中间总线。`ExecutionService` 会用 `withAgentTap()` 监听 agent event，并同步更新 execution record。

## 推荐阅读顺序

第一次接管时按这个顺序读，不要按目录树从上到下读：

1. `docs/rules.md`
2. `docs/service-rules.md`
3. `docs/engineering.md`
4. `src/main/bootstrap/MainProcessComposition.ts`
5. `src/main/bootstrap/runtime/createExecutionRuntime.ts`
6. `src/main/services/chat/utils/ChatExecutionCoordinator.ts`
7. `src/main/domain/execution/ExecutionService.ts`
8. `src/main/agent/AgentRunner.ts`
9. `src/main/agent/utils/AgentSoloModeStreamLoop.ts`
10. `src/main/agent/utils/AgentTurnHelper.ts`
11. `src/main/tools/ToolCollections.ts`
12. `src/main/tools/ToolRegistry.ts`
13. `src/main/domain/workspace/WorkspaceDomainService.ts`
14. `src/main/storage/workspace/WorkspaceFileStore.ts`

team-agent 相关任务再补读：

1. `src/main/services/team/TeamExecutionService.ts`
2. `src/main/services/team/TeamToolBroker.ts`
3. `src/main/services/team/TeamPlanBuilder.ts`
4. `src/main/services/team/TeamIntentClassifier.ts`

renderer 相关任务再补读：

1. `src/main/services/chat/utils/ChatRuntimeHelper.ts`
2. `src/renderer/src/hooks/chat/state/stream/chatStreamProgressState.ts`
3. `src/renderer/src/utils/chatActionItems.utils.ts`
4. `src/renderer/src/utils/toolCallSummary.utils.ts`

## 当前最容易失控的地方

### 1. 工具分类和角色工具白名单重复表达

`ToolCollectionsByCategory` 说明工具属于哪个分类；`AgentRoleRegistry` 又按角色展开工具名。两者都合理，但任何工具新增、移动或重命名都必须同时检查角色白名单、tool rendering、测试。

已加护栏：

- `src/test/tools/ToolCollections.test.ts` 会校验角色工具白名单只引用真实工具。
- 同一个测试文件会校验 renderer 工具渲染名单只引用真实工具。

### 2. Execution graph 同时服务运行时和调试 UI

`ExecutionService` 不只是状态机，还在提供任务图、推荐 action、plan step 状态和 debug payload。新增 execution 字段前要确认它是运行时决策需要，还是仅 UI 展示需要。

已加护栏：

- `ExecutionStore` 只负责保存 execution 和派发 debug event。
- `ExecutionDebugPayloadBuilder` 负责组装调试 UI 需要的 execution graph payload。
- `src/test/domain/execution/ExecutionRecordManager.test.ts` 覆盖 plan ledger 和 delegated task 视图。

### 3. Workspace edit 同时承担写入、预览、回退

`WorkspaceFileStore` 写文件，`WorkspaceDomainService` 捕获 change descriptor，`SystemService` 提供回退/恢复 IPC。修改 patch 或 write 行为时，要同时看文件写入结果、renderer 工具展示和回退快照。

已加护栏：

- `src/test/domain/workspace/WorkspaceDomainService.test.ts` 覆盖写入、patch、preview、rollback、restore。
- `WorkspaceDomainService.applyPatch()` 的 change descriptor 路径与实际写入结果保持一致。

### 4. Browser workspace 和普通 workspace 是两种作用域

browser 工具面向当前网站私有工作区；workspace 工具面向 session/项目工作区。single-mode 允许混用，但普通角色策略会限制 browser mode 下的 workspace 分类。

已加护栏：

- `src/test/domain/workspace/WorkspaceRootService.test.ts` 覆盖 browser site workspace 与普通 workspace 隔离。
- `src/test/tools/utils/ToolRegistryHelper.test.ts` 覆盖 browser mode 下的工具分类可见性，以及 single-mode 的混用例外。

### 5. 自动验证和 coding reminder 会改变 loop 终止条件

普通 agent 没有 tool call 后不一定立刻结束；`runAutomaticVerification()` 可能追加 follow-up message，让 loop 继续执行。调试“为什么模型又跑了一轮”时先看 `CodingSessionTracker` 和 auto verification 配置。

已加护栏：

- `src/test/main/agent/utils/AutoVerificationHelper.test.ts` 覆盖 remind、quick/standard 自动验证和失败阻塞。
- `src/test/main/agent/CodingSessionTracker.test.ts` 覆盖 worker snapshot 合并后的验证状态保留。

## 后续保持规则

- 保持 `MainProcessComposition` 是唯一对象图入口。
- 给每条主流程保留一个清晰入口文件，不新增横向万能 helper。
- 对“只服务 UI 展示”的常量和“影响运行时决策”的常量继续分文件放置。
- 新增工具时先写清楚 category、permission、role visibility、renderer display，再写 execute。
- 修改模块职责、入口、主流程或协议时，同步 [modules/readme.md](./modules/readme.md) 中对应模块文档。
- 需要恢复上下文或防止 AI 偏离时，从 [harness/readme.md](./harness/readme.md) 重新接管。
