import { type ReactElement } from 'react'

import { StyleUtils } from '@velaros-ai/ui'
import { Divider } from '@velaros-ai/ui/primitives/layout/Divider'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { optionalWhenLazy } from '@velaros-ai/velaros/core'

import { type WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  isRootBoundSpace,
  isSiteBoundSpace,
} from '@/components/business/workspace/workspaceSpaceDescriptors'
import { useChatSessionList } from '@/hooks/chat/runtime/hooks/useChat'
import { terminateSessionBackgroundTasks } from '@/hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { selectTeamExecution } from '@/hooks/chat/runtime/models/chatStore'
import { useSidebarSessionState } from '@/hooks/useSidebarSessionState'
import { NavigationPages } from '@/pages/registry/pageRegistry'
import { type PageId } from '@/pages/registry/pageRegistry'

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
}

const cx = StyleUtils.bindCx(styles)

export function Sidebar({ control }: SidebarProps): ReactElement {
  const { activePageId, onNavigate, collapsed, onToggleSidebar, onShowBrowserStartPage } = control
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
      const session = chatSessionList.folderGroups
        .flatMap((group) => group.members)
        .find((item) => item.memberSessionId === sessionId)
      return !!session && isSidebarSessionRenameAllowed(session)
    },
    renameSession: chatSessionList.renameSession,
  })
  const navigateToPage = (pageId: PageId): void => {
    // 主导航回到欢迎页；会话行先选中成员，再直接导航到聊天页。
    if (pageId !== 'teams') selectTeamExecution(null)
    if (pageId === 'chat') chatSessionList.clearActiveSessionSelection()
    onNavigate(pageId)
  }
  const sessionListState = {
    editingSessionId,
    editingItemId,
    editingTitle,
  }
  const visibleMemberIds = new Set(
    chatSessionList.folderGroups.flatMap((group) =>
      group.members.map((member) => member.memberSessionId)
    )
  )
  const visibleSessions = chatSessionList.sessions.filter((session) =>
    visibleMemberIds.has(session.memberSessionId)
  )
  const activeSessionVisible = activePageId === 'chat'
  const sessionListActions = {
    onNavigateChat: () => onNavigate('chat'),
    onStartNewFolder: (): string => {
      const folderId = chatSessionList.startNewFolder()
      onNavigate('chat')
      return folderId
    },
    onAddWorkspaceToFolder: (folderId: string, space: WorkspaceSpaceKind): void => {
      const projectOptions = optionalWhenLazy(isRootBoundSpace(space), () => ({
        deferProjectBinding: true,
        forceNew: true,
      }))
      void chatSessionList.addWorkspaceToFolder(folderId, space, projectOptions).then((added) => {
        if (!added) return
        onNavigate('chat')
        // 浏览器工作区:成员已建好,翻开浏览器起始页进入浏览器视图。
        if (isSiteBoundSpace(space)) onShowBrowserStartPage?.()
      })
    },
    onReorderFolders: chatSessionList.reorderSidebarFolders,
    onMoveSession: chatSessionList.moveSidebarFolderMember,
    onSetFolderPinned: chatSessionList.setSidebarFolderPinned,
    onSetSessionPinned: chatSessionList.setSidebarFolderMemberPinned,
    onSelectSession: (sessionId: string, memberSessionId?: LooseOptional<string>): void => {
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
            pages: NavigationPages,
            onNavigate: navigateToPage,
          }}
        />

        <Divider className={styles.sectionDivider} />

        <SidebarSessionList
          control={{
            collapsed,
            sessions: visibleSessions,
            folderGroups: chatSessionList.folderGroups,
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

        <SidebarAccountMenu
          collapsed={collapsed}
          activePageId={activePageId}
          onNavigate={navigateToPage}
        />
      </Stack>
    </aside>
  )
}
