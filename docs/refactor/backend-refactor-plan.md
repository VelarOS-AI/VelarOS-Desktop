# 后端瘦身与架构升级计划

> 本文件记录后端重构主线。它不是一次性重写计划，而是约束后续每次小步改动朝同一方向推进。
> 后端线程与前端线程并行推进时，协作规则见 [refactor-thread-contract.md](./refactor-thread-contract.md)，前端主线见 [frontend-refactor-plan.md](./frontend-refactor-plan.md)。

## 现状判断

当前架构没有整体失效，主要问题是主路径变长、工具和 helper 过胖，以及少量深 runtime/storage 文件仍偏重。

依赖方向仍基本成立：

```text
renderer -> preload -> IPC -> main/services -> main/domain -> main/storage
                              main/tools ----^
shared 可被 main / preload / renderer 依赖
```

需要瘦身的典型文件：

- `src/main/tools/collections/BrowserTools.ts`
- `src/main/domain/system/SystemDomainService.ts`
- `src/main/agent/utils/AgentTurnHelper.ts`
- `src/main/services/system/SystemService.ts`
- `src/main/services/workbench/WorkbenchService.ts`
- `src/shared/types/system.ts`

## 目标形态

保持现有主体架构，升级为更适合人和 AI 接管的结构：

- IPC adapter：注册 handler、解析窗口/session、做请求层归一化。
- Service：应用 façade，只做编排和调用 domain/runtime。
- Domain：业务规则、状态机、权限和策略。
- Storage / infrastructure：技术实现，负责文件、命令、数据库、浏览器运行时。
- Tools：LLM 可见 schema、权限、可用性和薄调用。
- Agent runtime：模型 loop、上下文、角色、工具调度、history。
- Shared：跨端协议、事件、常量和纯工具。

## 分阶段路线

### 阶段 1：入口瘦身

- Service 内的 IPC 注册已迁到 `src/main/ipc/**`。
- 不再被调用的 Service `registerHandlers()` no-op 入口已删除。
- 新增 IPC 时只改 adapter，不把 `ipcMain` 带回 Service。

验收：

- Service 不再新增 `ipcMain.handle`。
- `MainProcessServices.registerHandlers()` 只注册 adapter。

### 阶段 2：工具集合拆分

- 先拆 `BrowserTools.ts`，再拆 `SystemTools.ts`、`CodingTools.ts`、`RichOutputTools.ts`。
- schema、guard、session、artifact、interaction、recipe、inspection/extraction 分文件。
- 复杂业务逻辑沉到 domain 或 infrastructure helper。

验收：

- 单个工具集合文件只表达一个清晰工具族。
- tool execute 内只做输入到 domain/runtime 的薄调用。

### 阶段 3：Agent helper 职责收口

- `AgentTurnHelper` 拆成 stream turn、query turn、tool result history、diagnostics、retry policy；其中 retry policy、stream turn execution、stream consumer、query turn、history 写回已拆出独立 helper，stream diagnostics 已继续拆成 recorder、raw text extractor 和 types。
- `AgentHistoryHelper` 拆出 message/tool-result 解析、摘要 section 处理和摘要高亮提取；compaction façade 保持对外 API。
- `AgentContextHelper` 保持 façade；workspace/browser context 已拆出 helper，后续如有必要再按 system/memory/knowledge 分块。
- `AgentMemoryHelper` 保持 façade；coding memory 持久化、recall/strategy context、tool flow、文本解析和 metadata 排序已拆出独立 helper。

验收：

- 单个 helper 名字能说明真实职责。
- agent loop 主路径能在 3 到 5 个文件内读完。

### 阶段 4：System / Workbench 领域重排

- `SystemDomainService` 拆出 project discovery、dev environment、process/port analysis、tool install 等协作者。
- `WorkbenchService` 拆出 path resolver、directory listing、file operation、entry helper、index/search、command runner、terminal service 和 text file helper。
- `WorkspaceFileStore` 拆出 find/search 和 patch/replace/batch edit storage collaborator，保留稳定 façade。
- `ExecutionRecordManager` 拆出 plan ledger、task ledger、summary 和 severity 逻辑，保留 execution record 生命周期 façade。
- 文件系统、spawn、Git、命令输出仍留 storage 或 infrastructure。

验收：

- Service 不直接承担底层 fs/spawn 细节。
- Domain service 更像编排层，不是全能类。

### 阶段 5：shared 类型与转换收口

- 大型 shared 类型按 feature 拆分。
- 减少 `from '@shared/types'` 大桶导入。
- `normalizeXxx` 按层归属收口：IPC 请求归一化在 adapter，业务规则在 domain，底层路径命令转换在 storage。

验收：

- 新增协议能快速定位到具体 feature 类型文件。
- 同一种转换语义不在多层重复实现。

### 阶段 6：护栏自动化

逐步加强 `scripts/checkArchitecture.mjs`：

- 禁止新增 Service 层 IPC 注册。
- 禁止新增 no-op 兼容入口。
- 对超大业务文件给 warning。
- 检查 shared 大桶导入。
- 检查文档模块索引是否覆盖新增长期模块。

## 明确不做

- 不重写主体架构。
- 不为了目录美观移动稳定代码。
- 不把所有文件机械拆成小文件。
- 不引入隐藏全局单例。
- 不保留新的“临时兼容”入口。
- 不在一次 PR 混合大范围功能开发和重构。
- 不在后端瘦身 PR 中顺手重排 renderer 页面、组件和样式。
- 不静默改变 shared DTO、preload API、IPC channel 或 stream event 语义；需要变更时单独走共享合同。

## 与前端线程协作

后端线程可以独立推进：

- IPC adapter、Service、Domain、Storage、Tools、Agent runtime 的内部瘦身。
- 不改变 shared/preload/IPC 合同的 service/domain 拆分。
- main-only helper 和测试整理。

后端线程必须和前端线程同步：

- `src/shared/**` 类型、常量和事件语义变更。
- `src/preload/**` API 形状变更。
- IPC channel 新增、删除、改名。
- stream event 生命周期语义变更。
- workbench 文件、终端、搜索、Git 合同变更。

默认做法：

- 先保持外部合同稳定，在后端内部加 adapter 或 facade 完成迁移。
- 必须改合同时，单独切出 shared-contract 改动，同步更新 [../modules/ipc.md](../modules/ipc.md) 和 [../modules/shared-contracts.md](../modules/shared-contracts.md)。
- 合同退场必须等 renderer 调用点迁移完成后再删除。

## 第一批推荐改动

1. `SystemService` 到 `SystemIpcAdapter` 的 IPC 迁移已完成；`SystemIpcRequestNormalizer.ts` 已承接 system IPC 的窗口 session 解析和 Git/browser/workspace request normalization，旧 string request fallback 已退场；`SystemBrowserService.ts` 已承接 browser page/session、browser workspace artifact 和 recipe preview 编排；`SystemWorkspaceGitService.ts` 已承接 workspace Git summary/diff/log/commit/file/remote action；`SystemGitBranchService.ts` 已承接 branch switch/create、切换前自动保存和自动恢复快照；`SystemGitCommitMessageGenerator.ts` 已承接 AI 提交信息生成、diff 裁剪和 scoped status；后续继续拆 System domain/runtime 职责。
2. `BrowserTools.ts` 已完成出口瘦身；browser 工具定义已拆到 context、target、session、artifact、inspection、interaction、page-data、extraction、recipe helper/tool 模块；recipe artifact 入口、artifact path/parser/reader、run snapshot、run record、plan/step execution 已继续拆出独立 helper。
   - `BrowserPageScriptBuilder.ts` 已拆成稳定 façade；`BrowserInspectionScriptBuilder.ts`、`BrowserTargetActionScriptBuilder.ts`、`BrowserPageScrollScriptBuilder.ts`、`BrowserElementQueryScriptBuilder.ts`、`BrowserEvaluateScriptBuilder.ts`、`BrowserPageStorageScriptBuilder.ts`、`BrowserWaitForSelectorScriptBuilder.ts` 和 `BrowserExtractionScriptBuilder.ts` 分别承接页面脚本模板。
   - `BrowserWorkspaceArtifactManager.ts` 已拆出 `BrowserRecipeSkeletonBuilder.ts`，承接 recipe skeleton 推导、模板步骤、primary links 和输入字段命名。
3. `SystemTools.ts` 已完成出口瘦身；system 工具定义已拆到 overview、project、runtime、workspace/self-iteration 和共享 helper 模块；`SystemProjectTools.ts` 已继续拆出 `SystemProjectDiscoveryTools.ts` 和 `SystemProjectRuntimeTools.ts`，分别承接 project discovery/context 与 logs/process/dev runtime 诊断。
4. `CodingTools.ts` 已完成出口瘦身；workspace coding 工具定义已拆到 inspect、git、edit、execute 和共享 helper 模块；`CodingInspectTools.ts` 已继续拆出 `CodingFileInspectTools.ts`、`CodingCodeGraphTools.ts` 和 `CodingProjectInspectTools.ts`，承接文件读取/搜索、符号/import/reference、项目信息/影响分析/验证建议。
5. `RichOutputTools.ts` 已完成出口瘦身；rich output / memory recall 工具定义已拆到 web、artifact、memory recall、git history 和共享 helper 模块；`WebSearchTools.ts` 已继续拆出 `WebSourceCache.ts` 和 `WebReadContentHelper.ts`，承接 source_id cache、网页读取、HTML 清洗和 chunk 分页。
6. `BuiltinTools.ts` 已完成出口瘦身；tool category、plan 和 system utility builtin 工具定义已拆到独立模块，继续保持内建工具 key 和注册契约稳定。
7. `CodeEditTools.ts` 已完成出口瘦身；symbol read/edit、fuzzy patch 和算法 helper 已拆出独立模块。
8. `SystemDomainService.ts` 已拆出 project、dev environment、environment/tool install、global search、desktop operation、runtime resource、workspace session 协作者；`SystemProjectAnalyzer.ts` 已拆出 `SystemProjectScoringHelper.ts`，承接 recent project scoring、active project confidence、process/project association scoring 和 next-step suggestion。
9. `AgentTurnHelper.ts` 已基本 façade 化；已拆出 `AgentConnectionRetryHelper.ts`、`AgentStreamDiagnosticHelper.ts`、`AgentQueryTurnHelper.ts`、`AgentTurnHistoryHelper.ts`、`AgentStreamTurnHelper.ts` 和 `AgentStreamConsumerHelper.ts`。`AgentStreamDiagnosticHelper.ts` 已继续拆出 `AgentStreamDiagnosticRecorder.ts`、`AgentRawStreamTextExtractor.ts` 和 `AgentStreamDiagnosticTypes.ts`。后续可细拆 stream chunk handler，或转其他胖模块。
10. `AgentHistoryHelper.ts` 已拆出 `AgentHistoryMessageHelper.ts`、`AgentHistorySummaryHelper.ts`、`AgentHistorySummarySections.ts` 和 `AgentHistorySummaryHighlightHelper.ts`，继续作为 history compaction façade。
11. `AgentContextHelper.ts` 已拆出 `AgentWorkspaceToolContextHelper.ts` 和 `AgentBrowserToolContextHelper.ts`，继续作为 `ToolContext` 构建 façade。
12. `CodingSessionTracker.ts` 已拆出 `CodingToolCallDeduper.ts`、`CodingSessionEditResultHelper.ts` 和 `CodingSessionVerificationHelper.ts`，承接重复能力/计划/验证拦截、编辑结果识别、非代码 artifact 过滤、modified path 提取、verification 结果解析和重复验证 fingerprint 归一化。
13. `AgentMemoryHelper.ts` 已拆出 `AgentCodingMemoryPersistenceHelper.ts`、`AgentCodingMemoryContextHelper.ts`、`AgentCodingMemoryToolFlowHelper.ts`、`AgentMemoryTextHelper.ts`、`AgentMemoryMetadataHelper.ts` 和 `AgentMemoryTypes.ts`，继续作为 coding memory façade。
14. `AgentRunContextHelper.ts` 已拆出 `AgentRuntimePromptStateBuilder.ts`、`AgentTurnContextPayloadBuilder.ts` 和 `AgentDevEnvironmentPromptHelper.ts`，承接 runtime prompt snapshot/facts、turn-context debug payload、可见工具/分类过滤、开发环境 prompt context 和 system tool hints。
15. `WorkbenchService.ts` 已拆出 `WorkbenchPathResolver.ts`、`WorkbenchDirectoryListingService.ts`、`WorkbenchFileOperationService.ts`、`WorkbenchDirectoryEntryHelper.ts`、`WorkbenchSearchIndexService.ts`、`WorkbenchCommandService.ts`、`WorkbenchTerminalService.ts` 和 `WorkbenchTextFileHelper.ts`；后续优先转其他胖模块。
16. `WorkspaceFileStore.ts` 已拆出 `WorkspaceFileSearchService.ts` 和 `WorkspaceFileEditService.ts`，继续作为 workspace 文件 storage façade。
17. `WorkspaceDomainService.ts` 已拆出 `WorkspaceFileMutationService.ts`，承接 write/patch/replace/apply edits 的 change descriptor、preview、rollback 和 restore 语义。
18. `WorkspaceGitStore.ts` 已拆出 `WorkspaceGitCommandRunner.ts`、`WorkspaceGitLineStatsService.ts` 和 `WorkspaceGitFileActionService.ts`，承接 git CLI、line stats、stage/unstage/discard、stderr debug 和 git 错误包装。
19. `ExecutionRecordManager.ts` 已拆出 `ExecutionPlanLedgerHelper.ts`、`ExecutionTaskLedgerHelper.ts`、`ExecutionRecordSummaryHelper.ts` 和 `ExecutionRecordSeverityHelper.ts`，继续作为 execution record 生命周期 façade。
20. `ExecutionRoutingCoordinator.ts` 已拆出 `ExecutionWorkflowRouteHelper.ts`、`ExecutionPlanStateHelper.ts` 和 `ExecutionRoutingTypes.ts`，承接 workflow/role 默认路线、plan actionable 刷新和推荐动作。
21. `ExecutionService.ts` 已拆出 `ExecutionAgentEventLedger.ts`，承接 agent event 到 execution ledger/debug event 的展示映射。
22. `TeamModelRouter.ts` 已拆出 `TeamModelSelectionHelper.ts`，承接模型打分、supported models、OpenRouter allowed models 和 provider preference 选择。
23. `TeamPlanBuilder.ts` 已拆出 `TeamPlanNodeFactory.ts` 和 `TeamPlanRepairHelper.ts`，承接节点默认字段/browser 节点/workspace target 与 verification repair patch。
24. `TeamExecutionService.ts` 已拆出 `TeamNodeInstructionBuilder.ts`，承接 worker instruction、approval message、隔离提示和 fallback response。
25. `TeamExecutionService.ts` 已拆出 `TeamExecutionPlanSyncHelper.ts`，承接 execution plan 同步、plan node kind/status 映射和 repair plan 合并。
26. `TeamExecutionService.ts` 已拆出 `TeamExecutionSchedulingHelper.ts`，承接 ready node 选择、并行/串行判定、phase 映射和 lease root 解析。
27. `TeamExecutionService.ts` 已拆出 `TeamPlanApprovalHelper.ts`，承接 approval point 单节点/批量确认、等待确认状态和拒绝处理。
28. `TeamExecutionService.ts` 已拆出 `TeamWorkerNodeRunner.ts`，承接 worker task lifecycle、broker 调用、retry、coding snapshot merge 和 write lease 包装。
29. `TeamToolBroker.ts` 已拆出 `TeamWorkerQueryRunner.ts`，承接 worker 模型 query、relaxed OpenRouter route 和失败后的 route retry。
30. `TeamIntentClassifier.ts` 已拆出 `TeamIntentEvidenceBuilder.ts` 和 `TeamIntentMessageTextExtractor.ts`，承接 intent pattern/scoring/evidence 与 message text 提取。
31. `ConfigStore.ts` 已拆出 `ConfigStoreNormalizer.ts`，承接默认配置、provider runtime、team matrix、skills、prompt/openRouter/memory embedding 和 persisted schema 归一化；`ConfigStore` 保持 electron-store 持久化 façade。
32. `BrowserSessionManager.ts` 已拆出 `BrowserSameViewNavigationBridge.ts`，承接同视图导航桥脚本模板；session lifecycle、导航失败处理和 diagnostics 事件语义保持在 manager。
33. `ToolTypes.ts` 已拆出 `ToolContextTypes.ts` 和 `ToolBrowserTypes.ts`，分别承接 tool runtime context/API 类型与 browser tool/runtime API 类型；`ToolTypes.ts` 保持兼容导出和 `VelaTool` 定义。
34. `AirJellyGatewayClient.ts` 已拆出 `AirJellyGatewaySigner.ts` 和 `AirJellyGatewaySessionStore.ts`，分别承接 gateway request signing/header 构造与 session cache 读写/归一化；client 保持登录、refresh、model config 和 embedding info 编排。
35. 可删历史兼容路径已退场：`Migration005DropLegacyMemoryChunkFts.ts`、旧 LanceDB archived schema 归一化、`pdfjs-dist/legacy` 导入、对应旧数据测试 fixture 和 `SystemIpcRequestNormalizer` 旧 string request fallback 已删除；System IPC handler request payload 只保留结构化 object，preload API、channel 和 shared DTO 不变。
36. 收口 `shared/types/system.ts`，但只在单独 shared-contract 改动中处理。

每一步都必须保持行为不变，并同步对应 [../modules/readme.md](../modules/readme.md) 中的模块文档。
