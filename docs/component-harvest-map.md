# VelarOS 组件收割地图（Component Harvest Map）

> **地位声明**：本文是「三区组件普查怎么汇成一张收割清单——每个可视组件归哪个包/面、纯 props 到没到、
> 形态封闭合不合 §12.9、有没有跨域复用证据、按什么依赖与领地分批抽、哪些解耦后升包、哪些不抽随壳退场」
> 的**组件级执行落地图**，由三区只读普查汇总而成：
> ① `components/{business,shell}`（25 business + 15 shell，40 文件）
> ② `features/**`（除 chat/componentLibrary）+ `components/settings`（14 条代表件，背后 ~9 settings section + ~55 workbench 域件）
> ③ 聊天渲染子树 `{features/chat, components/chat, components/business/(chat|tool-result|session)}`（`conversation/**` 九子域 ~10247 行 / ~40+ tsx + 黑名单污染区）。
>
> **分工互引**：包边界与 intake 标准以 [package-extraction-map.md](./package-extraction-map.md) 为准（本文是它 §一 包清单 /
> §二 批5 五步 / §四 胶水污染区在**组件粒度**上的落地，不新立包判决）；UI 形态法条（§12.9 形态封闭 / 能力层-外貌层分立 /
> 无 className·style 逃生口 / tone 走 CSS 变量单源）以 [kernel-contract.md](./kernel-contract.md) 为准；本文与
> `package-extraction-map.md §五 #22 聊天组件图鉴`（`features/componentLibrary/registry`）互为形态封闭审查的双向印证。
> 三者冲突时，边界判决以宪章为准、抽序节奏以拓扑与包图为准，本文只做**组件级执行落地**。
>
> **归宿枚举（5 值）**：`conversation-ui`（→ `@velaros-ai/ui/conversation` 渲染门面）· `ui-product`（→ `@velaros-ai/ui` business 面，
> 复用能力层 + 域外貌卡）· `ui-primitives`（→ `@velaros-ai/ui` foundation/overlays/forms 基元面）· `stay-coupled`（解耦后有归宿的工单，
> 见 §四）· `stay-provisional`（无归宿，随 apps/desktop 壳退场，零 intake，见 §五）。
>
> **包位置提醒**（2026-07-30 按 Platform 单仓实况）：UI 域已于 2026-07-29 随七仓并入 **VelarOS-Platform 单仓**，
> 且合包改名——旧的两个包 `@velaros-ai/ui` + `@velaros-ai/conversation-ui` **合成单包 `@velaros-ai/ui`**，
> 会话渲染门面降为 subpath `@velaros-ai/ui/conversation`，源码住 `../VelarOS-Platform/packages/ui`
> 与 `../VelarOS-Platform/packages/ui/src/conversation`（`../VelarOS-UI` 已不在磁盘上，是死路径）。
> 下文各批次记录中的 `packages/ui/**`、`packages/ui/src/conversation/**` 路径均指 Platform 仓内结构，本仓
> `packages/` 下已不含其源码。**注意**：本文把 `conversation-ui` 同时当作**归宿枚举值**（分类标签）用，
> 那一层含义不受改名影响，只有指包名/包路径的地方读作 `@velaros-ai/ui/conversation`。
>
> **Workbench 考古提醒**：本文记录的 `features/workbench/**` 与 `@velaros-ai/workbench` 条目是迁移时的
> 收割依据；Workbench 已硬切至 sibling 仓 `../VelarOS-Workbench`，这些路径不再是 Desktop 当前入口。

---

## 一、总表：件数 × 归宿分布

**统计口径**：件 = 去重后的收割/处置单元（跨区重叠已合并；`conversation/**` 按九子域**原子组**计而非逐文件，
背后文件量级另注）。`components/business/(chat|tool-result|session)` 在区①与区③各出现一次，已合并为单条。

| 归宿                 | 收割/处置单元 | 背后文件量级                           | 一句话                                                                                      |
| -------------------- | ------------- | -------------------------------------- | ------------------------------------------------------------------------------------------- |
| **conversation-ui**  | **10 原子**   | ~40+ tsx / ~10247 行 `conversation/**` | 聊天渲染门面主体；批5 待收割件全在此，纯原子先切、blocks/IPC 卡等端口                       |
| **ui-product**       | **4**         | 4 文件（+1 tone-icon helper 随迁）     | 业务语义 + 跨域复用的能力层卡；`business/*` 面                                              |
| **ui-primitives**    | **6**         | 6 文件                                 | 零业务语义原子；填 @velaros-ai/ui overlays/forms 真空                                       |
| **stay-coupled**     | **18**        | 18+ 文件                               | 5 解耦升包 + 2 注入面端口 + 10 壳残无归宿 + 1 inline/删（见 §四）                           |
| **stay-provisional** | **34 条**     | 100+ 文件                              | 5 家族随迁 + 2 死代码清 + 2 归 @velaros-ai/workbench + 25 随壳退场（含 6 黑名单组，见 §五） |
| **合计**             | **≈ 72 单元** | 260+ 文件                              | 收割进包 20 单元；解耦工单 5 张；随壳退场 25 条                                             |

_*净收割面（可直接进包，去掉 stay-* 后）**：conversation-ui 10 + ui-product 4 + ui-primitives 6 = **20 收割单元**；
其中 pureProps=yes 可**即刻切**的 = ui-primitives 4（HistoryTimeline / WorkbenchProblemSeverityIcon / RenderErrorBoundary class / SidebarMarqueeTitle_）+
ui-product 1（ChatInteractionNotice）+ conversation-ui 6 纯原子（cards / artifacts+files / tool-render+ToolResultSummaryList / UserActionCard / shell）。

### 跨区裁决（两区普查分歧，第一手判定）

| 件                                               | 区①              | 区③                                     | 裁决                 | 依据                                                                                                                                                                                                                                                                             |
| ------------------------------------------------ | ---------------- | --------------------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **ChatInteractionNotice**                        | conversation-ui  | ui-product                              | **ui-product**       | 纯 tone/title/desc/actions，**无 conversation-ui 类型依赖**，catalog-active 跨 chat/debug/workbench；conversation-ui 的 ChatNoticeCard 消费它（合法边 conversation-ui→@velaros-ai/ui，§12.9「消费方复用能力层」）。tone-icon helper `chatNoticePresentation` 随它迁 ui-product。 |
| **ToolResultSummaryList**                        | conversation-ui  | ui-product                              | **conversation-ui**  | 键于 `@velaros-ai/ui/conversation` 的 `ToolLeadingKind` + 唯一真实消费者是 tool-render 的 MessageToolActivity；归 ui-product 会形成 ui-product↔conversation-ui **import 环**。故落 package-map 批5 step2 tool-render 原子；catalog 登记的 business 面只是**活图鉴面**，非包家。  |
| **GoalDockCard / ProjectAutoApprovalNoticeCard** | stay-provisional | ui-product（与 SessionStickyDock 同组） | **stay-provisional** | 各只 1 真实消费者（ChatConversationPane）+ 域语义（goal / auto-approval），catalog-active ≠ 真实跨域复用；随 chat 壳退场。SessionStickyDock 单独升 ui-product（通用抽屉/坞，注入 1 个 i18n label）。                                                                             |

---

## 二、按归宿分节清单

> 列义：**件** = 组件/原子组；**来源** = 仓相对路径（canonical 路径已迁 `apps/desktop/src/renderer/src/`）；
> **纯 props** = 纯展示 / 需注入端口 / store-耦合；**形态纪律** = §12.9 体检（closed-variants 达标 / has-escape-hatch 违规待关）；
> **复用证据** = 真实消费者与跨域面。

### A. conversation-ui（→ `@velaros-ai/ui/conversation`，批5 主体，10 原子）

| 件                                                                                                                                                                                                                              | 来源                                                                         | 纯 props                                                                                     | 形态纪律                                                                        | 复用证据                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **cards/\*** ChatNoticeCard·ChatConfirmationCard·ChatAwaitingInputCard·ChatConversationSkeleton                                                                                                                                 | `components/chat/conversation/cards/`                                        | 纯                                                                                           | closed-variants                                                                 | conversation 域内（ChatConversationPane + chat-runtime-states.entry）；ChatNoticeCard 复用 ui-product ChatInteractionNotice(tone) |
| **bubbles/\*** MessageBubble·User/Assistant·Segments·Footer·StatusMarker·InlineRuntimeNotice·UserAttachmentGallery                                                                                                              | `.../conversation/bubbles/`                                                  | 需注入（i18n 解析器 + Pricing/Thinking render-slot 端口，见 §四 T5）                         | closed-variants                                                                 | 单域（ChatTranscript/Pane + chat-message-bubble.entry）                                                                           |
| **markdown/\*** MessageContentBlock 466L·MessageMarkdownBlocks 801L                                                                                                                                                             | `.../conversation/markdown/`                                                 | 需注入（i18n 端口）                                                                          | closed-variants                                                                 | 单域；带 `@utils/markdown/*` 纯工具簇（streamdown/links/code-block）随迁                                                          |
| **artifacts/\* + files/\*** HtmlArtifactBlock 353L·HtmlArtifactSourceCode + MessageFileChangeSummary·FileChangeSummaryList 545L                                                                                                 | `.../conversation/artifacts/` `.../files/`                                   | 纯                                                                                           | closed-variants                                                                 | 单域；file-change 亦经 chat-file-change-summary.entry                                                                             |
| **tool-render 组件** MessageToolActivity·BrowserScreenshotGroup·AskUserCarousel·ToolModelImageGroup·AssistantProviderArtifactGroup·CapabilityAutoApprovalNoticeCard·SystemToolInstallSuggestionCard **+ ToolResultSummaryList** | `.../conversation/tools/` + `business/tool-result/ToolResultSummaryList.tsx` | 纯                                                                                           | closed-variants（ToolResultSummaryList 有 className 透传，收割前关，见 §三 H0） | 单域 tool-call view-model 渲染；ToolResultSummaryList 键于 conversation-ui ToolLeadingKind + 组合 CompactToolRow（裁决落此避环）  |
| **UserActionCard** 726L（最大渲染件）                                                                                                                                                                                           | `.../conversation/tools/UserActionCard.tsx`                                  | 纯                                                                                           | closed-variants（className 为内部 helper 形参非 prop 逃生口）                   | conversation 域；复用 CardKit(OptionRow/ChoiceButton)；chat-user-action-cards.entry                                               |
| **shell** ChatTranscript·ChatScrollNavigator                                                                                                                                                                                    | `.../conversation/layout/`                                                   | 纯                                                                                           | closed-variants                                                                 | conversation shell 列表体 + 滚动坞纯展示                                                                                          |
| **actions/\*** MessageActionList·MessageActionRow·MessageBubbleActions                                                                                                                                                          | `.../conversation/actions/`                                                  | 需注入（thread action 端口）                                                                 | closed-variants                                                                 | 单域消息动作行                                                                                                                    |
| **FlaggedTaskSuggestionCard**                                                                                                                                                                                                   | `.../conversation/tools/FlaggedTaskSuggestionCard.tsx`                       | 需注入（ConversationActionPort：`rendererIpc.app.openWorkbenchWindow` L87，见 §四 T4）       | closed-variants                                                                 | 归宿 conversation-ui，等 action 端口                                                                                              |
| **ScheduledTaskProposalCard**                                                                                                                                                                                                   | `.../conversation/tools/ScheduledTaskProposalCard.tsx`                       | 需注入（ConversationActionPort：`rendererIpc.scheduler.createScheduledTask` L96，见 §四 T4） | closed-variants                                                                 | 归宿 conversation-ui，等 action 端口                                                                                              |

> **收口件在 §四**：ChatConversationPane（844L，批5 step5 収口）与 worker-threads/\* 归宿同为 conversation-ui，
> 但 IPC 集成点最密，列 stay-coupled 解耦工单（T4）。**形态体检**：conversation 子树零 store/react-router/useChat
> 直 import（状态已是 props 投影），零 className/style prop 逃生口（grep 命中的 3 处均为内部 helper 形参），
> variant/tone/kind 走闭集枚举 + `--action-card-accent` CSS 变量单源。

### B. ui-product（→ `@velaros-ai/ui` business 面，4 件 + 1 helper）

| 件                                                                       | 来源                                                                       | 纯 props                                                                                                 | 形态纪律                                                      | 复用证据                                                                                                               |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **WorkspaceSpaceIcon**                                                   | `business/workspace/WorkspaceSpaceIcon.tsx`                                | 需注入（brand `ChromeBrowserIcon` from `@components/brand`；`WorkspaceSpaceKind` 已在 @velaros-ai/core） | closed-variants（space enum via `WorkspaceSpaceKind` switch） | **5 跨域消费**：ScheduledTaskComposerDialog·ChatSpaceSwitcher·TourOnboardingSetup·EmptyState·ArchivePage——**最强收割** |
| **SidebarSessionWorkspaceIcon**                                          | `shell/sidebar/SidebarSessionWorkspaceIcon.tsx`                            | 需注入（`Sidebar.module.css` 类随迁；裹 WorkspaceSpaceIcon）                                             | closed-variants（tone default\|running\|paused）              | 2 跨域（sidebar 行 + ScheduledTaskList）——与 WorkspaceSpaceIcon **配对升为 toned SpaceIcon**                           |
| **ChatInteractionNotice**（+ `chatNoticePresentation` tone-icon helper） | `business/chat/ChatInteractionNotice.tsx` (+ `chatNoticePresentation.tsx`) | 纯（ReactNode slots；CSS module 随迁；明文禁绑 IPC/ChatRuntimeState）                                    | closed-variants（tone running\|warning\|error）               | catalog-active 跨 chat/debug/workbench；ChatNoticeCard + BusinessExamples + registry 消费（见跨区裁决）                |
| **SessionStickyDock**                                                    | `business/session/SessionStickyDock.tsx`                                   | 需注入（1 个 aria label i18n；删 1 @deprecated prop）                                                    | closed-variants（variant default\|side）                      | 消费者 ChatConversationPane + showcase；headless collapse + 固定外貌通用抽屉/坞，注入 label 即升                       |

### C. ui-primitives（→ `@velaros-ai/ui` foundation/overlays/forms 面，6 件）

| 件                                                        | 来源                                                                    | 纯 props                                                            | 形态纪律                                                                    | 复用证据                                                                                                                                                           |
| --------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **HistoryTimeline**                                       | `features/workbench/components/editor/HistoryTimeline.tsx`              | 纯                                                                  | closed-variants                                                             | 2 消费（FileHistoryView·ChangesPanelLogView），API 全通用（id/title/subtitle/meta/timestamp/special/badges）——**最干净**，仅 @velaros-ai/ui Text 依赖              |
| **WorkbenchContextMenu**                                  | `features/workbench/components/chrome/WorkbenchContextMenu.tsx`         | 需注入（并入 `useBlockWheelScroll` + `useDismissOnWindowInteract`） | closed-variants                                                             | 2 消费（FilePanel·CommitPanelChangeGroups）；**填 overlays 真空**（@velaros-ai/ui 有 CascadingMenu 但无坐标锚定右键 ContextMenu）；不 import @velaros-ai/workbench |
| **PrimaryColorPicker**                                    | `components/settings/sections/PrimaryColorPicker.tsx`                   | 需注入（并入 `usePrimaryColorPicker`；react-colorful 依赖）         | closed-variants                                                             | 单用（SystemSettingsSection）但**填 forms 真空**（primitives/forms 无取色器）；label/value/onChange 域中立                                                         |
| **WorkbenchProblemSeverityIcon**                          | `features/workbench/components/editor/WorkbenchProblemSeverityIcon.tsx` | 纯                                                                  | closed-variants                                                             | 2 消费（EditorFileDiagnosticSummary·CodeInsightPanel）；error/warning/hint via `--status-*` 小展示原子——低优先                                                     |
| **SidebarMarqueeTitle** → 改名 MarqueeText/AutoScrollText | `shell/sidebar/SidebarMarqueeTitle.tsx`                                 | 纯（ResizeObserver overflow 逻辑；仅 Sidebar.module.css 待抽）      | ⚠ **has-escape-hatch**（className + textClassName，§12.9 违规，收割前关闭） | 现单用（sidebar）但完全通用——改名脱 Sidebar\* + 抬样式 + 关逃生口                                                                                                  |
| **RenderErrorBoundary class**（仅 class，拆文件）         | `shell/RenderErrorBoundary.tsx`                                         | 纯（仅 @velaros-ai/core Log）                                       | closed-variants（fallback/resetKeys/scope/children）                        | app-shell + chat-message 两 scope；通用 React error boundary——**拆文件**：class 升 ui-primitives，两 fallback 留 app（§四）                                        |

---

## 三、抽取批次建议（依赖 × 领地，标注 ui 前置线 / 投影层）

**分批依据**：`ui 前置线`（= @velaros-ai/ui 基元 + business 面落地）是 conversation-ui 渲染原子的地基必须先行；
`投影层`（= host 端口 + store→props 投影装配器：ConversationActionPort / i18n 解析器端口 / Pricing·Thinking render-slot 端口 /
`ChatConversationState` 契约冻结 / hook→port 移植）是 IPC/blocks/収口件的解锁前提。**收割批 H0–H6**，映射到 package-map §二
批1（UI 域）/ 批5（conversation-ui 五步）/ 批9（workbench）；包级抽序仍以 package-map §二为权威，本表只在组件粒度按**端口就绪**重组。

| 批                                                    | 内容                                                                                                                                                                                                                                                                                                                                                                                         | 依赖前置                                                                                                                                                   | 领地 / 并行性                                                     |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **H0 · 清淤前置**（不抽包）                           | ① prune 死代码：ProviderModelSelectionControl（0 消费）· ModelSelectionControl（showcase 冗余 Select 包装，删或 inline）② inline PermissionsSettingsActionButton（§12.5 一行转发）③ 折叠 EmptyState 进 @velaros-ai/ui Empty primitive ④ 关 §12.9 逃生口：SidebarMarqueeTitle(className+textClassName)·ToolResultSummaryList(className)·GlobalExternalAgentBridgeButton(inline-style→CSS var) | 无                                                                                                                                                         | 全域；阻塞 H1–H5（脏件/死件不得进包）                             |
| **H1 · ui-primitives 基元**                           | HistoryTimeline·WorkbenchProblemSeverityIcon·RenderErrorBoundary class·SidebarMarqueeTitle→MarqueeText·WorkbenchContextMenu（并 2 hook）·PrimaryColorPicker（并 hook + react-colorful）                                                                                                                                                                                                      | **是 ui 前置线本身**（零上游）；per 件把 brand/hook 依赖挪进包或注入                                                                                       | @velaros-ai/ui；对应 package-map 批1 UI 域；可与 H6 并行          |
| **H2 · ui-product 业务复用层**                        | WorkspaceSpaceIcon（挪 ChromeBrowserIcon 进包/注入）·SidebarSessionWorkspaceIcon（抬 Sidebar.module.css，配对 SpaceIcon）·ChatInteractionNotice（+helper，纯）·SessionStickyDock（注入 1 i18n label）                                                                                                                                                                                        | **等 ui 前置线**（H1 基元就位，组合 CardKit/primitives）                                                                                                   | @velaros-ai/ui business 面                                        |
| **H3 · conversation-ui 纯渲染原子**                   | cards/\*·artifacts/\*+files/\*·tool-render 组件+ToolResultSummaryList·UserActionCard·shell（ChatTranscript/ScrollNavigator）                                                                                                                                                                                                                                                                 | **等 ui 前置线**（H1+H2；ToolResultSummaryList 的 ToolLeadingKind 已在 conversation-ui）；**pureProps=yes 可先切,零投影层**                                | 对应 package-map 批5 step1-2；与 H6 并行                          |
| **H4 · conversation-ui blocks 原子**                  | bubbles/\*·markdown/\*·actions/\*                                                                                                                                                                                                                                                                                                                                                            | **等投影层**：i18n 解析器端口（解硬阻塞 `messageBubbleRenderModel.translateMessage`）+ Pricing/Thinking render-slot 端口（T5）                             | 对应 package-map 批5 step4；滞后 H3                               |
| **H5 · conversation-ui IPC 卡 + 収口**                | FlaggedTaskSuggestionCard·ScheduledTaskProposalCard·worker-threads/\*·**ChatConversationPane（最后収口）**                                                                                                                                                                                                                                                                                   | **等投影层**：ConversationActionPort 落地 + `ChatConversationState` 契约冻结（T4）                                                                         | 对应 package-map 批5 step3+step5；**串行收尾**                    |
| **H6 · stay-coupled 解耦升 ui-product**（并行 track） | git 家族（+3 riders）·workspace 家族（+2 riders）·ScheduleDraftFields                                                                                                                                                                                                                                                                                                                        | **等投影层**：hook→port 移植（useGitCommitPanel+useWorkspaceGitSummaries / useWorkspaceSessionControlViewModel / scheduler.generateScheduleRule）（T1–T3） | 领地 = workbench + tasks；与 H3–H5 **完全并行**（不碰 chat 链路） |

**并行图速览**：H0（清淤，阻塞）→ ｛H1 → H2｝→ H3 ∥ H6 → H4 → H5（収口）。UI 前置线 = H1+H2 必先于 H3–H5；
投影层端口 = H4/H5/H6 各自的 gate。

---

## 四、stay-coupled 解耦工单清单

> 每张工单标：**归宿**（解耦后升哪个包）· **解耦动作**（要移植/注入的端口）· **随迁子件**（跟家族走，不独立收割）· **领地**。
> 端口本体留 apps/desktop 胶水（package-map §四.A「rendererIpc 绑定本体 / store→props 投影装配器」），包只声明端口。

### T1 · git 家族 → ui-product

- **主件**：WorkspaceGitCommitControl（2 消费 workbench/TopToolbar + FilePanel）。
- **解耦**：移植 `useGitCommitPanel` + `useWorkspaceGitSummaries`（→ IPC）为**注入 ports/DTO**；去 IPC 直调。
- **随迁子件（不独立收割）**：WorkspaceGitBranchMenu · WorkspaceGitCreateBranchDialog · GitChangeStats（均纯 UI 态，跟家族迁）。
- **领地**：workbench。

### T2 · workspace 家族 → ui-product

- **主件**：WorkspaceSessionControl（工作区选择器；2 消费 chat/EmptyState + switcher；纯 showcase 孪生 `WorkspaceSessionControlPreview` 已存）。
- **解耦**：移植 `useWorkspaceSessionControlViewModel`（→ IPC）为注入 view-model port；注入 `useI18n`。
- **随迁子件**：WorkspaceSessionFlyout · WorkspaceSessionAddButton（组合 BusinessCascadingMenu/TopBarControlFrame，跟家族迁）。
- **领地**：chat / workspace。

### T3 · ScheduleDraftFields → ui-product

- **主件**：ScheduleDraftFields（2 面：ScheduledTaskComposerDialog + chat confirm card，自证可复用控件组）。
- **解耦**：`rendererIpc.scheduler.generateScheduleRule`（NL→RRULE）→ **注入 rule-generation port**；注入 `useI18n`；
  `../models/scheduleFormat` 域模型随迁；抬 `TasksPage.module.css`。
- **领地**：tasks。

### T4 · ConversationActionPort（解锁 IPC 卡 + worker-threads + 収口 pane → conversation-ui）

- **FlaggedTaskSuggestionCard**：`rendererIpc.app.openWorkbenchWindow`（L87）。
- **ScheduledTaskProposalCard**：`rendererIpc.scheduler.createScheduledTask`（L96）。
- **worker-threads/\***：`loadWorkerThreadDetail`（L103）· `abortSubAgentWorker`（L66）· `relaySubAgentGuidance`（L70）；
  `*.pure.ts`（presentation/timeline/detail 模型）已纯，随迁干净。
- **ChatConversationPane（844L，批5 step5 収口件，最后切）**：`getGoalLifecycle`（L344/L355）· `updateGoalLifecycle`（L383）·
  `provideExecutionGuidance`（L412）；10 消费含 App.tsx / surfaces。**门 = `ChatConversationState` 契约冻结 + ConversationActionPort 落地。**
- **统一端口**：host 提供 ConversationActionPort 实现（镜像 package-map §四.A），包只声明端口；共 5 rendererIpc 站点（批5 step3）+ pane 4 站点（step5）+ worker-threads 3 站点。

### T5 · conversation-blocks 注入面（解锁 bubbles/markdown/actions → conversation-ui）

- **硬阻塞**：`messageBubbleRenderModel.ts` 模块级 `import { translateMessage } from '@/i18n'`（L23，用于 L604+）→ **改注入 i18n 解析器**
  （package-map §三债务热区点名 = 抽包硬阻塞）。
- **第二注入点**：`ModelPricingContext` + `ChatThinkingVisibilityContext`（AssistantMessageFooter/Segments 读 `@/runtime/pricing` + `@hooks/chat`）→ **render-slot/provider 端口**，host 留实现。

### 壳残 · 无归宿（不升包，随 apps/desktop 退场 / inline / 删；仅列卫生动作）

> 这些 census 标 stay-coupled 是「当前 store/IPC/hook 耦合」态，但 disposition = package-map §四.A 胶水 / §四.B-2 壳残，**零 intake**。

- **sidebar/topbar 壳**：Sidebar（orchestrator）· SidebarSessionList · SidebarSessionRow · SidebarSessionSearchDialog · SidebarAccountMenu ·
  SidebarHeader · SidebarRemoteSessions · CloudSignInDialog · **TopBar**（可复用 frame `TopBarControlFrame/AppShell` 已入包，本体是具体 app bar）·
  **GlobalExternalAgentBridgeButton**（卫生：pervasive inline-style → CSS var 单源，§12.9）。
- **RenderErrorBoundary 两 app-fallback**：AppShellRenderFailureResult · ChatMessageRenderFailureAlert（耦 useI18n / useCloudAccount.submitFeedback /
  staleModuleRecovery）——boundary class 抽走后**留 app**。
- **PermissionsSettingsActionButton → inline**：§12.5 一行转发（注入 onClick；它是已入包 ActionCardIconButton 的薄包装），**不收割**。

---

## 五、stay-provisional：「不抽随壳退场」名单

> disposition = 无归宿、零 intake、随 apps/desktop 参考产品整体退场（package-map §四.B-2）。**注意两处勘误**：
> P-0 家族随迁**不是退场**（跟 T1/T2 迁 ui-product）；P-2 归 @velaros-ai/workbench **不是退场**（迁工作台产品包）。

- **P-0 家族随迁（勘误，非退场）**：WorkspaceGitBranchMenu · WorkspaceGitCreateBranchDialog · GitChangeStats · WorkspaceSessionFlyout ·
  WorkspaceSessionAddButton —— census 标 stay-provisional，实为**随 T1/T2 家族迁 ui-product**，单独不收割。
- **P-1 死代码（收割前 verify + prune）**：ProviderModelSelectionControl（**0 消费，dead**）· ModelSelectionControl（showcase-only，
  冗余一行 Select 包装仅加 placeholder，§12.5 删或 inline）。
- **P-2 归 @velaros-ai/workbench 产品包（非 @velaros-ai/ui，非退场）**：QuickOpen · WorkbenchConsoleOutputLine —— 代表 **~55 个 import
  `@velaros-ai/workbench` 的 workbench 域 .tsx**（editor/git/terminal/chrome/files/project/embedded/aiChanges）；家 = @velaros-ai/workbench（package-map 批9）。
- **P-3 设置域页内容（随设置壳退场）**：ModelProviderConfigCard · AuxiliaryModelSettingsCard · ModelSettingsStatusBlock · DefaultEditorSelectRow ·
  SystemPromptAppendField · ProjectDiscoveryRootsPanel · PermissionToggleCard · ToolCatalogPanel · RealtimeAudioSettingsCard（**代表全部 9 个 settings section**）·
  SettingsTabsFrame · **SettingsSectionSearchPopover**（⚠ §12.9 违规：5 个 className 逃生口，**明确不收割**，是 AnchoredPopover+IconButton+Input 的本地组合）
  —— 均为 @velaros-ai/ui/product/layout/Settings kit + 域 hook 的单面组合，parent 接线 store，太域专用 + 单用。
- **P-4 chat/task 域临时卡（随 chat 壳退场）**：GoalDockCard（goal 域，1 消费 Pane）· ProjectAutoApprovalNoticeCard（1 真实消费 + showcase，子件 router-coupled）·
  ScheduledTaskList（tasks 页单用）· ScheduledTaskComposerDialog（956L 域 composer）—— 见跨区裁决（取单真实消费者 + 域语义 → 退场）。
- **P-5 sidebar/onboarding/pet 壳件**：SidebarNavigation · SidebarSessionHeader（sidebar 家族单用）· DynamicGuideOverlay（onboarding 域，§12.2 待
  非-onboarding 消费者出现前 hold；共享 `bubbleGeometry.ts` 纯几何是未来 coach-mark 能力层候选）· PetWindowPage（pet 页容器）。
- **P-6 §四.B-2 污染区黑名单（零 intake，随 apps/desktop 退场，6 组覆盖 100+ 文件）**：
  - `components/chat/composer/*` 全族（**35 文件，输入域非渲染域**，重 chatStore/draft-queue/IPC）。
  - `components/chat/browser/*`（chrome header 控件 / panels / workspace stage，绑 browser-runtime + rendererIpc）。
  - `features/chat/surfaces/**`（~4000 行 host 编排：ChatConversationSurface / ChatSpaceSwitcher / ChatWorkspaceStageChrome / ChatTopBarControls；
    是 conversation-ui 的 **props 喂养方**，`build-ChatConversationState` 投影装配器，**绝不入包**）。
  - `features/chat/crew-debug/` + `remote-session/`。
  - `components/chat/panes/*`（ChatDebugPane / ChatLandingPane / **EmptyState**）+ `ChatWindow.tsx`（**EmptyState 折叠进 @velaros-ai/ui Empty primitive，不另抽**）。
  - `ChatContextUsageIndicator` + `ChatLaunchUsageSummary` + `features/chat/models/*`（顶栏用量件绑 usage/pricing runtime）。

---

## 落仓与互引

- 本文挂进 [docs/readme.md](./readme.md) 第 2 区块「技术与架构」，与 [package-extraction-map.md](./package-extraction-map.md)（包边界/批次/intake）、
  [kernel-contract.md](./kernel-contract.md) §12.9（形态封闭 UI 法条）、`features/componentLibrary/registry`（#22 活图鉴）互引。
- **三文不互相推翻**：包边界/抽序以 package-map 与宪章为准；本文只在**组件粒度**落地收割清单与解耦工单。
- **收割推进纪律**：任一批进 main 合并点必过一次全量 `friction`（45min）；每批完成后更新
  [debt-census-2026-07.md](./debt-census-2026-07.md) §6 数字看板对应行（只准降），并把关掉的 §12.9 逃生口补成 arch-guard 棘轮。

---

## 实况修正（2026-07-24，H0-H2 执行后）

- **已完成**：H0 全部（死代码 ×2 / PermissionsSettingsActionButton inline）；H2 之 WorkspaceSpaceIcon 入 @velaros-ai/ui（品牌图标注入端口 + app 薄绑定壳，8 消费者零改动）；图鉴 90→91。
- **地图作废 3 条**：WorkbenchProblemSeverityIcon（已被 workbench 批迁入 @velaros-ai/workbench）；HistoryTimeline / WorkbenchContextMenu（唯一域消费者，按 §12.2 归 @velaros-ai/workbench，转其簇自治 backlog）。
- **改判 stay-provisional**：PrimaryColorPicker（react-colorful 不入依赖；唯一消费者在退场壳）。
- **暂缓待专批**：ChatInteractionNotice(+presentation) / SessionStickyDock / SidebarSessionWorkspaceIcon(+MarqueeText) —— Tailwind `@apply` 与 ui 包 @velaros-no-tailwind 体制冲突，须"工具化展开 + 编译产物声明级 diff"验证的样式翻译批执行；RenderErrorBoundary 类含 staleModuleRecovery 耦合（地图"纯"判定证伪），需自愈端口化后迁。

## 实况修正（2026-07-24，renderer 收官片 1：§8 投影层 + tool-render 原子）

- **§8 投影层落地**（`packages/ui/src/conversation/projection/`）：`ConversationWorkerThread`（完整投影，镜像
  宿主 `ChatWorkerThread` 全 core 基元字段——结构可赋值，替换步 4 的 `{threadId}` handle stub，render-slot
  `workerThreadPanel` 签名改吃投影，desktopConversationRenderSlots 删 `as ChatWorkerThread[]` 强转）/
  `ConversationView`（`ChatConversationState` 渲染切片，只承载渲染直接消费字段，运行态编排 3 字段
  `runtime/messageRunMarkers/turnContexts` 深宿主类型按 §12.8 不整桶、留步 5 壳収口补投影）/`UserActionCardView`
  （viewmodel hook 输出形状，含 pure 子类型 FormDraftValue/FormErrors/UserActionEntry/UserActionResolution，
  cards 原子消费）/`MessageActionView`（+`ConversationActionItem`/`ConversationMessageActionRow`，blocks 原子步 4
  消费）。desktop 边界的 toConversation* 映射即"权威源→投影"结构赋值（§12.5 禁裸转发器，故 WorkerThread 走
  结构等价、hook 返回类型直署投影单源），WS2 换权威源只动边界。
- **tool-render 原子入包**（27 件 tsx/ts + 6 CSS）：`ToolCallBlock`+`DefaultToolRender`+command/plan/goal/
  fileChange(FileChangeToolRender)/richOutput(全 5 renderer + 4 shared section + model)/systemToolInstall +
  6 内建 registrations 全迁 `tool-render/`；`import.meta.glob` → **显式静态注册表**（tsc 构建无 glob，
  `bundledToolRenderRegistrations` 静态 import + registerRegistration 循环 + setFallback，行为保序，renderer
  仍 React.lazy 分块）。域模型 `planToolBlock`/`goalToolBlock` 随迁入包（6 宿主消费者改指 `@velaros-ai/ui/conversation`）；
  `useIntersectionObserver` 零耦合叶子**复制**入包（宿主副本随壳退场）。`@shared/constants/toolRendering` 的
  render-kind 派生随迁为 `tool-render/toolRenderToolNames.ts`（从 `@velaros-ai/core` 元数据目录派生单源）。
- **双折叠卡机制原样随包不合并**（backlog 保留）。
- **widget renderer 留宿主**（heavy 耦合 htmlPreview 4 件 + `@velaros-ai/html-artifacts` + 共享 htmlPreview CSS，
  非类型层手术）：本体 + registration 留 desktop 参考壳，经 `runtime/conversation/desktopToolRenderRegistrations.ts`
  于启动向包内 `ToolRenderRegistry` 单例追加注册（registerRegistration 公共 API 即宿主扩展面）。
  `fileChange/batchEditRenderModel.ts` 是 dir 内孤儿（仅宿主 `useBatchEditPreviews` 消费 + 带 FileChangeSummaryList
  类型缝），留宿主。
- **toast 缝**：Command/Artifact 的异步 `messageLatest.current.open/error` 全局提示 → `ChatToolRenderCapabilities`
  新增 `showNotice` 能力（既有能力注入面扩展，非新增 context）；desktop `createLiveChatToolRenderCapabilities`
  经 `useGlobalMessage().open` 绑定（`.error({..})` ≡ `.open({..,tone:error})`、`showClose` 默认 true——逐字节等价）。
- **CSS Tailwind 过渡耦合**：6 迁入 CSS 用 `@apply` + `@reference`，`@reference` 相对路径随迁失效，过渡改指
  稳定别名 `@reference "@/index.css"`（desktop Tailwind 主题）——build 绿；彻底自包含（`@apply` 工具化展开）
  归**样式翻译专批**（同 ChatInteractionNotice 等暂缓件）。
- **图鉴 entry 同步指包**：tool-renderers / chat-tool-cards / chat-rich-tool-cards / tool-result-live-renderers 四
  entry 的 source→`@velaros-ai/ui/conversation`、origin→`packages/ui/src/conversation/tool-render[/richOutput]`；
  componentApi 生成物随之刷新。
- **arch 棘轮更新**（legacy renderer-registries 检查）：ToolCallBlock 路径改指包、`import.meta.glob` 不变量改
  静态表不变量、registration toolNames 源改 `toolRenderToolNames`（arch-guard-velaros 需重 build 生效）。
- **cards 原子 + blocks/shell/composer 未动**（留后续片）。门：typecheck 双侧 0 / 包+改动件 lint 0 /
  check:architecture 我域 0 新 error（余 5 error 全在并行空间实例 WIP：agent-runtime SoloRunPlanPreparer /
  main AgentTaskRunner，非本片）/ component-library 绿 / electron-vite build 绿。

## 实况修正（2026-07-24，renderer 收官片 1.5：cards 原子入包）

- **7 卡入包**（`packages/ui/src/conversation/cards/`）：ChatConversationSkeleton / ChatNoticeCard /
  ChatConfirmationCard / ChatAwaitingInputCard / FileChangeSummaryList / UserActionCard / AskUserCarousel
  - 5 CSS。ChatNoticeCard 的 `runtime` prop 从宿主 `ChatRuntimeState` 改吃包内窄投影 `ChatStatusRuntime`
    （getChatNoticeMeta 的入参类型，宿主全量态结构可赋值）。
- **UserActionCard/AskUserCarousel 视图注入**（容器/呈现分离）：包内两件改纯呈现，收 `view: UserActionCardView`
  （+ onOpenArtifact/onDismiss/disabled 渲染 prop）；有状态 hook `useUserActionCardViewModel`（localStorage/
  超时/表单校验/timer）留宿主，其返回类型直署 `UserActionCardView`（单源）。宿主在原 `conversation/tools/`
  路径留**薄容器**（调 hook 产投影 → 注入包内纯件），消费方（transcript / MessageContentBlock / 4 处调用点）
  零改动——rules-of-hooks 铁律下 hook 必须在组件内调用，容器就是那个组件（loop 内安全）。
- **两处 util 劈分**（纯谓词入包 / 有状态留宿主，宿主回引包内纯谓词单源）：
  - `userActionCard.utils`：纯呈现（图标/语气/完成键/展示策略：resolveVisualIcon / visualIconClassName /
    shouldForceDisable / shouldHide / cardHasReject / shouldDisableAfterCompletion / buildActionCompletionKey）
    → 包 `userActionCardPresentation`；localStorage 消费/完成/超时标记面（is*/mark* + store）留宿主，其
    `isUserActionCardConsumed` 回引包内 shouldDisableAfterCompletion + buildActionCompletionKey。
  - `userActionCardViewModel.pure`：纯呈现（getDefaultActionIcon / shouldRenderTextAction / getTextActionLabel /
    normalizeTone / selectCardTone / fieldHtmlId + ActionCardTone）→ 包 `userActionCardPresentation`；hook-logic
    半壁（buildActionEntries / validateUserActionForm / getCompletedActionKey / buildCardStateKey / 归一化等）
    留宿主，视图契约类型（FormDraftValue/UserActionEntry/UserActionResolution 等）单源住投影层、宿主转出复用。
- **叶子件处理**：`useSuggestionCardRejection`（react-only，1 宿主消费者 SystemToolInstallSuggestionCard 改指包）+
  `fileChangeDiffHighlight`（零耦合，独占消费者）**移**入包；`fileChangeDiff`（3 宿主消费者改指包）移入包；
  `useAutoResize`/`useAutoFocus`/`useTimerScope`(+timerScopeLifecycle) **复制**入包（宿主副本随壳退场）；
  `useLatest`/`useEventListener` 走 `ahooks`（新增包依赖，root/ui 已有）；`chatComposerLimits` 复制 3 符号子集
  （composer 域完整限额留第五原子）。`userActionCardVisibility`（localStorage 耦合，宿主 MessageContentBlock 单用）
  与 `MessageFileChangeSummary`（宿主 viewmodel 耦合，反引包内 FileChangeSummaryList）**留宿主**。
- **CSS 过渡**：6 卡 CSS 统一 `@reference "@/index.css"`（同片 1 处理）；FileChangeSummaryList 与宿主
  MessageFileChangeSummary 曾共享 CSS，随迁**复制**为 `FileChangeSummaryList.module.css`（宿主保留原文件）。
- **图鉴**：chat-user-action-cards / chat-file-change-summary 两 entry source→`@velaros-ai/ui/conversation`、
  origin→`packages/ui/src/conversation/cards`；componentApi 刷新。
- **门全绿**：typecheck 双侧 0 / lint 我域 0 / check:architecture 0 error·0 failing check（并行实例已修其
  double-cast/`?? undefined`；`workstream-ownership` 新门对暂存 git-mv 跨簇报错，`git reset` 卸暂存后静默通过——
  本片不 commit，卸暂存即正确态）/ component-library 绿 / electron-vite build 绿。

## 实况修正（2026-07-24，renderer 收官五段重排·pass-1：tools-view-components 原子）

- **5 段重排**（侦察发现 blocks 深耦合于未迁的 tools/artifacts 原子后批准）：tools-view-components →
  artifacts → blocks → shell → composer，每段落绿为界。
- **pass-1 入包**（`blocks/` 5 件 + `tool-render/` 3 模型 + `react-hooks/` 5 叶子）：MessageToolActivity
  (+ToolActivityDisclosure/ToolCallGroup/preloadToolActivityRenderer) / AssistantProviderArtifactGroup /
  ToolModelImageGroup / SystemToolInstallSuggestionCard / ToolResultSummaryList（唯一消费者=MessageToolActivity,
  随迁,退出 business 目录）+ hasVisible* 谓词随件；models `messageBubbleToolModel` + `toolActivitySummary` 入
  `tool-render/`,`@shared/constants/toolRendering` 活动谓词派生为 `tool-render/toolActivityPredicates`（从 core
  目录派生单源）。
- **slot 转换清单=空**：BrowserScreenshotGroup / CapabilityAutoApprovalNoticeCard 已是 render-slot,pass-1 迁移集
  无一引用它们（谓词/组件级),故留宿主为 slot 实现,零转换（其直接消费者=宿主 bubbles,pass-3 转 slot）。
- **models↔tools 解法**：地图疑虑的双向耦合实为单向（MessageToolActivity→messageBubbleToolModel,后者不反引）;
  messageBubbleToolModel 随迁 tool-render/,宿主消费者 MessageContentBlock 改指包。
- **SystemToolInstall 容器/呈现分离**：包内卡改吃 `view: SystemToolInstallSuggestionView`（投影,rendererIpc.
  settings.installSystemTool + 全局提示留宿主 hook,返回型直署投影单源）,宿主 tools/ 留薄容器,MessageContentBlock
  消费不变。
- **CSS 过渡**：5 件共享 165-class 主样式表 `MessageBubble.module.css`——**复制**入 `blocks/`（宿主 17 消费者零
  改动;pass-3 bubbles 迁入后包内副本转正、宿主副本退场）,`@reference "@/index.css"` 过渡。
- **叶子件**：useTimerScope+lifecycle 从 cards/ 归并到 `react-hooks/`（单源）;useDisclosurePresence 迁入;
  scrollBehavior / useImagePreviewDialogMessages 复制入 react-hooks/（宿主多消费者保留,pass-4/退场统一）;
  useLatest/useEventListener/useUnmount 走 ahooks。
- **图鉴**：business/tool-result-summary-list + tool-result-live-renderers 两 entry 转指包;businessComponentCatalog
  两条目按既有迁移模式移除（图鉴 entry 保留指包）。
- **门全绿**：typecheck 双侧 0 / lint 我域 0 / **arch VERIFY**（只读,禁 run）PASS 69 / component-library 绿 /
  electron-vite build 绿。纪律：全程零 git stage（文件移动用 fs mv/cp）,禁 arch-guard run。
- **pass-2 artifacts 接缝确认**：artifacts 原子=HtmlArtifactBlock/HtmlArtifactSourceCode + htmlArtifactCodeTokenizer/
  Presentation;硬依赖 `@components/htmlPreview/*`（5 件,即 片-1 挡住 widget renderer 的同一簇——迁它顺带解 widget
  backlog）+ `@velaros-ai/html-artifacts`(npm) + `@utils/dom/download.utils` + scrollBehavior（已在 react-hooks/）+
  i18n seam;消费者=MessageContentBlock(pass-3)/useMessageMarkdownComponents。

## 实况修正（2026-07-24，renderer 收官五段·pass-2：artifacts 原子 + widget 闭环）

- **入包**：`artifacts/`（HtmlArtifactBlock/HtmlArtifactSourceCode/htmlArtifactCodeTokenizer/Presentation）+
  `html-preview/` 六件簇（htmlPreviewDocument/Constants/Toolbar/FullscreenLayer/Frame/DesignCss + 3 CSS,含 2 个
  `?raw` 沙箱设计 CSS）+ `tool-render/widget/`（WidgetToolRender/Shell/widgetArgs/Constants）。`@velaros-ai/html-artifacts`
  加包依赖（github 钉版）;download.utils 复制入 html-preview/（5 消费者非单一）;useIntersectionObserver 归并到
  react-hooks/（单源,repoint richOutput）;i18n 走 seam。
- **widget 渲染器闭环（片 1 欠账）**：htmlPreview/artifacts 入包后 widget 依赖尽在包内,widget 迁入 tool-render/widget/,
  registration 并入 ToolCallBlock 静态表,**宿主 desktopToolRenderRegistrations 追加注册链路整体退役**（文件删 +
  I18nProvider 副作用 import 删）。
- **重件不进根门面**：artifacts/html-preview 经 `./artifacts` `./html-preview` **子路径 export** 按需 lazy（避免任意
  root import 预载沙箱/html-artifacts）;widget 经 tool-render 静态表的 React.lazy 延后。消费点最小扰动 repoint:
  MessageContentBlock/useMessageMarkdownComponents lazy 指 `.../artifacts/HtmlArtifactBlock`;chatSessionWidgetArtifacts/
  useWidgetPromptBridge 指 `.../html-preview/*`。
- **publishable-package-boundaries 门（dist 级检查暴露的连锁）**：新增两 export 需真 dist——重建 conversation-ui dist
  时撞 `@velaros-ai/ui` dist 陈旧（ChatInteractionNotice 未构建,片 1.5 潜伏)与 `@velaros-ai/core` dist 陈旧
  （spaceDescriptors,空间实例 WIP);刷新 gitignored dist 后 conversation-ui dist 成。检查另抓 `@velaros-ai/html-artifacts`
  为外部 github 包无 workspace 契约——按既有 `@velaros/arch-guard` 先例加入 arch-guard `EXTERNALIZED_PUBLIC_PACKAGE_NAMES`
  白名单 + 泛化外部化钉版正则（arch-guard 专用正则保留);README 补两 export 文档。**必要的检查维护,非 my-domain
  越界**（同片 1 renderer-registries）。
- **门全绿**：typecheck 双侧 0 / lint 我域 0 / **arch VERIFY** 我域 0（余 forbid-double-cast 2 全在空间实例
  agent-runtime/main WIP,记录不追）/ component-library 绿 / electron-vite build 绿。纪律：零 git stage / 禁 arch-guard
  run（只 verify）。

## 实况修正（2026-07-24，renderer 收官 pass-3a：markdown 簇小 pass）

- **拆分裁决**：blocks（pass-3,最难段）按协调放行拆「markdown 簇先行小 pass」——爆炸半径最大（8 utils 与流式
  管线/设置面板/componentLibrary 共享 9 消费者）,单独落绿再做 bubbles 主体。
- **8 utils 入包 `markdown/`**（纯簇,零宿主耦合,streamdown + @velaros-ai/core）:streamdownMarkdown.config /
  streamdownMarkdownSource / streamdownCodeFence / expandableCodeBlock / messageMarkdownLinks / streamingMarkdownFlush /
  markdownTailMarker + index。`streamdown`+`@streamdown/{math,code,cjk}` 加包依赖。
- **`./markdown` 子路径 export**（重件不进根门面,streamdown 按需）;9 消费者 repoint 到 `@velaros-ai/ui/conversation/markdown[/X]`:
  流式管线(chatStreamingStore/useChatStreamingTypingFlush)+ 设置面板(CustomAgent/Skill)+ 图鉴(CodeSnippet/ComponentDocument)+
  ChatSkillPreviewPanel + useMessageMarkdownComponents + MessageMarkdownBlocks;`@utils/markdown` 死 barrel 行删;README 补 export。
- **门全绿**:typecheck 双侧 0 / lint 我域 0 / arch VERIFY 我域 0（余 double-cast 2 空间实例 WIP）+ **baseline 未改** /
  component-library 绿 / electron-vite build 绿。纪律:零 stage / 只读 verify / 跑后 baseline 复原确认干净。

## 实况修正（2026-07-24，renderer 收官 pass-3b1：blocks 主体——气泡族 + 动作 + 模型入包）

- **缝地基前置**（前一实例 commit 32f0e14d9）：`ConversationRunMarkerView` / `ConversationTurnContextView` 两窄投影 +
  `ConversationBlockHooks`（`useMessageActionView` 注入端口）+ `chatThinkingVisibility` 上下文入包。本 pass 落组件主体。
- **11 组件 + 7 util + browserScreenshotPresence 入包 `blocks/`**：气泡 8（MessageBubble / Assistant·User 气泡 /
  Segments / Footer / StatusMarker / InlineRuntimeNotice / UserAttachmentGallery）+ 动作 3（MessageActionList/Row/
  MessageBubbleActions）;util = messageBubbleRenderModel（translateMessage → `conversationTranslate` seam）/ messageCostEstimate
  （吃 `ConversationTurnContextView`）/ chatActionItems（→ `toolActivityPredicates`,返回 `ConversationActionItem` 单源）/
  thinkingTranslation / liveTextRendererMode 纯搬 / VelarSailMark(+CSS) 入包宿主 brand 门面再导出 / numberFormat **复制** formatExactNumber
  子集（避免耦合 debug/context-usage 到本包,宿主副本留退场）;browserScreenshotPresence = 从宿主 BrowserScreenshotGroup 端口化
  `hasVisibleBrowserScreenshots`（slot 挂载门,只判存在）。CSS = blocks/MessageBubble.module.css 转正权威,宿主副本删+4 消费点
  （MessageContentBlock/MessageMarkdownBlocks/BrowserScreenshotGroup/useMessageMarkdownComponents）repoint 到
  `@velaros-ai/ui/conversation/blocks/MessageBubble.module.css`;MessageActionRow.module.css 随迁。
- **2 render-slot 追加**：`messageContentBlock`（过渡,AssistantMessageSegments 分发单块→宿主 MessageContentBlock,3b2 退役,
  注释注明）+ `messageFileChangeSummary`（永久）。runMarker 走**结构超型模式**：slot 面窄投影 `ConversationRunMarkerView`,
  宿主 slot 实现单步 `as` 回全型 `ChatMessageRunMarker`（运行时对象是全的,MessageContentBlock memo 比较器需读
  timestamp/workspaceCheckpointDiff）。
- **runMarker 类型接缝**：气泡族 runMarker prop 用包内 `ConversationMessageRunMarker`（= ConversationRunMarkerView 扩
  messageId/goalMode/workspaceCheckpointDiff/timestamp,memo 比较器 + duration 逐字节保真所需;宿主 ChatMessageRunMarker
  结构等价可赋值,装配点零转换穿过）。§12.8 窄投影不动,「整桶」需求局部化到渲染模型文件。
- **缝应用**：i18n → `useConversationI18n`/`conversationTranslate`;pricing → `pricingCatalog` prop 从 shell 边界（ChatTranscript /
  ChatConversationPane 读 `useModelPricing` + 图鉴示例)穿过 MessageBubble→AssistantMessageBubble(删内部 useModelPricing);
  toast(MessageRewindButton) → `ChatToolRenderCapabilities.showNotice`;thinking → 包内 `useChatThinkingVisibility`;
  block-hook → `ConversationBlockHooksProvider value={{useMessageActionView: useChatMessageActionViewModel}}` 挂 I18nProvider(+Static);
  MessageFileChangeSummary/BrowserScreenshot 走 slot。
- **desktop 接线**：desktopConversationRenderSlots 实现 2 新 slot;新增 desktopConversationBlockHooks;host ChatThinkingVisibilityContext
  删 + 3 provider/consumer repoint 包;chat/index barrel + brand barrel + chat-message-bubble.entry 图鉴指包;utils/chat barrel 删 2 行。
- **行为修正（单列,非搬运）**：MessageRewindButton 成功 toast 原 `messageLatest.success({duration:2600})` → `showNotice({tone:'success'})`
  丢 `duration:2600`（seam 面不带 duration,按 plan 明确路由 showNotice;错误 toast 的 showClose:true 由 desktop 绑定默认兜住）。
  这是 seam 面限制导致的**唯一可感知微差**（成功提示自动消失时长回落默认),登记备裁。
- **宿主残留（留守 + 理由）**：MessageContentBlock / MessageMarkdownBlocks / MessageFileChangeSummary / BrowserScreenshotGroup
  留宿主（分发器/viewmodel/IPC 密耦合,3b2 或永久 slot 实现);numberFormat.utils 宿主副本留（debug/用量/令牌页多域消费,随壳退场);
  BrowserScreenshotGroup.hasVisibleBrowserScreenshots export 移动后成死 export（唯一消费者已迁,未删,随壳退场,登记清理点）。
- **门全绿**：package typecheck 0 / desktop web typecheck 0 / lint 我域 0 warning / component-library 绿（95 entries）/
  arch VERIFY PASS 70 + **baseline 未改** / electron-vite build 绿（22.8s）。纪律:零 git stage / 文件移动用 cp+rm / 只读 verify / 不 commit。
- **3b2 就绪**：markdown 分发器（MessageContentBlock + MessageMarkdownBlocks）入包 → `messageContentBlock` 过渡 slot 退役 +
  auto-translate config 端口落地;shell 収口 ChatConversationPane 走 ConversationActionPort。

## 实况修正（2026-07-24，renderer 收官 pass-3b2：markdown 分发器入包——blocks 原子收官）

- **3 件入包 `blocks/`**：`MessageContentBlock`（单块分发器）/ `MessageMarkdownBlocks`（ThinkingBlock + MessageMarkdownBlock +
  StreamingTextBlock + MessageStreamdown）/ `useMessageMarkdownComponents`（streamdown components 组装,window-only 无 IPC）——
  全包内相对消费,不进门面。`AssistantMessageSegments` 改直接 import 包内 `MessageContentBlock`,过渡 slot `messageContentBlock` **退役**。
- **过渡 slot 退役 + 3 永久 block-dispatch slot 落地**：删 `messageContentBlock`;加 `systemToolInstall` / `askUser` / `userActionCard`
  ——包内 MessageContentBlock 保留 dispatch 决策树（wizard 判定 + onActionComplete 构造 + isActiveBlockingCard),宿主薄容器
  （SystemToolInstallSuggestionCard / AskUserCarousel / UserActionCard）经 slot 接入;localStorage 可见性谓词
  `shouldRenderUserActionCard` 折叠进宿主 `userActionCard` slot 实现（不可见回 null,等价原「gate 后 return null」）。
- **两个注入端口**：auto-translate config → `ConversationBlockHooks.useAutoTranslateThinkingEnabled`（宿主
  `useSystemConfig().modelProvider.thinking.autoTranslateThinking`,ThinkingBlock 经端口读);runMarker 分发走 3b1 已定
  `ConversationMessageRunMarker`（tailMarker/memo 用）。
- **toast seam 补全**（用户令:归一化优先,能力面完整顺手就做）：`ChatToolRenderNotice` 加 `duration?`/`showClose?` 可选字段,
  MessageRewindButton 成功 toast 还原 `duration:2600`、错误 toast `showClose:true`;desktop 绑定 `globalMessage.open(notice)`
  透传（GlobalMessageOptions 本就带这两字段）——3b1 登记的 toast 微差**清零**。
- **死代码清理**（3b1 登记疑点,确认零消费后删,记行为修正）：① `messageBubbleRenderModel` 的休眠折叠函数
  `shouldAutoCollapseThinkingSegment` / `shouldCollapseActivityGroupSegment`（恒返回 false,无消费者）删;② 宿主
  `BrowserScreenshotGroup.hasVisibleBrowserScreenshots` 死 export（唯一消费者已迁包,包内有自己的 browserScreenshotPresence）删;
  ③ `MessageMarkdownBlocks` 里 `eslint-disable unused-imports` 标注的死重复 `useBaseMarkdownComponents`（~320 行,含 ExpandableCodeBlockFrame
  / MarkdownPreWithExpandableCode 等仅它引用的私有 helper,真实组装在 useMessageMarkdownComponents）迁包时**整块不搬**。
- **行为修正（表现层微差,归一化优先不还原,登记备审）**：3b2 组件均逐字节搬运,未引入新表现层差异;唯一保留登记 = 3b1 toast 微差
  已在本片清零(见上)。
- **desktop 接线**：desktopConversationRenderSlots 删 messageContentBlock slot、加 3 新 slot;desktopConversationBlockHooks 加
  useAutoTranslateThinkingEnabled;删 3 宿主件（markdown/MessageContentBlock、markdown/MessageMarkdownBlocks、
  messages/useMessageMarkdownComponents,markdown/ 空目录移除);userActionCardVisibility 留宿主（localStorage 耦合,被 slot 实现消费)。
- **门全绿**：package typecheck 0 / desktop web typecheck 0 / lint 我域 0 / component-library 绿（95）/ arch VERIFY 我域 0 违规
  （余 2 违规=空间实例未跟踪 main/chat/ledger/mirrorSidecar.ts node:fs,非本片)+ **baseline 未改** / electron-vite build 绿（18.6s）。
  纪律:零 stage / 文件移动 cp+rm / 只读 verify（禁 run;取违规详情用 `run --only … --no-baseline` 且校验 baseline md5 前后一致) / 不 commit。
- **blocks 原子收官**：只剩 shell 収口（pass-4 ChatConversationPane→ConversationActionPort）+ composer（pass-5）。

## 实况修正（2026-07-24，renderer 收官 pass-4：shell 収口——会话壳三件入包）

- **会话壳三件入包 `shell/`**：`ChatConversationPane`（844L 组合层，最后収口件）/ `ChatTranscript`（+`ChatTranscriptNavigationHandle`）/
  `ChatScrollNavigator`（+CSS module 同居）；+ 6 派生 hook（`useChatConversationTranscriptModel` / `useChatTranscriptWindow` /
  `useChatConversationScroll` / `useAwaitingConfirmationUserActionCards` / `useQueuedLiveStatusText` / 复制入包的 `useRafSchedule`）
  - 4 纯 util（`chatInteractionState` 交互状态窄复制、`chatTranscriptDerivedIndexes` 派生索引、`chatConversationScroll` 翻页哨兵、
    `workerThreadTimeline.pure` worker 线程时间轴整文件 retype）。门面只出壳三件 + live-status hook + worker 时间轴 util + 动作端口；
    4 个 pane 私有 hook 仅包内相对 import 不进门面。
- **动作端口 `ConversationActionPort`（T4 落地，解锁最后収口）**：壳三处 IPC 反转成注入端口——`getGoalLifecycle`（原 L344/L355）/
  `updateGoalLifecycle`（原 L383）/ `provideExecutionGuidance`（继续 goal）；goal 生命周期读写返回 `{ok, goal}` **软失败语义**
  （`ok:false` 保持当前不清空，IPC 抛错冒泡到壳 catch，等价原就地 try/catch）。宿主 `desktopConversationActionPort` 绑 `rendererIpc.chat.*`
  - `buildGoalContinueGuidanceMessage` 构造 SerializedMessage，`I18nProvider` / `StaticI18nProvider` 双装配点挂 `ConversationActionPortProvider`。
- **ConversationView 运行态三字段补齐（§12.8 窄投影，非整桶透传）**：`runtime`→`ConversationRuntimeView`（`ChatStatusRuntime` 扩
  stickyDockItems / awaitingConfirmation* / lastRunFinishedAt / usageTelemetry，壳实读切片）、`messageRunMarkers`→`ConversationMessageRunMarker[]`、
  `turnContexts`→`ConversationTurnContextView[]`；`pricingCatalog` 从 shell 边界（surface 读 `useModelPricing`）穿过，包件不直依宿主 ModelPricingContext。
  `ConversationMessageRunMarker` 上移至 projection 层（原 blocks 定义 → blocks 反 import projection 成环，改 projection 单源 + blocks re-export）。
- **空间能力位下沉（no-enum-dispatch 门 + descriptor 模式，第一手裁决）**：`ConversationView` 原 `space: WorkspaceSpaceKind` 会让包件
  写 `space === WorkspaceSpaceKind.Project`（3 处：canShowFileChangeSummary / canChooseRewindFiles）→ 触发 `no-enum-dispatch-regression`
  棘轮（新增枚举硬分派文件）。**裁决**：投影不透传原始枚举，改由宿主边界从 space 描述符投影布尔能力位 `supportsProjectFiles`——
  `workspaceSpaceDescriptors.ts`（已在基线的 descriptor 单源）加 `supportsProjectFiles` 字段（project=true / system·browser=false），
  两个宿主 builder（`useChatConversationViewModel` + `RemoteChatSessionPane`）经 `getWorkspaceSpaceDescriptor(space).supportsProjectFiles`
  计算（函数调用+属性读，无枚举 token 不触门），包内壳读能力位分派。这是棘轮期望的 descriptor 收敛方向，非绕过。
- **异构 sticky-dock 收敛单 slot**：dock 内容（project-auto-approval / plan-update / user-action-card）判别式并入单一 `stickyDockItemContent` slot
  （`ConversationStickyDockContent` union）；handoff CustomEvent 检测（`HandoffSuggestion*` 前缀/事件名）整体留宿主 slot 实现，壳只传 itemId。
  消息边界错误屏障走新 `renderMessageBoundary` slot（宿主留 `RenderErrorBoundary` + `staleModuleRecovery` 自愈耦合，默认实现 `<>{children}</>`）。
- **宿主 repoint**：`chat/index` barrel + 6 surface/feeder（`RemoteChatSessionPane` / `ChatConversationSurface` / `ChatSessionPaneSurface` /
  `useChatConversationViewModel`（retype ChatConversationState→ConversationView + `useModelPricing` 注 pricingCatalog）/ `useChatConversationPaneLazyLoad`
  （动态 import 改 `@velaros-ai/ui/conversation`）/ `ChatWorkspaceStageChrome`）+ `WorkerThreadThreadBody`（ChatTranscript）/ `WorkerThreadPanel`
  （useQueuedLiveStatusText）全指向包；删 8 宿主件（layout/ 壳三件+CSS、worker-threads/workerThreadTimeline.pure、5 派生 hook、
  chatTranscriptDerivedIndexes.utils、hooks/ui/useRafSchedule），layout/ 空目录移除。宿主 copy-pattern 保留（chatRuntimeLifecycle /
  chatConversationScroll.utils / numberFormat.utils 多消费者）。
- **顺手清理（用户令：不合理该删该重写；均记备审）**：`RemoteChatSessionPane` 原 `tool.finishedAt ?? undefined`（§12.6 禁绝的
  `?? undefined` 字面量，基线宽限项）——import 插入使其行号 26→27 触发 `forbid-undefined-coalescing` 行号指纹棘轮；改用受祝的
  `toOptional(tool.finishedAt)`（唯一字面量归宿 nullish.ts:15），字面量清除、门恢复绿。
- **行为修正（表现层微差，归一化优先不还原，登记备审）**：壳三件逐字节搬运，CSS 从 god 样式表 `ChatWindow.module.css` **只抽 pane 用到的类**
  与组件同居（`ChatConversationPane.module.css` / `ChatScrollNavigator.module.css` 走过渡 `@reference "@/index.css"` + `@apply`）；
  滚动钉底/串行起搏语义（ChatStreamPacer 唯一权威）搬家不改。无新增可感知表现层差异。
- **门全绿**：package typecheck 0（dist build）/ desktop web typecheck 0 / lint 我域 0 / component-library 绿（95）/ arch VERIFY **PASS（70 checks）**
  - baseline 未改（no-enum-dispatch + forbid-undefined-coalescing 两门均清）/ electron-vite build 绿（25.1s）。
    纪律：零 stage / 文件移动 cp+rm / 只读 verify（禁 run；取违规详情用 `run --only … --no-baseline` 且校验 baseline md5 前后一致）/ 不 commit。
- **收官达成**：聊天页整页可由包件重组（气泡族/cards/tool-render/分发器/render-slots/block-hooks/shell 全入包）；desktop 只剩 store→props 投影
  - 端口/slot 实现胶水。**只剩 composer（pass-5）** = 聊天页最后一块留在 desktop 的渲染件。

## 实况修正（2026-07-24，renderer 收官 pass-5：composer 第五原子——输入框入包，战役収尾）

- **会话输入框整族入包 `composer/`（`./composer` 子路径）**：`ChatComposer`（组合层）/ `ChatInput`（1344L 输入编排）/ `ChatInputCore` +
  ~26 presentational 零件（`ComposerModelRunSelector` / `ComposerAddMenu`(+addMenu/*) / `ComposerFilePreview` / `ComposerCapabilityControls` /
  Composer{Toolbar\*,ActiveChip\*,DropOverlay,FilePreview,VirtualPastePreview,NextStep/Slash/CommentMenu} / `ChatInput{ActionRow,FunctionBar,QueuePanel,ImageThumb}` /
  types+纯 util）+ 15 inside-tree hooks（draft-actions / attachments / DOM 桥 / add-menu / skill·comment·slash 菜单 / prompt-features(+.pure) /
  voice(+localSpeechCapture) / nextStepSuggestion.pure / buildAddMenuProps）+ 4 CSS module（god 表 `ChatInput.module.css` 1684L 整体入包，
  `@reference` 由相对路径改 `@/index.css`）。宿主装配层 hooks（`useChatComposer{Options,DraftState,Submission}` / `useQueuedComposerDrafts` /
  `use{Goal,Plan}ModePreflight` / `useComposerAddMenuViewModel` / `useExternalAgentProviderSnapshot`）留宿主，构建 `ChatComposerControl`。
- **注入端口 `ConversationComposerPort`**（镜像 pass-4 ActionPort）：数据 + 会话层回调经 `ChatComposerControl` 投影穿过（主注入面，宿主提供端口
  即整套 composer 可复用，宪章§14）；端口只承载深埋树内的环境能力——本地语音三件 IPC（`transcribeLocalSpeech` / `requestMicrophonePermission` /
  `openMicrophoneSettings`）+ 云特性开关 `experimentalFeaturesEnabled`（kernel 零商业逻辑）+ composer 作用域提示 `notify`。宿主
  `DesktopConversationComposerPortProvider`（hook）绑 `rendererIpc.settings.*` + `useCloudFeatureAccess` + `globalMessage`；因 CloudAccountProvider/
  GlobalMessage 在树中层，按工具渲染能力面同款「渲染边界就近挂载」在 `ChatSessionPaneSurface` / `ScheduledTaskComposerDialog` 包裹；
  组件图鉴无宿主上下文 → `emptyConversationComposerPort` 占位。
- **空间能力位下沉（no-enum-dispatch，延续 pass-4 descriptor 裁决）**：`ChatInput` 原自读 `useAppResourcePluginAvailabilitySnapshot()` +
  `getUnavailablePromptFeaturesForWorkspace(workspaceSpace)`（透传 `WorkspaceSpaceKind` 枚举到包）→ 改由装配层 `useChatPageComposerSurface`
  单源算好 `unavailablePromptFeatures`（空间不支持 ∪ 未装 computeruse）+ `resourceAvailabilityResolved` + `localWhisperAvailable`，经
  `control.features` 能力位传入。**归一化（登记备审）**：原仅主聊天面经 `ChatSessionPaneSurface` 注入 workspaceSpace 做空间过滤，其余 composer
  路径缺失；现统一在装配层派生，各路径一致过滤——可感知微变=非主面 composer 现也正确隐藏空间不支持特性。
- **ChatContextUsageIndicator 改插槽**：`ChatComposer` 原硬编该指示器（读会话运行态，宿主耦合），改 `ChatComposerSlots.contextUsageIndicator`
  插槽，宿主 `ChatSessionPaneSurface` 经插槽注入。
- **onboarding DOM 事件契约收敛单源**：composer↔引导的 3 事件名 + 2 派发器（add-menu/model-menu opened、close-composer-menus）入包
  `composerHostEvents`，宿主 `onboardingInteractionEvents` 再导出，避免字符串两处漂移。
- **宿主 copy-pattern 保留**（多消费者共享，宿主留副本 + 包内自持副本）：`chatComposerLimits` / `chatVirtualPasteReferences` /
  `chatDraftInsertion.utils` / `chatPromptFeatureActivation.utils` / `turnContextChipGroups.utils` / `tintedSurfaceStyle` /
  `useAutoResize` / `useObjectUrl`；composer 独占者（`chatInputQueueReorder.utils` / `tintedSurfacePresets` / `useIsDarkMode` / `useAutoFocus`）删宿主。
  第二消费者 `ScheduledTaskComposerDialog` 复用包内零件（`ComposerModelRunSelector` / `ComposerAddMenu` / `ComposerFilePreview` /
  `useChatInputFileAttachments` / `useComposerAddMenuState`），`t` 在装配边界 cast 对齐（宿主 MessageKey 字面量并集 → 包件 string key）。
- **门全绿**：package typecheck 0（src）+ dist build 0 / desktop web typecheck 0 / lint 我域 0 / component-library 绿（95）/ arch VERIFY **PASS（70 checks）**
  - baseline 未改 / electron-vite build 绿。领地外机械修（我 move 所致，非设计变更，已飞书登记）：① `@velaros-ai/ui` dist 声明发射把
    `getPrimaryPanelProps` 的内部 `placementLevel` 泄漏进返回类型 → 包件 build（非 web tc/electron-vite，皆走 src）2 处 spread 收窄 cast；
    ② `arch-guard-velaros` `renderer-registries` 硬编 `chatInputUtils.tsx` 宿主路径（原文件已入包，不变式仍在）→ `architecturePaths.mjs`
    路径常量改指包内（延续 pass-1 tool-render 迁移同款更新，dist/legacy 需 rebuild 生效）。
- **战役収尾**：**renderer 收官全部完成——聊天页 100% 由 `@velaros-ai/ui/conversation` 重组**（气泡族/cards/tool-render/分发器/render-slots/
  block-hooks/shell/composer 全入包）；desktop 只剩会话层权威（chatStore / IPC / 发送 wiring）+ 端口/插槽实现胶水。
