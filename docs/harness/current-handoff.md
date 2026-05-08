# 当前交接快照

> 用于上下文耗尽或切换新窗口后的接续。
> 新窗口接手时，先读本文，再读 [readme.md](./readme.md)、[ai-change-protocol.md](./ai-change-protocol.md)、[documentation-sync.md](./documentation-sync.md) 和 [../modules/readme.md](../modules/readme.md)。

## 当前目标

准备进入前后端并行瘦身与架构升级。

主线不是重写架构，而是在保留现有分层的前提下：

- 收口 IPC / Service 边界。
- 拆胖工具和胖 helper。
- 减少冗余适配和转换。
- 建立 renderer 组件库、视觉域和 token 分层。
- 让主窗口与编辑器窗口可以保持两套清晰风格而互不污染。
- 让人和 AI 都能按模块文档恢复上下文。
- 限制 AI 机械新增测试文件。

## 已完成准备

- 建立 AI change harness：`docs/harness/**`。
- 建立模块文档索引和模块说明：`docs/modules/**`。
- 建立后端重构计划：`docs/refactor/backend-refactor-plan.md`。
- 建立前端重构计划：`docs/refactor/frontend-refactor-plan.md`。
- 建立前后端并行线程契约：`docs/refactor/refactor-thread-contract.md`。
- 前端线程已建立 dev-only `/component-library`、业务组件 catalog / fixtures、feature-local 示例层和首批业务组件域；组件库支持无 Electron preload 的普通浏览器预览入口，并已升级为 Ant Design 式单组件文档结构：左侧分组/组件目录、中间全宽单组件文档、When to use/Avoid、Examples demo card、Props/API 表和导入方式；页面框架文案已接入中英文 i18n，fixture 示例内容仍按开发样例数据管理。
- Settings surface 已按 `components/settings` 渲染壳、`hooks/settings` 状态/副作用、`components/business` 业务展示组件收口，覆盖 system、permission、skill、tool、model 和 memory settings。
- WorkbenchPage 已削薄为 IDE surface 装配层，layout resize/persist、top run command、Git summary 派生、keyboard shortcuts、project window actions、standalone project sync、editor navigation/diff state 和 command status label 已拆到同目录 hooks/model。
- Workbench surface tool-window 激活态已进入 `useWorkbenchSurfaceState`。
- 前端目录已完成一轮去扁平化：`styles/**`、`utils/**`、`hooks/app/**`、`hooks/settings/**`、`hooks/chat/**`、`features/chat/**`、`features/componentLibrary/**`、`features/devConsole/**`、`features/workbench/**`、`components/ui/**`、`components/chat/browser/**` 和 `components/chat/conversation/**` 均按职责进入子目录。
- Chat feature surface 使用说明已补 `src/renderer/src/features/chat/readme.md`，约定 ChatPage 只消费 `features/chat/**`，组件库示例必须保持 fixture-only。
- ChatPage 的 browser layout chrome 状态已进入 `hooks/chat/browser/useChatPageChromeState.ts`；browser page stage IPC/view model 已进入 `hooks/chat/browser/useBrowserPageStage.ts`；browser workspace stage/view model 已进入 `hooks/chat/browser/useChatBrowserWorkspaceSurface.ts`；conversation state、scroll key 和 live trace summary 已进入 `hooks/chat/conversation/useChatConversationViewModel.ts`；conversation lazy/landing surface 已进入 `features/chat/surfaces/ChatConversationSurface.tsx`；composer + conversation pane 组合已进入 `features/chat/surfaces/ChatSessionPaneSurface.tsx`；browser stage/header/linked pane/popout 与 ChatWindow overlay 组合已进入 `features/chat/surfaces/ChatBrowserWindowSurface.tsx`；composer draft state / selector view model / submit action 已进入 `hooks/chat/composer/useChatComposerDraftState.ts`、`hooks/chat/composer/useChatComposerOptions.ts` 和 `hooks/chat/composer/useChatComposerSubmission.ts`；queued composer draft 已进入 `hooks/chat/composer/useQueuedComposerDrafts.ts`；composer 麦克风系统设置 action 已进入 `hooks/chat/composer/useChatMicrophoneSettingsAction.ts`；preflight toast 已进入 `hooks/chat/conversation/useChatPreflightNoticeToast.ts`；widget prompt / prompt feature 事件桥接已进入 `hooks/chat/bridges/useWidgetPromptBridge.ts` 和 `hooks/chat/bridges/usePromptFeaturesEnabledBridge.ts`；workbench action draft handoff 与 action run 完成回写已进入 `features/workbench/hooks/useWorkbenchChatActionBridge.ts`；ChatPage composer 控件协议、队列发送、预检发送和 workbench bridge 接线已进入 `features/chat/hooks/useChatPageComposerSurface.ts`；browser linked chat side/popout UI 已进入 `components/chat/browser/panels/BrowserLinkedChatPanels.tsx`。
- Chat runtime 局部说明已补 `src/renderer/src/hooks/chat/runtime/readme.md`，说明 main hooks、`*IpcEffects.ts`、event effects、pure model 和测试锚点边界。
- Chat runtime 已开始按企业级职责拆分：workspace payload hydration / project discovery rescan 在 `runtime/ipc/chatWorkspaceIpcEffects.ts`，workspace payload persistence 在 `runtime/ipc/chatPersistenceIpcEffects.ts`，session delete IPC 在 `runtime/ipc/chatSessionIpcEffects.ts`，stream event reducer bridge 在 `runtime/effects/chatStreamingEventEffects.ts`，stream snapshot 恢复在 `runtime/hooks/useChatStreamSnapshotRecovery.ts`，stream abort IPC 在 `runtime/ipc/chatStreamingIpcEffects.ts`，prompt feature/runtime model 判断在 `runtime/models/chatStreamingEventModel.ts`，pending stream state factory/常量在 `runtime/models/chatStreamingPendingState.ts`，`sendChat` / `provideExecutionInput` / `resolveExecutionConfirmation` 在 `runtime/ipc/chatExecutionIpcEffects.ts`，rewind 文件变更回滚和记忆清理在 `runtime/effects/chatExecutionRewindEffects.ts`。
- Chat runtime 小型测试已补：`src/test/renderer/hooks/chatStreamingEventModel.test.ts` 覆盖 prompt feature、runtime model sync、terminal event 判断；`src/test/renderer/hooks/chatStreamingPendingState.test.ts` 覆盖 pending stream state factory 和 typing buffer 常量。
- MessageBubble 已从胖消息组件拆为角色分发层：assistant/user surface 在 `conversation/bubbles/AssistantMessageBubble.tsx` / `conversation/bubbles/UserMessageBubble.tsx`，assistant segment 分组在 `conversation/bubbles/AssistantMessageSegments.tsx`，assistant footer 在 `conversation/bubbles/AssistantMessageFooter.tsx`，action path/view model 和 open/reveal IPC 接线在 `hooks/chat/messages/useChatMessageActionViewModel.ts`，问答记忆保存/撤销 view model 与 IPC 接线在 `hooks/chat/messages/useChatMessageMemoryActionViewModel.ts`，系统工具安装建议 view model 与 IPC 接线在 `hooks/chat/messages/useSystemToolInstallSuggestionViewModel.ts`，文件变更 preview/open/rollback/restore view model 与 IPC 接线在 `hooks/chat/messages/useMessageFileChangeSummaryViewModel.ts`，markdown/streaming/status marker 在 `conversation/markdown/MessageMarkdownBlocks.tsx`，内容块分发在 `conversation/markdown/MessageContentBlock.tsx`，工具活动折叠与合并工具行在 `conversation/tools/MessageToolActivity.tsx`，系统工具安装建议展示在 render-only 的 `conversation/tools/SystemToolInstallSuggestionCard.tsx`，文件变更摘要展示在 render-only 的 `conversation/files/MessageFileChangeSummary.tsx`，用户附件展示在 `conversation/bubbles/UserAttachmentGallery.tsx`，消息动作在 render-only 的 `conversation/actions/MessageBubbleActions.tsx`，纯派生逻辑在 `conversation/markdown/messageBubbleMarkdownModel.ts`、`conversation/models/messageBubbleRenderModel.ts`、`conversation/models/messageBubbleToolModel.ts`。
- 组件库已新增 `Chat Conversation` section，fixture-only 展示 user / completed assistant / streaming assistant message bubble、runtime notice、side-pane skeleton 和 browser linked chat pane；示例不提供真实 open/reveal 路径、安装动作或 popout window 打开动作。
- RootRuntime 已提供 dev-only no-preload 组件库 browser preview：`http://localhost:<port>/#/component-library` 在普通浏览器中只挂 `AppConfigProvider`、`I18nProvider`、`GlobalMessageProvider` 和组件库页面，不加载 ChatProvider/AppRuntime；`useSystemConfigState` 在无 preload 时使用默认配置并保持本地更新。
- 可用 `bun run component-library:browser` 单独启动组件库浏览器预览；默认打开 `http://127.0.0.1:5201/#/component-library`，不会启动 Electron 主窗口；验证或脚本环境可加 `-- --no-open`。
- `scripts/checkArchitecture.mjs` 已补 renderer 护栏：business 组件禁止直接 preload 和反向依赖上层 surface；active catalog 检查组件文件/domain README/出口/组件库示例；settings 组件保持 render-only；`hooks/settings/**` 不得反向依赖 settings 组件；component-library fixture 禁止直接 `window.api` / `window.open`；component-library no-preload preview 与 system config IPC guard 受检；`styles/`、`utils/`、关键 feature / component / hook 根目录禁止新增扁平内部文件；`components/chat/**` 禁止直接 preload；ChatPage 禁止直接导入 `components/chat/**` 和 browser/window/conversation 低层 surface；ChatInput / MessageBubbleActions / SystemToolInstallSuggestionCard / MessageFileChangeSummary 禁止直接 preload；chat runtime README 必须存在，workspace IPC / persistence IPC / session delete IPC / snapshot / event bridge / execution IPC / stream abort / rewind effect 不回流主流程 hook；`--ui-*` 和 `--workbench-*` token 作用域受检。
- 前端里程碑验证已跑通：`bun run check` 通过，包含 architecture、migrations、node/web typecheck 和全量 `bun test`（532 tests）。
- 前端生产构建验证已跑通：`bun run build` 通过，包含 main、preload 和 renderer 三段 electron-vite production build。
- 前端 dev 启动冒烟已跑通：`bun run dev` 完成 architecture guard、main/preload dev build、renderer dev server 启动，并进入 Electron `app ready`；本次进程在冒烟窗口期后主动停止。
- 组件库 no-preload browser preview 修复后已重新跑通 `bun run build`，确认正式 Electron 打包链路未受影响。
- 组件库 browser preview 已用 Puppeteer fallback 做过无 preload UI 冒烟：单组件文档、左侧目录、Examples demo card、Props/API、导入方式均可见，组件切换正常，console errors/warnings 均为空；`src/renderer/index.html` 已补空 data favicon，避免普通浏览器默认 `/favicon.ico` 404 噪音，并已重新跑通 `bun run build`。
- 重写文档总索引：`docs/readme.md`。
- 更新硬规则：`docs/rules.md`、`docs/service-rules.md`、`docs/renderer-rules.md`、`docs/engineering.md`。
- 更新主路径地图：`docs/architecture-map.md`。
- 升级 `scripts/checkArchitecture.mjs`：
  - 分层导入边界。
  - IPC handler 边界。
  - Service `registerHandlers()` 禁止规则。
  - renderer style 检查。
  - docs 链接和模块索引检查。
- 清理测试文件：
  - 测试文件数从约 `133` 降到 `113`。
  - 测试代码量降到约 `18847` 行。
  - 删除了一批低价值、碎片化的 workbench renderer 小测试。
- 写入测试新增规则：
  - 测试新增采用风险驱动。
  - 不再默认每次改动都新增测试文件。
  - 优先扩展相邻已有测试。
- 后端线程第一刀已完成：
  - `SystemIpcAdapter` 承接 system IPC 注册、`Result.wrap` 和窗口 session 解析。
  - `SystemService.registerHandlers()` 已退场，`SystemService` 不再直接依赖 Electron IPC。
  - `checkArchitecture` 已移除 `SystemService` 的 IPC 历史例外。
- 后端线程第二刀已推进：
  - `BrowserTools.ts` 已拆出 `collections/browser/BrowserToolContext.ts`。
  - `BrowserTools.ts` 已拆出 `BrowserTargetToolHelper.ts` 和 `BrowserRecipeToolHelper.ts`。
  - recipe 工具定义已迁到 `collections/browser/BrowserRecipeTools.ts`，`browserTools` 出口和工具名保持不变。
- 后端线程第三刀已推进：
  - session 工具定义已迁到 `collections/browser/BrowserSessionTools.ts`。
  - artifact / file / snapshot 工具定义已迁到 `collections/browser/BrowserArtifactTools.ts`。
  - interaction / navigation / viewport 工具定义已迁到 `collections/browser/BrowserInteractionTools.ts`。
  - `BrowserTools.ts` 继续作为 browser 工具出口，工具名、顺序和外部合同保持不变。
- 后端线程第四刀已推进：
  - page state / inspect / screenshot / query / diagnostics 工具定义已迁到 `collections/browser/BrowserInspectionTools.ts`。
  - page storage / evaluate 工具定义已迁到 `collections/browser/BrowserPageDataTools.ts`。
  - table / list / paginate extraction 工具定义已迁到 `collections/browser/BrowserExtractionTools.ts`。
  - `BrowserTools.ts` 已瘦到只保留 37 行出口映射。
- 后端线程第五刀已推进：
  - `SystemDomainService.ts` 已拆出 `SystemProjectAnalyzer.ts`，承接 project discovery、recent/active project、project context、process/project association。
  - `SystemDomainService.ts` 已拆出 `SystemDevEnvironmentAnalyzer.ts`，承接 recent logs、dev environment summary、runtime diagnosis。
  - `SystemDomainService.ts` 继续保留原 public 方法名并委托给协作者，外部合同保持不变。
- 后端线程第六刀已推进：
  - `SystemDomainService.ts` 已拆出 `SystemEnvironmentAnalyzer.ts`，承接 shell environment refresh、tool prompt hints、tool install suggestion/install、environment inspection。
  - `SystemDomainService.ts` 已拆出 `SystemGlobalSearchAnalyzer.ts`，承接 global search root resolution 和 search store 调用。
  - `SystemDomainService.ts` 当前约 310 行，基本只保留 system domain façade 和少量直接 store 委托。
- 后端线程第七刀已推进：
  - `SystemDomainService.ts` 已拆出 `SystemDesktopOperator.ts`，承接 default editors、open path、reveal path、open application。
  - `SystemDomainService.ts` 已拆出 `SystemRuntimeResourceFacade.ts`，承接 run command、processes、ports、metrics、command runs、background tasks。
  - `SystemDomainService.ts` 已拆出 `SystemWorkspaceSessionFacade.ts`，承接 overview、development workspace root、workspace root CRUD、session delete。
- 后端线程第八刀已推进：
  - `AgentTurnHelper.ts` 已拆出 `AgentConnectionRetryHelper.ts`，承接 connection retry、error fingerprint、transient error 判断和 retry delay。
  - `AgentTurnHelper.ts` 已拆出 `AgentStreamDiagnosticHelper.ts`；后续又将 diagnostics 记录、raw chunk reasoning/visible text 提取和类型拆到相邻 helper。
  - `AgentTurnHelper.ts` 从约 1399 行降到 527 行，保留原 public 方法和既有测试探针代理，外部 agent runtime 行为保持不变。
- 后端线程第九刀已推进：
  - `AgentTurnHelper.ts` 已拆出 `AgentQueryTurnHelper.ts`，承接 query turn 的 `generateText` 调用、query tool call 执行和 query tool result 写回。
  - `AgentTurnHelper.ts` 已拆出 `AgentTurnHistoryHelper.ts`，承接 assistant/model history 组装、tool result history 写回和 assistant raw content 映射。
  - `AgentTurnHelper.ts` 当前降到约 340 行，继续作为对外 façade；`executeQueryTurn()`、`appendToolResultsToHistory()` 和测试探针代理保持兼容。
- 后端线程第十刀已推进：
  - `AgentTurnHelper.ts` 已拆出 `AgentStreamTurnHelper.ts`，承接 stream turn 的 `streamText` 调用、connection retry、turn state 和 assistant raw/history 收尾。
  - `AgentStreamTurnHelper.ts` 已拆出 `AgentStreamConsumerHelper.ts`，承接 fullStream chunk 消费、text/reasoning/raw/tool-call 事件分发、tool enqueue 和非可显示响应 fallback。
  - `AgentTurnHelper.ts` 当前降到约 109 行，只保留 agent turn façade、对外方法和既有测试探针代理。
- 后端线程第十一刀已推进：
  - `BrowserRecipeTools.ts` 已拆出 `BrowserRecipeRunHelper.ts`，承接 recipe run orchestration、before/after snapshot、run record 和 run artifact 写入。
  - `BrowserRecipeRunHelper.ts` 已拆出 `BrowserRecipeStepRunner.ts`，承接 target action 执行、retry、not_found/stopOnMiss 处理和 step result 组装。
  - `BrowserRecipeToolHelper.ts` 已拆出 `BrowserRecipePlanHelper.ts`，承接 recipe execution plan、missing inputs、preview step result 构建。
  - `BrowserRecipeTools.ts` 已拆出 `BrowserRecipeArtifactHelper.ts`，承接 generate/read/rerun 入口操作。
  - `BrowserRecipeTools.ts` 当前约 215 行，只保留 recipe 工具 schema、权限、可用性和入口委托；工具名和外部合同保持不变。
- 后端线程第十二刀已推进：
  - `WorkbenchService.ts` 已拆出 `WorkbenchPathResolver.ts`，承接 project root 解析、工程内路径校验、entry name 校验和 project-relative path 转换。
  - `WorkbenchService.ts` 已拆出 `WorkbenchDirectoryListingService.ts`，承接 list directory、Git ignored 查询、目录 limit 和 directory entry 排序。
  - `WorkbenchService.ts` 已拆出 `WorkbenchFileOperationService.ts`，承接 read/save/create/rename/move/delete、文本读写上限和乐观冲突检测。
  - `WorkbenchService.ts` 已拆出 `WorkbenchCommandService.ts`，承接 bounded command 运行、输出截断、超时和进程终止。
  - `WorkbenchService.ts` 已拆出 `WorkbenchTerminalService.ts`，承接 terminal session 生命周期、stdin 写入和 stop 处理。
  - `WorkbenchService.ts` 已拆出 `WorkbenchDirectoryEntryHelper.ts`，承接 directory entry 映射和可见性过滤规则。
  - `WorkbenchService.ts` 已拆出 `WorkbenchSearchIndexService.ts`，承接 workbench search/index 遍历、限额、文本识别和排序。
  - `WorkbenchService.ts` 已拆出 `WorkbenchTextFileHelper.ts`，承接工作台文本文件启发式判断，避免 file operation 和 search/index 各自分叉。
  - `WorkbenchService.ts` 当前约 125 行，只保留原 public 方法作为 façade；workbench IPC/shared/preload 合同保持不变。
- 后端线程第十三刀已推进：
  - `BrowserRecipeToolHelper.ts` 已瘦到约 20 行，只保留 recipe run artifact 命名和错误消息小工具。
  - `BrowserRecipeArtifactPathHelper.ts` 承接 recipe/page/run artifact 路径约束和 same-origin 校验。
  - `BrowserRecipeParser.ts` 承接 recipe skeleton、page snapshot、recipe run record 的 JSON 解析和结构校验。
  - `BrowserRecipeArtifactReader.ts` 承接“读取当前网站 artifact -> parse -> same-origin 校验”的重复流程。
  - `BrowserRecipeRunSnapshotHelper.ts` 承接 run before/after snapshot 捕获与保存。
  - `BrowserRecipeRunRecordHelper.ts` 承接 run record 汇总和 run artifact 写入。
  - recipe 工具名、schema、权限、可用性和外部 artifact 语义保持不变。
- 后端线程第十四刀已推进：
  - `AgentHistoryHelper.ts` 已拆成约 353 行 façade，继续保留 context usage、history sanitize、compaction 和 fallback history 的 public API。
  - `AgentHistoryMessageHelper.ts` 承接 text preview、tool call id / tool result id 提取和 message part 判别。
  - `AgentHistorySummaryHelper.ts` 承接 compaction summary section 解析、合并和渲染。
  - `AgentHistorySummaryHighlightHelper.ts` 承接决策、文件/模块、未决问题和验证状态的摘要高亮提取。
  - compaction 行为和外部 agent history 合同保持不变。
- 后端线程第四十七刀已推进：
  - `AgentHistorySummaryHelper.ts` 已从约 608 行降到约 227 行，继续作为 compaction summary turn extraction façade。
  - `AgentHistorySummarySections.ts` 承接 summary section 创建、合并、去重、渲染、长度预算和当前结构化摘要解析。
  - `AgentHistorySummaryHighlightHelper.ts` 继续承接决策、文件/模块、未决问题和验证状态高亮提取。
  - history compaction public API、当前 summary 格式和 shared/preload/IPC 合同保持不变。
- 后端线程第四十八刀已推进：
  - `ExecutionRoutingCoordinator.ts` 已从约 510 行降到约 141 行，继续作为 execution routing façade。
  - `ExecutionWorkflowRouteHelper.ts` 承接 role/workflow 默认路线、expected output、suggested next roles 和内置 execution plan 模板。
  - `ExecutionPlanStateHelper.ts` 承接 plan actionable 刷新、self/delegated 推荐动作、execution advice 和 preferred delegated step 选择。
  - `ExecutionRoutingTypes.ts` 承接 routing 内部共享类型。
  - execution workflow/plan 推荐语义、delegation 校验、shared/preload/IPC 合同保持不变。
- 后端线程第四十九刀已推进：
  - `BrowserWorkspaceArtifactManager.ts` 已从约 590 行降到约 327 行，继续负责 browser workspace manifest、artifact list/write、page snapshot 和 recipe skeleton artifact 保存。
  - `BrowserRecipeSkeletonBuilder.ts` 承接 recipe skeleton 推导、模板步骤合并、页面 summary、primary links、suggested steps 和输入字段命名。
  - browser artifact path/name、recipe skeleton 内容语义、BrowserTools 调用面、shared/preload/IPC 合同保持不变。
- 后端线程第五十刀已推进：
  - `SystemIpcAdapter.ts` 已从约 648 行降到约 492 行，继续负责 system IPC handler 注册和 `Result.wrap` 包装。
  - `SystemIpcRequestNormalizer.ts` 承接窗口 session 解析、browser screenshot/workspace root/path/file change/Git request normalization。
  - System IPC channel、preload API、shared DTO、handler 返回语义和 `Result.wrap` 外部合同保持不变。
- 后端线程第五十一刀已推进：
  - `SystemProjectAnalyzer.ts` 已从约 739 行降到约 547 行，继续作为 project discovery/context/process association façade。
  - `SystemProjectScoringHelper.ts` 承接 recent project scoring、active project confidence、process/project association scoring、path-in-project 判断和 next-step suggestion。
  - system project discovery/context/process association 语义、shared/preload/IPC 合同保持不变。
- 后端线程第五十二刀已推进：
  - `WorkspaceDomainService.ts` 已从约 609 行降到约 288 行，继续作为 workspace domain façade。
  - `WorkspaceFileMutationService.ts` 承接 write/patch/replace/apply edits 的 change descriptor、preview、rollback 和 restore 语义。
  - workspace domain public API、change snapshot/preview、rollback/restore 语义、shared/preload/IPC 合同保持不变。
- 后端线程第五十三刀已推进：
  - `CodingInspectTools.ts` 已从约 640 行降到约 21 行，继续作为 workspace inspect 工具 key 聚合 façade，并保持原工具 key 顺序。
  - `CodingFileInspectTools.ts` 承接 list/find/read/read multiple/search in files。
  - `CodingCodeGraphTools.ts` 承接 find symbols/list exports/find imports/find references/find importers。
  - `CodingProjectInspectTools.ts` 承接 project info、change impact analysis 和 suggest verification。
  - workspace inspect 工具名、schema、权限、可用性、输出裁剪语义和 shared/preload/IPC 合同保持不变。
- 后端线程第五十四刀已推进：
  - `WebSearchTools.ts` 已从约 505 行降到约 316 行，继续作为 `web_search` / `web_read` 工具入口。
  - `WebSourceCache.ts` 承接 source_id cache、URL normalization、TTL 和容量裁剪。
  - `WebReadContentHelper.ts` 承接网页读取、HTML 清洗、fetch timeout 和 chunk 分页。
  - rich output 工具名、schema、source_id/web_read 语义、输出结构和 shared/preload/IPC 合同保持不变。
- 后端线程第五十五刀已推进：
  - `BuiltinTools.ts` 已从约 510 行降到约 15 行，继续作为 builtin 工具 key 聚合 façade。
  - `BuiltinToolCategoryTools.ts` 承接 `list_tools` 和 `enable_tool_categories`。
  - `BuiltinPlanTools.ts` 承接 `update_plan` 和 `get_plan`。
  - `BuiltinSystemUtilityTools.ts` 承接 `suggest_system_tool_install` 和 `open_url`。
  - builtin 工具名、schema、权限、prompt feature/category 语义、ToolCollections 注册和 shared/preload/IPC 合同保持不变。
- 后端线程第五十六刀已推进：
  - `SystemProjectTools.ts` 已从约 459 行降到约 16 行，继续作为 system project 工具 key 聚合 façade，并保持原工具 key 顺序。
  - `SystemProjectDiscoveryTools.ts` 承接 project discovery、rescan、recent projects、active project inference 和 project context。
  - `SystemProjectRuntimeTools.ts` 承接 recent logs、process/project association、dev environment summary 和 runtime diagnosis。
  - system project 工具名、schema、权限、输出过滤语义和 shared/preload/IPC 合同保持不变。
- 后端线程第五十七刀已推进：
  - `ConfigStore.ts` 已从约 540 行降到约 66 行，继续作为 electron-store 持久化 façade。
  - `ConfigStoreNormalizer.ts` 承接默认 chat/system config、provider runtime configs、team model matrix、skills、prompt/openRouter/memory embedding 和 persisted schema 归一化。
  - config schema、shared config 类型、ConfigService 外部调用面和 shared/preload/IPC 合同保持不变。
- 后端线程第五十八刀已推进：
  - `BrowserSessionManager.ts` 已从约 570 行降到约 492 行，继续负责 browser session lifecycle、attach waiter、导航失败处理和 diagnostics 事件绑定。
  - `BrowserSameViewNavigationBridge.ts` 承接同视图导航桥脚本模板。
  - browser session 事件语义、页面 ready/site sync、diagnostics、shared/preload/IPC 合同保持不变。
- 后端线程第五十九刀已推进：
  - `ToolTypes.ts` 已从约 672 行降到约 37 行，继续保留 `VelaTool`、turn state 和兼容导出。
  - `ToolContextTypes.ts` 承接 tool runtime context/API、workspace/system/self-iteration/governance 等类型。
  - `ToolBrowserTypes.ts` 承接 browser tool/runtime API 和 page state 类型。
  - 工具类型导出路径、工具 schema/权限/注册语义和 shared/preload/IPC 合同保持不变。
- 后端线程第六十刀已推进：
  - `AirJellyGatewayClient.ts` 已从约 610 行降到约 413 行，继续负责 gateway fetch、登录/refresh、agent model config 和 embedding info 编排。
  - `AirJellyGatewaySigner.ts` 承接 request signing、header 清洗/重建、gateway secret 还原和 request URL 解析。
  - `AirJellyGatewaySessionStore.ts` 承接 session cache 读取、AirJelly auth storage 兼容、session 归一化和 cache 写回。
  - AirJelly adapter 调用面、gateway URL、auth/session 语义、shared/preload/IPC 合同保持不变。
- 后端线程第六十一刀已推进：
  - `ChatService`、`ConfigService`、`ToolService`、`ModelService`、`KnowledgeService`、`MemoryService`、`SelfIterationService` 中不再保留 no-op `registerHandlers()`。
  - `scripts/checkArchitecture.mjs` 已删除 Service `registerHandlers()` 白名单，后续任何 Service 重新引入该入口都会失败。
  - 旧 `OfficeTools.ts` barrel 已删除，`ToolHelper` 和测试改为直接引用 `collections/office`。
  - `AgentHistorySummarySections.ts` 已移除旧英文 compaction summary 解析路径，仅保留当前结构化摘要格式。
  - IPC adapter 注册面、Office 工具对象、history compaction 当前格式、shared/preload/IPC 合同保持不变。
- 后端线程第六十二刀已推进：
  - `Migration005DropLegacyMemoryChunkFts.ts` 已删除，storage migration 列表不再保留旧 memory chunk FTS 清理项。
  - `MemoryVectorStore` 已移除旧 LanceDB `archived` 字段 schema 归一化路径，`MemoryVectorSchemaHelper` 只保留当前 scalar index 判断工具。
  - `pdfTools.ts` 不再导入 `pdfjs-dist/legacy`，改用 `pdfjs-dist/build/pdf.mjs`，并在 Node/Electron 主进程中按需注入 `@napi-rs/canvas` 的 DOMMatrix/ImageData/Path2D。
  - `MemoryVectorSchemaHelper.test.ts` 不再模拟旧 archived 数据，改为覆盖当前 bool filter 和 scalar index descriptor。
  - shared/preload/IPC channel 保持不变；`SystemIpcRequestNormalizer` 旧 string request fallback 已在合并收尾合同层退场，System IPC handler 只接受结构化 request object。
- 后端线程第十五刀已推进：
  - `AgentContextHelper.ts` 已从约 837 行降到约 346 行，继续作为 `ToolContext` 构建 façade。
  - `AgentWorkspaceToolContextHelper.ts` 承接 workspace tool context、workspace switch/mutation 授权、确认消息和 workspace domain 代理。
  - `AgentBrowserToolContextHelper.ts` 承接 browser tool context、browser runtime 激活校验、browser workspace 代理和页面操作转发。
  - `ToolContext` 外部形状、工具可见性、workspace/browser 合同保持不变。
- 后端线程第十六刀已推进：
  - `SystemTools.ts` 已从约 1252 行降到约 21 行，只保留 `systemTools` 出口映射和原工具 key 顺序。
  - `collections/system/SystemOverviewTools.ts` 承接 overview、environment inspection、metrics。
  - `collections/system/SystemProjectTools.ts` 继续作为 project 工具 key 聚合 façade；`SystemProjectDiscoveryTools.ts` 承接 project discovery/context，`SystemProjectRuntimeTools.ts` 承接 logs/process/dev runtime 诊断。
  - `collections/system/SystemRuntimeTools.ts` 承接 process/port/global search、shell refresh、background tasks 和 system command。
  - `collections/system/SystemWorkspaceTools.ts` 承接 workspace roots、open/reveal path 和 open application。
  - `collections/system/SystemSelfIterationTools.ts` 承接 self-iteration target 工具。
  - `collections/system/SystemToolHelpers.ts` 承接 system 工具共享 schema、overview/summary filter helper。
  - system 工具名、schema、权限、category override、后台命令确认语义和 self-iteration 合同保持不变。
- 后端线程第十七刀已推进：
  - `CodingTools.ts` 已从约 1180 行降到约 37 行，只保留 `workspaceInspectTools`、`workspaceEditTools`、`workspaceExecuteTools` 出口映射和原工具 key 顺序。
  - `collections/coding/CodingInspectTools.ts` 承接 list/find/read/search/symbol/import/project/impact/suggest verification 等只读工作区工具。
  - 后续 `CodingInspectTools.ts` 已从约 640 行降到约 21 行，继续作为 inspect 工具 key 聚合 façade。
  - `CodingFileInspectTools.ts` 承接 list/find/read/read multiple/search in files。
  - `CodingCodeGraphTools.ts` 承接 find symbols/list exports/find imports/find references/find importers。
  - `CodingProjectInspectTools.ts` 承接 project info、change impact analysis 和 suggest verification。
  - `collections/coding/CodingGitTools.ts` 承接 read changed files、git status、changed files、git diff。
  - `collections/coding/CodingEditTools.ts` 承接 write/edit/delete/move/apply patch 和 workspace mutation 授权结果处理。
  - `collections/coding/CodingExecuteTools.ts` 承接 run command 和 run verification plan。
  - `collections/coding/CodingToolHelpers.ts` 承接 cwd override、Git 可用性、workspace mutation 授权小工具。
  - coding 工具名、schema、权限、可用性、后台命令确认语义和 workspace 授权语义保持不变。
- 后端线程第十八刀已推进：
  - `RichOutputTools.ts` 已从约 909 行降到约 13 行，只保留 `richOutputTools` 和 `memoryRecallTools` 出口。
  - `collections/rich-output/WebSearchTools.ts` 承接 `web_search` / `web_read` 和 DuckDuckGo 结果清洗。
  - `WebSourceCache.ts` 承接 source_id cache、URL normalization、TTL 和容量裁剪。
  - `WebReadContentHelper.ts` 承接网页读取、HTML 清洗和 chunk 分页。
  - `collections/rich-output/ArtifactTools.ts` 承接 `produce_artifact`、artifact type 推断、文件名清洗和 artifact 路径解析。
  - `collections/rich-output/MemoryRecallTools.ts` 承接 `recall_memory`、`browse_memory`、`lookup_entity`、`get_user_profile`。
  - `collections/rich-output/GitHistoryTools.ts` 承接 `get_git_commits`。
  - `collections/rich-output/RichOutputToolHelpers.ts` 承接 workspace 可用性、文本截断和 snippet 归一化小工具。
  - rich output 工具名、schema、权限、可用性、source_id/web_read 语义、artifact 路径规则和 memory recall 合同保持不变。
- 后端线程第十九刀已推进：
  - `CodeEditTools.ts` 已从约 659 行降到约 17 行，只保留 `codeEditTools` 出口映射和原工具 key 顺序。
  - `collections/code-edit/CodeSymbolTools.ts` 承接 `read_symbol` 和 `edit_symbol` 工具入口。
  - `collections/code-edit/SymbolRangeHelper.ts` 承接符号定位与代码块结束行解析。
  - `collections/code-edit/FuzzyPatchTools.ts` 承接 `fuzzy_patch` 工具入口。
  - `collections/code-edit/FuzzyPatchHelper.ts` 承接 Levenshtein 相似度和模糊块匹配。
  - `collections/code-edit/CodeEditToolHelpers.ts` 承接 workspace mutation 拒绝结果包装。
  - code edit 工具名、schema、权限、可用性、workspace 授权语义和 fuzzy/symbol 语义保持不变。
- 后端线程第二十刀已推进：
  - `AgentMemoryHelper.ts` 已从约 1063 行降到约 120 行，继续作为 coding memory façade。
  - `AgentCodingMemoryPersistenceHelper.ts` 承接已验证 coding session 的 session/project/task memory upsert 输入构建。
  - `AgentCodingMemoryContextHelper.ts` 承接 coding recall context、初始策略、执行护栏、停滞恢复和验证失败恢复提示。
  - `AgentCodingMemoryToolFlowHelper.ts` 承接建议工具流和具体起手动作生成。
  - `AgentMemoryTextHelper.ts` 承接用户/助手文本提取、任务 key、路径/符号提示和 recall query。
  - `AgentMemoryMetadataHelper.ts` 承接 metadata 合并、session 排序、recall profile 和 profile lines。
  - `AgentMemoryTypes.ts` 承接 coding memory 内部选项与快照类型。
  - coding memory 的 public API、session/project/task memory metadata、recall query、task hints 和策略提示语义保持不变。
- 后端线程第二十一刀已推进：
  - `AgentStreamDiagnosticHelper.ts` 已从约 575 行降到约 45 行，继续作为 stream diagnostics façade。
  - `AgentStreamDiagnosticRecorder.ts` 承接 stream part diagnostics、finish/usage/raw sample 记录、摘要和非可显示响应 fallback 文案。
  - `AgentRawStreamTextExtractor.ts` 承接 OpenAI/Anthropic/DeepSeek raw chunk 的 reasoning 与 visible text 提取。
  - `AgentStreamDiagnosticTypes.ts` 承接 stream diagnostics 与 raw sample 类型。
  - stream diagnostics public API、raw reasoning/text fallback、非可显示响应文案和 diagnostics 摘要语义保持不变。
- 后端线程第二十二刀已推进：
  - `WorkspaceFileStore.ts` 已从约 1198 行降到约 362 行，继续作为 workspace 文件 storage façade。
  - `WorkspaceFileSearchService.ts` 承接 `findFiles` / `searchInFiles` 的遍历、glob、路径打分、内容匹配和 excerpt 构建。
  - `WorkspaceFileEditService.ts` 承接 `applyPatch`、`replaceText`、`replaceLines`、`applyEdits`、dry-run、批量编辑校验和 BOM/行尾恢复。
  - workspace 文件 storage 的 public API、路径可见性、patch/dry-run/batch edit/search 行为保持不变。
- 后端线程第二十三刀已推进：
  - `ExecutionRecordManager.ts` 已从约 955 行降到约 708 行，继续作为 execution record 生命周期 façade。
  - `ExecutionPlanLedgerHelper.ts` 承接 execution plan 合并、manual plan 构建、plan change payload 和 manual step kind/id 解析。
  - `ExecutionRecordSummaryHelper.ts` 承接根任务摘要提取。
  - `ExecutionRecordSeverityHelper.ts` 承接 execution/task/plan step 事件 severity 映射。
  - execution record、plan event payload、task 状态和 shared/preload/IPC 合同保持不变。
- 后端线程第四十四刀已推进：
  - `ExecutionRecordManager.ts` 已从约 708 行降到约 512 行，继续作为 execution record 生命周期 façade。
  - `ExecutionTaskLedgerHelper.ts` 承接 task status 事件、plan step 状态联动、self-step 推进、parent task focus 恢复和 task workflow hydration。
  - execution lifecycle、plan event payload、task 状态、shared/preload/IPC 合同保持不变。
- 后端线程第四十五刀已推进：
  - `WorkspaceGitStore.ts` 已从约 508 行降到约 463 行，继续作为 workspace Git storage façade。
  - `WorkspaceGitCommandRunner.ts` 承接 git CLI 执行、shell env 获取、stderr debug 和 git 错误包装。
  - workspace Git public API、Git 参数、错误语义、shared/preload/IPC 合同保持不变。
- 后端线程第四十六刀已推进：
  - `WorkspaceGitStore.ts` 已从约 463 行降到约 325 行，继续作为 workspace Git storage façade。
  - `WorkspaceGitLineStatsService.ts` 承接 tracked/untracked/staged line stats、二进制/大文件判断和文本行数统计。
  - `WorkspaceGitFileActionService.ts` 承接 stage/unstage/discard、untracked clean、worktree restore 和 status entry 查找。
  - workspace Git public API、Git 参数、错误语义、shared/preload/IPC 合同保持不变。
- 后端线程第二十四刀已推进：
  - `TeamModelRouter.ts` 已从约 735 行降到约 437 行，继续负责 worker provider 候选、健康冷却、最终 route trace 和 relaxed OpenRouter route。
  - `TeamModelSelectionHelper.ts` 承接模型选择、supported models 构建、模型打分、OpenRouter allowed model pattern 展开和 provider preference 选择。
  - team-agent worker routing 的 public API、OpenRouter auto/free route 语义和 shared/preload/IPC 合同保持不变。
- 后端线程第二十五刀已推进：
  - `TeamPlanBuilder.ts` 已从约 645 行降到约 491 行，继续负责按 workflow 组装 chat/architecture/coding/system plan。
  - `TeamPlanNodeFactory.ts` 承接 plan node 默认字段、project target、browser discover/verify 节点构建。
  - `TeamPlanRepairHelper.ts` 承接 verification failure 后的 repair/reverify patch。
  - team-agent plan graph、browser workspace 隔离、repair route、shared/preload/IPC 合同保持不变。
- 后端线程第二十六刀已推进：
  - `TeamExecutionService.ts` 已从约 722 行降到约 536 行，继续负责 team execution 编排、ready node 调度、retry、write lease、repair merge 和 execution plan 同步。
  - `TeamNodeInstructionBuilder.ts` 承接 worker instruction、approval message、隔离提示、strategy/focus 文案和 fallback response。
  - team-agent approval、worker isolation prompt、browser artifact blackboard、repair route、shared/preload/IPC 合同保持不变。
- 后端线程第二十七刀已推进：
  - `TeamExecutionService.ts` 已从约 536 行降到约 449 行，继续负责 team execution 编排、ready node 调度、retry、write lease 和 worker 调用。
  - `TeamExecutionPlanSyncHelper.ts` 承接 execution plan 同步、plan node kind/status 映射和 verification failure 后的 repair plan 合并。
  - team-agent execution plan 视图、repair/reverify 依赖改写、shared/preload/IPC 合同保持不变。
- 后端线程第二十八刀已推进：
  - `TeamExecutionService.ts` 已从约 449 行降到约 364 行，继续负责 team execution 编排、approval、retry、write lease 调用和 worker 调用。
  - `TeamExecutionSchedulingHelper.ts` 承接 ready node 选择、并行/串行判定、phase 映射、blocked plan error 和 lease root 解析。
  - team-agent 并行 discover/prepare、跨 workspace mutate 并行、write lease root、shared/preload/IPC 合同保持不变。
- 后端线程第二十九刀已推进：
  - `TeamExecutionService.ts` 已从约 364 行降到约 303 行，继续负责 team execution 编排、retry、write lease 调用和 worker 调用。
  - `TeamPlanApprovalHelper.ts` 承接 approval point 单节点/批量确认、等待确认状态和拒绝处理。
  - team-agent approval point、批量 mutate approval、拒绝语义、shared/preload/IPC 合同保持不变。
- 后端线程第三十刀已推进：
  - `TeamExecutionService.ts` 已从约 303 行降到约 212 行，继续负责 team execution 高层编排、plan lifecycle、ready node dispatch 和 final response。
  - `TeamWorkerNodeRunner.ts` 承接 worker task lifecycle、broker 调用、retry、coding snapshot merge 和 write lease 包装。
  - team-agent worker execution、task complete/fail、retry、write lease、shared/preload/IPC 合同保持不变。
- 后端线程第三十一刀已推进：
  - `TeamToolBroker.ts` 已从约 442 行降到约 347 行，继续负责 worker context、verification gate、structured result 和 isolation summary。
  - `TeamWorkerQueryRunner.ts` 承接 worker 模型 query、relaxed OpenRouter route 和失败后的 route retry。
  - team-agent worker routing、OpenRouter fallback、provider retry、shared/preload/IPC 合同保持不变。
- 后端线程第三十二刀已推进：
  - `TeamIntentClassifier.ts` 已从约 337 行降到约 146 行，继续负责 workflow 决策、expected artifact、risk/confidence 和 intent envelope。
  - `TeamIntentEvidenceBuilder.ts` 承接 intent pattern、scoring、browser/office/system/coding/architecture evidence 和 approval/high-risk 判断。
  - `TeamIntentMessageTextExtractor.ts` 承接 `ModelMessage` 中最后一条 user text 提取。
  - team-agent intent 分类结果、workflow routing、shared/preload/IPC 合同保持不变。
- 后端线程第三十三刀已推进：
  - `AgentRunContextHelper.ts` 已从约 795 行降到约 295 行，继续负责 system prompt、turn context 和 coding reminder façade。
  - `AgentRuntimePromptStateBuilder.ts` 承接 runtime prompt snapshot、runtime facts、browser/plan/widget hints、recent tool failure 摘要和 step budget。
  - `AgentTurnContextPayloadBuilder.ts` 承接 turn-context debug payload、可见工具/分类过滤和 message content 调试序列化。
  - `AgentDevEnvironmentPromptHelper.ts` 承接开发环境 prompt context、system tool hints、缓存和摘要格式化。
  - `ExecutionService.test.ts` 补上 `shared/extensions` import，使 direct-run 测试锚点可独立运行；产品行为、shared/preload/IPC 合同保持不变。
- 后端线程第三十四刀已推进：
  - `ExecutionService.ts` 已从约 573 行降到约 444 行，继续负责 execution lifecycle、source session guard、ToolExecutionApi 和状态流转。
  - `ExecutionAgentEventLedger.ts` 承接 agent event 到 execution ledger/debug event 的展示映射、payload 压缩和 runtime event severity。
  - execution lifecycle、agent event tap、debug event 形状、shared/preload/IPC 合同保持不变。
- 后端线程第三十五刀已推进：
  - `CodingSessionTracker.ts` 已从约 757 行降到约 583 行，继续负责 coding session edit/inspection/verification/prompt feature 状态。
  - `CodingToolCallDeduper.ts` 承接重复能力加载、重复计划更新和重复验证工具调用拦截。
  - `CodingSessionEditResultHelper.ts` 承接编辑工具结果判定、非代码 artifact 过滤和 modified path 提取。
  - post-edit reminder、verification reminder、worker snapshot merge、重复验证拦截和 shared/preload/IPC 合同保持不变。
- 后端线程第三十六刀已推进：
  - `CodingSessionTracker.ts` 已从约 583 行降到约 428 行，继续负责 coding session 状态协调和 reminder/snapshot façade。
  - `CodingSessionVerificationHelper.ts` 承接 verification 结果解析、active failure 提取、重复验证 fingerprint 归一化和 passed verification 判断。
  - post-edit reminder、verification reminder、worker snapshot merge、重复验证拦截和 shared/preload/IPC 合同保持不变。
- 后端线程第三十七刀已推进：
  - `SystemService.ts` 已从约 902 行降到约 376 行，继续作为 system 应用 façade。
  - `SystemWorkspaceGitService.ts` 承接 workspace Git summary/diff/log/commit/branch/remote action 和提交信息生成编排。
  - system IPC adapter、shared/preload/IPC 合同、workspace domain Git 行为保持不变。
- 后端线程第三十八刀已推进：
  - `SystemService.ts` 已从约 376 行降到约 258 行，继续作为 system 应用 façade。
  - `SystemBrowserService.ts` 承接 browser page/session、browser workspace artifact 和 recipe preview 编排。
  - system IPC adapter、shared/preload/IPC 合同、browser runtime/artifact 行为保持不变。
- 后端线程第三十九刀已推进：
  - `SystemWorkspaceGitService.ts` 已从约 603 行降到约 390 行，继续负责 workspace Git 操作编排。
  - `SystemGitCommitMessageGenerator.ts` 承接 AI 提交信息生成、diff 裁剪、scoped status 和提交信息 normalization。
  - system IPC adapter、shared/preload/IPC 合同、workspace domain Git 行为保持不变。
- 后端线程第四十刀已推进：
  - `SystemWorkspaceGitService.ts` 已从约 390 行降到约 268 行，继续负责 workspace Git summary/diff/log/commit/file/remote action façade。
  - `SystemGitBranchService.ts` 承接 branch switch/create、切换前自动保存和自动恢复快照。
  - system IPC adapter、shared/preload/IPC 合同、workspace domain Git 行为保持不变。
- 后端线程第四十一刀已推进：
  - `BrowserPageScriptBuilder.ts` 已从约 969 行降到约 781 行，继续作为 browser 页面脚本稳定出口。
  - `BrowserEvaluateScriptBuilder.ts` 承接 browser evaluate 脚本、结果序列化、DOM/Element 简化和 timeout 包装。
  - `BrowserPageStorageScriptBuilder.ts` 承接 local/session storage 与 cookie 快照脚本。
  - BrowserTools、ElectronBrowserRuntime、shared/preload/IPC 合同保持不变。
- 后端线程第四十二刀已推进：
  - `BrowserPageScriptBuilder.ts` 已从约 781 行降到约 614 行，继续作为 browser 页面脚本稳定出口。
  - `BrowserWaitForSelectorScriptBuilder.ts` 承接 wait-for-selector 脚本、selector polling、visible 判断和 target 摘要。
  - `BrowserExtractionScriptBuilder.ts` 承接 table/list extraction 脚本模板。
  - BrowserTools、ElectronBrowserRuntime、shared/preload/IPC 合同保持不变。
- 后端线程第四十三刀已推进：
  - `BrowserPageScriptBuilder.ts` 已从约 614 行降到约 72 行，转成 browser 页面脚本稳定 façade。
  - `BrowserInspectionScriptBuilder.ts` 承接页面 inspection、headings/links/actions/formFields 和可见性过滤脚本。
  - `BrowserTargetActionScriptBuilder.ts` 承接 target click/fill 定位、fallback 匹配和事件派发脚本。
  - `BrowserPageScrollScriptBuilder.ts` 承接页面滚动脚本；`BrowserElementQueryScriptBuilder.ts` 承接 selector query、属性截断和 target 摘要脚本。
  - BrowserTools、ElectronBrowserRuntime、shared/preload/IPC 合同保持不变。

## 已验证

最近通过的通用验证：

```text
bun run check:architecture
bun run typecheck
bun test src/test/renderer/features/workbench src/test/main/services/workbench
```

后端线程本轮通过的验证：

```text
bun run check:architecture
bun run typecheck:node
bun test src/test/main/services/system src/test/storage/system
git diff --check
```

此前 BrowserTools 拆分通过的验证：

```text
bun test src/test/tools/collections/BrowserTools.test.ts src/test/tools/collections/ToolInputBounds.test.ts
```

AgentTurnHelper 首拆通过的验证：

```text
bun test src/test/main/agent/utils/AgentTurnHelper.test.ts
bun run typecheck:node
bun run check:architecture
```

AgentTurnHelper 第二步拆分通过的验证：

```text
bun test src/test/main/agent/utils/AgentTurnHelper.test.ts
bun run typecheck:node
```

AgentTurnHelper stream 拆分通过的验证：

```text
bun test src/test/main/agent/utils/AgentTurnHelper.test.ts
bun run typecheck:node
```

Browser recipe 拆分通过的验证：

```text
bun test src/test/tools/collections/BrowserTools.test.ts src/test/tools/collections/ToolInputBounds.test.ts
bun run typecheck:node
```

WorkbenchService 拆分通过的验证：

```text
bun test src/test/main/services/workbench/WorkbenchService.test.ts
bun run typecheck:node
```

AgentHistoryHelper 拆分通过的验证：

```text
bun test src/test/main/agent/utils/AgentHistoryHelper.test.ts
bun run typecheck:node
```

AgentContextHelper 拆分通过的验证：

```text
bun test src/test/main/agent/utils/AgentContextHelper.test.ts
bun run typecheck:node
```

SystemTools 拆分通过的验证：

```text
bun test src/test/tools/collections/ToolInputBounds.test.ts
bun run typecheck:node
```

CodingTools 拆分通过的验证：

```text
bun test src/test/tools/ToolCollections.test.ts src/test/tools/collections/ToolInputBounds.test.ts
bun run typecheck:node
```

CodingInspectTools 二级拆分通过的验证：

```text
bun test src/test/tools/collections/ToolInputBounds.test.ts
bun run typecheck:node
bun run check:architecture
git diff --name-only -- src/shared src/preload
```

RichOutputTools 拆分通过的验证：

```text
bun test src/test/tools/ToolCollections.test.ts src/test/tools/collections/ToolInputBounds.test.ts
bun run typecheck:node
```

WebSearchTools source/read helper 拆分通过的验证：

```text
bun test src/test/main/tools/RichOutputTools.test.ts
bun run typecheck:node
bun run check:architecture
git diff --name-only -- src/shared src/preload
```

BuiltinTools helper 拆分通过的验证：

```text
bun test src/test/tools/ToolCollections.test.ts src/test/tools/collections/ToolInputBounds.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
git diff --name-only -- src/shared src/preload
```

SystemProjectTools discovery/runtime 拆分通过的验证：

```text
bun test src/test/tools/ToolCollections.test.ts src/test/tools/collections/ToolInputBounds.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
git diff --name-only -- src/shared src/preload
```

ConfigStore normalizer 拆分通过的验证：

```text
bun run typecheck:node
```

BrowserSessionManager navigation bridge 拆分通过的验证：

```text
bun test src/test/main/infrastructure/browser/BrowserSessionManager.test.ts
bun run typecheck:node
```

ToolTypes runtime type 拆分通过的验证：

```text
bun test src/test/tools/ToolRegistry.test.ts src/test/main/agent/ToolExecutionPolicy.test.ts
bun test src/test/tools/ToolCollections.test.ts src/test/tools/collections/ToolInputBounds.test.ts
bun run typecheck:node
```

AirJellyGatewayClient signer/session 拆分通过的验证：

```text
bun test src/test/main/model/AirJellyModelAdapter.test.ts
bun run typecheck:node
```

历史兼容入口退场通过的验证：

```text
bun test src/test/tools/collections/OfficeCollection.test.ts src/test/tools/collections/ToolInputBounds.test.ts src/test/main/agent/utils/AgentHistoryHelper.test.ts
bun run typecheck:node
bun run check:architecture
```

历史数据兼容包袱退场通过的验证：

```text
bun test src/test/storage/memory/utils/MemoryVectorSchemaHelper.test.ts
bun test src/test/tools/collections/OfficeCollection.test.ts
bun run typecheck:node
bun run check:architecture
```

CodeEditTools 拆分通过的验证：

```text
bun test src/test/tools/ToolCollections.test.ts src/test/tools/collections/ToolInputBounds.test.ts
bun run typecheck:node
```

AgentMemoryHelper 拆分通过的验证：

```text
bun run typecheck:node
bun run check:architecture
git diff --check
```

AgentStreamDiagnosticHelper 拆分通过的验证：

```text
bun test src/test/main/agent/utils/AgentTurnHelper.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

WorkspaceFileStore 拆分通过的验证：

```text
bun test src/test/storage/workspace/WorkspaceFileStore.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

ExecutionRecordManager 拆分通过的验证：

```text
bun test src/test/domain/execution/ExecutionRecordManager.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

ExecutionRecordManager task ledger 拆分通过的验证：

```text
bun test src/test/domain/execution/ExecutionRecordManager.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
git diff --name-only -- src/shared src/preload
```

WorkspaceGitStore command runner 拆分通过的验证：

```text
bun run typecheck:node
bun run check:architecture
git diff --check
git diff --name-only -- src/shared src/preload
```

WorkspaceGitStore line stats / file action 拆分通过的验证：

```text
bun test src/test/domain/workspace/WorkspaceDomainService.test.ts src/test/storage/workspace/utils/WorkspaceGitHelper.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
git diff --name-only -- src/shared src/preload
```

AgentHistorySummary section helper 拆分通过的验证：

```text
bun test src/test/main/agent/utils/AgentHistoryHelper.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
git diff --name-only -- src/shared src/preload
```

ExecutionRoutingCoordinator workflow/plan state 拆分通过的验证：

```text
bun test src/test/domain/execution/ExecutionRecordManager.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
git diff --name-only -- src/shared src/preload
```

BrowserWorkspaceArtifactManager recipe skeleton 拆分通过的验证：

```text
bun test src/test/tools/collections/BrowserTools.test.ts src/test/main/infrastructure/browser/BrowserWorkspaceAutoSnapshotService.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
git diff --name-only -- src/shared src/preload
```

SystemIpcAdapter request normalizer 拆分通过的验证：

```text
bun run typecheck:node
bun run check:architecture
git diff --name-only -- src/shared src/preload
```

SystemProjectAnalyzer scoring helper 拆分通过的验证：

```text
bun run typecheck:node
bun run check:architecture
git diff --name-only -- src/shared src/preload
```

WorkspaceDomainService mutation service 拆分通过的验证：

```text
bun test src/test/domain/workspace/WorkspaceDomainService.test.ts
bun run typecheck:node
bun run check:architecture
git diff --name-only -- src/shared src/preload
```

TeamModelRouter 拆分通过的验证：

```text
bun test src/test/services/team/TeamModelRouter.test.ts
bun run typecheck:node
bun run check:architecture
```

TeamPlanBuilder 拆分通过的验证：

```text
bun test src/test/services/team/TeamPlanBuilder.test.ts
bun test src/test/services/team/TeamExecutionService.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

TeamExecutionService instruction 拆分通过的验证：

```text
bun test src/test/services/team/TeamExecutionService.test.ts
bun run typecheck:node
```

TeamExecutionService plan sync 拆分通过的验证：

```text
bun test src/test/services/team/TeamExecutionService.test.ts
bun run typecheck:node
```

TeamExecutionService scheduling 拆分通过的验证：

```text
bun test src/test/services/team/TeamExecutionService.test.ts
bun run typecheck:node
```

TeamExecutionService approval 拆分通过的验证：

```text
bun test src/test/services/team/TeamExecutionService.test.ts
bun run typecheck:node
```

TeamExecutionService worker runner 拆分通过的验证：

```text
bun test src/test/services/team/TeamExecutionService.test.ts
bun run typecheck:node
```

TeamToolBroker query runner 拆分通过的验证：

```text
bun test src/test/services/team/TeamToolBroker.test.ts src/test/services/team/TeamExecutionService.test.ts
```

TeamIntentClassifier evidence/text 拆分通过的验证：

```text
bun test src/test/services/team/TeamIntentClassifier.test.ts
bun run typecheck:node
```

AgentRunContextHelper prompt/context 拆分通过的验证：

```text
bun run typecheck:node
bun test src/test/domain/execution/ExecutionService.test.ts src/test/main/agent/utils/AgentTurnHelper.test.ts src/test/main/agent/utils/AutoVerificationHelper.test.ts
```

ExecutionService agent event ledger 拆分通过的验证：

```text
bun test src/test/domain/execution/ExecutionService.test.ts src/test/domain/execution/ExecutionRecordManager.test.ts src/test/main/events/ExecutionEventBus.test.ts
bun run typecheck:node
```

CodingSessionTracker deduper/edit-result 拆分通过的验证：

```text
bun test src/test/main/agent/CodingSessionTracker.test.ts
bun run typecheck:node
```

CodingSessionTracker verification helper 拆分通过的验证：

```text
bun test src/test/main/agent/CodingSessionTracker.test.ts
bun run typecheck:node
```

SystemService workspace Git collaborator 拆分通过的验证：

```text
bun test src/test/main/services/system/SystemService.browserRecipePreview.test.ts src/test/main/agent/CodingSessionTracker.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

SystemService browser collaborator 拆分通过的验证：

```text
bun test src/test/main/services/system/SystemService.browserRecipePreview.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

SystemWorkspaceGitService commit message generator 拆分通过的验证：

```text
bun test src/test/main/services/system/SystemService.browserRecipePreview.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

SystemWorkspaceGitService branch collaborator 拆分通过的验证：

```text
bun test src/test/main/services/system/SystemService.browserRecipePreview.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

BrowserPageScriptBuilder evaluate/storage 拆分通过的验证：

```text
bun test src/test/tools/collections/BrowserTools.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

BrowserPageScriptBuilder wait/extraction 拆分通过的验证：

```text
bun test src/test/tools/collections/BrowserTools.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
```

BrowserPageScriptBuilder façade 拆分通过的验证：

```text
bun test src/test/tools/collections/BrowserTools.test.ts
bun run typecheck:node
bun run check:architecture
git diff --check
git diff --name-only -- src/shared src/preload
```

没有跑完整 `bun test`。后续正式重构前如需完整基线，可以跑一次全量测试，但不建议每轮都跑。

前端线程最近通过的里程碑验证：

```text
bun run check
bun run build
bun run dev
```

`bun run check` 已覆盖 architecture、migrations、node/web typecheck 和全量 `bun test`（532 tests）。`bun run dev` 冒烟已确认 Electron 进入 `app ready`，退出是冒烟脚本主动停止进程。后续每轮继续不建议重复跑全量验证，除非进入提交收尾或触碰 shared/preload/IPC 合同。

前端 worktree 最近通过的轻量验证：

```text
bun run typecheck:web
bun run check:architecture
```

前端 worktree 最近通过的 UI 冒烟：

```text
bun run dev
http://localhost:5201/#/component-library
bun run component-library:browser -- --no-open
```

组件库 browser preview 已确认可在无 preload 的普通浏览器中渲染单组件文档视图，可看到左侧目录、当前组件标题、Examples demo card、Props/API 和导入方式；组件切换正常，最近一次 Puppeteer fallback 冒烟无 console errors/warnings。

前端线程按“每轮小步收口、里程碑末尾再跑全量测试”的节奏推进，不建议每次继续都跑完整测试。

## 工作区注意

工作区状态以 `git status --short` 为准；并行 worktree 可能各自有未提交改动。

新窗口接手时必须先运行：

```text
git status --short
```

并遵守：

- 不要回滚已有改动。
- 不要用 `git reset --hard` 或 `git checkout --`。
- 不要把准备工作和业务重构混成一个无边界改动。
- 只修改当前任务需要的文件。

## 建议切片与提交边界

当前前端 worktree 变更较大，建议按下列顺序审阅或拆提交；如临时不拆提交，也应按这些边界写 PR 描述。

1. 组件库平台与架构护栏：
   - 目标：建立可见的 dev-only 文档型组件库入口、no-preload browser preview、catalog/fixture 规则和架构检查。
   - 核心文件：`src/renderer/src/features/componentLibrary/**`、`src/renderer/src/pages/ComponentLibraryPage.tsx`、`src/renderer/src/RootRuntime.tsx`、`src/renderer/src/hooks/app/provider/useSystemConfigState.ts`、`src/renderer/src/config/pages.config.ts`、`src/renderer/src/components/shell/**`、`src/renderer/src/styles/ComponentLibraryPage.module.css`、`scripts/checkArchitecture.mjs`。
   - 审阅重点：组件库保持 fixture-only；文档结构保持左侧分组目录、中间全宽单组件文档、Examples demo card、Props/API 表和导入方式；browser preview 不加载 ChatProvider/AppRuntime；护栏覆盖 active business component、fixture preload 禁止、no-preload preview 和 visual token 作用域。
   - 不混入：真实 IPC 合同、preload API、新业务写入流程。

2. 业务组件库与 Settings 收口：
   - 目标：把跨页面业务 UI 沉淀到 `components/business/**`，Settings 页面只保留 section/render shell，状态和副作用进入 `hooks/settings/**`。
   - 核心文件：`src/renderer/src/components/business/**`、`src/renderer/src/components/settings/**`、`src/renderer/src/hooks/settings/**`、`src/renderer/src/styles/*Settings*.module.css`、`src/renderer/src/styles/*Panel.module.css`、`src/renderer/src/styles/*Card.module.css`。
   - 审阅重点：business 组件不反向依赖 chat/debug/settings/shell；settings 组件不直接调用 preload；catalog、domain README、出口和组件库示例同步。
   - 不混入：chat runtime、workbench editor 行为、shared DTO 改动。

3. Workbench 页面削薄：
   - 目标：让 `WorkbenchPage` 保持 IDE surface 装配层，把 layout、Git、快捷键、独立窗口、导航状态和 command label 拆到 feature-local hooks/model。
   - 核心文件：`src/renderer/src/features/workbench/WorkbenchPage.tsx`、`src/renderer/src/features/workbench/hooks/useWorkbench*.ts`、`src/renderer/src/features/workbench/models/commands/workbenchCommandStatusModel.ts`、`src/renderer/src/hooks/workspace/useWorkspaceGitActions.ts`。
   - 审阅重点：页面读起来是否只负责装配；hooks 是否仍在 renderer 边界内；不触碰 main/workspace IPC 合同。
   - 不混入：chat conversation 组件、settings 组件迁移。

4. Chat 页面 surface 与 composer/browser 收口：
   - 目标：把 `ChatPage` 从胖页面削薄为 `features/chat/**` surface 组合，browser、conversation、composer 状态进入 hooks 和 feature-local surface。
   - 核心文件：`src/renderer/src/pages/ChatPage.tsx`、`src/renderer/src/features/chat/**`、`src/renderer/src/hooks/chat/{browser,composer,conversation,bridges,runtime}/**`、`src/renderer/src/components/chat/browser/**`、`src/renderer/src/components/chat/composer/**`。
   - 审阅重点：ChatPage 不直接导入 `components/chat/**` 低层组件；ChatInput 不直接调 preload；browser linked chat pane 保持 fixture 示例与真实 surface 分离。
   - 不混入：runtime stream reducer、MessageBubble 深层渲染拆分。

5. Chat conversation/message 组件拆分：
   - 目标：将 `MessageBubble` 从 2000 行级别的胖组件拆为角色 surface、内容块、工具活动、动作区和 render model/view model。
   - 核心文件：`src/renderer/src/components/chat/conversation/**`、`src/renderer/src/hooks/chat/messages/**`、`src/renderer/src/features/componentLibrary/examples/componentLibraryChatExamples.tsx`。
   - 审阅重点：展示组件 render-only；open/reveal、memory、install、file-change preview/open/rollback/restore 副作用在 `hooks/chat/**`；组件库示例不触发真实动作。
   - 不混入：chat runtime stream 编排和 workspace payload 持久化。

6. Chat runtime effect/model 拆分与小型测试：
   - 目标：把 runtime IPC/effect/event bridge/pure model 从主流程 hook 中拆出，保留 `useChatStreaming` / `useChatExecutionActions` 等主流程的编排语义。
   - 核心文件：`src/renderer/src/hooks/chat/runtime/**`、`src/test/renderer/hooks/chatStreamingEventModel.test.ts`、`src/test/renderer/hooks/chatStreamingPendingState.test.ts`。
   - 审阅重点：`window.api` 调用只在对应 `*IpcEffects.ts`；event reducer bridge 不回流 `useChatStreaming.ts`；pure model 有小型测试锚点。
   - 不混入：preload channel/shared event 语义改动。

7. 文档同步与验证记录：
   - 目标：把规则、模块地图、前端计划、handoff 和验证状态同步到当前架构。
   - 核心文件：`docs/harness/current-handoff.md`、`docs/modules/renderer.md`、`docs/refactor/frontend-refactor-plan.md`、`docs/renderer-rules.md`。
   - 审阅重点：文档中的边界与 `scripts/checkArchitecture.mjs` 一致；验证记录区分里程碑全量验证、轻量检查和 UI 冒烟。
   - 不混入：新的功能行为或额外测试扩张。

## 前端 PR 描述草稿

标题建议：

```text
Refactor renderer architecture surfaces and business component library
```

摘要：

- 建立 Ant Design 式 dev-only 单组件文档库、business component catalog、feature-local fixture 示例、Examples demo card、Props/API 表、导入方式、视觉域/token 示例，以及无 Electron preload 的 browser preview。
- 将 Settings、Workbench、ChatPage、MessageBubble 和 Chat runtime 按 render shell、feature surface、view model、IPC effect、pure model 分层收口。
- 补 `check:architecture` renderer 护栏，覆盖 business 组件、settings render-only、chat render-only/runtime effect、component-library fixture/no-preload preview 和 token 作用域。
- 更新 renderer 规则、模块文档、前端计划和 handoff，记录前后端并行边界与验证状态。

验证：

```text
bun run check
bun run build
bun run dev
bun run typecheck:web
bun run check:architecture
git diff --check
```

UI 冒烟：

```text
http://localhost:5201/#/component-library
```

结果：组件库 browser preview 可在无 preload 的普通浏览器中渲染单组件文档视图，左侧目录、Examples demo card、Props/API、导入方式可见，组件切换正常；Electron dev 启动进入 `app ready`。

补充：最近一次 Puppeteer fallback UI 冒烟还确认 Business 分段为 17/31，且 console errors/warnings 为空。

风险与回归重点：

- Chat stream、execution confirmation、message action、file-change rollback/restore 仍需人工走查真实 Electron 场景。
- Settings 持久化和 business 组件显示状态需人工抽查 system、permissions、model、tool、skill、memory tabs。
- Workbench 独立窗口、Git action 和 editor navigation 需要人工抽查；本轮未改 shared/preload/IPC 合同。

## 并行线程约定

后续前端和后端可以同时推进，但必须遵守 [../refactor/refactor-thread-contract.md](../refactor/refactor-thread-contract.md)：

- 前端线程优先处理 renderer 组件库、视觉域、token、feature state 和页面结构。
- 后端线程优先处理 IPC adapter、Service、Domain、Storage、Tools、Agent runtime 的瘦身。
- `src/shared/**`、`src/preload/**`、IPC channel 和 stream event 语义是共享合同，不能由任一线程静默修改。
- 需要改合同时单独切 shared-contract 改动，并同步 IPC/shared 文档。

## 下一步推荐

正式后端重构下一刀建议：

```text
WorkbenchService、WorkspaceDomainService、WorkspaceFileStore、WorkspaceGitStore、ExecutionRecordManager、ExecutionRoutingCoordinator、ExecutionService、SystemIpcAdapter、SystemProjectAnalyzer、TeamModelRouter、TeamPlanBuilder、TeamExecutionService、TeamToolBroker、TeamIntentClassifier、Browser recipe、BrowserWorkspaceArtifactManager、BrowserPageScriptBuilder、BrowserSessionManager、AirJellyGatewayClient、AgentHistoryHelper、AgentContextHelper、AgentRunContextHelper、CodingSessionTracker、AgentMemoryHelper、AgentStreamDiagnosticHelper、SystemTools、SystemProjectTools、CodingTools、CodingInspectTools、RichOutputTools、WebSearchTools、BuiltinTools、ToolTypes、ConfigStore、CodeEditTools、历史兼容入口和可删历史数据兼容路径已完成本轮 façade 化/退场；下一刀优先继续细拆其他仍偏胖的 storage/domain/agent runtime 文件
```

原因：

- `SystemService / SystemIpcAdapter` 的 IPC 边界已经收口。
- Service 层 no-op `registerHandlers()` 已全部退场，`checkArchitecture` 不再保留 Service 白名单。
- `SystemIpcAdapter.ts` 已拆出 `SystemIpcRequestNormalizer.ts`；继续 system IPC 线时应保持 handler/channel/preload 合同稳定，优先转其他胖模块。
- `SystemService.ts` 已拆出 `SystemBrowserService.ts` 和 `SystemWorkspaceGitService.ts`，`SystemWorkspaceGitService.ts` 已拆出 `SystemGitBranchService.ts` 和 `SystemGitCommitMessageGenerator.ts`；继续 system service 线收益变小。
- `SystemProjectAnalyzer.ts` 已拆出 `SystemProjectScoringHelper.ts`；继续 system project 线收益变小，除非专门优化 project discovery/scoring。
- 下一步应继续选择不改变 shared/preload/IPC 合同的内部瘦身。
- `WorkspaceDomainService.ts` 已拆出 `WorkspaceFileMutationService.ts`；继续 workspace domain 线收益变小，除非专门处理 verification/root service。
- `BrowserTools.ts` 已完成出口瘦身，继续沿 browser 线时应处理 recipe 内部复杂度，而不是再改工具合同。
- `BrowserPageScriptBuilder.ts` 已完成 façade 化；继续 browser infrastructure 线收益变小，优先转其他仍偏胖的 storage/domain/agent runtime 文件。
- `BrowserSessionManager.ts` 已拆出同视图导航桥脚本模板；继续 session manager 线收益变小，除非专门处理事件绑定 collaborator。
- `BrowserWorkspaceArtifactManager.ts` 已拆出 `BrowserRecipeSkeletonBuilder.ts`，recipe skeleton 推导与模板规则不再堆在 artifact manager 内；继续 browser artifact 线收益变小。
- `SystemDomainService.ts` 已基本完成 façade 化；继续 system 线收益会变小。
- `AgentTurnHelper.ts` 已完成 retry、diagnostics/raw parsing、query turn、history 写回、stream turn execution 和 stream consumer 拆分。
- `AgentHistoryHelper.ts` 已完成 message helper、summary turn extraction、summary section helper 和 summary highlight helper 拆分，继续沿 history 线收益变小。
- `AgentHistorySummarySections.ts` 已移除旧英文 summary 解析，只保留当前结构化摘要格式。
- `AgentContextHelper.ts` 已完成 workspace context 和 browser context helper 拆分，继续沿 context 线收益变小。
- `AgentRunContextHelper.ts` 已完成 runtime prompt state、turn-context payload 和 dev environment prompt helper 分层；继续 run context 线收益变小。
- `CodingSessionTracker.ts` 已完成 tool call deduper、edit result helper 和 verification helper 分层；继续 coding session 线收益变小。
- `SystemTools.ts` 已完成 overview/project/runtime/workspace/self-iteration 工具族拆分，`SystemProjectTools.ts` 已继续拆成 discovery/context 与 logs/process/dev runtime 两组；继续沿 system 工具线收益变小。
- `CodingTools.ts` 已完成 inspect/git/edit/execute 工具族拆分，`CodingInspectTools.ts` 已继续拆成 file/code-graph/project inspect 工具族；继续沿 coding 工具线收益变小。
- `RichOutputTools.ts` 已完成 web/artifact/memory/git history 工具族拆分，继续沿 rich output 工具线收益变小。
- `WebSearchTools.ts` 已拆出 source cache 和 web read content helper；继续 web rich-output 线收益变小。
- `BuiltinTools.ts` 已拆出 tool category、plan 和 system utility helper；继续 builtin 工具线收益变小。
- 旧 `OfficeTools.ts` barrel 已删除，Office 工具直接从 `collections/office` 聚合。
- `Migration005DropLegacyMemoryChunkFts.ts`、旧 LanceDB archived schema 归一化和 `pdfjs-dist/legacy` 导入已删除；后续不要再为这些历史路径补兼容。
- `SystemIpcRequestNormalizer` 的旧 string request fallback 已退场；System IPC handler request payload 只保留结构化 object。
- `ToolTypes.ts` 已拆出 context/browser runtime API 类型；继续 tool type 线收益变小。
- `CodeEditTools.ts` 已完成 symbol/fuzzy/helper 拆分，继续沿 code edit 工具线收益变小。
- `ConfigStore.ts` 已拆出 normalizer collaborator；继续 config storage 线收益变小，除非新增 config 字段。
- `AirJellyGatewayClient.ts` 已拆出 signer 和 session store；继续 AirJelly gateway 线收益变小，除非专门处理 OAuth/server lifecycle。
- `AgentMemoryHelper.ts` 已完成 coding memory persistence/context/tool-flow/text/metadata 分层，继续沿 memory 线收益变小。
- `AgentStreamDiagnosticHelper.ts` 已完成 recorder/raw text extractor/types 分层，继续沿 stream diagnostics 线收益变小。
- `WorkspaceFileStore.ts` 已完成 search/edit collaborator 分层，继续沿 file store 线收益变小。
- `WorkspaceGitStore.ts` 已完成 command runner、line stats 和 file action 分层，继续 workspace git storage 线收益变小。
- `ExecutionRecordManager.ts` 已完成 plan ledger/task ledger/summary/severity 分层，继续 execution record 线收益变小。
- `ExecutionRoutingCoordinator.ts` 已完成 workflow route、plan state 和 routing types 分层，继续 execution routing 线收益变小。
- `ExecutionService.ts` 已完成 agent event ledger 映射分层；继续 execution 线时可看 ToolExecutionApi façade 或 lifecycle runner 是否值得拆。
- `TeamModelRouter.ts` 已完成 model selection/OpenRouter routing 分层；继续 team 线时可优先看 `TeamExecutionService` 或 `TeamPlanBuilder`。
- `TeamPlanBuilder.ts` 已完成 node factory 和 repair patch 分层；继续 team 线时可优先看 `TeamExecutionService` 或 team broker。
- `TeamExecutionService.ts` 已完成 instruction/fallback 文案、approval、execution plan sync/repair merge、scheduler/ready-node 和 worker execution/retry/write lease 分层；继续 team 线时可优先看 team broker。
- `TeamToolBroker.ts` 已完成 worker query routing/fallback 分层；继续 team 线时可优先看 `TeamIntentClassifier` 或转向其他胖模块。
- `TeamIntentClassifier.ts` 已完成 evidence builder 和 message text extractor 分层；继续 team 线收益变小，可转向其他胖模块。
- Browser recipe run/plan/step execution、generate/read/rerun 入口、parser、artifact reader、snapshot 保存和 run record 写入都已从工具 schema 文件拆出；继续 browser 线收益变小。
- `WorkbenchService.ts` 已把路径、目录 listing/Git ignore、文件操作、命令、终端、entry helper、搜索/索引和文本文件判断移出主文件；继续 workbench 线的收益变小，可先转其他胖模块。

推荐阅读顺序：

1. `docs/readme.md`
2. `docs/harness/ai-change-protocol.md`
3. `docs/modules/ipc.md`
4. `docs/modules/services.md`
5. `docs/modules/domain-system.md`
6. `docs/refactor/backend-refactor-plan.md`
7. `src/main/ipc/SystemIpcAdapter.ts`
8. `src/main/ipc/SystemIpcRequestNormalizer.ts`
7. `src/main/services/system/SystemService.ts`
8. `src/main/services/system/SystemBrowserService.ts`
9. `src/main/services/system/SystemWorkspaceGitService.ts`
10. `src/main/services/system/SystemGitBranchService.ts`
11. `src/main/services/system/SystemGitCommitMessageGenerator.ts`
12. `src/main/storage/config/ConfigStore.ts`
13. `src/main/storage/config/ConfigStoreNormalizer.ts`
14. `src/main/model/AirJellyGatewayClient.ts`
15. `src/main/model/AirJellyGatewaySigner.ts`
16. `src/main/model/AirJellyGatewaySessionStore.ts`
7. `src/main/tools/collections/BrowserTools.ts`
8. `src/main/infrastructure/browser/BrowserSessionManager.ts`
9. `src/main/infrastructure/browser/BrowserSameViewNavigationBridge.ts`
8. `src/main/domain/system/SystemDomainService.ts`
9. `src/main/domain/system/SystemProjectAnalyzer.ts`
10. `src/main/domain/system/SystemProjectScoringHelper.ts`
11. `src/main/domain/workspace/WorkspaceDomainService.ts`
12. `src/main/domain/workspace/WorkspaceFileMutationService.ts`
9. `src/main/agent/utils/AgentRunContextHelper.ts`
10. `src/main/agent/utils/AgentRuntimePromptStateBuilder.ts`
11. `src/main/agent/utils/AgentTurnContextPayloadBuilder.ts`
12. `src/main/agent/utils/AgentDevEnvironmentPromptHelper.ts`
13. `src/main/agent/utils/AgentTurnHelper.ts`
14. `src/main/agent/utils/AgentConnectionRetryHelper.ts`
15. `src/main/agent/utils/AgentStreamDiagnosticHelper.ts`
16. `src/main/agent/utils/AgentStreamDiagnosticRecorder.ts`
17. `src/main/agent/utils/AgentRawStreamTextExtractor.ts`
18. `src/main/agent/utils/AgentStreamDiagnosticTypes.ts`
19. `src/main/agent/utils/AgentQueryTurnHelper.ts`
20. `src/main/agent/utils/AgentTurnHistoryHelper.ts`
21. `src/main/agent/utils/AgentStreamTurnHelper.ts`
22. `src/main/agent/utils/AgentStreamConsumerHelper.ts`
23. `src/main/agent/utils/AgentHistoryHelper.ts`
24. `src/main/agent/utils/AgentHistoryMessageHelper.ts`
25. `src/main/agent/utils/AgentHistorySummaryHelper.ts`
26. `src/main/agent/utils/AgentHistorySummarySections.ts`
27. `src/main/agent/utils/AgentHistorySummaryHighlightHelper.ts`
28. `src/main/agent/utils/AgentContextHelper.ts`
28. `src/main/agent/utils/AgentWorkspaceToolContextHelper.ts`
29. `src/main/agent/utils/AgentBrowserToolContextHelper.ts`
30. `src/main/agent/CodingSessionTracker.ts`
31. `src/main/agent/utils/CodingToolCallDeduper.ts`
32. `src/main/agent/utils/CodingSessionEditResultHelper.ts`
33. `src/main/agent/utils/CodingSessionVerificationHelper.ts`
34. `src/main/agent/utils/AgentMemoryHelper.ts`
35. `src/main/agent/utils/AgentCodingMemoryPersistenceHelper.ts`
36. `src/main/agent/utils/AgentCodingMemoryContextHelper.ts`
37. `src/main/agent/utils/AgentCodingMemoryToolFlowHelper.ts`
38. `src/main/agent/utils/AgentMemoryTextHelper.ts`
39. `src/main/agent/utils/AgentMemoryMetadataHelper.ts`
40. `src/main/agent/utils/AgentMemoryTypes.ts`
41. `src/main/tools/collections/BuiltinTools.ts`
42. `src/main/tools/collections/BuiltinToolCategoryTools.ts`
43. `src/main/tools/collections/BuiltinPlanTools.ts`
44. `src/main/tools/collections/BuiltinSystemUtilityTools.ts`
45. `src/main/tools/ToolTypes.ts`
46. `src/main/tools/ToolContextTypes.ts`
47. `src/main/tools/ToolBrowserTypes.ts`
41. `src/main/tools/collections/SystemTools.ts`
41. `src/main/tools/collections/system/SystemOverviewTools.ts`
35. `src/main/tools/collections/system/SystemProjectTools.ts`
36. `src/main/tools/collections/system/SystemProjectDiscoveryTools.ts`
37. `src/main/tools/collections/system/SystemProjectRuntimeTools.ts`
36. `src/main/tools/collections/system/SystemRuntimeTools.ts`
37. `src/main/tools/collections/system/SystemWorkspaceTools.ts`
38. `src/main/tools/collections/system/SystemSelfIterationTools.ts`
39. `src/main/tools/collections/system/SystemToolHelpers.ts`
40. `src/main/tools/collections/CodingTools.ts`
41. `src/main/tools/collections/coding/CodingInspectTools.ts`
42. `src/main/tools/collections/coding/CodingFileInspectTools.ts`
43. `src/main/tools/collections/coding/CodingCodeGraphTools.ts`
44. `src/main/tools/collections/coding/CodingProjectInspectTools.ts`
42. `src/main/tools/collections/coding/CodingGitTools.ts`
43. `src/main/tools/collections/coding/CodingEditTools.ts`
44. `src/main/tools/collections/coding/CodingExecuteTools.ts`
45. `src/main/tools/collections/coding/CodingToolHelpers.ts`
46. `src/main/tools/collections/RichOutputTools.ts`
47. `src/main/tools/collections/rich-output/WebSearchTools.ts`
48. `src/main/tools/collections/rich-output/WebSourceCache.ts`
49. `src/main/tools/collections/rich-output/WebReadContentHelper.ts`
48. `src/main/tools/collections/rich-output/ArtifactTools.ts`
49. `src/main/tools/collections/rich-output/MemoryRecallTools.ts`
50. `src/main/tools/collections/rich-output/GitHistoryTools.ts`
51. `src/main/tools/collections/rich-output/RichOutputToolHelpers.ts`
52. `src/main/tools/collections/CodeEditTools.ts`
53. `src/main/tools/collections/code-edit/CodeSymbolTools.ts`
54. `src/main/tools/collections/code-edit/SymbolRangeHelper.ts`
55. `src/main/tools/collections/code-edit/FuzzyPatchTools.ts`
56. `src/main/tools/collections/code-edit/FuzzyPatchHelper.ts`
57. `src/main/tools/collections/code-edit/CodeEditToolHelpers.ts`
58. `src/main/domain/execution/ExecutionService.ts`
59. `src/main/domain/execution/ExecutionAgentEventLedger.ts`
60. `src/main/domain/execution/ExecutionRecordManager.ts`
61. `src/main/domain/execution/ExecutionPlanLedgerHelper.ts`
62. `src/main/domain/execution/ExecutionTaskLedgerHelper.ts`
63. `src/main/domain/execution/ExecutionRecordSummaryHelper.ts`
64. `src/main/domain/execution/ExecutionRecordSeverityHelper.ts`
65. `src/main/domain/execution/ExecutionRoutingCoordinator.ts`
66. `src/main/domain/execution/ExecutionWorkflowRouteHelper.ts`
67. `src/main/domain/execution/ExecutionPlanStateHelper.ts`
68. `src/main/domain/execution/ExecutionRoutingTypes.ts`
69. `src/main/storage/workspace/WorkspaceFileStore.ts`
70. `src/main/storage/workspace/WorkspaceGitStore.ts`
71. `src/main/storage/workspace/WorkspaceGitCommandRunner.ts`
72. `src/main/storage/workspace/WorkspaceGitLineStatsService.ts`
73. `src/main/storage/workspace/WorkspaceGitFileActionService.ts`
74. `src/main/storage/workspace/WorkspaceFileSearchService.ts`
75. `src/main/storage/workspace/WorkspaceFileEditService.ts`
76. `src/main/tools/collections/browser/BrowserRecipeTools.ts`
68. `src/main/infrastructure/browser/BrowserPageScriptBuilder.ts`
69. `src/main/infrastructure/browser/BrowserInspectionScriptBuilder.ts`
70. `src/main/infrastructure/browser/BrowserTargetActionScriptBuilder.ts`
71. `src/main/infrastructure/browser/BrowserPageScrollScriptBuilder.ts`
72. `src/main/infrastructure/browser/BrowserElementQueryScriptBuilder.ts`
73. `src/main/infrastructure/browser/BrowserEvaluateScriptBuilder.ts`
74. `src/main/infrastructure/browser/BrowserExtractionScriptBuilder.ts`
75. `src/main/infrastructure/browser/BrowserPageStorageScriptBuilder.ts`
76. `src/main/infrastructure/browser/BrowserWaitForSelectorScriptBuilder.ts`
77. `src/main/infrastructure/browser/BrowserWorkspaceArtifactManager.ts`
78. `src/main/infrastructure/browser/BrowserRecipeSkeletonBuilder.ts`
66. `src/main/tools/collections/browser/BrowserRecipeRunHelper.ts`
67. `src/main/tools/collections/browser/BrowserRecipePlanHelper.ts`
68. `src/main/tools/collections/browser/BrowserRecipeStepRunner.ts`
69. `src/main/tools/collections/browser/BrowserRecipeArtifactHelper.ts`
70. `src/main/tools/collections/browser/BrowserRecipeArtifactPathHelper.ts`
71. `src/main/tools/collections/browser/BrowserRecipeParser.ts`
72. `src/main/tools/collections/browser/BrowserRecipeArtifactReader.ts`
73. `src/main/tools/collections/browser/BrowserRecipeRunSnapshotHelper.ts`
74. `src/main/tools/collections/browser/BrowserRecipeRunRecordHelper.ts`
75. `src/main/services/workbench/WorkbenchService.ts`
76. `src/main/services/workbench/WorkbenchPathResolver.ts`
77. `src/main/services/workbench/WorkbenchDirectoryListingService.ts`
78. `src/main/services/workbench/WorkbenchFileOperationService.ts`
79. `src/main/services/workbench/WorkbenchCommandService.ts`
80. `src/main/services/workbench/WorkbenchTerminalService.ts`
81. `src/main/services/workbench/WorkbenchDirectoryEntryHelper.ts`
82. `src/main/services/workbench/WorkbenchSearchIndexService.ts`
83. `src/main/services/workbench/WorkbenchTextFileHelper.ts`
84. `src/main/services/team/TeamModelRouter.ts`
85. `src/main/services/team/TeamModelSelectionHelper.ts`
86. `src/main/services/team/TeamPlanBuilder.ts`
87. `src/main/services/team/TeamPlanNodeFactory.ts`
88. `src/main/services/team/TeamPlanRepairHelper.ts`
89. `src/main/services/team/TeamExecutionService.ts`
90. `src/main/services/team/TeamNodeInstructionBuilder.ts`
91. `src/main/services/team/TeamExecutionPlanSyncHelper.ts`
92. `src/main/services/team/TeamExecutionSchedulingHelper.ts`
93. `src/main/services/team/TeamPlanApprovalHelper.ts`
94. `src/main/services/team/TeamWorkerNodeRunner.ts`
95. `src/main/services/team/TeamToolBroker.ts`
96. `src/main/services/team/TeamWorkerQueryRunner.ts`
97. `src/main/services/team/TeamIntentClassifier.ts`
98. `src/main/services/team/TeamIntentEvidenceBuilder.ts`
99. `src/main/services/team/TeamIntentMessageTextExtractor.ts`

正式前端重构下一刀建议：

```text
继续削薄 chat/workbench 页面与 feature state，同时补齐业务组件库说明和视觉域示例
```

原因：

- 当前组件库、settings 收口、WorkbenchPage 状态拆分、ChatPage browser/conversation/composer surface 接线、browser page stage 副作用收口、ChatInput 系统设置副作用收口、MessageBubble 展示拆分、MessageBubbleActions 记忆副作用收口、系统工具安装副作用收口、文件变更摘要副作用收口、chat runtime README、chat runtime IPC/effect/event bridge 拆分、runtime 小型单测和 Chat Conversation / browser linked chat 组件库示例已经落地，并已通过 `bun run check`、`bun run build`、`bun run dev` 启动冒烟和组件库 browser preview 冒烟；下一步可做人工 UI 走查或准备整理提交。
- 继续避开 shared/preload/IPC 合同，保证后端 IPC/Service 瘦身线程可独立推进。
- 每次新增长期业务组件时同步 catalog、fixture 和 domain README，避免组件重新变成黑盒。

推荐阅读顺序：

1. `docs/readme.md`
2. `docs/renderer-rules.md`
3. `docs/modules/renderer.md`
4. `docs/refactor/frontend-refactor-plan.md`
5. `docs/refactor/refactor-thread-contract.md`
6. `src/renderer/src/components/business/readme.md`
7. `src/renderer/src/components/business/businessComponentCatalog.ts`
8. `src/renderer/src/features/componentLibrary/examples/componentLibraryBusinessExamples.tsx`
9. `src/renderer/src/hooks/settings/**`
10. `src/renderer/src/hooks/chat/browser/useBrowserPageStage.ts`
11. `src/renderer/src/hooks/chat/browser/useChatBrowserWorkspaceSurface.ts`
12. `src/renderer/src/hooks/chat/conversation/useChatConversationViewModel.ts`
13. `src/renderer/src/hooks/chat/composer/useChatComposerDraftState.ts`
14. `src/renderer/src/hooks/chat/composer/useChatComposerOptions.ts`
15. `src/renderer/src/hooks/chat/composer/useChatComposerSubmission.ts`
16. `src/renderer/src/hooks/chat/composer/useQueuedComposerDrafts.ts`
17. `src/renderer/src/hooks/chat/composer/useChatMicrophoneSettingsAction.ts`
18. `src/renderer/src/hooks/chat/bridges/useWidgetPromptBridge.ts`
19. `src/renderer/src/hooks/chat/runtime/hooks/useChatStreaming.ts`
20. `src/renderer/src/hooks/chat/runtime/readme.md`
21. `src/renderer/src/hooks/chat/runtime/hooks/useChatStreamSnapshotRecovery.ts`
22. `src/renderer/src/hooks/chat/runtime/models/chatStreamingEventModel.ts`
23. `src/renderer/src/hooks/chat/runtime/models/chatStreamingPendingState.ts`
24. `src/renderer/src/hooks/chat/runtime/ipc/chatStreamingIpcEffects.ts`
25. `src/renderer/src/hooks/chat/runtime/effects/chatStreamingEventEffects.ts`
26. `src/renderer/src/hooks/chat/runtime/hooks/useChatExecutionActions.ts`
27. `src/renderer/src/hooks/chat/runtime/ipc/chatExecutionIpcEffects.ts`
28. `src/renderer/src/hooks/chat/runtime/effects/chatExecutionRewindEffects.ts`
29. `src/renderer/src/hooks/chat/runtime/ipc/chatWorkspaceIpcEffects.ts`
30. `src/renderer/src/hooks/chat/runtime/ipc/chatPersistenceIpcEffects.ts`
31. `src/renderer/src/hooks/chat/runtime/ipc/chatSessionIpcEffects.ts`
32. `src/test/renderer/hooks/chatStreamingEventModel.test.ts`
33. `src/test/renderer/hooks/chatStreamingPendingState.test.ts`
34. `src/renderer/src/features/chat/surfaces/ChatConversationSurface.tsx`
35. `src/renderer/src/features/chat/surfaces/ChatBrowserWindowSurface.tsx`
36. `src/renderer/src/features/chat/surfaces/ChatSessionPaneSurface.tsx`
37. `src/renderer/src/features/chat/hooks/useChatPageComposerSurface.ts`
38. `src/renderer/src/features/chat/readme.md`
39. `src/renderer/src/features/workbench/hooks/useWorkbenchChatActionBridge.ts`
40. `src/renderer/src/components/chat/conversation/bubbles/MessageBubble.tsx`
41. `src/renderer/src/components/chat/conversation/bubbles/AssistantMessageBubble.tsx`
42. `src/renderer/src/components/chat/conversation/bubbles/AssistantMessageSegments.tsx`
43. `src/renderer/src/components/chat/conversation/bubbles/AssistantMessageFooter.tsx`
44. `src/renderer/src/components/chat/conversation/bubbles/UserMessageBubble.tsx`
45. `src/renderer/src/components/chat/conversation/markdown/MessageContentBlock.tsx`
46. `src/renderer/src/components/chat/conversation/markdown/MessageMarkdownBlocks.tsx`
47. `src/renderer/src/components/chat/conversation/tools/MessageToolActivity.tsx`
48. `src/renderer/src/components/chat/conversation/actions/MessageBubbleActions.tsx`
49. `src/renderer/src/hooks/chat/messages/useChatMessageActionViewModel.ts`
50. `src/renderer/src/hooks/chat/messages/useChatMessageMemoryActionViewModel.ts`
51. `src/renderer/src/hooks/chat/messages/useSystemToolInstallSuggestionViewModel.ts`
52. `src/renderer/src/hooks/chat/messages/useMessageFileChangeSummaryViewModel.ts`
53. `src/renderer/src/components/chat/conversation/files/MessageFileChangeSummary.tsx`
54. `src/renderer/src/features/componentLibrary/examples/componentLibraryChatExamples.tsx`
55. `src/renderer/src/features/workbench/WorkbenchPage.tsx`
56. `src/renderer/src/styles/WorkbenchPage.module.css`

## 新窗口可直接发送的接续提示

```text
请先阅读 docs/harness/current-handoff.md，并按里面的接续说明继续。
不要回滚现有未提交改动。
当前主线是前后端并行瘦身与架构升级的合并收尾；后端已完成 SystemService / SystemIpcAdapter IPC 边界收口、Service 层 no-op registerHandlers 退场、System/Browser/Workbench/Agent/Team/Storage/Tools 多模块 façade 化、旧 OfficeTools barrel 删除、旧 memory FTS migration/旧 LanceDB archived schema 归一化/pdfjs-dist/legacy 导入退场，并在合同层移除 System IPC 旧 string request fallback。前端已完成组件库、settings shell、chat runtime、feature state、业务组件分层和视觉域 token 收口，并提供 component-library browser preview。下一步优先做收尾验证和合并状态确认。
开始前先运行 git status --short、bun run check:architecture，确认当前状态。
```
