export type {
  ActiveChatSessionWorkspaceSyncInput,
  ChatOutboundWorkspaceDeps,
} from './chatSessionWorkspaceBridge'
export {
  prepareWorkspaceForOutboundMessage,
  syncWorkspaceForActiveChatSession,
} from './chatSessionWorkspaceBridge'
export { ensureSessionWorkspaceHydrated } from './hydration'
export type { PersistedSessionWorkspace } from './persistedWorkspace'
export {
  clearPersistedSessionWorkspace,
  hasPersistedSessionWorkspace,
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
  toPersistedSessionWorkspace,
} from './persistedWorkspace'
export type { SessionWorkspaceChangedEventDetail } from './sessionSync'
export {
  persistSessionWorkspaceOverview,
  SESSION_WORKSPACE_CHANGED_EVENT,
  subscribeSessionWorkspaceChanged,
} from './sessionSync'
