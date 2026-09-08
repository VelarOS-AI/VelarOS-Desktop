/**
 * 聊天 Context 契约：useChat 的公开返回类型与动作 Context。
 *
 * 状态（会话列表/当前会话/分页游标等）一律经 chatStore selector 订阅，不再走 Context；
 * Context 只分发 Provider 内装配的动作集合（发送/确认/会话管理等需要 React 侧编排的函数）。
 */
import { createContext } from 'react'
import type { StreamExecutionGraphPayload, UserActionCardResult } from '@velaros-ai/agent/protocol'
import type { ChatProviderId } from '@velaros-ai/model/contracts'
import type { ConversationRewindPlan } from '@velaros-ai/ui/conversation'
import type React from 'react'

import type { AgentEngineId } from '@velaros/ipc'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { ClosedSpaceRuntimeGate } from '@shared/capabilities/DesktopSpaceRuntimeGates'
import type { ChatSessionInteractionState } from '@hooks/chat/runtime/models/chatRuntimeLifecycle'
import type {
  ChatComposerSubmission,
  ChatFolderExecutionBinding,
  ChatMessage,
  ChatRuntimeState,
  ChatSession,
  ChatTraceEvent,
  ChatTurnContextSnapshot,
} from '@hooks/chat/runtime/models/chatTypes'
import type { SidebarFolderMemberMoveRequest } from '@hooks/chat/state/session/chatSessionState'

import type { SidebarFolderGroup } from './chatSessionListItems.pure'

export interface StartNewChatOptions {
  projectRef?: LooseOptional<string>
}

export interface UseChatReturn {
  sessions: ChatSession[]
  activeSessionId: string
  currentSession: ChatSession
  /** 当前 folder 的全部成员会话（=各工作区），驱动右侧切换器的多工作区列表。 */
  activeFolderMembers: ChatSession[]
  /** 是否存在当前真实对话；为 false 时右侧渲染占位页（currentSession 为占位会话）。 */
  hasConversation: boolean
  messages: ChatMessage[]
  queuedMessages: ChatMessage[]
  isStreaming: boolean
  /**
   * 当前会话交互状态 —— isStreaming 与 runtime.status 的唯一合并读法（等待交互优先）。
   * 新消费方优先读它，不要再自行组合 isStreaming/runtime.status。
   */
  interactionState: ChatSessionInteractionState
  runtime: ChatRuntimeState
  trace: ChatTraceEvent[]
  turnContexts: ChatTurnContextSnapshot[]
  executionGraph: LooseOptional<StreamExecutionGraphPayload>
  conversationVersion: number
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
  translateThinkingBlock: (request: {
    messageId: string
    blockIndex: number
    text: string
  }) => Promise<void>
  /** 回溯确认框打开那一刻的预览；返回 null 表示这条消息回溯不了。 */
  buildRewindPlanForMessage: (
    messageId: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => Nullable<ConversationRewindPlan>
  rewindToMessage: (
    messageId: string,
    options?: { restoreFiles?: boolean; sessionId?: LooseOptional<string> }
  ) => Promise<Nullable<ChatMessage>>
  startNewChat: (options?: StartNewChatOptions) => string
  startNewEngineFolder: (engineId: AgentEngineId, workspaceRoot: string) => Promise<string>
  startNewFolder: (options?: { readonly title?: string }) => string
  clearActiveSessionSelection: () => void
  ensureSessionKind: () => void
  selectSession: (sessionId: string, memberSessionId?: LooseOptional<string>) => void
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
    options?: {
      projectRef?: LooseOptional<string>
      browserSiteUrl?: LooseOptional<string>
      forceNew?: boolean
      deferProjectBinding?: boolean
      /** engine 空间必填：这个工作区归哪个外部 agent、盯哪个目录（绑定属于工作区，不属于 folder）。 */
      engineBinding?: LooseOptional<ChatFolderExecutionBinding>
    }
  ) => Promise<boolean>
  bindActiveSessionProject: (projectRef: string) => boolean
  reorderSidebarFolders: (orderedFolderIds: readonly string[]) => void
  moveSidebarFolderMember: (request: SidebarFolderMemberMoveRequest) => void
  setSidebarFolderPinned: (folderId: string, pinned: boolean) => void
  setSidebarFolderMemberPinned: (memberSessionId: string, pinned: boolean) => void
  setSessionGoalMode: (
    enabled: ChatSession['goalMode'],
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  setSessionPureChatMode: (
    enabled: ChatSession['pureChatMode'],
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  setSessionModel: (
    model: string,
    defaultModel: string,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  setSessionModelSelection: (
    provider: ChatProviderId,
    model: string,
    defaultSelection: {
      provider: ChatProviderId
      model: string
    },
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  renameSession: (sessionId: string, title: string) => boolean
  deletingSessionId: Nullable<string>
  archiveSession: (sessionId: string) => Promise<void>
  unarchiveSession: (sessionId: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
  archiveWorkspace: (memberSessionId: string) => Promise<void>
  unarchiveWorkspace: (memberSessionId: string) => Promise<void>
  /** 只恢复整条已归档对话里的一个工作区；其余成员转为单独归档（仅归档页使用）。 */
  unarchiveWorkspaceOnlyFromArchivedFolder: (memberSessionId: string) => Promise<void>
  deleteWorkspace: (memberSessionId: string) => Promise<void>
  hasOlderMessages: boolean
  isLoadingOlderMessages: boolean
  loadOlderMessages: () => Promise<void>
  dismissConversationCard: (itemId: string) => void
}

export interface ChatSessionListItem {
  id: string
  itemId: string
  memberSessionId: string
  workspaceTitle: string
  workspaceSpace: WorkspaceSpaceKind
  workspaceRoot: Nullable<string>
  browserSiteUrl: Nullable<string>
  /**
   * 这个**工作区**归哪个外部 agent 执行（没绑就是 null）。
   *
   * 权威源是注册表里的成员级绑定（解析规则见 `shared/chat/folderExecutionBinding`，与
   * `useSessionEngineBinding`、主进程路由同一份）；列表项在投影时一次查好，侧边栏各行才不必
   * 各自回查 store。它只用于**显示身份**（画哪家的 logo），不参与任何执行路由判断。
   */
  engineId: Nullable<AgentEngineId>
  /** 只裁决当前工作区成员；同 folder 的其他成员不受连带影响。 */
  runtimeGate: Nullable<ClosedSpaceRuntimeGate>
  isMemberPinned: boolean
  /** 侧边栏会话列表分组判别子；单一值 —— 仅剩聊天会话（开发工作台已随该轴一并移除）。 */
  kind: 'chat'
  title: string
  createdAt: number
  updatedAt: number
  isStreaming: boolean
  interactionState: ChatSessionInteractionState
  runtimeStatus: ChatRuntimeState['status']
  lastRunStartedAt: Nullable<number>
  lastRunFinishedAt: Nullable<number>
  isEmpty: boolean
}

type ChatContextActionSlice = Pick<
  UseChatReturn,
  | 'sendMessage'
  | 'resolveConfirmation'
  | 'stopStreaming'
  | 'translateThinkingBlock'
  | 'buildRewindPlanForMessage'
  | 'rewindToMessage'
  | 'dismissConversationCard'
>

type ChatContextSessionActionSlice = Pick<
  UseChatReturn,
  | 'startNewChat'
  | 'startNewEngineFolder'
  | 'startNewFolder'
  | 'clearActiveSessionSelection'
  | 'ensureSessionKind'
  | 'selectSession'
  | 'selectActiveSessionWorkspaceContext'
  | 'selectOrCreateActiveSessionProjectWorkspaceContext'
  | 'selectOrCreateActiveSessionBrowserWorkspaceContext'
  | 'selectOrCreateActiveSessionSystemWorkspaceContext'
  | 'addWorkspaceToFolder'
  | 'bindActiveSessionProject'
  | 'reorderSidebarFolders'
  | 'moveSidebarFolderMember'
  | 'setSidebarFolderPinned'
  | 'setSidebarFolderMemberPinned'
  | 'setSessionGoalMode'
  | 'setSessionPureChatMode'
  | 'setSessionModel'
  | 'setSessionModelSelection'
  | 'renameSession'
  | 'archiveSession'
  | 'unarchiveSession'
  | 'deleteSession'
  | 'archiveWorkspace'
  | 'unarchiveWorkspace'
  | 'unarchiveWorkspaceOnlyFromArchivedFolder'
  | 'deleteWorkspace'
>

/**
 * Provider 装配的全部动作 + 少量随动作生命周期变化的标记（删除中/加载更早消息中）。
 * 动作本体都是 memoized 函数，Context value 仅在这两个标记变化时更换引用。
 */
export type ChatRuntimeActionsContextValue = ChatContextActionSlice &
  ChatContextSessionActionSlice &
  Pick<UseChatReturn, 'deletingSessionId' | 'isLoadingOlderMessages' | 'loadOlderMessages'>

export interface ChatSessionListContextValue {
  sessions: ChatSessionListItem[]
  /** 侧边栏 folder 分组（折叠目录 + 嵌套工作区成员行）。 */
  folderGroups: SidebarFolderGroup[]
  /** 已归档 folder，只供归档管理页消费。 */
  archivedFolderGroups: SidebarFolderGroup[]
  /** 未归档 folder 中被单独归档的工作区，只供归档管理页消费。 */
  archivedWorkspaceGroups: SidebarFolderGroup[]
  activeSessionId: string
  activeMemberSessionId: string
  diskSessionHydrated: boolean
  isStreaming: boolean
  deletingSessionId: Nullable<string>
}

const chatContextHotData = import.meta.hot?.data as LooseOptional<{
  chatRuntimeActionsContext?: React.Context<Nullable<ChatRuntimeActionsContextValue>>
}>

/** 热更新时复用同一 Context，避免 Provider 与 useChat 指向不同实例。 */
export const ChatRuntimeActionsContext =
  chatContextHotData?.chatRuntimeActionsContext ??
  createContext<Nullable<ChatRuntimeActionsContextValue>>(null)

if (import.meta.hot) {
  import.meta.hot.data.chatRuntimeActionsContext = ChatRuntimeActionsContext
}

export type { ChatContextSessionActionSlice }
