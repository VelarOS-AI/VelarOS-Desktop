import type { AppLocale } from '@velaros-ai/agent/protocol'
import type { SerializedMessage, UserActionCardResult } from '@velaros-ai/agent/protocol'
import type { ConversationRewindPlan } from '@velaros-ai/ui/conversation'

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
  prepareSessionStreamStart: (sessionId: string, options?: PrepareSessionStreamStartOptions) => void
  interruptActiveStream: (
    summary: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Promise<void>
  discardSessionStreamState: (sessionId: string) => void
  enqueueDeferredSubmission: (queued: QueuedChatSubmission) => void
  ensureSessionWorkspacePayloadsHydrated: (sessionId: string) => Promise<void>
  bumpConversationVersion: () => void
  runWorkspaceMutationQueued: WithWorkspaceMutationLock
  /** 用户主动触发的互斥工作区变更（回溯还原文件）；在跑的变更未完时直接拒绝。 */
  runWorkspaceMutationExclusive: WithWorkspaceMutationLock
  markSessionStreaming: (sessionId: string, streaming: boolean) => void
  isSessionStreaming: (sessionId: string) => boolean
  setPendingClientRequest: (sessionId: string, request: Nullable<SerializedMessage[]>) => void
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
  /** 回溯确认框打开那一刻的预览；返回 null 表示这条消息回溯不了。 */
  buildRewindPlanForMessage: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Nullable<ConversationRewindPlan>
  rewindToMessage: (
    messageId: string,
    options?: { restoreFiles?: boolean; sessionId?: LooseOptional<string> }
  ) => Promise<Nullable<ChatMessage>>
}
