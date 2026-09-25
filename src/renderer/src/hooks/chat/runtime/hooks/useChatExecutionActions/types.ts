import type { AppLocale, UserActionCardResult } from '@velaros/ipc/protocol'
import type { ConversationRewindPlan } from '@velaros-ai/ui/conversation'

import type {
  ChatComposerSubmission,
  QueuedChatSubmission,
} from '@hooks/chat/runtime/models/chatTypes'

import type { PreparedChatRevert } from './useChatExecutionStopRevert'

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
  /** 撤回确认框打开那一刻的预览；返回 null 表示这条消息不能作撤回点。 */
  buildRevertPlanForMessage: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Nullable<ConversationRewindPlan>
  /** 算出撤回消息（不删记录）；运行中或消息不在时抛错。 */
  prepareRevert: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => PreparedChatRevert
}
