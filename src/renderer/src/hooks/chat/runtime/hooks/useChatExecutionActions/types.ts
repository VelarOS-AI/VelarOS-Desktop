import type { AppLocale } from '@velaros/core/types'
import type { ChatMessage, SerializedMessage, UserActionCardResult } from '@velaros/core/types'

import type { PrepareSessionStreamStartOptions } from '@hooks/chat/runtime/hooks/useChatStreaming/types'
import type {
  ChatComposerSubmission,
  ChatSession,
  ChatState,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'

import type { WithWorkspaceMutationLock } from '../workspaceMutationLock'

export interface UseChatExecutionActionsOptions {
  locale: AppLocale
  stateRef: { current: ChatState }
  pendingClientRequestRef: { current: Nullable<SerializedMessage[]> }
  prepareSessionStreamStart: (
    sessionId: string,
    options?: PrepareSessionStreamStartOptions
  ) => void
  interruptActiveStream: (summary: string) => void
  discardSessionStreamState: (sessionId: string) => void
  enqueueDeferredSubmission: (queued: QueuedChatSubmission) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  bumpConversationVersion: () => void
  runWorkspaceMutationQueued: WithWorkspaceMutationLock
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  isSessionStreaming: (sessionId: string) => boolean
  setPendingClientRequest: (sessionId: string, request: Nullable<SerializedMessage[]>) => void
}

export interface UseChatExecutionActionsReturn {
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  resolveConfirmation: (
    approved: boolean,
    rejectionMessage?: LooseOptional<string>,
    options?: { userActionCardResults?: UserActionCardResult[] }
  ) => Promise<void>
  stopStreaming: () => void
  rewindToMessage: (
    messageId: string,
    options?: { restoreFiles?: boolean }
  ) => Promise<Nullable<ChatMessage>>
}
