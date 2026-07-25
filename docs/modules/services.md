# 应用服务门面

## 模块范围

旧 services 目录模型已退场。当前 service/façade 按能力就地放置：

- Chat：`apps/desktop/src/main/chat/Service.ts`、`ExecutionCoordinator.ts`
- Config：`apps/desktop/src/main/config/Service.ts`
- Knowledge：`../VelarOS-Memory/packages/knowledge/src/**`（产品域）、`apps/desktop/src/main/knowledge/{Service,Runtime}.ts`（宿主接入）
- Memory：`../VelarOS-Memory/packages/memory/src/**`（产品域）、`apps/desktop/src/main/memory/Runtime.ts`（宿主接入）
- Model：`apps/desktop/src/main/model/Service.ts`、`packages/model-runtime/src/ModelRequestService.ts`、`packages/model-runtime/src/AiSdkModelRequestTransport.ts`（`@velaros-ai/model-runtime` 已迁出至 kernel 仓 `../VelarOS-Kernel/packages/model-runtime`）
- System：`apps/desktop/src/main/system/service/**`
- Tools：`apps/desktop/src/main/tools/Service.ts`
- 聊天页项目面：`apps/desktop/src/main/workspace/project/Service.ts`
- Solo/sub-agent execution：`packages/agent-runtime/src/kernel/execution/{SoloExecutionService,ExecutionService}.ts`（`@velaros-ai/agent-runtime` 已迁出至 kernel 仓 `../VelarOS-Kernel/packages/agent-runtime`）、`apps/desktop/src/main/agent/SubAgentDispatcher.ts`

## 职责

- 作为 IPC adapter 和 runtime/domain/package 之间的应用 façade。
- 做请求级编排、配置读取、事件桥接。
- 暴露可单测方法。
- 聚合多个 domain/runtime 能力，但不拥有底层状态。
- 需要发起辅助模型请求时，只能调用 `packages/model-runtime/src/ModelRequestService.ts` 暴露的具体接口方法，业务 service 不直接调用 AI SDK，也不调用底层 transport。

## 不负责

- 不直接注册新的 `ipcMain.handle`。
- 不写底层文件、数据库、命令实现。
- 不承载复杂业务策略或状态机。

## 主流程示例

```text
chat/Ipc.ts
  -> ChatService.handleSend()
  -> ChatExecutionCoordinator.run()
  -> SoloExecutionService
  -> ExecutionService
```

```text
workspace/Ipc.ts
  -> ProjectSurfaceService.readFile() / runCommand()
  -> createProjectSurfaceParts()
  -> PathResolver / DirectoryListing / FileReader / SearchIndex / CommandRunner
```

```text
system/Ipc.ts
  -> SystemService / SystemBrowserService / WorkspaceGitService / GitBranchService
  -> SystemDomainService / WorkspaceDomainService / ElectronBrowserRuntime
```

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
