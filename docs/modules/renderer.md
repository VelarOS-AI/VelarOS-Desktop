# Renderer

## 模块范围

- Host/Shell 代码目录：`src/renderer/src/**`
- 官方 Mod UI：`src/mods/<id>/renderer/**`，由 `renderer/contribution.ts(x)` 声明并从
  `renderer/index.ts` 注册；无 UI 也必须显式注册空贡献
- 上游：renderer IPC contract、shared contracts
- 下游：用户界面、hooks、feature state
- 规则文档：[../renderer-rules.md](../renderer-rules.md)
- 前端开发速查（命令、别名、CI 范围）：[../frontend-development.md](../frontend-development.md)

## 职责

- 展示桌面产品 UI。
- 管理 chat、settings、tasks、archive、profile 等页面状态。
- 展示账户、设备、软件永久免费状态、Velar 模型服务授权状态与本地 Token 用量；未获后台授权的用户只使用自带密钥或本地模型，获授权用户的 Velar 选择器只展示五个档位。
- 消费 main 进程 stream event 和 IPC result。
- 维护 renderer-only UI 状态、组件和 hooks。
- 通过 renderer 注册表组合当前已交付 Mod 的页面、surface、组件与 hook adapter。
- 从 `src/mods/identityCatalog.ts` 校验官方 renderer contribution 闭集；不导入会物化
  manifest/bindings 的 `src/mods/catalog.ts`。
- 官方 Mod 的界面只在它接回当前 Platform 后出现（`src/mods/identityCatalog.ts` 的
  `isDesktopModConnected`）；Scheduled Tasks 正式发行默认不携带，Shell 必须把其 contribution
  缺席视为正常状态。
- 设置里的「插件」是独立顶层 tab，展示 CodeGraph、MarkItDown、Computer Use
  runtime 与 Whisper 等需下载的资源插件；不与「扩展」分区混成同一生命周期。

## 不负责

- 不直接依赖 `src/main/**`。
- 不推导 execution 业务状态。
- 不绕过 preload 调 IPC。
- 不把业务规则写进展示组件。
- 不在 `src/renderer/src` 重建 System、Project、Browser、Scheduled Tasks、Agent Engines 或 Web Agent
  Bridge 的私有业务目录；这些实现属于对应 `src/mods/<id>/renderer`。
- 不包含支付、订阅、充值、兑换码或商业权益逻辑。

## 入口文件

- `src/renderer/src/main.tsx`
- `src/renderer/src/App.tsx`
- `src/renderer/src/pages/**`
- `src/renderer/src/hooks/**`
- `src/renderer/src/features/**`
- `src/renderer/src/components/**`
- `src/renderer/src/styles/**`
- `src/mods/<id>/renderer/contribution.ts(x)`：Mod renderer 贡献声明
- `src/mods/<id>/renderer/index.ts`：Mod renderer 公共入口；不允许内置专用注册旁路

## 目标分层

```text
pages
  -> features/<feature>
  -> components/business/<domain>
  -> components/ui
  -> styles/tokens

shell registry
  -> src/mods/<id>/renderer/index.ts -> contribution.ts(x)
  -> registered page / surface / action / renderer
```

- `pages/**`：路由入口和页面组合，不承载长期业务编排。
- `features/**`：单一业务体验的状态模型、action helper、view model 和局部复杂交互。
- `components/business/**`：跨页面复用的业务组件库，接受 view model 或 shared DTO，不直接调用 preload。
- `components/ui/**`：无业务语义的基础控件和布局原语；根目录只保留 `index.ts`，实现按 `buttons`、`forms`、`layout`、`overlays`、`display` 分组。
- `components/settings/**`：settings 页面壳、section 排版和表单/dialog 渲染；状态和 IPC 通过 `hooks/settings/**` 注入。
- `hooks/**`：跨 feature 复用的 renderer-only 状态和副作用。
- `utils/**`：Shell renderer-only 纯 helper，按 `app`、`chat`、`tool`、`workspace`、`model`、`memory`、`settings`、`shell`、`storage`、`style`、`debug`、`dom`、`format`、`onboarding`、`async` 等职责分目录；Browser 私有 helper 住 Browser Mod。
- `styles/**`：CSS Module，按 `ui`、`components/<layer>/<domain>`、`features/<feature>`、`pages` 归档；全局 token 来自 `index.css`，视觉域 token 来自对应 scope。跨页面业务组件样式留在 `styles/components/business/<domain>/**`，不从 shell/debug/chat 上层样式复用。
- 开发工作台（`features/devWorkbench/**`、运行/验证账本侧栏、`utils/devWorkbench/**`）已整体移除，Desktop renderer 不再有 dev 版聊天页；外部 Agent 通过 `velaros agent ...` 读取 `.velaros/agent-runs` 制品，质量评测仍走仓库自己的 `agent-lab`，不是 CLI 命名空间。
- `features/codeViewer/**`：聊天页轻量代码查看侧边栏——文件树 + 只读 CodeMirror 代码视图 + 轻量 diff 面 + 选项卡条 + **预览渲染器拓展面**；只消费 `Project_ListDirectory/ReadFile/SearchEntries/SearchContent` 与 workspace git 摘要，禁止 import `@velaros-ai/workbench`。完整 IDE 位于 sibling 仓 `../VelarOS-Workbench`。查看器基建 = `codeViewerPreviewRegistry.ts` + `CodeViewerPreviewPane.tsx`：前者按扩展名/mediaType 匹配注册项，后者提供 Suspense、错误边界与 maxBytes 门。查看器内核只认注册表不认具体格式；未命中走文本/二进制降级链，命中后失败或超大则回落「系统默认应用打开」。Office 预览实现位于 `src/mods/office/renderer/code-viewer/**`，由 Office Mod 的 `codeViewerPreviewRenderers` contribution 注册 docx/xlsx/pptx，Shell 和 System/Project workspace stage 不再静态注册 Office。未来 PDF/Notebook 等格式必须以自己的 Mod contribution 追加。
- `features/chat/**` 根目录只保留 `index.ts` 和说明文档，surface 在 `surfaces/**`，页面级 composer 接线在 `hooks/**`；Chat debug pane 由 `surfaces/ChatDebugPaneSurface.tsx` 组装。
- 账号入口由 `components/shell/sidebar/SidebarAccountMenu.tsx` 提供；账户资料集中在 `pages/ProfilePage.tsx`，Token 用量与服务商费用估算集中在 `pages/TokenUsagePage.tsx`，问题反馈由 `components/account/FeedbackDialog.tsx` 提交到 Cloud 管理后台。`runtime/account/CloudAccountContext.tsx` 是 main/preload 账号桥的 renderer 边界；开发预览仅在 `?accountPreview=active` 且 `import.meta.env.DEV` 时启用。
- `hooks/app/**`、`hooks/settings/**`、`hooks/chat/**` 根目录不放具体实现，按 provider/navigation/preferences/result、settings domain、chat browser/composer/conversation/messages/bridges/runtime 等职责分组。
- `pages/ChatPage.tsx` 继续削薄为通用 chat shell：conversation/composer 状态留在
  `src/renderer/src/features/chat` 与 `hooks/chat`，Browser、Project、System 等工作区 surface 分别从
  `src/mods/<id>/renderer/index.ts` 注册。Browser 的 chrome、webview、linked pane 和私有 helper 不得
  回流 `src/renderer/src`。
- Chat runtime 继续按 action/effect/model 拆分，局部说明在 `hooks/chat/runtime/readme.md`：`useChatStreaming.ts` 保留流式编排，stream event reducer bridge 进入 `runtime/effects/chatStreamingEventEffects.ts`，stream snapshot 恢复进入 `runtime/hooks/useChatStreamSnapshotRecovery.ts`，stream abort IPC 进入 `runtime/ipc/chatStreamingIpcEffects.ts`，prompt feature/runtime model 判断进入 `runtime/models/chatStreamingEventModel.ts`，pending stream state factory/常量进入 `runtime/models/chatStreamingPendingState.ts`，`sendChat` / `provideExecutionInput` / `resolveExecutionConfirmation` 进入 `runtime/ipc/chatExecutionIpcEffects.ts`，rewind 文件变更回滚和记忆清理进入 `runtime/effects/chatExecutionRewindEffects.ts`，workspace payload hydration / project discovery rescan 进入 `runtime/ipc/chatWorkspaceIpcEffects.ts`，workspace payload persistence 进入 `runtime/ipc/chatPersistenceIpcEffects.ts`，session delete IPC 进入 `runtime/ipc/chatSessionIpcEffects.ts`。
- `components/chat/conversation/**` 根目录不放实现文件；layout、cards、bubbles、actions、files、markdown、tools 和 models 分目录维护。`components/chat/conversation/bubbles/MessageBubble.tsx` 保持角色分发层；通用 action/memory/file-change view model 留在 Shell，System 工具建议与 Scheduled Tasks 卡片从各自 Mod renderer 注册。

## 视觉域

- 主窗口域覆盖 Chat、Settings、Tasks 和 shell，使用 `--ui-*` token。
- 编辑器视觉域只存在于 sibling Workbench 产品，不属于 Desktop renderer。
- 两个视觉域可以在密度、圆角、选中态和工具栏高度上不同，但不得互相引用对方的专属 token。
- sibling Workbench 复用基础 UI 组件时，通过 scope、density 或 tone 适配，不复制一套行为不一致的控件。

## 组件目录边界

- 完整组件目录、registry、fixtures、Props/API 生成与文档同步门由 **VelarOS-Platform 单仓**唯一维护（`../VelarOS-Platform/component-library/`，配套 `bun run --cwd ../VelarOS-Platform build:component-library` 与 `check:ui-component-library`），不会拉起 Electron。
- Desktop 不包含组件目录路由或预览 runtime，只负责消费 `@velaros-ai/ui` 并装配宿主能力。
- 新增长期共享组件需要在 Platform 的 `packages/ui` 里提供公开出口、示例状态和使用说明。
- 登记为 active 的 Desktop 业务组件必须有组件文件、domain README、domain 出口和根业务组件出口。
- 业务组件不得依赖 chat/debug/settings/shell 上层组件；上层 surface 消费业务组件，而不是业务库反向消费上层 surface。
- 业务组件优先沉淀 session、workspace、git、system settings、tool settings、tool result、model settings、skill settings、memory、editor 等跨页面语义。
- Settings surface 当前按 `components/settings/** -> hooks/settings/** -> components/business/**` 收口；settings 组件不直接读 app/chat context，也不直接调用 preload。

## 主流程

```text
page/component
  -> hook / feature model
  -> rendererIpc.<domain>
  -> IPC
  -> stream/result
  -> renderer state reducer
  -> component render
```

## 扩展点

- 新 Host 页面：走 pages/config/router，再按 feature 收敛状态；Mod 页面或 surface 放在
  `src/mods/<id>/renderer/**` 并经 `renderer/contribution.ts(x)` 声明、`renderer/index.ts` 注册。
- 内置/外部 Mod 走同一 renderer registry；信任级或宿主不提供该 UI 轴时拒载/裁剪贡献，禁止因
  bundled 身份绕开 registry 直接把组件写进 Shell。
- 新业务状态：优先放 feature model 或 hook，不逐层散落 props。
- 新 stream 展示：同步 shared event、renderer state reducer、组件。
- 新业务组件：先确认是否跨页面复用；跨页面放 `components/business/**`，单 feature 留在 feature 内。
- 新视觉域：先写 token scope 和文档，再落组件。
- 新跨端数据：先更新 shared/preload/IPC 合同，再接 renderer view model。
- 新代码查看能力：落 `features/codeViewer/**`（纯读；编辑能力只留 editable 开关不接线）；IDE 级能力一律进 sibling 仓 `../VelarOS-Workbench`,不回流 Desktop。
- 新通用 chat conversation/composer 状态放 `hooks/chat/**` 或 `features/chat/**`；特定 Mod 的 chrome、
  workspace surface、panel 与 view model 归该 Mod renderer，页面只消费注册结果。
- 新 chat composer 里的系统设置、权限跳转、跨窗口动作和持久化副作用必须进 `hooks/chat/**` 或 feature action helper，`ChatInput` 只保留输入、附件、语音识别 UI 状态和回调分发。
- 新 chat conversation 展示能力：优先按纯 render model、内容块组件、动作组件、feature-local 展示组件和 `hooks/chat/**` view model 拆分；不要把 markdown 解析、工具调用聚合、附件预览、系统建议卡片、文件变更 preview/open/rollback、路径 action view model 和副作用动作重新堆回 `MessageBubble.tsx` 或 render-only 子组件。
- `components/chat/**` 作为通用展示组件目录，不直接调用 preload；Mod 专属展示和接线留在对应
  `src/mods/<id>/renderer`。
- 新 chat runtime 能力按职责落到 `runtime/models/**`、`runtime/effects/**`、`runtime/ipc/**` 或 `runtime/hooks/**`；`useChat.tsx` / `useChatStreaming.ts` / `useChatExecutionActions.ts` / session/persistence hooks 保持流程编排，不直接吸收 workspace IPC、persistence IPC、session delete IPC、snapshot recovery、stream event reducer bridge、execution IPC、stream abort、rewind cleanup 和纯判断表。
- 新增 renderer 生命周期计时任务时，React 组件 / hook 使用 `useTimerScope`，模块级调度使用 `TimerScope`；不要把原生 timeout / RAF handle 散落在组件状态或 ref 中。

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`

## 常见风险

- 组件承担过多状态转换。
- renderer 自己猜 execution 生命周期。
- 样式文件重名或 UI 文案覆盖布局。

## 文档同步触发点

修改页面结构、核心 hook、stream state、chat 交互或 renderer 架构时，同步本文档、[../renderer-rules.md](../renderer-rules.md) 和对应专题文档。
修改组件库、视觉域、token 分层或跨进程边界时，同时同步 [../frontend/css-standard.md](../frontend/css-standard.md)、[../renderer-rules.md](../renderer-rules.md) 和 [shared-contracts.md](./shared-contracts.md)。
