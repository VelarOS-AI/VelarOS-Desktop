import type { AppLocale } from '@shared/types'
import type { ChatMessage, SerializedMessage } from '@shared/types'
import type {
  ChatComposerSubmission,
  ChatSession,
  ChatState,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'

export interface UseChatExecutionActionsOptions {
  locale: AppLocale
  stateRef: { current: ChatState }
  streamingRef: { current: boolean }
  pendingClientRequestRef: { current: Nullable<SerializedMessage[]> }
  prepareSessionStreamStart: (sessionId: string) => void
  interruptActiveStream: (summary: string) => void
  discardSessionStreamState: (sessionId: string) => void
  enqueueDeferredSubmission: (queued: QueuedChatSubmission) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
  updateCurrentSession: (updater: (session: ChatSession) => ChatSession) => void
  updateSession: (sessionId: string, updater: (session: ChatSession) => ChatSession) => void
  bumpConversationVersion: () => void
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  isSessionStreaming: (sessionId: string) => boolean
  setPendingClientRequest: (sessionId: string, request: Nullable<SerializedMessage[]>) => void
}

export interface UseChatExecutionActionsReturn {
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  resolveConfirmation: (approved: boolean, rejectionMessage?: LooseOptional<string>) => Promise<void>
  stopStreaming: () => void
  clearMessages: () => Promise<void>
  rewindToMessage: (messageId: string) => Promise<Nullable<ChatMessage>>
}
