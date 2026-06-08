/**
 * 聊天 Context 契约：useChat 的公开返回类型、按域切片，以及跨 HMR 复用的 Context 实例。
 * 从 useChat/index.tsx 抽出，分离「Context 契约」与「Provider 实现」。
 */
import { createContext } from 'react'
import type React from 'react'

import type {
  ChatMessage,
  ChatProviderId,
  MemoryBackgroundJobFinishedEvent,
  StreamExecutionGraphPayload,
  UserActionCardResult,
} from '@velaros/core/types'
import type {
  ChatComposerSubmission,
  ChatRuntimeState,
  ChatSession,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'

import type { SessionBranchActions } from '../useChatExecutionActions/types'

export interface UseChatReturn {
  sessions: ChatSession[]
  activeSessionId: string
  currentSession: ChatSession
  messages: ChatMessage[]
  queuedMessages: ChatMessage[]
  isStreaming: boolean
  runtime: ChatRuntimeState
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph: LooseOptional<StreamExecutionGraphPayload>
  conversationVersion: number
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
  requestContextCompaction: () => void
  restoreContextView: (viewId: string) => void
  resolveConfirmation: (
    approved: boolean,
    rejectionMessage?: LooseOptional<string>,
    options?: { userActionCardResults?: UserActionCardResult[] }
  ) => Promise<void>
  stopStreaming: () => void
  translateThinkingBlock: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  rewindToMessage: (messageId: string) => Promise<Nullable<ChatMessage>>
  travelToCheckpoint: (checkpointId: string, options?: { restoreFiles?: boolean }) => Promise<void>
  travelStepBack: (options?: { restoreFiles?: boolean }) => Promise<void>
  travelStepForward: (options?: { restoreFiles?: boolean }) => Promise<void>
  travelToHead: (options?: { restoreFiles?: boolean }) => Promise<void>
  sessionBranchActions: SessionBranchActions
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
  startNewChat: () => string
  startNewDevSession: () => string
  ensureSessionKind: (kind: ChatSession['kind']) => void
  selectSession: (sessionId: string) => void
  setSessionAutoMemoryEnabled: (enabled: ChatSession['autoMemoryEnabled']) => void
  setSessionGoalMode: (enabled: ChatSession['goalMode']) => void
  setSessionPureChatMode: (enabled: ChatSession['pureChatMode']) => void
  setSessionWorkspaceSandboxEnabled: (enabled: ChatSession['workspaceSandboxEnabled']) => void
  setSessionWebSearchEnabled: (enabled: ChatSession['webSearchEnabled']) => void
  setSessionPermissionApprovalMode: (mode: ChatSession['permissionApprovalMode']) => void
  setSessionRunProfile: (profile: ChatSession['runProfile']) => void
  setSessionModel: (model: string, defaultModel: string) => void
  setSessionModelSelection: (
    provider: ChatProviderId,
    model: string,
    defaultSelection: {
      provider: ChatProviderId
      model: string
    }
  ) => void
  renameSession: (sessionId: string, title: string) => boolean
  deletingSessionId: Nullable<string>
  deleteSession: (sessionId: string) => Promise<void>
  hasOlderMessages: boolean
  isLoadingOlderMessages: boolean
  loadOlderMessages: () => Promise<void>
  dismissStickyDockItem: (itemId: string) => void
}

type ChatContextStateSlice = Pick<
  UseChatReturn,
  | 'sessions'
  | 'activeSessionId'
  | 'currentSession'
  | 'messages'
  | 'queuedMessages'
  | 'isStreaming'
  | 'runtime'
  | 'trace'
  | 'turnContexts'
  | 'executionGraph'
  | 'conversationVersion'
>

type ChatContextActionSlice = Pick<
  UseChatReturn,
  | 'sendMessage'
  | 'requestContextCompaction'
  | 'restoreContextView'
  | 'resolveConfirmation'
  | 'stopStreaming'
  | 'translateThinkingBlock'
  | 'rewindToMessage'
  | 'travelToCheckpoint'
  | 'travelStepBack'
  | 'travelStepForward'
  | 'travelToHead'
  | 'sessionBranchActions'
  | 'appendMemorySaveCard'
  | 'dismissStickyDockItem'
>

type ChatContextSessionSlice = Pick<
  UseChatReturn,
  | 'startNewChat'
  | 'startNewDevSession'
  | 'ensureSessionKind'
  | 'selectSession'
  | 'setSessionAutoMemoryEnabled'
  | 'setSessionGoalMode'
  | 'setSessionPureChatMode'
  | 'setSessionWorkspaceSandboxEnabled'
  | 'setSessionWebSearchEnabled'
  | 'setSessionPermissionApprovalMode'
  | 'setSessionRunProfile'
  | 'setSessionModel'
  | 'setSessionModelSelection'
  | 'renameSession'
  | 'deletingSessionId'
  | 'deleteSession'
>

type ChatContextPagingSlice = Pick<
  UseChatReturn,
  'hasOlderMessages' | 'isLoadingOlderMessages' | 'loadOlderMessages'
>

export interface ChatContextValue {
  state: ChatContextStateSlice
  actions: ChatContextActionSlice
  session: ChatContextSessionSlice
  paging: ChatContextPagingSlice
}

const chatContextHotData = import.meta.hot?.data as LooseOptional<{
  chatContext?: React.Context<Nullable<ChatContextValue>>
}>

/** 热更新时复用同一 Context，避免 Provider 与 useChat 指向不同实例。 */
export const ChatContext =
  chatContextHotData?.chatContext ?? createContext<Nullable<ChatContextValue>>(null)

if (import.meta.hot) {
  import.meta.hot.data.chatContext = ChatContext
}
