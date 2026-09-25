import type { AppLocale, UserActionCardResult } from '@velaros/ipc/protocol'

import type {
  ChatComposerSubmission,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'

export interface UseChatExecutionActionsOptions {
  locale: AppLocale
  prepareSessionStreamStart: (sessionId: string) => void
  interruptActiveStream: (
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<void>
  discardSessionStreamState: (sessionId: string) => void
  enqueueDeferredSubmission: (queued: QueuedChatSubmission) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  isSessionStreaming: (sessionId: string) => boolean
}

export interface UseChatExecutionActionsReturn {
  sendMessage: (
    submission: ChatComposerSubmission,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<boolean>
  resolveConfirmation: (
    approved: boolean,
    rejectionMessage?: LooseOptional<string>,
    options?: {
      sessionId?: LooseOptional<string>
      confirmationId?: string
      userActionCardResults?: UserActionCardResult[]
    }
  ) => Promise<void>
  stopStreaming: (options?: { sessionId?: LooseOptional<string> }) => void
}
