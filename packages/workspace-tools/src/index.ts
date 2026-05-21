import '@velaros/core/extensions'

export type { ApprovalExecutionContext } from './Approval'
export { installApprovalProvider, withApprovalContext } from './Approval'
export { workspaceEditTools, workspaceExecuteTools, workspaceInspectTools } from './Collection'
export { workspaceKernelTools } from './KernelTools'
export type {
  LanguageNavigationService,
  LanguageToolContext,
  LanguageToolsPlugin,
} from './LanguageService'
export { languageServiceRegistry } from './LanguageService'
export type {
  ToolContext,
  VelaTool,
  WorkspaceAuthorizationDecision,
  WorkspaceToolContext,
} from './Types'
