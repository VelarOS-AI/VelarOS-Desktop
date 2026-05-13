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
  SESSION_WORKSPACE_CHANGED_EVENT,
  persistSessionWorkspaceOverview,
  subscribeSessionWorkspaceChanged,
} from './sessionSync'

export { ensureSessionWorkspaceHydrated } from './hydration'

export type {
  ActiveChatSessionWorkspaceSyncInput,
  ChatOutboundWorkspaceDeps,
} from './chatSessionWorkspaceBridge'
export {
  prepareWorkspaceForOutboundMessage,
  syncWorkspaceForActiveChatSession,
} from './chatSessionWorkspaceBridge'
