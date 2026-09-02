import { type ReactElement } from 'react'
import { notifyDesktopModsLeavingCustomSession } from '@mods/rendererCatalog'
import { notifyLeavingChatGptPluginSession } from '@plugins/chatgpt/renderer/contribution'
import { optionalWhenLazy } from '@velaros-ai/core'
import { StyleUtils } from '@velaros-ai/ui'
import { Divider } from '@velaros-ai/ui/primitives/layout/Divider'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'

import type { AgentEngineId } from '@velaros/ipc'

import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  isRootBoundSpace,
  isSiteBoundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import { useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import { terminateSessionBackgroundTasks } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { useSidebarSessionState } from '@hooks/useSidebarSessionState'
import { resolveSidebarNewSessionKind } from '@utils/app/sidebarNewSession.utils'
import {
  isSidebarSessionFolderGroupVisibleInGlobalPane,
  resolveSidebarSessionPane,
} from '@utils/app/sidebarSessionPane.utils'
import {
  DefaultPageId,
  getPageDefinition,
  getPageDefinitionForSessionKind,
  getVisibleNavigationPageDefinitions,
  isPageVisible,
  type PageDefinition,
  type PageGateContext,
  type PageId,
  type PageSessionKind,
} from '@/pages/registry/pageRegistry'

import { SidebarAccountMenu } from './sidebar/SidebarAccountMenu'
import { SidebarHeader } from './sidebar/SidebarHeader'
import { SidebarNavigation } from './sidebar/SidebarNavigation'
import { SidebarSessionList } from './sidebar/SidebarSessionList'
import {
  isSidebarSessionRenameAllowed,
  type SidebarControl,
  SidebarKeyboardRootAttribute,
} from './sidebar/sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarProps {
  control: SidebarControl
  pageGateContext: PageGateContext
  pageDefinitions: readonly PageDefinition[]
}

const cx = StyleUtils.bindCx(styles)

function notifyLeavingCustomSession(): void {
  notifyDesktopModsLeavingCustomSession()
  notifyLeavingChatGptPluginSession()
}

export function Sidebar({ control, pageGateContext, pageDefinitions }: SidebarProps): ReactElement {
  const {
    activePageId,
    onNavigate,
    collapsed,
    onToggleSidebar,
    onShowBrowserStartPage,
    onRequestEngineWorkspace,
  } = control
  const visibleNavigationPages = getVisibleNavigationPageDefinitions(
    pageGateContext,
    pageDefinitions
  )
  const chatSessionList = useChatSessionList()
  const {
    editingSessionId,
    editingItemId,
    editingTitle,
    setEditingTitle,
    beginRename,
    commitRename,
    cancelRename,
  } = useSidebarSessionState({
    canRenameSession: (sessionId) => {
      const session = chatSessionList.sessions.find((item) => item.memberSessionId === sessionId)
      return !!session && isSidebarSessionRenameAllowed(session)
    },
    renameSession: chatSessionList.renameSession,
  })
  const routeToDefaultPage = (): void => {
    onNavigate(DefaultPageId)
  }
  const routeToSessionKind = (kind: PageSessionKind): void => {
    const sessionPageDefinition = getPageDefinitionForSessionKind(kind, pageDefinitions)
    if (sessionPageDefinition && isPageVisible(sessionPageDefinition, pageGateContext)) {
      onNavigate(sessionPageDefinition.id)
      return
    }

    routeToDefaultPage()
  }
  const navigateToPage = (pageId: PageId): void => {
    notifyLeavingCustomSession()
    const pageDefinition = getPageDefinition(pageId, pageDefinitions)

    if (!isPageVisible(pageDefinition, pageGateContext)) {
      routeToDefaultPage()
      return
    }

    // 主导航「对话」代表回到工作区启动页；具体会话行走 routeToSessionKind，
    // 会先选中成员再导航，因此不会被这里清空。
    if (pageId === 'chat') chatSessionList.clearActiveSessionSelection()
    onNavigate(pageId)
  }
  const sessionListState = {
    editingSessionId,
    editingItemId,
    editingTitle,
  }
  const activePageDefinition = getPageDefinition(activePageId, pageDefinitions)
  const sessionPane = resolveSidebarSessionPane({
    activePageDefinition,
    pageGateContext,
    sessions: chatSessionList.sessions,
  })
  // folder 分组按当前页 session 类型过滤（chat / dev 各自的 folder）。
  const paneFolderGroups = chatSessionList.folderGroups.filter(
    (group) =>
      group.kind === sessionPane.mode && isSidebarSessionFolderGroupVisibleInGlobalPane(group)
  )
  const paneSessionMemberIds = new Set(
    paneFolderGroups.flatMap((group) => group.members.map((member) => member.memberSessionId))
  )
  const paneSessions = sessionPane.sessions.filter((session) =>
    paneSessionMemberIds.has(session.memberSessionId)
  )
  const activeSessionKind = sessionPane.mode
  const activeSessionVisible =
    isPageVisible(activePageDefinition, pageGateContext) &&
    activePageDefinition.sessionKind === activeSessionKind
  const sessionListActions = {
    onNavigateChat: () => routeToSessionKind('chat'),
    onStartNewFolder: (): string => {
      notifyLeavingCustomSession()
      const kind = resolveSidebarNewSessionKind({
        requestedKind: activeSessionKind ?? 'chat',
      })
      const folderId = chatSessionList.startNewFolder()
      routeToSessionKind(kind)
      return folderId
    },
    onAddWorkspaceToFolder: (folderId: string, space: WorkspaceSpaceKind): void => {
      notifyLeavingCustomSession()
      const projectOptions = optionalWhenLazy(isRootBoundSpace(space), () => ({
        deferProjectBinding: true,
        forceNew: true,
      }))
      void chatSessionList.addWorkspaceToFolder(folderId, space, projectOptions).then((added) => {
        if (!added) return
        routeToSessionKind(activeSessionKind ?? 'chat')
        // 浏览器工作区:成员已建好,翻开浏览器起始页进入浏览器视图。
        if (isSiteBoundSpace(space)) onShowBrowserStartPage?.()
      })
    },
    onAddEngineWorkspaceToFolder: (folderId: string, engineId: AgentEngineId): void => {
      notifyLeavingCustomSession()
      onRequestEngineWorkspace?.(folderId, engineId)
    },
    onReorderFolders: chatSessionList.reorderSidebarFolders,
    onMoveSession: chatSessionList.moveSidebarFolderMember,
    onSetFolderPinned: chatSessionList.setSidebarFolderPinned,
    onSetSessionPinned: chatSessionList.setSidebarFolderMemberPinned,
    onSelectSession: (sessionId: string, memberSessionId?: LooseOptional<string>): void => {
      notifyLeavingCustomSession()
      chatSessionList.selectSession(sessionId, memberSessionId)
    },
    onArchiveFolder: chatSessionList.archiveSession,
    onArchiveWorkspace: chatSessionList.archiveWorkspace,
    onTerminateSessionBackgroundTasks: terminateSessionBackgroundTasks,
    onBeginRename: beginRename,
    onCommitRename: commitRename,
    onCancelRename: cancelRename,
    onEditingTitleChange: setEditingTitle,
  }

  return (
    <aside
      className={cx('root', collapsed ? 'collapsed' : 'expanded')}
      {...{ [SidebarKeyboardRootAttribute]: 'true' }}
    >
      <div className={styles.dragRegion} />

      <Stack className={cx('inner', collapsed ? 'collapsed' : 'expanded')} gap="none">
        <SidebarHeader
          control={{
            collapsed,
            onToggleSidebar,
          }}
        />

        <SidebarNavigation
          control={{
            activePageId,
            collapsed,
            pages: visibleNavigationPages,
            onNavigate: navigateToPage,
          }}
        />

        {!!(sessionPane.visible && activeSessionKind) && (
          <>
            <Divider className={styles.sectionDivider} />

            <SidebarSessionList
              control={{
                collapsed,
                sessions: paneSessions,
                folderGroups: paneFolderGroups,
                newSessionKind: activeSessionKind,
                activeSessionId: chatSessionList.activeSessionId,
                activeMemberSessionId: chatSessionList.activeMemberSessionId,
                activeSessionVisible,
                isDeleteDisabled: chatSessionList.isStreaming,
                deletingSessionId: chatSessionList.deletingSessionId,
                state: sessionListState,
                actions: sessionListActions,
                onToggleSidebar,
              }}
            />
          </>
        )}
        <SidebarAccountMenu
          collapsed={collapsed}
          activePageId={activePageId}
          onNavigate={navigateToPage}
        />
      </Stack>
    </aside>
  )
}
