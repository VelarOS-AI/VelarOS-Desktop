# System Domain

## 模块范围

> 包位置提醒：`@velaros-ai/system-tools` 住 **VelarOS-Platform 单仓**
> （`../VelarOS-Platform/packages/capabilities/system-tools`）；下文 `packages/**` 路径指该仓内结构，
> 本仓 `packages/` 下不含其源码。

- Main system runtime/domain/service/storage：`apps/desktop/src/main/system/**`
- System tools package：`packages/capabilities/system-tools/src/**`
- Project scoring helper：`apps/desktop/src/main/system/domain/ProjectScoring.ts`

## 职责

- 提供系统概览、项目发现、环境分析、进程/端口/日志/命令资源 façade。
- 提供 Git branch、workspace Git、commit message、browser service 编排。
- 提供 system-control 工具集合。
- 维护 system IPC 请求归一化和分片 adapter。

## 不负责

- 不承载 workspace 文件写入核心逻辑。
- 不决定 agent 角色。
- 不直接实现 renderer UI。

## 入口文件

- `apps/desktop/src/main/system/Runtime.ts`
- `apps/desktop/src/main/system/domain/Service.ts`
- `apps/desktop/src/main/system/domain/Project.ts`
- `apps/desktop/src/main/system/domain/DevEnvironment.ts`
- `apps/desktop/src/main/system/domain/RuntimeResources.ts`
- `apps/desktop/src/main/system/service/SystemService.ts`
- `apps/desktop/src/main/system/service/SystemBrowserService.ts`
- `apps/desktop/src/main/system/service/WorkspaceGit.ts`
- `apps/desktop/src/main/system/Ipc.ts`
- `packages/capabilities/system-tools/src/Collection.ts`

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
