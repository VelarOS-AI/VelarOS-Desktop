import { useCallback, useState } from 'react'
import { isBlank,isEmpty, isPresent, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Result } from '@velaros-ai/core/result'
import type { AppLocale } from '@velaros-ai/core/types'
import type { ChatProviderId } from '@velaros-ai/model/contracts'

import type { AgentEngineId } from '@velaros/ipc'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import { getWorkspaceLabel } from '@components/business/workspace/workspaceSessionControl.shared'
import {
  getWorkspaceSpaceBinding,
  getWorkspaceSpaceDescriptor,
  hasWorkspaceSpaceToolScope,
  isRootBoundSpace,
  isSiteBoundSpace,
  isUnboundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import { deleteWorkspaceCheckpoints } from '@hooks/chat/runtime/effects/chatExecutionCheckpointEffects'
import { normalizeManualSessionTitle } from '@hooks/chat/runtime/hooks/useChat/pure'
import { deletePersistedChatSession } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { isWorkspaceSessionRenameAllowed } from '@hooks/chat/runtime/models/chatSessionRenamePolicy'
import { chatStore, getChatState, setChatState } from '@hooks/chat/runtime/models/chatStore'
import type {
  ChatFolderExecutionBinding,
  ChatFolderSurfaceScope,
  ChatSession,
  ChatSessionKind,
  ChatState,
} from '@hooks/chat/runtime/models/chatTypes'
import { saveFolderRegistryToDiskSync } from '@hooks/chat/state/session/chatSessionDiskIO'
import { collectSessionWorkspaceSnapshots } from '@hooks/chat/state/session/sessionWorkspaceSnapshots.pure'
import {
  syncBrowserWorkspaceForSelectedWorkspaceContext,
  syncSelectedWorkspaceContextForSpace,
  syncSystemWorkspaceForSelectedWorkspaceContext,
  syncWorkspaceRootForSelectedWorkspaceContext,
} from '@hooks/workspace/sessionWorkspace/chatSessionWorkspaceBridge'
import {
  clearPersistedSessionWorkspace,
  loadPersistedSessionWorkspace,
  persistSessionWorkspace,
} from '@hooks/workspace/sessionWorkspacePersistence'
import { normalizeBrowserDisplayUrl } from '@utils/browser/browserAddress.utils'
import { readMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'

import type { SidebarFolderMemberMoveRequest } from '../../state/session/chatSessionState'
import {
  archiveFolderInChatState,
  archiveFolderMemberInChatState,
  canSelectSessionWorkspaceContext,
  createEmptyFolderInChatState,
  createFreshFolder,
  deleteFolderFromChatState,
  deleteFolderMemberFromChatState,
  findArchivedFolderMember,
  getActiveFolder,
  getActiveSession,
  getChatFolderSurfaceActiveKey,
  moveSidebarFolderMember,
  reorderSidebarFolders,
  resolveGlobalSessionKindSelection,
  selectFolderMemberSession,
  selectOrCreateFolderMemberSession,
  setSidebarFolderMemberPinned,
  setSidebarFolderPinned,
  sortSessions,
  unarchiveFolderInChatState,
  unarchiveFolderMemberInChatState,
} from '../../state/session/chatSessionState'

import type { StartNewChatOptions } from './useChat/chatContext'

type ChatSessionGoalMode = ChatSession['goalMode']
type ChatSessionPureChatMode = ChatSession['pureChatMode']
const log = Log.tag('chat-session-actions')

function areChatFolderSurfaceScopesEqual(
  left: LooseOptional<ChatFolderSurfaceScope>,
  right: LooseOptional<ChatFolderSurfaceScope>
): boolean {
  const normalizedLeft = toNullable(left)
  const normalizedRight = toNullable(right)
  if (!normalizedLeft || !normalizedRight) return false

  return (
    normalizedLeft.surface === normalizedRight.surface &&
    normalizedLeft.resourceId === normalizedRight.resourceId
  )
}

function chatSessionHasNoConversation(session: ChatSession): boolean {
  return isEmpty(session.messages) && (session.messagePaging?.totalCount ?? 0) <= 0
}

function findUnstartedScopedFolder(
  state: ChatState,
  kind: ChatSessionKind,
  surfaceScope: LooseOptional<ChatFolderSurfaceScope>
): Nullable<string> {
  const normalizedSurfaceScope = toNullable(surfaceScope)
  if (!normalizedSurfaceScope) return null

  const folder = toNullable(
    state.folders.find((entry) => {
      if (entry.kind !== kind) return false
      if (!areChatFolderSurfaceScopesEqual(entry.surfaceScope, normalizedSurfaceScope)) return false
      const members = state.sessions.filter((session) => session.folderId === entry.id)
      return !isEmpty(members) && members.every(chatSessionHasNoConversation)
    })
  )

  return toNullable(folder?.id)
}

function activateFolderInChatState(state: ChatState, folderId: string): ChatState {
  const folder = state.folders.find((entry) => entry.id === folderId)
  if (!folder || isPresent(folder.archivedAt)) return state

  if (!folder.surfaceScope)
    return state.activeFolderId === folderId ? state : { ...state, activeFolderId: folderId }

  const surfaceKey = getChatFolderSurfaceActiveKey(folder.surfaceScope)
  if (state.surfaceActiveFolderIds?.[surfaceKey] === folderId) return state

  return {
    ...state,
    surfaceActiveFolderIds: {
      ...(state.surfaceActiveFolderIds ?? {}),
      [surfaceKey]: folderId,
    },
  }
}

interface UseChatSessionActionsOptions {
  locale: AppLocale
  /**
   * 将某个 session 积压的后台事件全部 flush 到 UI。
   * 在 selectSession 切回时调用，重放切换期间缓存的 delta/event。
   */
  flushSessionCache: (sessionId: string) => void
  bumpConversationVersion: () => void
}

export interface UseChatSessionActionsReturn {
  startNewChat: (options?: StartNewChatOptions) => string
  startNewEngineFolder: (
    engineId: AgentEngineId,
    workspaceRoot: string
  ) => Promise<string>
  startNewFolder: (kind: ChatSessionKind) => string
  clearActiveSessionSelection: () => void
  ensureSessionKind: (kind: ChatSessionKind) => void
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
    }
  ) => Promise<boolean>
  bindActiveSessionProject: (projectRef: string) => boolean
  reorderSidebarFolders: (orderedFolderIds: readonly string[]) => void
  moveSidebarFolderMember: (request: SidebarFolderMemberMoveRequest) => void
  setSidebarFolderPinned: (folderId: string, pinned: boolean) => void
  setSidebarFolderMemberPinned: (memberSessionId: string, pinned: boolean) => void
  setSessionGoalMode: (
    enabled: ChatSessionGoalMode,
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  setSessionPureChatMode: (
    enabled: ChatSessionPureChatMode,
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
    defaultSelection: { provider: ChatProviderId; model: string },
    options?: { sessionId?: LooseOptional<string> }
  ) => void
  renameSession: (sessionId: string, title: string) => boolean
  deletingSessionId: Nullable<string>
  archiveSession: (sessionId: string) => Promise<void>
  unarchiveSession: (sessionId: string) => Promise<void>
  deleteSession: (sessionId: string) => Promise<void>
  archiveWorkspace: (memberSessionId: string) => Promise<void>
  unarchiveWorkspace: (memberSessionId: string) => Promise<void>
  deleteWorkspace: (memberSessionId: string) => Promise<void>
}

export function useChatSessionActions({
  locale,
  flushSessionCache,
  bumpConversationVersion,
}: UseChatSessionActionsOptions): UseChatSessionActionsReturn {
  const [deletingSessionId, setDeletingSessionId] = useState<Nullable<string>>(null)

  const persistProjectBindingWorkspace = useCallback(
    (sessionId: string, projectRef: string): void => {
      const previous = loadPersistedSessionWorkspace(sessionId)
      persistSessionWorkspace(sessionId, {
        ...previous,
        roots: [projectRef, ...previous.roots.filter((root) => root !== projectRef)],
        activeRoot: projectRef,
        browserSiteUrl: null,
      })
    },
    []
  )

  // 工作区基础名（本地化）：root 绑定空间用 repo 名，其余用分类名（视图 descriptor labelKey
  // 查表，宪章 §2）；去重编号由 state 原语负责。
  const resolveWorkspaceBaseTitle = useCallback(
    (space: WorkspaceSpaceKind, projectRef?: LooseOptional<string>): string => {
      const descriptor = getWorkspaceSpaceDescriptor(space)
      if (descriptor.binding === 'root') {
        const ref = toNullable(projectRef?.trim())
        if (ref) return getWorkspaceLabel(ref)
      }
      return readMessage(locale, descriptor.labelKey)
    },
    [locale]
  )

  const startNewSession = useCallback(
    (
      kind: ChatSessionKind,
      options: {
        projectRef?: LooseOptional<string>
        surfaceScope?: LooseOptional<ChatFolderSurfaceScope>
      } = {}
    ): string => {
      let folderId = ''
      let changed = false
      setChatState((prev) => {
        const existingFolderId = findUnstartedScopedFolder(prev, kind, options.surfaceScope)
        if (existingFolderId) {
          folderId = existingFolderId
          const next = activateFolderInChatState(prev, existingFolderId)
          if (next === prev) return prev
          changed = true
          return next
        }

        // 显式「新建」= 新建一个 folder（目录）+ 一个默认 system 成员会话。
        // 成员（工作区）保留自己的身份名（系统工作区）；对话名由 folder 层按消息派生（空→新会话）。
        const { folder, session } = createFreshFolder({
          kind,
          projectRef: options.projectRef,
          surfaceScope: toNullable(options.surfaceScope),
          title: resolveWorkspaceBaseTitle(
            options.projectRef ? WorkspaceSpaceKind.Project : WorkspaceSpaceKind.System,
            options.projectRef
          ),
        })
        folderId = folder.id
        changed = true
        return activateFolderInChatState(
          {
            ...prev,
            folders: [folder, ...prev.folders],
            sessions: sortSessions([session, ...prev.sessions]),
            activeFolderId: prev.activeFolderId,
            surfaceActiveFolderIds: prev.surfaceActiveFolderIds,
          },
          folder.id
        )
      })
      if (changed) bumpConversationVersion()
      return folderId
    },
    [bumpConversationVersion, resolveWorkspaceBaseTitle]
  )

  const startNewChat = useCallback(
    (options?: StartNewChatOptions): string => startNewSession('chat', options),
    [startNewSession]
  )

  const startNewEngineFolder = useCallback(
    async (engineId: AgentEngineId, workspaceRoot: string): Promise<string> => {
      const normalizedRoot = workspaceRoot.trim()
      if (!normalizedRoot)
        throw new AppError('VALIDATION', '外部引擎工作区目录不能为空。')
      if (!chatStore.getState().diskSessionHydrated)
        throw new AppError('UNAVAILABLE', '会话目录仍在恢复中，请稍后再创建外部引擎工作区。')

      const executionBinding: ChatFolderExecutionBinding = {
        kind: 'engine',
        engineId,
        workspaceRoot: normalizedRoot,
      }
      const engineName = engineId === 'codex' ? 'Codex' : 'Claude Code'
      const { folder, session } = createFreshFolder({
        kind: 'chat',
        space: WorkspaceSpaceKind.Engine,
        projectRef: normalizedRoot,
        title: `${engineName} · ${getWorkspaceLabel(normalizedRoot)}`,
        executionBinding,
      })
      const previousChatState = getChatState()
      const nextChatState = activateFolderInChatState(
        {
          ...previousChatState,
          folders: [folder, ...previousChatState.folders],
          sessions: sortSessions([session, ...previousChatState.sessions]),
        },
        folder.id
      )
      // 先把不可变绑定同步落进 folders.json，再向 renderer 暴露 folder。写失败时本地状态根本
      // 没有变化，等价于完整回滚；绝不留下“界面是 engine、主进程却按 Solo 路由”的裂开态。
      saveFolderRegistryToDiskSync(nextChatState)
      setChatState(nextChatState)
      bumpConversationVersion()

      try {
        Result.unwrap(
          await rendererIpc.workspace.addWorkspaceRoot(session.id, normalizedRoot)
        )
        void syncWorkspaceRootForSelectedWorkspaceContext(
          session.id,
          normalizedRoot,
          rendererIpc.workspace
        )
      } catch (error) {
        log.warn('外部引擎工作区根挂载失败，保留绑定并显示探针引导', {
          error,
          engineId,
          workspaceRoot: normalizedRoot,
        })
      }
      flushSessionCache(session.id)
      return folder.id
    },
    [bumpConversationVersion, flushSessionCache]
  )

  const startNewFolder = useCallback(
    (kind: ChatSessionKind): string => {
      let folderId = ''
      setChatState((prev) => {
        const result = createEmptyFolderInChatState(prev, kind)
        folderId = result.folder.id
        return result.state
      })
      bumpConversationVersion()
      return folderId
    },
    [bumpConversationVersion]
  )

  const clearActiveSessionSelection = useCallback((): void => {
    if (!getChatState().activeFolderId) return

    setChatState((prev) => (prev.activeFolderId ? { ...prev, activeFolderId: '' } : prev))
    bumpConversationVersion()
  }, [bumpConversationVersion])

  const ensureSessionKind = useCallback(
    (kind: ChatSessionKind): void => {
      const currentState = getChatState()
      const selection = resolveGlobalSessionKindSelection(currentState, kind)
      if (selection) {
        const activeSession = toNullable(getActiveSession(currentState))
        if (
          currentState.activeFolderId === selection.folderId &&
          activeSession?.id === selection.memberSessionId
        )
          return

        // 切换 folder 类型时：后台 execution 继续运行（不 abort），切回时选中该
        // folder 的目标 kind 成员，并 flush 其积压事件，不能沿用 memory 活跃成员。
        setChatState((prev) => selectFolderMemberSession(prev, selection.memberSessionId))
        bumpConversationVersion()
        flushSessionCache(selection.memberSessionId)
        return
      }

      // 成员（工作区）保留自己的身份名（系统工作区）；对话名由 folder 层按消息派生（空→新会话）。
      const { folder, session } = createFreshFolder({
        kind,
        title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.System),
      })
      let selectedMemberSessionId = session.id
      setChatState((prev) => {
        const inStateSelection = resolveGlobalSessionKindSelection(prev, kind)
        if (inStateSelection) {
          selectedMemberSessionId = inStateSelection.memberSessionId
          return selectFolderMemberSession(prev, inStateSelection.memberSessionId)
        }
        return {
          ...prev,
          folders: [folder, ...prev.folders],
          sessions: sortSessions([session, ...prev.sessions]),
          activeFolderId: folder.id,
        }
      })
      bumpConversationVersion()
      flushSessionCache(selectedMemberSessionId)
    },
    [bumpConversationVersion, flushSessionCache, resolveWorkspaceBaseTitle]
  )

  // sessionId 现在是 folder id；memberSessionId 是成员会话 id（成员即工作区）。
  const selectSession = useCallback(
    (sessionId: string, memberSessionId?: LooseOptional<string>): void => {
      const state = getChatState()
      const memberId = memberSessionId?.trim()

      if (memberId) {
        const target = state.sessions.find((session) => session.id === memberId)
        if (!target) return
        const folder = state.folders.find((entry) => entry.id === target.folderId)
        if (!folder || isPresent(folder.archivedAt) || findArchivedFolderMember(folder, memberId))
          return
        if (state.activeFolderId === target.folderId && folder?.activeMemberSessionId === memberId)
          return
        setChatState((prev) => selectFolderMemberSession(prev, memberId))
        bumpConversationVersion()
        flushSessionCache(memberId)
        // 声明空间 → 运行态同步按绑定语义分派（宪章 §2 查表化）。
        void syncSelectedWorkspaceContextForSpace(target, rendererIpc.workspace)
        return
      }

      // 只给 folder：激活该 folder（成员保持其活跃成员）。
      if (state.activeFolderId === sessionId) return
      const folder = state.folders.find((entry) => entry.id === sessionId)
      if (!folder || isPresent(folder.archivedAt)) return
      setChatState((prev) => activateFolderInChatState(prev, sessionId))
      bumpConversationVersion()
      if (folder.activeMemberSessionId) flushSessionCache(folder.activeMemberSessionId)
    },
    [bumpConversationVersion, flushSessionCache]
  )

  const bindActiveSessionProject = useCallback(
    (projectRef: string): boolean => {
      const normalizedProjectRef = projectRef.trim()
      if (!normalizedProjectRef) return false
      const folder = toNullable(getActiveFolder(getChatState()))
      if (!folder) return false

      persistProjectBindingWorkspace(folder.id, normalizedProjectRef)
      setChatState((prev) =>
        selectOrCreateFolderMemberSession(prev, folder.id, {
          space: WorkspaceSpaceKind.Project,
          projectRef: normalizedProjectRef,
          title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.Project, normalizedProjectRef),
        })
      )
      bumpConversationVersion()
      return true
    },
    [bumpConversationVersion, persistProjectBindingWorkspace, resolveWorkspaceBaseTitle]
  )

  const reorderSidebarFolderGroups = useCallback((orderedFolderIds: readonly string[]): void => {
    setChatState((prev) => reorderSidebarFolders(prev, orderedFolderIds))
  }, [])

  const setSidebarFolderPinnedState = useCallback((folderId: string, pinned: boolean): void => {
    setChatState((prev) => setSidebarFolderPinned(prev, folderId, pinned))
  }, [])

  const moveSidebarFolderMemberState = useCallback(
    (request: SidebarFolderMemberMoveRequest): void => {
      let changed = false
      setChatState((prev) => {
        const next = moveSidebarFolderMember(prev, request)
        changed = next !== prev
        return next
      })
      if (changed) bumpConversationVersion()
    },
    [bumpConversationVersion]
  )

  const setSidebarFolderMemberPinnedState = useCallback(
    (memberSessionId: string, pinned: boolean): void => {
      setChatState((prev) => setSidebarFolderMemberPinned(prev, memberSessionId, pinned))
    },
    []
  )

  // contextId 现在就是「成员会话 id」（成员即工作区会话）。
  const selectActiveSessionWorkspaceContext = useCallback(
    (contextId: string): boolean => {
      const normalizedId = contextId.trim()
      if (!normalizedId) return false
      const target = getChatState().sessions.find((session) => session.id === normalizedId)
      if (!target) return false

      setChatState((prev) => selectFolderMemberSession(prev, normalizedId))
      bumpConversationVersion()
      flushSessionCache(normalizedId)
      // 声明空间 → 运行态同步按绑定语义分派（宪章 §2 查表化）。
      void syncSelectedWorkspaceContextForSpace(target, rendererIpc.workspace)
      return true
    },
    [bumpConversationVersion, flushSessionCache]
  )

  const selectOrCreateActiveSessionProjectWorkspaceContext = useCallback(
    (projectRef: string): boolean => {
      const normalizedProjectRef = projectRef.trim()
      if (!normalizedProjectRef) return false
      const folder = toNullable(getActiveFolder(getChatState()))
      if (!folder || !canSelectSessionWorkspaceContext(folder.id)) return false

      const existing = getChatState().sessions.find(
        (session) =>
          session.folderId === folder.id &&
          isRootBoundSpace(session.space) &&
          session.rootPath?.trim() === normalizedProjectRef
      )
      persistProjectBindingWorkspace(folder.id, normalizedProjectRef)
      setChatState((prev) =>
        selectOrCreateFolderMemberSession(prev, folder.id, {
          space: WorkspaceSpaceKind.Project,
          projectRef: normalizedProjectRef,
          title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.Project, normalizedProjectRef),
        })
      )
      bumpConversationVersion()
      if (existing) flushSessionCache(existing.id)
      return true
    },
    [
      bumpConversationVersion,
      flushSessionCache,
      persistProjectBindingWorkspace,
      resolveWorkspaceBaseTitle,
    ]
  )

  const selectOrCreateActiveSessionBrowserWorkspaceContext = useCallback(
    (url?: LooseOptional<string>, contextId?: LooseOptional<string>): boolean => {
      const folder = toNullable(getActiveFolder(getChatState()))
      if (!folder || !canSelectSessionWorkspaceContext(folder.id)) return false
      const normalizedContextId = contextId?.trim()
      const targetMember = normalizedContextId
        ? getChatState().sessions.find(
            (session) =>
              session.id === normalizedContextId &&
              session.folderId === folder.id &&
              isSiteBoundSpace(session.space)
          )
        : null

      setChatState((prev) =>
        targetMember
          ? selectFolderMemberSession(prev, targetMember.id)
          : selectOrCreateFolderMemberSession(prev, folder.id, {
              space: WorkspaceSpaceKind.Browser,
              browserSiteUrl: url,
              title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.Browser),
            })
      )
      bumpConversationVersion()
      if (targetMember) {
        flushSessionCache(targetMember.id)
        if (targetMember.browserSiteUrl) {
          void syncBrowserWorkspaceForSelectedWorkspaceContext(
            targetMember.id,
            targetMember.browserSiteUrl,
            rendererIpc.workspace
          )
        }
      }
      return true
    },
    [bumpConversationVersion, flushSessionCache, resolveWorkspaceBaseTitle]
  )

  const selectOrCreateActiveSessionSystemWorkspaceContext = useCallback((): boolean => {
    const folder = toNullable(getActiveFolder(getChatState()))
    if (!folder || !canSelectSessionWorkspaceContext(folder.id)) return false
    const existing = getChatState().sessions.find(
      (session) => session.folderId === folder.id && isUnboundSpace(session.space)
    )
    setChatState((prev) =>
      selectOrCreateFolderMemberSession(prev, folder.id, {
        space: WorkspaceSpaceKind.System,
        title: resolveWorkspaceBaseTitle(WorkspaceSpaceKind.System),
      })
    )
    bumpConversationVersion()
    if (existing) flushSessionCache(existing.id)
    return true
  }, [bumpConversationVersion, flushSessionCache, resolveWorkspaceBaseTitle])

  /**
   * 在指定 folder（不必是当前活跃 folder）上新增一个工作区成员并切过去：原子地激活该 folder +
   * selectOrCreate 成员，再触发对应工作区同步。项目工作区先选目录并挂载根。供侧边栏 folder「+」用。
   */
  const addWorkspaceToFolder = useCallback(
    async (
      folderId: string,
      space: WorkspaceSpaceKind,
      options?: {
        projectRef?: LooseOptional<string>
        browserSiteUrl?: LooseOptional<string>
        forceNew?: boolean
        deferProjectBinding?: boolean
      }
    ): Promise<boolean> => {
      const folder = getChatState().folders.find((entry) => entry.id === folderId)
      if (!folder || !canSelectSessionWorkspaceContext(folderId)) return false
      if (folder.executionBinding || hasWorkspaceSpaceToolScope(space, 'engine')) return false

      let projectRef: Nullable<string> = toNullable(options?.projectRef?.trim())
      // 空间可组装（宪章 §2）：创建/同步行为按绑定语义分派（site→URL / root→目录 / none→系统）。
      const binding = getWorkspaceSpaceBinding(space)
      const browserSiteUrl =
        binding === 'site' ? toNullable(normalizeBrowserDisplayUrl(options?.browserSiteUrl)) : null
      if (binding === 'root' && !projectRef && !options?.deferProjectBinding) {
        projectRef = toNullable(
          toNullable(Result.unwrap(await rendererIpc.workspace.pickDirectory()))?.trim()
        )
        if (!projectRef) return false
      }

      const stateBeforeSelection = getChatState()
      let memberId = ''
      setChatState((prev) => {
        const activated = activateFolderInChatState(prev, folderId)
        const next = selectOrCreateFolderMemberSession(activated, folderId, {
          space,
          projectRef,
          browserSiteUrl,
          // 直接打开链接的新浏览器成员用站点 host 命名；无 URL 的起始页用本地化分类名。
          title:
            binding === 'site' && browserSiteUrl
              ? undefined
              : resolveWorkspaceBaseTitle(space, projectRef),
          // 侧边栏/切换器里的「新增」是显式创建动作；root 绑定空间按目录去重，其余空间
          //（系统/浏览器）允许同 folder 多实例。
          forceNew: !!options?.forceNew || binding !== 'root',
        })
        memberId = toNullable(getActiveSession(next))?.id ?? ''
        return next
      })
      bumpConversationVersion()
      if (!memberId) return false
      flushSessionCache(memberId)

      if (binding === 'root') {
        if (projectRef) {
          try {
            Result.unwrap(await rendererIpc.workspace.addWorkspaceRoot(memberId, projectRef))
          } catch (error) {
            const previousMember = stateBeforeSelection.sessions.find(
              (session) => session.id === memberId
            )
            // 首次绑定失败必须回到“未绑定”状态，启动页才能继续让用户重试；
            // 已经稳定绑定过的历史成员不因一次 hydrate 失败被拆掉身份。
            if (!previousMember?.rootPath?.trim()) {
              setChatState((prev) => ({
                ...prev,
                sessions: prev.sessions.map((session) =>
                  session.id === memberId
                    ? {
                        ...session,
                        rootPath: null,
                        title:
                          previousMember?.title ??
                          resolveWorkspaceBaseTitle(WorkspaceSpaceKind.Project),
                        updatedAt: Date.now(),
                      }
                    : session
                ),
              }))
              bumpConversationVersion()
            }
            log.warn('挂载项目工作区目录失败', {
              error,
              memberId,
              projectRef,
            })
            return false
          }
          void syncWorkspaceRootForSelectedWorkspaceContext(
            memberId,
            projectRef,
            rendererIpc.workspace
          )
        }
      } else if (binding === 'site') {
        await syncBrowserWorkspaceForSelectedWorkspaceContext(
          memberId,
          browserSiteUrl,
          rendererIpc.workspace
        )
      } else if (binding === 'none') {
        void syncSystemWorkspaceForSelectedWorkspaceContext(memberId, rendererIpc.workspace)
      }
      return true
    },
    [bumpConversationVersion, flushSessionCache, resolveWorkspaceBaseTitle]
  )

  const setSessionGoalMode = useCallback(
    (goalMode: ChatSessionGoalMode, options?: { sessionId?: LooseOptional<string> }): void => {
      setChatState((prev) => {
        const activeId =
          toNullable(options?.sessionId?.trim()) ?? toNullable(getActiveSession(prev))?.id
        return {
          ...prev,
          sessions: prev.sessions.map((session) =>
            session.id === activeId && session.goalMode !== goalMode
              ? { ...session, goalMode, updatedAt: Date.now() }
              : session
          ),
        }
      })
    },
    []
  )

  const setSessionPureChatMode = useCallback(
    (
      pureChatMode: ChatSessionPureChatMode,
      options?: { sessionId?: LooseOptional<string> }
    ): void => {
      // pureChatMode 与 space 正交：只切换当前成员会话的纯聊天开关，不改 space。
      setChatState((prev) => {
        const activeId =
          toNullable(options?.sessionId?.trim()) ?? toNullable(getActiveSession(prev))?.id
        return {
          ...prev,
          sessions: prev.sessions.map((session) =>
            session.id === activeId && session.pureChatMode !== pureChatMode
              ? { ...session, pureChatMode, updatedAt: Date.now() }
              : session
          ),
        }
      })
    },
    []
  )

  const setSessionModel = useCallback(
    (
      model: string,
      defaultModel: string,
      options?: { sessionId?: LooseOptional<string> }
    ): void => {
      const normalizedModel = model.trim()
      const normalizedDefaultModel = defaultModel.trim()
      const nextSelectedModel =
        isBlank(normalizedModel) || normalizedModel === normalizedDefaultModel ? '' : normalizedModel

      setChatState((prev) => {
        const activeId =
          toNullable(options?.sessionId?.trim()) ?? toNullable(getActiveSession(prev))?.id
        return {
          ...prev,
          sessions: prev.sessions.map((session) => {
            const shouldUpdateSession =
              session.id === activeId &&
              (isPresent(session.selectedProvider) || session.selectedModel !== nextSelectedModel)

            return shouldUpdateSession
              ? {
                  ...session,
                  selectedProvider: null,
                  selectedModel: nextSelectedModel,
                  contextView: null,
                  contextViewStore: {
                    ...session.contextViewStore,
                    activeViewId: null,
                    views: [],
                  },
                  updatedAt: Date.now(),
                }
              : session
          }),
        }
      })
    },
    []
  )

  const setSessionModelSelection = useCallback(
    (
      provider: ChatProviderId,
      model: string,
      defaultSelection: { provider: ChatProviderId; model: string },
      options?: { sessionId?: LooseOptional<string> }
    ): void => {
      const normalizedModel = model.trim()
      const normalizedDefaultModel = defaultSelection.model.trim()
      const nextSelectedProvider =
        provider === defaultSelection.provider && normalizedModel === normalizedDefaultModel
          ? null
          : provider
      const nextSelectedModel =
        isBlank(normalizedModel) ||
        (!nextSelectedProvider && normalizedModel === normalizedDefaultModel)
          ? ''
          : normalizedModel

      setChatState((prev) => {
        const activeId =
          toNullable(options?.sessionId?.trim()) ?? toNullable(getActiveSession(prev))?.id
        return {
          ...prev,
          sessions: prev.sessions.map((session) =>
            session.id === activeId &&
            (session.selectedProvider !== nextSelectedProvider ||
              session.selectedModel !== nextSelectedModel)
              ? {
                  ...session,
                  selectedProvider: nextSelectedProvider,
                  selectedModel: nextSelectedModel,
                  contextView: null,
                  contextViewStore: {
                    ...session.contextViewStore,
                    activeViewId: null,
                    views: [],
                  },
                  updatedAt: Date.now(),
                }
              : session
          ),
        }
      })
    },
    []
  )

  const renameSession = useCallback((sessionId: string, title: string): boolean => {
    const normalizedTitle = normalizeManualSessionTitle(title)
    if (!normalizedTitle) return false

    const targetSession = getChatState().sessions.find((session) => session.id === sessionId)
    if (!targetSession || !isWorkspaceSessionRenameAllowed(targetSession)) return false

    setChatState((prev) => ({
      ...prev,
      sessions: prev.sessions.map((session) =>
        session.id === sessionId
          ? {
              ...session,
              title: normalizedTitle,
              titleManuallyEdited: true,
              updatedAt: Date.now(),
            }
          : session
      ),
    }))
    return true
  }, [])

  const archiveSession = useCallback(
    (sessionId: string): Promise<void> => {
      const currentState = getChatState()
      const targetFolder = currentState.folders.find((folder) => folder.id === sessionId)
      if (!targetFolder || isPresent(targetFolder.archivedAt)) return Promise.resolve()
      const folderMembers = currentState.sessions.filter(
        (session) => session.folderId === sessionId
      )
      if (folderMembers.some((member) => member.isStreaming)) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveWhileStreaming'))
      }
      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveAlreadyInProgress'))
      }

      setDeletingSessionId(sessionId)
      const shouldRefreshConversation =
        currentState.activeFolderId === sessionId ||
        Object.values(currentState.surfaceActiveFolderIds ?? {}).includes(sessionId)
      let nextChatState = currentState
      setChatState((prev) => {
        nextChatState = archiveFolderInChatState(prev, sessionId)
        return nextChatState
      })
      if (chatStore.getState().diskSessionHydrated) saveFolderRegistryToDiskSync(nextChatState)
      if (shouldRefreshConversation) bumpConversationVersion()
      setDeletingSessionId((current) => (current === sessionId ? null : current))
      return Promise.resolve()
    },
    [bumpConversationVersion, deletingSessionId, locale]
  )

  const unarchiveSession = useCallback(
    (sessionId: string): Promise<void> => {
      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveAlreadyInProgress'))
      }
      let nextChatState = getChatState()
      setDeletingSessionId(sessionId)
      setChatState((prev) => {
        nextChatState = unarchiveFolderInChatState(prev, sessionId)
        return nextChatState
      })
      if (chatStore.getState().diskSessionHydrated) saveFolderRegistryToDiskSync(nextChatState)
      setDeletingSessionId((current) => (current === sessionId ? null : current))
      return Promise.resolve()
    },
    [deletingSessionId, locale]
  )

  const archiveWorkspace = useCallback(
    (memberSessionId: string): Promise<void> => {
      const currentState = getChatState()
      const target = currentState.sessions.find((session) => session.id === memberSessionId)
      const targetFolder = target
        ? currentState.folders.find((folder) => folder.id === target.folderId)
        : null
      if (
        !target ||
        !targetFolder ||
        isPresent(targetFolder.archivedAt) ||
        !targetFolder.memberSessionIds.includes(memberSessionId) ||
        findArchivedFolderMember(targetFolder, memberSessionId)
      )
        return Promise.resolve()
      if (target.isStreaming) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveWhileStreaming'))
      }
      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveAlreadyInProgress'))
      }

      const isActiveMember =
        targetFolder.activeMemberSessionId === memberSessionId &&
        (currentState.activeFolderId === targetFolder.id ||
          Object.values(currentState.surfaceActiveFolderIds ?? {}).includes(targetFolder.id))
      let nextChatState = currentState
      setDeletingSessionId(memberSessionId)
      setChatState((prev) => {
        nextChatState = archiveFolderMemberInChatState(prev, memberSessionId)
        return nextChatState
      })
      if (chatStore.getState().diskSessionHydrated) saveFolderRegistryToDiskSync(nextChatState)
      if (isActiveMember) bumpConversationVersion()
      setDeletingSessionId((current) => (current === memberSessionId ? null : current))
      return Promise.resolve()
    },
    [bumpConversationVersion, deletingSessionId, locale]
  )

  const unarchiveWorkspace = useCallback(
    (memberSessionId: string): Promise<void> => {
      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.archiveAlreadyInProgress'))
      }
      let nextChatState = getChatState()
      setDeletingSessionId(memberSessionId)
      setChatState((prev) => {
        nextChatState = unarchiveFolderMemberInChatState(prev, memberSessionId)
        return nextChatState
      })
      if (chatStore.getState().diskSessionHydrated) saveFolderRegistryToDiskSync(nextChatState)
      setDeletingSessionId((current) => (current === memberSessionId ? null : current))
      return Promise.resolve()
    },
    [deletingSessionId, locale]
  )

  const deleteWorkspace = useCallback(
    async (memberSessionId: string): Promise<void> => {
      const currentState = getChatState()
      const target = currentState.sessions.find((session) => session.id === memberSessionId)
      const targetFolder = target
        ? currentState.folders.find((folder) => folder.id === target.folderId)
        : null
      if (!target || !targetFolder || !findArchivedFolderMember(targetFolder, memberSessionId))
        return
      if (target.isStreaming) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteWhileStreaming'))
      }
      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteAlreadyInProgress'))
      }

      setDeletingSessionId(memberSessionId)
      try {
        const evicted = collectSessionWorkspaceSnapshots(target)
        if (!isEmpty(evicted)) {
          await deleteWorkspaceCheckpoints(target.id, evicted).catch(() => undefined /* arch-guard:silent-catch-ok 容错删除：工作区快照清理失败不阻断会话删除 */)
        }
        await deletePersistedChatSession(target.id).catch(() => undefined /* arch-guard:silent-catch-ok 容错删除：成员未落盘/删除失败不阻断整段对话删除 */)
        clearPersistedSessionWorkspace(target.id)

        let nextChatState = currentState
        setChatState((prev) => {
          nextChatState = deleteFolderMemberFromChatState(prev, memberSessionId)
          return nextChatState
        })
        if (chatStore.getState().diskSessionHydrated) saveFolderRegistryToDiskSync(nextChatState)
      } finally {
        setDeletingSessionId((current) => (current === memberSessionId ? null : current))
      }
    },
    [deletingSessionId, locale]
  )

  // 真删除仅供归档管理页调用：删整个 folder 及其全部成员会话。
  const deleteSession = useCallback(
    async (sessionId: string): Promise<void> => {
      const currentState = getChatState()
      const targetFolder = currentState.folders.find((folder) => folder.id === sessionId)
      if (!targetFolder) return
      const folderMembers = currentState.sessions.filter(
        (session) => session.folderId === sessionId
      )
      if (folderMembers.some((member) => member.isStreaming)) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteWhileStreaming'))
      }
      if (deletingSessionId) {
        throw new AppError('VALIDATION', readMessage(locale, 'sidebar.deleteAlreadyInProgress'))
      }

      setDeletingSessionId(sessionId)

      try {
        // 新模型：磁盘按成员会话 id 存储（没有 folder 条目）。按成员逐个清理，且容错——
        // 某成员未落盘/删除失败不应阻断整段对话的删除（否则会出现「文件夹没法删除」）。
        for (const member of folderMembers) {
          const evicted = collectSessionWorkspaceSnapshots(member)
          if (!isEmpty(evicted)) {
            await deleteWorkspaceCheckpoints(member.id, evicted).catch(() => undefined /* arch-guard:silent-catch-ok 容错删除：工作区快照清理失败不阻断会话删除 */)
          }
          await deletePersistedChatSession(member.id).catch(() => undefined /* arch-guard:silent-catch-ok 容错删除：成员未落盘/删除失败不阻断整段对话删除 */)
          clearPersistedSessionWorkspace(member.id)
        }

        const shouldRefreshConversation = getChatState().activeFolderId === sessionId

        // 删除当前 folder 时清空 activeFolderId，让右侧回到占位页；不要自动跳到剩余第一项。
        let nextChatState = currentState
        setChatState((prev) => {
          nextChatState = deleteFolderFromChatState(prev, sessionId)
          return nextChatState
        })
        if (chatStore.getState().diskSessionHydrated) {
          saveFolderRegistryToDiskSync(nextChatState)
        }

        if (shouldRefreshConversation) {
          bumpConversationVersion()
        }
      } finally {
        setDeletingSessionId((current) => (current === sessionId ? null : current))
      }
    },
    [bumpConversationVersion, deletingSessionId, locale]
  )

  return {
    startNewChat,
    startNewEngineFolder,
    startNewFolder,
    clearActiveSessionSelection,
    ensureSessionKind,
    selectSession,
    selectActiveSessionWorkspaceContext,
    selectOrCreateActiveSessionProjectWorkspaceContext,
    selectOrCreateActiveSessionBrowserWorkspaceContext,
    selectOrCreateActiveSessionSystemWorkspaceContext,
    addWorkspaceToFolder,
    bindActiveSessionProject,
    reorderSidebarFolders: reorderSidebarFolderGroups,
    moveSidebarFolderMember: moveSidebarFolderMemberState,
    setSidebarFolderPinned: setSidebarFolderPinnedState,
    setSidebarFolderMemberPinned: setSidebarFolderMemberPinnedState,
    setSessionGoalMode,
    setSessionPureChatMode,
    setSessionModel,
    setSessionModelSelection,
    renameSession,
    deletingSessionId,
    archiveSession,
    unarchiveSession,
    deleteSession,
    archiveWorkspace,
    unarchiveWorkspace,
    deleteWorkspace,
  }
}
