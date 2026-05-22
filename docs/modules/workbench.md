# Workbench

## 模块范围

- 后端：`src/main/workspace/workbench/**`
- IPC：`src/main/workspace/Ipc.ts`
- Renderer：`src/renderer/src/features/workbench/**`
- 相关测试：`src/test/main/services/workbench/WorkbenchService.test.ts`

## 职责

- 提供文件树、文件读写、搜索索引、命令运行和交互式终端。
- 隐藏内部目录，防止路径逃逸和 symlink escape。
- 给 renderer workbench 提供稳定 backend façade。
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

## 入口文件

- `src/main/workspace/workbench/Service.ts`
- `src/main/workspace/workbench/Parts.ts`
- `src/main/workspace/workbench/PathResolver.ts`
- `src/main/workspace/workbench/DirectoryListing.ts`
- `src/main/workspace/workbench/FileOperations.ts`
- `src/main/workspace/workbench/SearchIndex.ts`
- `src/main/workspace/workbench/CommandRunner.ts`
- `src/main/workspace/workbench/TerminalSessions.ts`

## 主流程

```text
workspace/Ipc.ts
  -> WorkbenchService
  -> createWorkbenchParts()
  -> PathResolver / DirectoryListing / FileOperations / SearchIndex / CommandRunner / TerminalSessions
```

## 测试锚点

- `src/test/main/services/workbench/WorkbenchService.test.ts`
