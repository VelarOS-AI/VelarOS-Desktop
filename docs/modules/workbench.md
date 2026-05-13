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

