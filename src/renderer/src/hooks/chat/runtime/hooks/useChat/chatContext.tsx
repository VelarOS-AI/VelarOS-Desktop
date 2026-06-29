/**
 * 聊天 Context 契约：useChat 的公开返回类型、按域切片，以及跨 HMR 复用的 Context 实例。
 * 从 useChat/index.tsx 抽出，分离「Context 契约」与「Provider 实现」。
 */
import { createContext } from 'react'
import type React from 'react'

import type { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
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
import type { ChatSessionKind } from '@hooks/chat/runtime/models/chatTypes'

import type { SidebarFolderGroup } from './chatSessionListItems.pure'

export interface UseChatReturn {
  sessions: ChatSession[]
  activeSessionId: string
  currentSession: ChatSession
  /** 当前 folder 的全部成员会话（=各工作区），驱动右侧切换器的多工作区列表。 */
  activeFolderMembers: ChatSession[]
  /** 是否存在真实对话；为 false 时右侧渲染占位页（currentSession 为占位会话）。 */
  hasConversation: boolean
  messages: ChatMessage[]
  queuedMessages: ChatMessage[]
  isStreaming: boolean
  runtime: ChatRuntimeState
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph: LooseOptional<StreamExecutionGraphPayload>
  conversationVersion: number
  sendMessage: (submission: ChatComposerSubmission) => Promise<void>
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
  rewindToMessage: (
    messageId: string,
    options?: { restoreFiles?: boolean }
  ) => Promise<Nullable<ChatMessage>>
  appendMemorySaveCard: (event: MemoryBackgroundJobFinishedEvent) => void
  startNewChat: () => string
  startNewDevSession: () => string
  ensureSessionKind: (kind: ChatSession['kind']) => void
  selectSession: (sessionId: string, workspaceContextId?: LooseOptional<string>) => void
  selectActiveSessionWorkspaceContext: (contextId: string) => boolean
  selectOrCreateActiveSessionProjectWorkspaceContext: (projectRef: string) => boolean
  selectOrCreateActiveSessionBrowserWorkspaceContext: (
    url?: LooseOptional<string>,
    contextId?: LooseOptional<string>
  ) => boolean
  selectOrCreateActiveSessionSystemWorkspaceContext: () => boolean
  addWorkspaceToFolder: (
    folderId: string,
    space: WorkspaceSpaceKind,
    options?: { projectRef?: LooseOptional<string> }
  ) => Promise<boolean>
  bindActiveSessionProject: (projectRef: string) => boolean
  setSessionGoalMode: (enabled: ChatSession['goalMode']) => void
  setSessionPureChatMode: (enabled: ChatSession['pureChatMode']) => void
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

export interface ChatSessionListItem {
  id: string
  itemId: string
  workspaceContextId: string
  workspaceTitle: string
  workspaceSpace: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  browserSiteUrl: Nullable<string>
  kind: ChatSessionKind
  title: string
  createdAt: number
  updatedAt: number
  isStreaming: boolean
  isEmpty: boolean
  crewAgentRuns: ChatSession['crewAgentRuns']
}

type ChatContextCurrentSessionSlice = Pick<
  UseChatReturn,
  | 'sessions'
  | 'activeSessionId'
  | 'currentSession'
  | 'activeFolderMembers'
  | 'hasConversation'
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
  | 'restoreContextView'
  | 'resolveConfirmation'
  | 'stopStreaming'
  | 'translateThinkingBlock'
  | 'rewindToMessage'
  | 'appendMemorySaveCard'
  | 'dismissStickyDockItem'
>

type ChatContextSessionSlice = Pick<
  UseChatReturn,
  | 'startNewChat'
  | 'startNewDevSession'
  | 'ensureSessionKind'
  | 'selectSession'
  | 'selectActiveSessionWorkspaceContext'
  | 'selectOrCreateActiveSessionProjectWorkspaceContext'
  | 'selectOrCreateActiveSessionBrowserWorkspaceContext'
  | 'selectOrCreateActiveSessionSystemWorkspaceContext'
  | 'addWorkspaceToFolder'
  | 'bindActiveSessionProject'
  | 'setSessionGoalMode'
  | 'setSessionPureChatMode'
  | 'setSessionModel'
  | 'setSessionModelSelection'
  | 'renameSession'
  | 'deletingSessionId'
  | 'deleteSession'
>

type ChatContextSessionActionSlice = Omit<ChatContextSessionSlice, 'deletingSessionId'>

type ChatContextPagingSlice = Pick<
  UseChatReturn,
  'hasOlderMessages' | 'isLoadingOlderMessages' | 'loadOlderMessages'
>

export interface ChatSessionListContextValue {
  sessions: ChatSessionListItem[]
  /** 侧边栏 folder 分组（折叠目录 + 嵌套工作区成员行）。 */
  folderGroups: SidebarFolderGroup[]
  activeSessionId: string
  activeWorkspaceContextId: string
  isStreaming: boolean
  deletingSessionId: Nullable<string>
}

export interface ChatContextValue {
  state: ChatContextStateSlice
  actions: ChatContextActionSlice
  session: ChatContextSessionSlice
  paging: ChatContextPagingSlice
}

const chatContextHotData = import.meta.hot?.data as LooseOptional<{
  chatContext?: React.Context<Nullable<ChatContextValue>>
  chatCurrentSessionContext?: React.Context<Nullable<ChatContextCurrentSessionSlice>>
  chatActionsContext?: React.Context<Nullable<ChatContextActionSlice>>
  chatSessionActionsContext?: React.Context<Nullable<ChatContextSessionActionSlice>>
  chatSessionListContext?: React.Context<Nullable<ChatSessionListContextValue>>
  chatPagingContext?: React.Context<Nullable<ChatContextPagingSlice>>
}>

/** 热更新时复用同一 Context，避免 Provider 与 useChat 指向不同实例。 */
export const ChatContext =
  chatContextHotData?.chatContext ?? createContext<Nullable<ChatContextValue>>(null)
export const ChatCurrentSessionContext =
  chatContextHotData?.chatCurrentSessionContext ??
  createContext<Nullable<ChatContextCurrentSessionSlice>>(null)
export const ChatActionsContext =
  chatContextHotData?.chatActionsContext ?? createContext<Nullable<ChatContextActionSlice>>(null)
export const ChatSessionActionsContext =
  chatContextHotData?.chatSessionActionsContext ??
  createContext<Nullable<ChatContextSessionActionSlice>>(null)
export const ChatSessionListContext =
  chatContextHotData?.chatSessionListContext ??
  createContext<Nullable<ChatSessionListContextValue>>(null)
export const ChatPagingContext =
  chatContextHotData?.chatPagingContext ?? createContext<Nullable<ChatContextPagingSlice>>(null)

if (import.meta.hot) {
  import.meta.hot.data.chatContext = ChatContext
  import.meta.hot.data.chatCurrentSessionContext = ChatCurrentSessionContext
  import.meta.hot.data.chatActionsContext = ChatActionsContext
  import.meta.hot.data.chatSessionActionsContext = ChatSessionActionsContext
  import.meta.hot.data.chatSessionListContext = ChatSessionListContext
  import.meta.hot.data.chatPagingContext = ChatPagingContext
}

export type {
  ChatContextActionSlice,
  ChatContextCurrentSessionSlice,
  ChatContextPagingSlice,
  ChatContextSessionActionSlice,
}
