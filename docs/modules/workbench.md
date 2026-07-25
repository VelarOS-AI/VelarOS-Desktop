# Workbench 与 Desktop 项目侧栏

## 模块范围

- Workbench 产品：sibling 仓 `../VelarOS-Workbench/**`
- Desktop 项目侧栏 backend：`apps/desktop/src/main/workspace/project/**`
- Desktop IPC：`apps/desktop/src/main/workspace/Ipc.ts`
- Desktop renderer：`apps/desktop/src/renderer/src/features/codeViewer/**` 与聊天页项目 surface

Workbench 的完整产品边界见
[Workbench 产品边界](../workbench-product-architecture.md)。

## Desktop 职责

Desktop 不包含 Workbench 产品或 IDE 页面。聊天页只保留轻量项目侧栏：

- 文件树与只读文件读取；
- 文件名和内容搜索；
- 一次性聊天命令控制台；
- 聊天执行完成后的既有 CodeGraph 同步；
- 路径隐藏、防逃逸和 symlink escape；
- 每次 IPC 的 `sessionId + projectRoot` 已知用户根授权。

`TypeScriptProjectHost`、`SearchIndex` 与 `ProjectLocalHistoryStore` 中服务 agent 导航、索引和编辑
快照的内部能力可以继续存在，但不构成 Desktop IDE UI，也不得经 `ProjectSurfaceService`
暴露写文件或 IDE 操作。

## Workbench 职责

保存、变更、重命名、格式化、补全、交互终端、Git IDE 面板、本地历史查看、语法下载和编辑器
命令桥只存在于 `../VelarOS-Workbench`。Workbench 独立构建、测试、打包和发行；Desktop 不 import
`@velaros-ai/workbench`。

## 入口文件

- `apps/desktop/src/main/workspace/project/Service.ts`
- `apps/desktop/src/main/workspace/project/Parts.ts`
- `apps/desktop/src/main/workspace/project/PathResolver.ts`
- `apps/desktop/src/main/workspace/project/DirectoryListing.ts`
- `apps/desktop/src/main/workspace/project/FileReader.ts`
- `apps/desktop/src/main/workspace/project/SearchIndex.ts`
- `apps/desktop/src/main/workspace/project/CommandRunner.ts`
- `apps/desktop/src/main/workspace/project/TypeScriptProjectHost.ts`（agent 链）
- `apps/desktop/src/main/workspace/project/LocalHistoryStore.ts`（agent 编辑快照）

## 主流程

```text
workspace/Ipc.ts
  -> ProjectSurfaceService
  -> sessionId + projectRoot 授权
  -> createProjectSurfaceParts()
  -> PathResolver / DirectoryListing / FileReader / SearchIndex / CommandRunner
```

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
- sibling Workbench 仓：`bun run check`
