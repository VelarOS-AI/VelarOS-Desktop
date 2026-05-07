# Workbench

## 模块范围

- 后端：`src/main/services/workbench/**`
- IPC：`src/main/ipc/WorkbenchIpcAdapter.ts`
- Renderer：`src/renderer/src/features/workbench/**`、`src/renderer/src/pages/WorkbenchPage.tsx`
- Shared：`src/shared/types/workbench.ts`
- 专题文档：[../workbench-editor.md](../workbench-editor.md)
- 相关测试：`src/test/main/services/workbench/**`、`src/test/renderer/features/workbench/**`

## 职责

- 提供工程工作台的文件树、文件读写、搜索、索引、命令运行、终端会话。
- renderer 提供 IDE-like 的编辑、Git、运行、搜索和导航体验。
- shared 定义 workbench IPC DTO。

## 不负责

- 不替代 agent workspace tools。
- 不把复杂业务规则塞进 renderer 组件。
- 不绕开路径安全检查直接读写项目外文件。
- 不把普通聊天 execution 状态混入 workbench 状态。

## 入口文件

- `WorkbenchIpcAdapter.ts`
- `WorkbenchService.ts`
- `WorkbenchPage.tsx`
- `features/workbench/**`
- `types/workbench.ts`

## 主流程

```text
WorkbenchPage / workbench feature hooks
  -> preload workbench API
  -> WorkbenchIpcAdapter
  -> WorkbenchService
  -> fs / command helper / search / terminal
```

## 当前重点

`WorkbenchService` 目前较重，后续建议拆出：

- path resolver
- file operation service
- index/search service
- command runner facade
- terminal session service

## 扩展点

- 新增后端能力：先改 shared DTO，再改 adapter/service，再接 renderer。
- 新增编辑器状态：优先放 feature model 和测试。
- 新增终端/命令能力：保持 output event 和 session lifecycle 清晰。

## 测试锚点

- `src/test/main/services/workbench/WorkbenchService.test.ts`
- `src/test/renderer/features/workbench/**`
- `src/test/storage/workspace/utils/WorkspaceCommandHelper.test.ts`

## 常见风险

- 文件路径 resolver、project root 和 git ignored 逻辑散落。
- 终端 session 未正确清理。
- renderer 编辑状态和磁盘 mtime 冲突检测不同步。

## 文档同步触发点

修改 workbench IPC、文件/搜索/索引/命令/终端能力、编辑器交互或 WorkbenchService 拆分时，同步本文档和 [../workbench-editor.md](../workbench-editor.md)。

