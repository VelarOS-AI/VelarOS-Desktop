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
- Workbench action 面板在 VelarOS 项目中提供自我迭代入口，提示词复用 `utils/selfIteration/**` 的项目文档路线、文档同步要求和 `bun run check:architecture` 验证基线。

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
  -> WorkbenchPathResolver / WorkbenchDirectoryEntryHelper / WorkbenchTextFileHelper
  -> WorkbenchDirectoryListingService / WorkbenchFileOperationService
  -> WorkbenchSearchIndexService / WorkbenchCommandService / WorkbenchTerminalService
  -> fs / command helper
```

## 当前重点

`WorkbenchService` 已保留为应用 façade，当前已拆出：

- `WorkbenchPathResolver`：project root、工程内路径、entry name 和相对路径转换。
- `WorkbenchDirectoryEntryHelper`：directory entry 映射、可见性过滤、children 探测。
- `WorkbenchDirectoryListingService`：文件树 listing、Git ignored 查询、目录 limit、entry 排序。
- `WorkbenchFileOperationService`：read/save/create/rename/move/delete、文本上限、mtime/size 冲突检测。
- `WorkbenchSearchIndexService`：搜索、索引、文本文件识别、遍历限额。
- `WorkbenchCommandService`：bounded command run、输出截断、超时和进程终止。
- `WorkbenchTerminalService`：terminal session 生命周期、stdin、stop。
- `WorkbenchTextFileHelper`：工作台文本文件启发式判断。

后续重点：

- 保持 `WorkbenchService` 为 façade，不把 fs/spawn 细节搬回主服务。
- 继续新增能力时优先落到对应 collaborator，只有 shared/preload/IPC 合同变化才改共享区。

## 扩展点

- 新增后端能力：先改 shared DTO，再改 adapter/service，再接 renderer。
- 新增编辑器状态：优先放 feature model 和测试。
- 新增终端/命令能力：保持 output event 和 session lifecycle 清晰。
- 修改 Workbench action 自我迭代提示词：同步自我迭代专题文档，并确认 Dev Console 闭环提示仍共用同一项目路线、隔离 worktree、分身验证批准卡片和 host restart intent 语义。

## 测试锚点

- `src/test/main/services/workbench/WorkbenchService.test.ts`
- `src/test/renderer/features/workbench/**`
- `src/test/storage/workspace/utils/WorkspaceCommandHelper.test.ts`

## 常见风险

- 文件路径 resolver、project root 和 git ignored 逻辑回流到 façade。
- 终端 session 未正确清理。
- renderer 编辑状态和磁盘 mtime 冲突检测不同步。
- façade 拆分后 helper 之间重复实现文本识别或 entry 规则。

## 文档同步触发点

修改 workbench IPC、文件/搜索/索引/命令/终端能力、编辑器交互、Workbench action 提示词或 WorkbenchService 拆分时，同步本文档和 [../workbench-editor.md](../workbench-editor.md)；自我迭代入口变化还要同步 [../self-iteration-workbench.md](../self-iteration-workbench.md)。
