# Workbench

## 模块范围

- 后端（desktop 收窄面）：`apps/desktop/src/main/workspace/workbench/**`
- IPC：`apps/desktop/src/main/workspace/Ipc.ts`
- 产品包：`packages/workbench/src/**`（独立 IDE 产品,宿主为 `apps/workbench`，仍在本仓）
- Browser composition：`packages/browser-composition/src/**`（`@velaros/browser-composition` 已迁出至 browser 仓
  `../velaros-browser/packages/browser-composition`）

Workbench 的终局产品边界与分仓门槛见
[Workbench 产品解耦架构](../workbench-product-architecture.md)。

**Desktop 项目区终形已落地（kernel-contract「Desktop 项目工作区收窄为纯粹面」二次裁决）**：
desktop 内嵌 workbench（WorkbenchEmbeddedKernel 及其 60 文件共享闭包）、`/light`、`/file-history`
两辅助窗、`runtime/workbench` 适配层已整体摘除；desktop 对 `@velaros/workbench` 依赖清零。
聊天页项目区改由轻量代码查看侧边栏承载,见
[renderer 模块](renderer.md) 的 `features/codeViewer/**`。

## 职责（desktop 侧收窄后）

- 给轻量代码查看侧边栏提供纯读 backend：目录列表、文件读取、文件名/内容双搜索。
- 给聊天命令控制台提供一次性命令运行（`Workbench_RunCommand` + 输出分片事件）。
- 给聊天跑完后的 codegraph 自动同步提供 `Workbench_StartProjectAiIndex`（服务 code_* agent 工具链）。
- 隐藏内部目录，防止路径逃逸和 symlink escape。
- `TypeScriptProjectHost` / `SearchIndex` / `LocalHistoryStore` 属 agent 链后端（语言导航工具 /
  索引 / 编辑快照），与 UI 无关,原样保留。

IDE 级能力（保存/变更/重命名/语言服务/内联补全/交互终端/本地历史查看/语法按需下载/编辑器
命令桥）已随内嵌 workbench 从 desktop 退役,只存在于 `apps/workbench` 独立产品。

## 更新机制

- Git 和文件树更新由主进程 workspace watcher 通过 `system:workspace-files-changed` 推送，不使用 renderer 轮询。
- watcher 按项目 root 去重，一个 root 只保留一个 `fs.watch` 实例，跨会话复用，避免每个 session 都创建监听器。
- 切换会话只触发一次 Git 状态同步请求，不创建 watcher；用户发起聊天执行时，只为当前 active 项目 root 创建/复用 watcher。
- 会话删除、active root 变化或项目 root 不再存在时，watcher 会释放对应 session/root 关系，并关闭不再被任何会话保留的 watcher。

## 不负责

- 不决定 agent 角色。
- 不实现 workspace edit tool 的完整策略。
- 不绕过 workspace root/session 校验。
- 产品包不直接 import Desktop renderer IPC；desktop 侧已不再装配 workbench 产品运行时。

## 入口文件

- `apps/desktop/src/main/workspace/workbench/Service.ts`
- `apps/desktop/src/main/workspace/workbench/Parts.ts`
- `apps/desktop/src/main/workspace/workbench/PathResolver.ts`
- `apps/desktop/src/main/workspace/workbench/DirectoryListing.ts`
- `apps/desktop/src/main/workspace/workbench/FileOperations.ts`
- `apps/desktop/src/main/workspace/workbench/SearchIndex.ts`
- `apps/desktop/src/main/workspace/workbench/CommandRunner.ts`
- `apps/desktop/src/main/workspace/workbench/TypeScriptProjectHost.ts`（agent 链）
- `apps/desktop/src/main/workspace/workbench/LocalHistoryStore.ts`（agent 编辑快照）
- `packages/workbench/src/host/WorkbenchHost.ts`（独立产品端口,desktop 不再消费）

## 主流程

```text
workspace/Ipc.ts（保留通道:ListDirectory / ReadFile / SearchEntries / SearchContent /
                 StartProjectAiIndex / RunCommand(+Output)）
  -> WorkbenchService
  -> createWorkbenchParts()
  -> PathResolver / DirectoryListing / FileOperations(readFile) / SearchIndex / CommandRunner
```

## 验证锚点

- `bun run scripts:run check:architecture`
- `bun run typecheck`
