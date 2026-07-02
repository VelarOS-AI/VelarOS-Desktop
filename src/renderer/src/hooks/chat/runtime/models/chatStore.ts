/**
 * 聊天全局 store（zustand vanilla）：ChatState、会话版本、磁盘水合标记与排队投递的唯一持有者。
 *
 * 状态放模块级 store 而非 Provider 组件里：
 *  - 副作用与流式事件路径直接 `getChatState()` / action 函数，不再层层穿 `stateRef`；
 *  - 跨 HMR 天然保留（store 实例挂 hot.data），取代旧 chatProviderHmrState 快照机制；
 *  - React 端经 `useChatStore(selector)` 按需订阅。
 *
 * 占位会话不变式由 store 内部维护：`chat.folders` 为空 ⇔ `placeholder` 存在。
 * 占位 folder+成员用于渲染右侧欢迎页，不进入 `chat.folders`（侧边栏保持为空）；
 * 用户向占位会话写入时由 {@link updateChatSession} 实体化为真实对话。
 */
import type { Dispatch, SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'

import {
  createFreshFolder,
  createInitialState,
  getActiveSession,
  sortSessions,
} from '../../state/session/chatSessionState'

import type {
  ChatFolder,
  ChatSession,
  ChatState,
  QueuedChatSubmission,
} from './chatTypes'

interface PlaceholderConversation {
  folder: ChatFolder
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
  /** 占位对话（folders 为空时非 null）；驱动欢迎页，写入时实体化。 */
  placeholder: Nullable<PlaceholderConversation>
}

/** 维护占位会话不变式；chat 未变时保持原引用，避免多余通知。 */
function reconcilePlaceholder(next: ChatStoreState): ChatStoreState {
  if (next.chat.folders.isEmpty) {
    if (next.placeholder) return next

    return { ...next, placeholder: createFreshFolder({ kind: 'chat' }) }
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

/**
 * 兼容旧 `stateRef: { current: ChatState }` 形参的只读视图；始终反映 store 最新值。
 * 迁移完成后调用方应直接改用 {@link getChatState}。
 */
export const chatStateRef: { current: ChatState } = {
  get current(): ChatState {
    return getChatState()
  },
  set current(_value: ChatState) {
    throw new RendererError('chatStateRef 是只读视图，请通过 setChatState 更新状态。')
  },
}

/** 与 React `Dispatch<SetStateAction<ChatState>>` 同构，旧 setState 调用方零改动接入。 */
export const setChatState: Dispatch<SetStateAction<ChatState>> = (action) => {
  chatStore.setState((prev) => {
    const chat = isFunction(action) ? action(prev.chat) : action
    if (chat === prev.chat) return prev

    return reconcilePlaceholder({ ...prev, chat })
  })
}

/**
 * 在指定成员会话上应用更新；目标是占位会话时先实体化（写入即进入侧边栏）。
 */
export function updateChatSession(
  sessionId: string,
  updater: (session: ChatSession) => ChatSession
): void {
  chatStore.setState((prev) => {
    let didUpdate = false
    const sessions = prev.chat.sessions.map((session) => {
      if (session.id !== sessionId) return session

      didUpdate = true
      return updater(session)
    })

    if (didUpdate) return reconcilePlaceholder({
        ...prev,
        chat: { ...prev.chat, sessions: sortSessions(sessions) },
      })

    const placeholder = prev.placeholder
    if (prev.chat.folders.isEmpty && placeholder && placeholder.session.id === sessionId)
      return reconcilePlaceholder({
        ...prev,
        chat: {
          folders: [placeholder.folder],
          sessions: [updater(placeholder.session)],
          activeFolderId: placeholder.folder.id,
        },
      })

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

export function clearQueuedChatSubmissionsForSession(sessionId: string): void {
  setQueuedChatSubmissionsBySession((prev) => {
    const pending = prev[sessionId]
    if (!pending || pending.isEmpty) return prev

    const next = { ...prev }
    delete next[sessionId]
    return next
  })
}

/**
 * 当前会话 = 活跃 folder 的活跃成员；无真实会话时回落占位会话。
 * 占位不变式保证 folders 为空时 placeholder 必然存在。
 */
export function getCurrentChatSession(state: ChatStoreState = chatStore.getState()): ChatSession {
  return getActiveSession(state.chat) ?? state.placeholder!.session
}

/** 仅供测试：重置 store 到初始状态（含占位会话不变式）。 */
export function resetChatStoreForTesting(): void {
  chatStore.setState(createChatStoreState(), true)
}

export function useChatStore<T>(selector: (state: ChatStoreState) => T): T {
  return useStore(chatStore, selector)
}
