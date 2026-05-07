# System Domain

## 模块范围

- 代码目录：`src/main/domain/system/**`
- 基础设施：`src/main/storage/system/**`、`src/main/storage/core/ShellEnvironmentService.ts`
- 上游：`SystemService`、system tools、agent context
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
  -> storage/system store
  -> platform command / shell env / search / process
```

## 当前重点

`SystemDomainService.ts` 目前较胖，后续应拆出：

- project discovery / active project inference
- dev environment summary / diagnosis
- process and port analysis
- tool install suggestion
- global search

## 扩展点

- 新增系统命令能力：优先放 storage/system runner 或 store。
- 新增项目推断策略：放 domain collaborator，不写进 IPC。
- 新增平台差异：放 integration 或 store，domain 只消费统一结果。

## 测试锚点

- `src/test/storage/system/SystemSearchStore.test.ts`
- `src/test/main/services/system/SystemService.browserRecipePreview.test.ts`
- system domain 拆分时补 `src/test/domain/system/**`

## 常见风险

- 把平台差异散落在 service/tool。
- 命令安全策略和 command runner 混用。
- SystemService 当前仍有 IPC 注册历史包袱，迁移时要小步保持行为。

## 文档同步触发点

修改系统能力、项目发现、命令执行、安全策略、工具安装、环境诊断或 SystemService/SystemIpcAdapter 边界时，同步本文档和 [ipc.md](./ipc.md)。

