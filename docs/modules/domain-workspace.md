# Workspace Domain

## 模块范围

- Main workspace domain：`src/main/workspace/domain/**`
- Main workspace storage：`src/main/workspace/storage/**`
- Workbench backend：`src/main/workspace/workbench/**`
- Workspace kernel package：`packages/workspace/src/**`
- Workspace tools package：`packages/workspace-tools/src/**`
- 相关测试：`src/test/domain/workspace/**`、`src/test/storage/workspace/**`、`src/test/main/services/workbench/**`

## 职责

- 管理 workspace roots、session/root 上下文和 browser-site workspace。
- 提供 workspace domain façade：读写文件、patch、preview、rollback、restore、verify。
- 管理 workspace kernel 注册和 transaction preview cache。
- 维护 agent signals：编辑器快照、文件 watcher、路径提示。
- 提供 workbench 文件树、搜索、命令、终端能力。

## 不负责

- 不决定 agent 角色或 prompt。
- 不实现 LLM 工具 schema。
- 不直接发送 renderer UI 事件。

## 入口文件

- `src/main/workspace/Runtime.ts`
- `src/main/workspace/domain/Roots.ts`
- `src/main/workspace/domain/Service.ts`
- `src/main/workspace/domain/KernelRegistry.ts`
- `src/main/workspace/domain/PreviewCache.ts`
- `src/main/workspace/domain/Verification.ts`
- `src/main/workspace/domain/signals/**`
- `src/main/workspace/storage/**`
- `src/main/workspace/workbench/Service.ts`
- `packages/workspace-tools/src/Collection.ts`

## 主流程

```text
workspace tool
  -> ToolContext.workspace facade
  -> WorkspaceToolContext / WorkspaceAuthorization
  -> WorkspaceDomainService
  -> WorkspaceKernelRegistry / workspace storage
  -> filesystem / git / command runner
```

## 测试锚点

- `src/test/domain/workspace/WorkspaceDomainService.test.ts`
- `src/test/domain/workspace/WorkspaceRootService.test.ts`
- `src/test/main/domain/workspace/agentSignals/**`
- `src/test/main/services/workbench/WorkbenchService.test.ts`

