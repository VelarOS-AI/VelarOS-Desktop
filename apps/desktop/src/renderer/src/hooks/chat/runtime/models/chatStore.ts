/**
 * 域：聊天状态的**唯一权威**（zustand vanilla，模块级）——ChatState、会话版本、磁盘水合标记、
 * 排队投递、占位会话。**所有写入必须经这里的 action**，禁止在别处改会话对象或数组。
 *
 * ## 为什么是模块级 store 而不是 Provider state
 *  - 流式事件与 IPC 副作用是**渲染树之外**的写入方，它们直接 `getChatState()` / action 调用，
 *    不必层层穿 `stateRef`（旧形态：上帝 Provider + ref 穿透，改一处要动十几个文件）；
 *  - 跨 HMR 天然保留（store 实例挂 `hot.data`），取代旧的手工快照恢复；
 *  - React 端按 selector 订阅，流式 delta 不会击穿只关心列表结构的消费方。
 *
 * ## 占位会话不变式（改动前必须理解）
 * **没有活跃 folder ⇔ `placeholder` 非 null**。占位 folder+成员用来渲染右侧欢迎页，但**不进入**
 * `chat.folders`——否则空会话会污染侧边栏与落盘。用户第一次向占位会话写入时，`updateChatSession`
 * 就地把它**实体化**成真实对话（进 folder、成为活跃成员）。
 * 这个不变式由 `reconcilePlaceholder` 在**每次 setState 后**重建；任何绕过 action 的直接写入都会
 * 让它失效，表现为欢迎页与真实会话同时存在或都不存在。
 *
 * ## 引用稳定性是性能契约
 * `updateChatSession` 在 updater 返回同一引用时**原样返回旧 state**（不产生新对象），
 * `reconcilePlaceholder` 亦然。上游据此用引用比较做订阅裁剪——破坏它不会有功能错，
 * 但会让每条 delta 触发全树重渲染。
 */
import { isEmpty,isFunction } from '@velaros-ai/core'
import type { Dispatch, SetStateAction } from 'react'
import { useStore } from 'zustand'
import { createStore, type StoreApi } from 'zustand/vanilla'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import {
  createFreshFolder,
  createInitialState,
  createSession,
  getActiveSession,
  getActiveSessionForSurface,
  getChatFolderSurfaceActiveKey,
  isFolderMemberArchived,
  sortSessions,
} from '../../state/session/chatSessionState'

import type {
  ChatFolder,
  ChatFolderSurfaceScope,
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

function getActiveFolderFromChat(chat: ChatState): Nullable<ChatFolder> {
  return chat.folders.find((folder) => folder.id === chat.activeFolderId) ?? null
}

function getSelectedChatMember(chat: ChatState): Nullable<ChatSession> {
  const folder = getActiveFolderFromChat(chat)
  if (!folder) return null

  return (
    chat.sessions.find(
      (session) =>
        session.id === folder.activeMemberSessionId &&
        session.folderId === folder.id &&
        !isFolderMemberArchived(folder, session.id)
    ) ??
    chat.sessions.find(
      (session) =>
        folder.memberSessionIds.includes(session.id) &&
        session.folderId === folder.id &&
        !isFolderMemberArchived(folder, session.id)
    ) ??
    null
  )
}

export function hasSelectedChatFolder(chat: ChatState): boolean {
  return !!getSelectedChatMember(chat)
}

function createPlaceholderConversation(chat: ChatState): PlaceholderConversation {
  const activeFolder = getActiveFolderFromChat(chat)
  const placeholder = createFreshFolder({ kind: activeFolder?.kind ?? 'chat' })
  if (!activeFolder) return placeholder

  return {
    folder: placeholder.folder,
    session: {
      ...placeholder.session,
      folderId: activeFolder.id,
      kind: activeFolder.kind,
    },
  }
}

function shouldReusePlaceholder(placeholder: PlaceholderConversation, chat: ChatState): boolean {
  const activeFolder = getActiveFolderFromChat(chat)
  const expectedKind = activeFolder?.kind ?? 'chat'
  const expectedFolderId = activeFolder?.id ?? placeholder.folder.id
  return (
    placeholder.session.kind === expectedKind && placeholder.session.folderId === expectedFolderId
  )
}

const scopedPlaceholderSessionCache = new Map<string, ChatSession>()

function getScopedPlaceholderSession(surfaceScope: ChatFolderSurfaceScope): ChatSession {
  const normalizedScope: ChatFolderSurfaceScope = {
    ...surfaceScope,
    surface: surfaceScope.surface.trim(),
    resourceId: surfaceScope.resourceId?.trim(),
  }
  const surfaceKey = getChatFolderSurfaceActiveKey(normalizedScope)
  const cached = scopedPlaceholderSessionCache.get(surfaceKey)
  if (cached) return cached

  const session = createSession({
    id: `placeholder-session:${surfaceKey}`,
    folderId: `placeholder-folder:${surfaceKey}`,
    kind: 'chat',
    space: normalizedScope.resourceId ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System,
    projectRef: normalizedScope.resourceId || null,
    createdAt: 0,
  })
  scopedPlaceholderSessionCache.set(surfaceKey, session)
  return session
}

/** 维护占位会话不变式；chat 未变时保持原引用，避免多余通知。 */
function reconcilePlaceholder(next: ChatStoreState): ChatStoreState {
  if (!hasSelectedChatFolder(next.chat)) {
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
    if (!hasSelectedChatFolder(prev.chat) && placeholder && placeholder.session.id === sessionId) {
      const targetFolder = getActiveFolderFromChat(prev.chat)
      if (targetFolder) {
        const materializedSession = updater({
          ...placeholder.session,
          folderId: targetFolder.id,
          kind: targetFolder.kind,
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
              kind: placeholder.folder.kind,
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

export function clearQueuedChatSubmissionsForSession(sessionId: string): void {
  setQueuedChatSubmissionsBySession((prev) => {
    const pending = prev[sessionId]
    if (!pending || isEmpty(pending)) return prev

    const next = { ...prev }
    delete next[sessionId]
    return next
  })
}

/**
 * 当前会话 = 活跃 folder 的活跃成员；无当前 active folder 时回落占位会话。
 * 占位不变式保证没有当前 active folder 时 placeholder 必然存在。
 */
export function getCurrentChatSession(state: ChatStoreState = chatStore.getState()): ChatSession {
  if (!hasSelectedChatFolder(state.chat)) return state.placeholder!.session

  return getActiveSession(state.chat) ?? state.placeholder!.session
}

export function resolveCurrentChatSessionForSurface(
  state: Pick<ChatStoreState, 'chat' | 'placeholder'>,
  surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
): ChatSession {
  const scopedSession = getActiveSessionForSurface(state.chat, surfaceScope)
  if (scopedSession) return scopedSession
  if (surfaceScope) return getScopedPlaceholderSession(surfaceScope)

  return state.placeholder!.session
}

export function useChatStore<T>(selector: (state: ChatStoreState) => T): T {
  return useStore(chatStore, selector)
}
