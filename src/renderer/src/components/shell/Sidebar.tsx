import type { ReactElement } from 'react'
import {
  ChatCircleTextIcon,
  CodeIcon,
  GearSixIcon,
  PaletteIcon,
} from '@phosphor-icons/react'
import { Button, Stack } from '@/components/ui'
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

export function SidebarPreview(): ReactElement {
  const navItems = [
    { id: 'chat', label: '对话', icon: ChatCircleTextIcon, active: false },
    { id: 'workbench', label: '工作台', icon: CodeIcon, active: false },
    { id: 'componentLibrary', label: '组件库', icon: PaletteIcon, active: true },
    { id: 'settings', label: '设置', icon: GearSixIcon, active: false },
  ]
  const sessions = ['你好', '分析一下当前项目的复杂度', '新对话']

  return (
    <aside className={`${styles.root} ${styles.previewRoot} ${styles.expanded}`}>
      <Stack className={`${styles.inner} ${styles.expanded}`} gap="none">
        <div className={styles.header}>
          <Button type="button" variant="ghost" className={styles.brandButton}>
            <span className={styles.brandTitle}>VelarOS</span>
          </Button>
        </div>

        <Stack className={styles.navBlock} gap="xs">
          {navItems.map((item) => (
            <Button
              key={item.id}
              type="button"
              variant="ghost"
              className={`${styles.navItem} ${item.active ? styles.active : styles.inactive}`}
            >
              <item.icon size={16} weight={item.active ? 'fill' : 'regular'} />
              <p className={styles.navLabel}>{item.label}</p>
            </Button>
          ))}
        </Stack>

        <div className={styles.divider} />

        <div className={styles.body}>
          <div className={styles.sessionHeader}>
            <div className={styles.sessionHeaderTitle}>
              <span className={styles.sessionHeaderLabel}>会话</span>
            </div>
          </div>
          <div className={styles.sessionList}>
            {sessions.map((session, index) => (
              <div
                key={session}
                className={`${styles.sessionItem} ${index === 0 ? styles.sessionItemActive : styles.sessionItemInactive}`}
              >
                <span className={index === 1 ? `${styles.sessionDot} ${styles.sessionDotRunning}` : styles.sessionDot} />
                <span className={styles.sessionTitle}>{session}</span>
              </div>
            ))}
          </div>
        </div>
      </Stack>
    </aside>
  )
}

const cx = StyleUtils.bindCx(styles)

export function Sidebar({ control }: SidebarProps): ReactElement {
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
