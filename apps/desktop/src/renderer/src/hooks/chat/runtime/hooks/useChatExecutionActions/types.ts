import type { AppLocale } from '@velaros-ai/agent/protocol'
import type { SerializedMessage, UserActionCardResult } from '@velaros-ai/agent/protocol'

import type { PrepareSessionStreamStartOptions } from '@hooks/chat/runtime/hooks/useChatStreaming/types'
import type {
  ChatComposerSubmission,
  ChatMessage,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'

import type { WithWorkspaceMutationLock } from '../workspaceMutationLock'

export interface UseChatExecutionActionsOptions {
  locale: AppLocale
  pendingClientRequestRef: { current: Nullable<SerializedMessage[]> }
  prepareSessionStreamStart: (
    sessionId: string,
    options?: PrepareSessionStreamStartOptions
  ) => void
  interruptActiveStream: (
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  discardSessionStreamState: (sessionId: string) => void
  enqueueDeferredSubmission: (queued: QueuedChatSubmission) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
  bumpConversationVersion: () => void
  runWorkspaceMutationQueued: WithWorkspaceMutationLock
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  isSessionStreaming: (sessionId: string) => boolean
  setPendingClientRequest: (sessionId: string, request: Nullable<SerializedMessage[]>) => void
}

export interface UseChatExecutionActionsReturn {
  sendMessage: (
    submission: ChatComposerSubmission,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<void>
  resolveConfirmation: (
    approved: boolean,
    rejectionMessage?: LooseOptional<string>,
    options?: {
      sessionId?: LooseOptional<string>
      userActionCardResults?: UserActionCardResult[]
    }
  ) => Promise<void>
  stopStreaming: (options?: { sessionId?: LooseOptional<string> }) => void
  rewindToMessage: (
    messageId: string,
    options?: { restoreFiles?: boolean; sessionId?: LooseOptional<string> }
  ) => Promise<Nullable<ChatMessage>>
}
