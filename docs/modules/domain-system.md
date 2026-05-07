# System Domain

## 模块范围

- 代码目录：`src/main/domain/system/**`
- 基础设施：`src/main/storage/system/**`、`src/main/storage/core/ShellEnvironmentService.ts`
- 上游：`SystemService`、`SystemBrowserService`、`SystemWorkspaceGitService`、`SystemGitBranchService`、`SystemGitCommitMessageGenerator`、system tools、agent context
- 相关测试：`src/test/storage/system/**`、`src/test/main/services/system/**`

## 职责

- 提供桌面系统能力的业务编排。
- 管理项目发现、最近项目、活动项目推断。
- 运行系统命令、查询进程、端口、指标、日志。
- 提供 shell environment refresh、tool install suggestion、默认编辑器。
- 汇总 dev environment 和 runtime diagnosis。

## 不负责

- 不注册 IPC。
- 不直接构建 renderer UI。
- 不把平台命令细节写到 service 或 tool。
- 不绕过 workspace domain 直接处理项目文件业务语义。

## 入口文件

- `SystemDomainService.ts`
- `SystemProjectAnalyzer.ts`
- `SystemProjectScoringHelper.ts`
- `SystemDevEnvironmentAnalyzer.ts`
- `SystemDesktopOperator.ts`
- `SystemEnvironmentAnalyzer.ts`
- `SystemGlobalSearchAnalyzer.ts`
- `SystemRuntimeResourceFacade.ts`
- `SystemWorkspaceSessionFacade.ts`
- `storage/system/SystemCommandRunner.ts`
- `storage/system/SystemProcessStore.ts`
- `storage/system/SystemPortStore.ts`
- `storage/system/SystemMetricsStore.ts`
- `storage/system/ProjectDiscoveryStore.ts`
- `storage/system/SystemSearchStore.ts`
- `storage/system/SystemToolEnvironmentStore.ts`

## 主流程

```text
SystemService / SystemTools
  -> SystemDomainService
  -> SystemProjectAnalyzer / SystemDevEnvironmentAnalyzer / SystemEnvironmentAnalyzer / SystemGlobalSearchAnalyzer / other system collaborators
  -> storage/system store
  -> platform command / shell env / search / process
```

```text
SystemService workspace Git methods
  -> SystemWorkspaceGitService
  -> SystemGitBranchService
  -> SystemGitCommitMessageGenerator
  -> WorkspaceDomainService / WorkspaceRootService
  -> storage/workspace Git helpers
```

```text
SystemService browser methods
  -> SystemBrowserService
  -> ElectronBrowserRuntime / BrowserWorkspaceArtifactManager
  -> WorkspaceRootService / WorkspaceDomainService
```

## 当前重点

`SystemDomainService.ts` 已保留为 system domain façade，并已拆出：

- `SystemProjectAnalyzer.ts`：project discovery、recent project、active project inference、project context、process/project association。
- `SystemProjectScoringHelper.ts`：recent project scoring、active project confidence、process/project association scoring 和 next-step suggestion。
- `SystemDevEnvironmentAnalyzer.ts`：recent logs、dev environment summary、runtime diagnosis。
- `SystemDesktopOperator.ts`：default editors、open path、reveal path、open application。
- `SystemEnvironmentAnalyzer.ts`：shell environment refresh、tool prompt hints、tool install suggestion/install、environment inspection。
- `SystemGlobalSearchAnalyzer.ts`：global search root resolution 和 search store 调用。
- `SystemRuntimeResourceFacade.ts`：run command、processes、ports、metrics、command runs、background tasks。
- `SystemWorkspaceSessionFacade.ts`：overview、development workspace root、workspace root CRUD、session delete。
- `SystemBrowserService.ts` 位于 services 层，承接 browser page/session、browser workspace artifact 和 recipe preview 编排；它消费 browser runtime/workspace domain，不改变 system/shared IPC 合同。
- `SystemWorkspaceGitService.ts` 位于 services 层，承接 workspace Git summary/diff/log/commit/branch/remote action 编排；它消费 workspace domain，不改变 system/shared IPC 合同。
- `SystemGitBranchService.ts` 位于 services 层，承接 branch switch/create、切换前自动保存和自动恢复快照。
- `SystemGitCommitMessageGenerator.ts` 位于 services 层，承接 AI 提交信息生成、diff 裁剪、scoped status 和提交信息 normalization。

## 扩展点

- 新增系统命令能力：优先放 storage/system runner 或 store。
- 新增项目推断/评分策略：优先放 `SystemProjectScoringHelper` 或相邻 domain collaborator，不写进 IPC。
- 新增平台差异：放 integration 或 store，domain 只消费统一结果。

## 测试锚点

- `src/test/storage/system/SystemSearchStore.test.ts`
- `src/test/main/services/system/SystemService.browserRecipePreview.test.ts`
- system domain 拆分时补 `src/test/domain/system/**`

## 常见风险

- 把平台差异散落在 service/tool。
- 命令安全策略和 command runner 混用。
- System IPC 注册已迁到 `SystemIpcAdapter`；继续重排 SystemService/SystemDomainService 时要保持外部合同稳定。

## 文档同步触发点

修改系统能力、项目发现、命令执行、安全策略、工具安装、环境诊断或 SystemService/SystemIpcAdapter 边界时，同步本文档和 [ipc.md](./ipc.md)。
