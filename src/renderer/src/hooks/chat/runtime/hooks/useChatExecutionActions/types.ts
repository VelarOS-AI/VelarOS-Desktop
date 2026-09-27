import type { AppLocale, InteractionAnswer } from '@velaros/ipc/protocol'

import type {
  ChatComposerSubmission,
  QueuedChatSubmission,
} from '@/hooks/chat/runtime/models/chatTypes'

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
  /** 交互卡上的回答，按会话与请求身份交回。 */
  answerInteraction: (
    sessionId: string,
    requestId: string,
    answer: InteractionAnswer
  ) => Promise<void>
  stopStreaming: (options?: { sessionId?: LooseOptional<string> }) => void
}
