# 应用服务门面

## 模块范围

旧 services 目录模型已退场。当前 service/façade 按能力就地放置：

- Chat：`src/main/chat/Service.ts`、`ExecutionCoordinator.ts`
- Config：`src/main/config/Service.ts`
- Knowledge：`../VelarOS-Platform/packages/memory/src/knowledge/**`（产品域）、`src/main/knowledge/{Service,Runtime}.ts`（宿主接入）
- Memory：`../VelarOS-Platform/packages/memory/src/**`（产品域）、`src/mods/memory/main/Runtime.ts`（Memory Mod 的 Desktop 接入）
- Model：`src/main/model/Service.ts`、`packages/model/src/ModelRequestClient.ts`、`packages/model/src/AiSdkModelRequestTransport.ts`（`@velaros-ai/model` 住 VelarOS-Platform 单仓 `../VelarOS-Platform/packages/model`）
- System：`src/mods/system/main/**`
- Tools：`src/main/tools/Service.ts`
- 聊天页项目面：`src/mods/project/main/project/Service.ts`
- Solo/sub-agent execution：`@velaros-ai/agent` 提供 `SoloExecutionService`、`ExecutionService` 与 `SubAgentDispatcher`，Desktop 在 `src/main/execution/Runtime.ts` 统一装配。

## 职责

- 作为 IPC adapter 和 runtime/domain/package 之间的应用 façade。
- 做请求级编排、配置读取、事件桥接。
- 暴露可单测方法。
- 聚合多个 domain/runtime 能力，但不拥有底层状态。
- 辅助模型场景由对应 service 组织 endpoint、prompt、输出 schema 和产品回退，再调用 `ModelRequestClient` 的通用请求方法。Model 统一负责请求策略和 transport，业务 service 不直接调用 AI SDK。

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
  -> DesktopSpaceService / DesktopBrowserService / ProjectGitService / ProjectGitBranchService
  -> SystemDomainService / WorkspaceDomainService / ElectronBrowserRuntime
```

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
