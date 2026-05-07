# 应用服务层

## 模块范围

- 代码目录：`src/main/services/**`
- 上游：`src/main/ipc/**`、`src/main/bootstrap/**`
- 下游：`src/main/domain/**`、`src/main/agent/**`、`src/main/infrastructure/**`
- 相关测试：`src/test/services/**`、`src/test/main/services/**`

## 职责

- 作为应用 façade 连接 IPC adapter 和 domain/runtime。
- 做请求级编排、配置读取、事件桥接。
- 暴露可单测的 `handle*` 或业务方法。
- 聚合多个 domain/runtime 的能力，但不拥有底层状态。

## 不负责

- 不直接注册新的 `ipcMain.handle`。
- 不写底层文件、数据库、命令实现。
- 不承载复杂业务策略或状态机。
- 不持有长期业务状态，除非它是 service 生命周期必须管理的会话桥接。

## 当前重点

- `ChatService` 已基本是纯业务入口，IPC 注册在 `ChatIpcAdapter`。
- `SystemService` 的 system IPC 注册已迁到 `SystemIpcAdapter`；browser runtime/artifact/recipe preview 编排已拆到 `SystemBrowserService`，workspace Git 编排已拆到 `SystemWorkspaceGitService`，Git branch 切换/创建已拆到 `SystemGitBranchService`，AI 提交信息生成已拆到 `SystemGitCommitMessageGenerator`，主 service 当前只保留应用 façade 和文件回退/恢复入口。
- `WorkbenchService` 已拆出 path resolver、directory listing、file operation、entry helper、search/index、command runner、terminal session 和 text file helper，当前只保留应用 façade。
- `TeamExecutionService` 是 team-agent 编排入口，需与 execution domain 保持边界。

## 主流程示例

```text
ChatIpcAdapter
  -> ChatService.handleSend()
  -> ChatExecutionCoordinator.run()
  -> SoloExecutionService / TeamExecutionService
  -> ExecutionService
```

```text
WorkbenchIpcAdapter
  -> WorkbenchService.readFile() / saveFile() / runCommand()
  -> WorkbenchDirectoryListingService / WorkbenchFileOperationService / WorkbenchSearchIndexService
  -> WorkbenchPathResolver / WorkbenchCommandService / WorkbenchTerminalService
  -> fs / command helper
```

```text
SystemIpcAdapter
  -> SystemService.getWorkspaceGitSummary() / getWorkspaceGitDiff() / switchWorkspaceGitBranch()
  -> SystemWorkspaceGitService
  -> SystemGitBranchService
  -> SystemGitCommitMessageGenerator
  -> WorkspaceDomainService / WorkspaceRootService
```

```text
SystemIpcAdapter
  -> SystemService.attachBrowserPage() / getBrowserWorkspaceArtifacts() / getBrowserRecipeSkeletonPreview()
  -> SystemBrowserService
  -> ElectronBrowserRuntime / BrowserWorkspaceArtifactManager / WorkspaceRootService
```

## 扩展点

- 新增应用能力：先确认 domain/storage 是否已有能力，再补 service façade。
- 新增 IPC 调用：adapter 调 service，service 调 domain。
- 大 service 拆分：保留原 service 作为门面，把稳定职责移到 feature collaborator。

## 测试锚点

- `src/test/services/chat/utils/**`
- `src/test/services/team/**`
- `src/test/main/services/system/**`
- `src/test/main/services/workbench/**`

## 常见风险

- 把 domain 策略写在 service，导致 tool、team、IPC 多处重复。
- 在 service 中直接依赖 Electron API，降低单测能力。
- 为了兼容保留 no-op 入口，后续 AI 会误判真实入口。

## 文档同步触发点

新增 service、迁移 IPC、拆分 service 职责、改变 service 对 domain/runtime 的调用链时，同步本文档和对应模块文档。
