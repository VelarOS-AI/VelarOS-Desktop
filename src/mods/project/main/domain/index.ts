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
export {
  normalizeWorkspaceRelativePath,
  ProjectKernelExternalTouchCooldownMs,
  shouldIgnoreRelativeWorkspacePath,
  WorkspaceAgentSignalsCoordinator,
  WorkspaceFilesystemWatcher,
  WorkspaceFilesystemWatcherDebounceMs,
} from './signals'
