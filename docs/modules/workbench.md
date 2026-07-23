# Workbench

## 模块范围

- 后端：`apps/desktop/src/main/workspace/workbench/**`
- IPC：`apps/desktop/src/main/workspace/Ipc.ts`
- Renderer：`apps/desktop/src/renderer/src/features/workbench/**`
- 产品包：`packages/workbench/src/**`
- Desktop 适配器：`apps/desktop/src/renderer/src/runtime/workbench/**`
- Browser composition：`packages/browser-composition/src/**`

Workbench 的终局产品边界与分仓门槛见
[Workbench 产品解耦架构](../workbench-product-architecture.md)。

## 职责

- 提供文件树、文件读写、搜索索引、命令运行和交互式终端。
- 隐藏内部目录，防止路径逃逸和 symlink escape。
- 给 renderer workbench 提供稳定 backend façade。
- 作为独立 Workbench 产品的仓内实现，通过可替换 Host/Kernel 端口访问当前 Desktop 宿主。
- 工作台是聊天页的超集：聊天页负责对话流、输入框、会话运行态和基础工作区选择；工作台在同一套 session/workspace 模型上叠加项目文件树、编辑器、搜索、Git、终端和运行命令。
- 工作区、当前项目 root、Git 摘要等共享行为必须落在共用业务组件或 hook/service 中；工作台可以增加更密集的项目操作，但不能 fork 聊天页的语义。
- Git 组件只跟随当前 active 的项目工作区显示；当前不在项目工作区时，聊天页和工作台都不展示 Git 状态。
- 聊天执行过程中，用户不能手动切换工作区；模型/工具在会话中自动切换 active root 时，工作区监听也必须跟随新的 active 项目 root。

## 更新机制

- Git 和工作台文件树更新由主进程 workspace watcher 通过 `system:workspace-files-changed` 推送，不使用 renderer 轮询。
- watcher 按项目 root 去重，一个 root 只保留一个 `fs.watch` 实例，跨会话复用，避免每个 session 都创建监听器。
- 切换会话只触发一次 Git 状态同步请求，不创建 watcher；用户发起聊天执行时，只为当前 active 项目 root 创建/复用 watcher。
- 会话删除、active root 变化或项目 root 不再存在时，watcher 会释放对应 session/root 关系，并关闭不再被任何会话保留的 watcher。

## 不负责

- 不决定 agent 角色。
- 不实现 workspace edit tool 的完整策略。
- 不绕过 workspace root/session 校验。
- 不直接 import Desktop renderer IPC；具体传输只允许出现在产品边界外的 Desktop 适配器中。
- 不复制 Desktop 页面或共享组件；跨产品 UI 由 `@velaros/ui` 和后续 VelarOS 组件库提供。

## 入口文件

- `apps/desktop/src/main/workspace/workbench/Service.ts`
- `apps/desktop/src/main/workspace/workbench/Parts.ts`
- `apps/desktop/src/main/workspace/workbench/PathResolver.ts`
- `apps/desktop/src/main/workspace/workbench/DirectoryListing.ts`
- `apps/desktop/src/main/workspace/workbench/FileOperations.ts`
- `apps/desktop/src/main/workspace/workbench/SearchIndex.ts`
- `apps/desktop/src/main/workspace/workbench/CommandRunner.ts`
- `apps/desktop/src/main/workspace/workbench/TerminalSessions.ts`
- `packages/workbench/src/host/WorkbenchHost.ts`
- `packages/workbench/src/models/git/**`
- `packages/workbench/src/composition/WorkbenchChatProvider.tsx`
- `packages/workbench/src/components/chat/WorkbenchChatPanel.tsx`
- `apps/desktop/src/renderer/src/runtime/workbench/chat/desktopWorkbenchChatAdapter.ts`
- `apps/desktop/src/renderer/src/runtime/browser/desktopBrowserCompositionAdapter.ts`
- `apps/desktop/src/renderer/src/runtime/workbench/installDesktopWorkbenchHost.ts`

## 主流程

```text
workspace/Ipc.ts
  -> WorkbenchService
  -> createWorkbenchParts()
  -> PathResolver / DirectoryListing / FileOperations / SearchIndex / CommandRunner / TerminalSessions

Desktop renderer runtime
  -> installDesktopWorkbenchHost()
  -> @velaros/workbench/host
  -> WorkbenchChatProvider / @velaros/browser-composition
  -> @velaros/workbench product hooks and UI
```

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
