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
  streamingRef: { current: boolean }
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
  withWorkspaceMutationLock: WithWorkspaceMutationLock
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
  travelToCheckpoint: (checkpointId: string, options?: { restoreFiles?: boolean }) => Promise<void>
  travelStepBack: (options?: { restoreFiles?: boolean }) => Promise<void>
  travelStepForward: (options?: { restoreFiles?: boolean }) => Promise<void>
  travelToHead: (options?: { restoreFiles?: boolean }) => Promise<void>
  /** 会话内分支动作按域分组，避免在消费侧打散成扁平字段。 */
  sessionBranchActions: SessionBranchActions
}

export interface SessionBranchSwitchOptions {
  /** 是否同时还原工作区文件（false 时仅切换对话分支，不动磁盘）。默认 false。 */
  restoreFiles?: boolean
}

export interface SessionBranchActions {
  createSessionBranch: (name: string, sourceBranchId?: LooseOptional<string>) => Promise<void>
  switchSessionBranch: (branchId: string, options?: SessionBranchSwitchOptions) => Promise<void>
  renameSessionBranch: (branchId: string, name: string) => void
  deleteSessionBranch: (branchId: string) => Promise<void>
}
