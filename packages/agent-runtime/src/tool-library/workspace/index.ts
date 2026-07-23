// workspace 工具子域：绑自有 WorkspaceToolContext（host 无关切片）的代码工作区工具族。
// Types 精选导出——VelaTool / VelaToolSurface / ToolContext / CodingSessionSnapshot 与 tool-library 根面
// 撞名（根面已有同名的 KernelToolContext 版 VelaTool 与 reminders 版 CodingSessionSnapshot），留子域内部
// 相对消费，不上根 barrel。

export * from './Analysis.tool'
export * from './commitGating'
export * from './EditLog.tool'
export * from './Execute.tool'
export * from './Git.tool'
export * from './Helpers'
export * from './Kernel.tool'
export * from './KernelToolShared'
export * from './ProjectInspect.tool'
export * from './Refactor.tool'
export * from './Tool'
export * from './ToolRequirements'
export type {
  WorkspaceAuthorizationDecision,
  WorkspaceToolCodingSessionApi,
  WorkspaceToolContext,
  WorkspaceToolSystemApi,
  WorkspaceToolWorkspaceApi,
} from './Types'
export * from './workspaceKernelToolAdapter'
export * from './WorkspaceReadLedger'
export * from './workspaceToolMiddleware'
