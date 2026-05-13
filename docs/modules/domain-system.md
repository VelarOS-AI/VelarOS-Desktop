# System Domain

## 模块范围

- Main system runtime/domain/service/storage：`src/main/system/**`
- System tools package：`packages/system-tools/src/**`
- Shared project scoring helper：`packages/agent-runtime/src/system/project-scoring.ts`
- 相关测试：`src/test/main/services/system/**`、system/tool 相关测试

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

- `src/main/system/Runtime.ts`
- `src/main/system/domain/Service.ts`
- `src/main/system/domain/Project.ts`
- `src/main/system/domain/DevEnvironment.ts`
- `src/main/system/domain/RuntimeResources.ts`
- `src/main/system/service/SystemService.ts`
- `src/main/system/service/SystemBrowserService.ts`
- `src/main/system/service/WorkspaceGit.ts`
- `src/main/system/ipc/**`
- `packages/system-tools/src/Collection.ts`

## 测试锚点

- `src/test/main/services/system/**`
- `src/test/tools/collections/SystemSelfIterationTools.test.ts`
- `src/test/tools/collections/ToolInputBounds.test.ts`

