import { WorkspaceDomainService } from './Service'
export { WorkspaceDomainService }
export { WorkspaceCollaborationCoordinator } from '../collaboration'
export {
  DesktopWorkspaceAuthorization,
  type DesktopWorkspaceAuthorizationArgs,
  type DesktopWorkspaceAuthorizationRootPort,
  type WorkspaceAuthorizationApi,
} from './Authorization'
export { WorkspaceKernelRegistry, type WorkspaceRevisionStrategy } from './KernelRegistry'
export { WorkspaceTransactionPreviewCache } from './PreviewCache'
export type { WorkspaceRootKind } from './Roots'
export { WorkspaceRootService } from './Roots'
export type { WorkspaceAgentCodingSessionSink, WorkspaceAgentTurnHints } from './signals'
export {
  normalizeWorkspaceRelativePath,
  shouldIgnoreRelativeWorkspacePath,
  WorkspaceAgentSignalsCoordinator,
  WorkspaceAgentSignalsStore,
  WorkspaceFilesystemWatcher,
  WorkspaceFilesystemWatcherDebounceMs,
  WorkspaceKernelExternalTouchCooldownMs,
} from './signals'
export { WorkspaceVerificationService } from './Verification'
