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
export type { WorkspaceRootKind } from './Roots'
export { WorkspaceRootService } from './Roots'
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
export { ProjectVerificationService } from './Verification'
