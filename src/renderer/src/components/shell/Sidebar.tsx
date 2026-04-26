import React from 'react'
import { Stack } from '@/components/ui'
import { useChat } from '@/hooks/chat'
import { useSidebarSessionState } from '@/hooks/shell/useSidebarSessionState'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/Sidebar.module.css'
import { SidebarHeader } from './sidebar/SidebarHeader'
import { SidebarNavigation } from './sidebar/SidebarNavigation'
import { SidebarSessionList } from './sidebar/SidebarSessionList'
import type { SidebarControl } from './sidebar/sidebarSessionList.shared'

interface SidebarProps {
  control: SidebarControl
}

const cx = StyleUtils.bindCx(styles)

export function Sidebar({ control }: SidebarProps): React.ReactElement {
  const { activePageId, onNavigate, collapsed, onToggleSidebar } = control
  const {
    sessions,
    activeSessionId,
    isStreaming,
    deletingSessionId,
    selectSession,
    startNewChat,
    renameSession,
    deleteSession,
  } = useChat()
  const {
    editingSessionId,
    editingTitle,
    openMenuSessionId,
    setEditingTitle,
    beginRename,
    commitRename,
    cancelRename,
    openMenu,
    closeMenu,
    scheduleCloseMenu,
  } = useSidebarSessionState({
    renameSession,
  })
  const navigateToChat = (): void => {
    onNavigate('chat')
  }
  const sessionListState = {
    editingSessionId,
    editingTitle,
    openMenuSessionId,
  }
  const sessionListActions = {
    onNavigateChat: navigateToChat,
    onStartNewChat: (): void => {
      navigateToChat()
      startNewChat()
    },
    onSelectSession: selectSession,
    onDeleteSession: deleteSession,
    onBeginRename: beginRename,
    onCommitRename: commitRename,
    onCancelRename: cancelRename,
    onEditingTitleChange: setEditingTitle,
    onOpenMenu: openMenu,
    onCloseMenu: closeMenu,
    onScheduleCloseMenu: scheduleCloseMenu,
  }

  return (
    <aside className={cx('root', collapsed ? 'collapsed' : 'expanded')}>
      <div className={styles.dragRegion} />

      <Stack className={cx('inner', collapsed ? 'collapsed' : 'expanded')} gap="none">
        <SidebarHeader
          control={{
            collapsed,
            onToggleSidebar,
            onNavigateChat: navigateToChat,
          }}
        />

        <SidebarNavigation
          control={{
            activePageId,
            collapsed,
            onNavigate,
          }}
        />

        <div className={styles.divider} />

        <SidebarSessionList
          control={{
            collapsed,
            sessions,
            activeSessionId,
            isDeleteDisabled: isStreaming,
            deletingSessionId,
            state: sessionListState,
            actions: sessionListActions,
          }}
        />
      </Stack>
    </aside>
  )
}
