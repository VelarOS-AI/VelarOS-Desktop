/**
 * 聊天状态的唯一写入口，供 React、流事件与 IPC 共用，并在 HMR 时保留实例。
 * 没有可见选中成员时持有占位对话；占位不进入侧栏或磁盘，首次写入才实体化。
 * 每次状态更新都维护这份不变式。更新返回同一对象时保持引用，避免流式事件重复通知。
 */
import type { Dispatch, SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'

import { isFunction } from '@velaros-ai/velaros/core'

import { createInitialState, sortSessions } from '../../state/session/chatFolderState'
import { createFreshFolder } from '../../state/session/chatSessionFactories'
import {
  getSelectedChatFolder,
  getSelectedChatSession,
} from '../../state/session/chatSessionSelection.pure'

import type { ChatFolder, ChatSession, ChatState, QueuedChatSubmission } from './chatTypes'

interface PlaceholderConversation {
  folder: ChatFolder
  session: ChatSession
}

interface ExecutionSelection {
  teamId: string
  sessionId: string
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
  /** 只选择团队执行视图，不保存组织关系或另一份会话。 */
  executionSelection: Nullable<ExecutionSelection>
}

function createPlaceholderConversation(chat: ChatState): PlaceholderConversation {
  const activeFolder = getSelectedChatFolder(chat)
  const placeholder = createFreshFolder()
  return {
    folder: placeholder.folder,
    session: {
      ...placeholder.session,
      personId: undefined,
      folderId: activeFolder?.id ?? placeholder.folder.id,
    },
  }
}

function shouldReusePlaceholder(placeholder: PlaceholderConversation, chat: ChatState): boolean {
  const activeFolder = getSelectedChatFolder(chat)
  const expectedFolderId = activeFolder?.id ?? placeholder.folder.id
  return placeholder.session.folderId === expectedFolderId
}

/** 维护占位会话不变式；chat 未变时保持原引用，避免多余通知。 */
function reconcilePlaceholder(next: ChatStoreState): ChatStoreState {
  if (!getSelectedChatSession(next.chat)) {
    if (next.placeholder && shouldReusePlaceholder(next.placeholder, next.chat)) return next

    return { ...next, placeholder: createPlaceholderConversation(next.chat) }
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
    executionSelection: null,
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

/** 按 React 状态更新约定写入，并维护占位会话不变式。 */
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
      const targetFolder = getSelectedChatFolder(prev.chat)
      if (targetFolder) {
        const materializedSession = updater({
          ...placeholder.session,
          folderId: targetFolder.id,
        })
        return reconcilePlaceholder({
          ...prev,
          chat: {
            ...prev.chat,
            folders: prev.chat.folders.map((folder) =>
              folder.id === targetFolder.id
                ? {
                    ...folder,
                    memberSessionIds: folder.memberSessionIds.includes(materializedSession.id)
                      ? folder.memberSessionIds
                      : [...folder.memberSessionIds, materializedSession.id],
                    activeMemberSessionId: materializedSession.id,
                    updatedAt: Date.now(),
                  }
                : folder
            ),
            sessions: sortSessions([
              materializedSession,
              ...prev.chat.sessions.filter((session) => session.id !== materializedSession.id),
            ]),
            activeFolderId: targetFolder.id,
          },
        })
      }

      return reconcilePlaceholder({
        ...prev,
        chat: {
          folders: [placeholder.folder, ...prev.chat.folders],
          sessions: sortSessions([
            updater({
              ...placeholder.session,
              folderId: placeholder.folder.id,
            }),
            ...prev.chat.sessions,
          ]),
          activeFolderId: placeholder.folder.id,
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
  state: Pick<ChatStoreState, 'chat' | 'placeholder'> &
    Partial<Pick<ChatStoreState, 'executionSelection'>> = chatStore.getState()
): ChatSession {
  if (state.executionSelection) {
    const selected = state.chat.sessions.find(
      (session) => session.id === state.executionSelection!.sessionId && session.folderId === null
    )
    if (selected) return selected
  }
  return getSelectedChatSession(state.chat) ?? state.placeholder!.session
}

/** 选中已准入缓存中的团队会话；不存在时不显示其他会话代替。 */
export function selectTeamExecution(selection: Nullable<ExecutionSelection>): void {
  chatStore.setState((state) => {
    if (
      state.executionSelection?.teamId === selection?.teamId &&
      state.executionSelection?.sessionId === selection?.sessionId
    )
      return state
    if (
      selection &&
      !state.chat.sessions.some(
        (session) => session.id === selection.sessionId && session.folderId === null
      )
    )
      throw new RendererError('Team execution session has not been admitted')
    return {
      ...state,
      executionSelection: selection,
      conversationVersion: state.conversationVersion + 1,
    }
  })
}

/** 换号时只移除团队展示缓存，持久会话与组织资料仍由主进程保留。 */
export function discardTeamSessionProjections(): string[] {
  const ids = new Set(
    chatStore
      .getState()
      .chat.sessions.filter((session) => session.folderId === null)
      .map((session) => session.id)
  )
  if (!ids.size) return []
  chatStore.setState((state) =>
    reconcilePlaceholder({
      ...state,
      executionSelection: null,
      chat: {
        ...state.chat,
        sessions: state.chat.sessions.filter((session) => !ids.has(session.id)),
      },
      queuedSubmissionsBySession: Object.fromEntries(
        Object.entries(state.queuedSubmissionsBySession).filter(([id]) => !ids.has(id))
      ),
    })
  )
  return [...ids]
}
