import { type ReactElement, useMemo } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Divider } from '@velaros/ui/primitives/layout/Divider'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { terminateSessionBackgroundTasks } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { useSidebarSessionState } from '@hooks/useSidebarSessionState'
import {
  resolveSidebarNewSessionKind,
  shouldShowSidebarDevSessionAction,
} from '@utils/app/sidebarNewSession.utils'
import { resolveSidebarSessionPane } from '@utils/app/sidebarSessionPane.utils'
import { StyleUtils } from '@utils/style/style.utils'
import {
  DefaultPageId,
  getPageDefinition,
  getPageDefinitionForSessionKind,
  getVisibleNavigationPageDefinitions,
  isPageVisible,
  PageDefinitions,
  type PageGateContext,
  type PageId,
  type PageSessionKind,
} from '@/config/pages.config'
import { useI18n } from '@/i18n'

import { SidebarHeader } from './sidebar/SidebarHeader'
import { SidebarNavigation } from './sidebar/SidebarNavigation'
import { SidebarSessionList } from './sidebar/SidebarSessionList'
import type { SidebarControl } from './sidebar/sidebarSessionList.shared'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarProps {
  control: SidebarControl
}

export function SidebarPreview(): ReactElement {
  const { t } = useI18n()
  const navItems = PageDefinitions.filter(
    (page) => page.showInSidebar && page.id !== 'devWorkbench'
  ).map((page) => ({
    id: page.id,
    label: t(page.labelKey),
    icon: page.icon,
    active: page.id === 'workbench',
  }))
  const sessions = [
    t('sidebar.previewGreeting'),
    t('sidebar.previewComplexityPrompt'),
    t('sidebar.newChat'),
  ]

  return (
    <aside className={`${styles.root} ${styles.previewRoot} ${styles.expanded}`}>
      <Stack className={`${styles.inner} ${styles.expanded}`} gap="none">
        <div className={styles.header}>
          <Button variant="ghost" className={styles.brandButton}>
            <Text className={styles.brandTitle}>VelarOS</Text>
          </Button>
        </div>

        <Stack className={styles.navBlock} gap="xs">
          {navItems.map((item) => (
            <Button
              key={item.id}
              variant="ghost"
              className={`${styles.navItem} ${item.active ? styles.active : styles.inactive}`}
            >
              <item.icon size={16} weight={item.active ? 'fill' : 'regular'} />
              <p className={styles.navLabel}>{item.label}</p>
            </Button>
          ))}
        </Stack>

        <Divider className={styles.sectionDivider} />

        <div className={styles.body}>
          <div className={styles.sessionHeader}>
            <div className={styles.sessionHeaderTitle}>
              <Text className={styles.sessionHeaderLabel}>{t('sidebar.sessions')}</Text>
            </div>
          </div>
          <div className={styles.sessionList}>
            {sessions.map((session, index) => (
              <div
                key={session}
                className={`${styles.sessionItem} ${index === 0 ? styles.sessionItemActive : styles.sessionItemInactive}`}
              >
                <span
                  className={
                    index === 1
                      ? `${styles.sessionDot} ${styles.sessionDotRunning}`
                      : styles.sessionDot
                  }
                />
                <Text className={styles.sessionTitle}>{session}</Text>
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
  const pageGateContext: PageGateContext = { debugFeaturesEnabled }
  const visibleNavigationPages = getVisibleNavigationPageDefinitions(pageGateContext)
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
    toggleMenu,
    closeMenu,
  } = useSidebarSessionState({
    renameSession,
  })
  const routeToDefaultPage = (): void => {
    onNavigate(DefaultPageId)
  }
  const routeToSessionKind = (kind: PageSessionKind): void => {
    const sessionPageDefinition = getPageDefinitionForSessionKind(kind)
    if (sessionPageDefinition && isPageVisible(sessionPageDefinition, pageGateContext)) {
      onNavigate(sessionPageDefinition.id)
      return
    }

    routeToDefaultPage()
  }
  const navigateToSessionKind = (kind: PageSessionKind): void => {
    ensureSessionKind(kind)
    routeToSessionKind(kind)
  }
  const navigateToPage = (pageId: PageId): void => {
    const pageDefinition = getPageDefinition(pageId)

    if (!isPageVisible(pageDefinition, pageGateContext)) {
      routeToDefaultPage()
      return
    }

    if (pageDefinition.sessionKind) {
      ensureSessionKind(pageDefinition.sessionKind)
    }

    onNavigate(pageId)
  }
  const sessionListState = {
    editingSessionId,
    editingTitle,
    openMenuSessionId,
  }
  const activePageDefinition = getPageDefinition(activePageId)
  const sessionPane = resolveSidebarSessionPane({
    activePageDefinition,
    pageGateContext,
    sessions,
  })
  const activeSessionKind = sessionPane.mode
  const canCreateDevSession = shouldShowSidebarDevSessionAction(debugFeaturesEnabled)
  const startNewSessionByKind = (kind: PageSessionKind): string => {
    if (kind === 'dev') {
      const sessionId = startNewDevSession()
      routeToSessionKind('dev')
      return sessionId
    }

    const sessionId = startNewChat()
    routeToSessionKind('chat')
    return sessionId
  }
  const sessionListActions = {
    onNavigateChat: () => routeToSessionKind('chat'),
    onNavigateDev: () => routeToSessionKind('dev'),
    onStartNewSession: (requestedKind?: PageSessionKind): string => {
      const kind = resolveSidebarNewSessionKind({
        debugFeaturesEnabled,
        requestedKind: requestedKind ?? activeSessionKind ?? 'chat',
      })
      return startNewSessionByKind(kind)
    },
    onSelectSession: selectSession,
    onDeleteSession: deleteSession,
    onTerminateSessionBackgroundTasks: terminateSessionBackgroundTasks,
    onBeginRename: beginRename,
    onCommitRename: commitRename,
    onCancelRename: cancelRename,
    onEditingTitleChange: setEditingTitle,
    onToggleMenu: toggleMenu,
    onCloseMenu: closeMenu,
  }
  const knownSessionIds = useMemo(() => sessions.map((session) => session.id), [sessions])

  return (
    <aside className={cx('root', collapsed ? 'collapsed' : 'expanded')}>
      <div className={styles.dragRegion} />

      <Stack className={cx('inner', collapsed ? 'collapsed' : 'expanded')} gap="none">
        <SidebarHeader
          control={{
            collapsed,
            onToggleSidebar,
            onNavigateChat: () => navigateToSessionKind('chat'),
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

        {sessionPane.visible && activeSessionKind ? (
          <>
            <Divider className={styles.sectionDivider} />

            <SidebarSessionList
              control={{
                collapsed,
                sessions: sessionPane.sessions,
                knownSessionIds,
                newSessionKind: activeSessionKind,
                canCreateDevSession,
                activeSessionId,
                isDeleteDisabled: isStreaming,
                deletingSessionId,
                state: sessionListState,
                actions: sessionListActions,
              }}
            />
          </>
        ) : null}
      </Stack>
    </aside>
  )
}
