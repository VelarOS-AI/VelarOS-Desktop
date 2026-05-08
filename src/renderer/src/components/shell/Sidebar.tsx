import React from 'react'
import { Stack } from '@/components/ui'
import { useRendererPreferences } from '@/hooks/app/provider/AppConfigProvider'
import { useChat } from '@/hooks/chat'
import { useSidebarSessionState } from '@/hooks/shell/useSidebarSessionState'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/components/shell/Sidebar.module.css'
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
  const { debugFeaturesEnabled } = useRendererPreferences()
  const showDevConsole = import.meta.env.DEV && debugFeaturesEnabled
  const showComponentLibrary = import.meta.env.DEV && debugFeaturesEnabled
  const {
    sessions,
    activeSessionId,
    isStreaming,
    deletingSessionId,
    ensureSessionKind,
    selectSession,
    startNewChat,
    startNewDevSession,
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
  const routeToChat = (): void => {
    onNavigate('chat')
  }
  const routeToDev = (): void => {
    if (!showDevConsole) {
      routeToChat()
      return
    }
    onNavigate('devConsole')
  }
  const navigateToChat = (): void => {
    ensureSessionKind('chat')
    routeToChat()
  }
  const navigateToDev = (): void => {
    ensureSessionKind('dev')
    routeToDev()
  }
  const navigateToPage = (pageId: typeof activePageId): void => {
    if (pageId === 'chat') {
      navigateToChat()
      return
    }
    if (pageId === 'devConsole') {
      if (showDevConsole) {
        navigateToDev()
      }
      return
    }
    if (pageId === 'componentLibrary' && !showComponentLibrary) {
      routeToChat()
      return
    }
    onNavigate(pageId)
  }
  const sessionListState = {
    editingSessionId,
    editingTitle,
    openMenuSessionId,
  }
  const newSessionKind = activePageId === 'devConsole' && showDevConsole ? 'dev' : 'chat'
  const sessionListActions = {
    onNavigateChat: routeToChat,
    onNavigateDev: routeToDev,
    onStartNewSession: (): void => {
      if (newSessionKind === 'dev') {
        startNewDevSession()
        routeToDev()
        return
      }

      startNewChat()
      routeToChat()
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
  const visibleSessions = showDevConsole
    ? sessions
    : sessions.filter((session) => session.kind !== 'dev')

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
            showDevConsole,
            showComponentLibrary,
            onNavigate: navigateToPage,
          }}
        />

        <div className={styles.divider} />

        <SidebarSessionList
          control={{
            collapsed,
            sessions: visibleSessions,
            newSessionKind,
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
