import { WorkspaceDomainService } from './Service'
export { WorkspaceDomainService }
export { WorkspaceCollaborationCoordinator } from '../collaboration'
export { ProjectKernelRegistry, type WorkspaceRevisionStrategy } from './KernelRegistry'
export { WorkspaceTransactionPreviewCache } from './PreviewCache'
export {
  DesktopProjectAuthorization,
  type DesktopProjectAuthorizationArgs,
  type DesktopProjectAuthorizationRootPort,
  type ProjectAuthorizationApi,
} from './ProjectAuthorization'
export type { WorkspaceAgentCodingSessionSink, WorkspaceAgentTurnHints } from './signals'
export {
  normalizeWorkspaceRelativePath,
  ProjectKernelExternalTouchCooldownMs,
  shouldIgnoreRelativeWorkspacePath,
  WorkspaceAgentSignalsCoordinator,
  WorkspaceAgentSignalsStore,
  WorkspaceFilesystemWatcher,
  WorkspaceFilesystemWatcherDebounceMs,
} from './signals'
export type { WorkspaceRootKind } from '@main/host/workspaces/WorkspaceBindingService'
export { WorkspaceRootService } from '@main/host/workspaces/WorkspaceBindingService'
