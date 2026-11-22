/**
 * 聊天状态的唯一写入口，供 React、流事件与 IPC 共用，并在 HMR 时保留实例。
 * 没有可见选中成员时持有占位对话；启动恢复完成或首次写入时登记为侧栏中的真实会话。
 * 每次状态更新都维护这份不变式。更新返回同一对象时保持引用，避免流式事件重复通知。
 */
import type { Dispatch, SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'

import { isFunction } from '@velaros-ai/velaros/core'

import { createInitialState, sortSessions } from '../../state/session/chatFolderState'
import {
  createSession,
  inheritChatSessionConfiguration,
} from '../../state/session/chatSessionFactories'
import { getSelectedChatSession } from '../../state/session/chatSessionSelection.pure'

import type { ChatSession, ChatState, QueuedChatSubmission } from './chatTypes'

interface PlaceholderConversation {
  session: ChatSession
}

export interface ChatStoreState {
  chat: ChatState
  /** 会话结构变更计数：新建/切换/回退等需要重置滚动或视图的时机 +1。 */
  conversationVersion: number
  /** 磁盘会话是否已水合；未水合前不启动依赖完整会话列表的副作用。 */
  diskSessionHydrated: boolean
  /** 流式期间排队的用户投递，按会话分组；流结束后由 drain effect 依次发出。 */
  queuedSubmissionsBySession: Record<string, QueuedChatSubmission[]>
  /** 排队投递泄洪版本号：每次成功出队 +1，驱动 drain effect 复查队首。 */
  queueDrainVersion: number
  /** 没有可见选中成员时持有的占位对话；写入时实体化。 */
  placeholder: Nullable<PlaceholderConversation>
}

function createPlaceholderConversation(): PlaceholderConversation {
  return { session: createSession({ personId: null, folderId: null }) }
}

/** 维护占位会话不变式；chat 未变时保持原引用，避免多余通知。 */
function reconcilePlaceholder(next: ChatStoreState): ChatStoreState {
  if (!getSelectedChatSession(next.chat)) {
    if (next.placeholder) return next

    return { ...next, placeholder: createPlaceholderConversation() }
  }

  if (!next.placeholder) return next

  return { ...next, placeholder: null }
}

function createChatStoreState(): ChatStoreState {
  return reconcilePlaceholder({
    chat: createInitialState(),
    conversationVersion: 0,
    diskSessionHydrated: false,
    queuedSubmissionsBySession: {},
    queueDrainVersion: 0,
    placeholder: null,
  })
}

function createChatStore(): StoreApi<ChatStoreState> {
  return createStore<ChatStoreState>(() => createChatStoreState())
}

const hotData = import.meta.hot?.data as LooseOptional<{ chatStore?: StoreApi<ChatStoreState> }>

export const chatStore: StoreApi<ChatStoreState> = hotData?.chatStore ?? createChatStore()

if (import.meta.hot) {
  import.meta.hot.data.chatStore = chatStore
}

export function getChatState(): ChatState {
  return chatStore.getState().chat
}

/** 启动或显式绑定资源时，将当前占位对话登记为侧栏中的真实会话。 */
export function ensureCurrentChatSession(): string {
  const session = getDisplayedChatSession()
  if (!getChatState().sessions.some((entry) => entry.id === session.id))
    setChatState((state) => ({
      ...state,
      sessions: sortSessions([session, ...state.sessions]),
      activeSessionId: session.id,
    }))
  return session.id
}

/** 按 React 状态更新约定写入，并维护占位会话不变式。 */
export const setChatState: Dispatch<SetStateAction<ChatState>> = (action) => {
  chatStore.setState((prev) => {
    const chat = isFunction(action) ? action(prev.chat) : action
    if (chat === prev.chat) return prev

    return reconcilePlaceholder({ ...prev, chat })
  })
}

/** 返回欢迎页时创建沿用刚离开会话配置的占位对话。 */
export function clearChatSessionSelection(previous: ChatSession): string {
  const session = createSession(inheritChatSessionConfiguration(previous))
  chatStore.setState((current) => ({
    ...current,
    chat: { ...current.chat, activeSessionId: null },
    placeholder: { session },
  }))
  return session.id
}

/**
 * 在指定成员会话上应用更新；目标是占位会话时先实体化（写入即进入侧边栏）。
 */
export function updateChatSession(
  sessionId: string,
  updater: (session: ChatSession) => ChatSession,
  options: { materializePlaceholder?: boolean } = {}
): void {
  chatStore.setState((prev) => {
    let didUpdate = false
    const sessions = prev.chat.sessions.map((session) => {
      if (session.id !== sessionId) return session

      const updated = updater(session)
      if (updated === session) return session

      didUpdate = true
      return updated
    })

    if (didUpdate)
      return reconcilePlaceholder({
        ...prev,
        chat: { ...prev.chat, sessions: sortSessions(sessions) },
      })

    const placeholder = prev.placeholder
    if (!getSelectedChatSession(prev.chat) && placeholder && placeholder.session.id === sessionId) {
      const session = updater(placeholder.session)
      if (session === placeholder.session) return prev
      if (options.materializePlaceholder === false) return { ...prev, placeholder: { session } }
      return reconcilePlaceholder({
        ...prev,
        chat: {
          ...prev.chat,
          sessions: sortSessions([session, ...prev.chat.sessions]),
          activeSessionId: session.id,
        },
      })
    }

    return prev
  })
}

export function bumpChatConversationVersion(): void {
  chatStore.setState((prev) => ({ ...prev, conversationVersion: prev.conversationVersion + 1 }))
}

export function setChatDiskSessionHydrated(hydrated: boolean): void {
  chatStore.setState((prev) =>
    prev.diskSessionHydrated === hydrated ? prev : { ...prev, diskSessionHydrated: hydrated }
  )
}

export const setQueuedChatSubmissionsBySession: Dispatch<
  SetStateAction<Record<string, QueuedChatSubmission[]>>
> = (action) => {
  chatStore.setState((prev) => {
    const queuedSubmissionsBySession = isFunction(action)
      ? action(prev.queuedSubmissionsBySession)
      : action
    if (queuedSubmissionsBySession === prev.queuedSubmissionsBySession) return prev

    return { ...prev, queuedSubmissionsBySession }
  })
}

export const setChatQueueDrainVersion: Dispatch<SetStateAction<number>> = (action) => {
  chatStore.setState((prev) => ({
    ...prev,
    queueDrainVersion: isFunction(action) ? action(prev.queueDrainVersion) : action,
  }))
}

export function enqueueDeferredChatSubmission(queued: QueuedChatSubmission): void {
  setQueuedChatSubmissionsBySession((prev) => ({
    ...prev,
    [queued.sessionId]: [...(prev[queued.sessionId] ?? []), queued],
  }))
}

export function useChatStore<T>(selector: (state: ChatStoreState) => T): T {
  return useStore(chatStore, selector)
}

/** 界面显示选中成员；没有真实选中成员时显示欢迎页占位会话。 */
export function getDisplayedChatSession(
  state: Pick<ChatStoreState, 'chat' | 'placeholder'> = chatStore.getState()
): ChatSession {
  return getSelectedChatSession(state.chat) ?? state.placeholder!.session
}
