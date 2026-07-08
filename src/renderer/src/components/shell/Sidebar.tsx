import { type ReactElement } from 'react'
import { StopIcon } from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Divider } from '@velaros/ui/primitives/layout/Divider'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import { cancelWorkspaceCrewInstance } from '@hooks/chat/runtime/ipc/chatDebugIpcEffects'
import { terminateSessionBackgroundTasks } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { useSidebarSessionState } from '@hooks/useSidebarSessionState'
import { resolveSidebarNewSessionKind } from '@utils/app/sidebarNewSession.utils'
import {
  isSidebarCrewAgentRunGroupCancellable,
  resolveActiveSidebarCrewAgentRunGroups,
  resolveSidebarSessionPane,
} from '@utils/app/sidebarSessionPane.utils'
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
import { selectWorkspaceCrewDebugScopeForSession } from '@/features/chat/crew-debug/crewDebugSelectionStore'
import { useI18n } from '@/i18n'

import { SidebarHeader } from './sidebar/SidebarHeader'
import { SidebarNavigation } from './sidebar/SidebarNavigation'
import { SidebarSessionList } from './sidebar/SidebarSessionList'
import {
  isSidebarSessionRenameAllowed,
  type SidebarControl,
  SidebarKeyboardRootAttribute,
} from './sidebar/sidebarSessionList.shared'
import { SidebarSessionWorkspaceIcon } from './sidebar/SidebarSessionWorkspaceIcon'

import styles from '@/styles/components/shell/Sidebar.module.css'

interface SidebarProps {
  control: SidebarControl
}

export function SidebarPreview(): ReactElement {
  const { t } = useI18n()
  const navItems = PageDefinitions.filter((page) => page.showInSidebar).map((page) => ({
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
                <SidebarSessionWorkspaceIcon
                  space={WorkspaceSpaceKind.Project}
                  running={index === 1}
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
  const {
    activePageId,
    onNavigate,
    collapsed,
    onToggleSidebar,
    onOpenChatDebugPanel,
    onShowBrowserStartPage,
  } = control
  const { t } = useI18n()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const pageGateContext: PageGateContext = { debugFeaturesEnabled }
  const visibleNavigationPages = getVisibleNavigationPageDefinitions(pageGateContext)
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
    const sessionPageDefinition = getPageDefinitionForSessionKind(kind)
    if (sessionPageDefinition && isPageVisible(sessionPageDefinition, pageGateContext)) {
      onNavigate(sessionPageDefinition.id)
      return
    }

    routeToDefaultPage()
  }
  const navigateToPage = (pageId: PageId): void => {
    const pageDefinition = getPageDefinition(pageId)

    if (!isPageVisible(pageDefinition, pageGateContext)) {
      routeToDefaultPage()
      return
    }

    onNavigate(pageId)
  }
  const sessionListState = {
    editingSessionId,
    editingItemId,
    editingTitle,
  }
  const activePageDefinition = getPageDefinition(activePageId)
  const sessionPane = resolveSidebarSessionPane({
    activePageDefinition,
    pageGateContext,
    sessions: chatSessionList.sessions,
  })
  // folder 分组按当前页 session 类型过滤（chat / dev 各自的 folder）。
  const paneFolderGroups = chatSessionList.folderGroups.filter(
    (group) => group.kind === sessionPane.mode && !group.surfaceScope
  )
  const paneSessionMemberIds = new Set(
    paneFolderGroups.flatMap((group) => group.members.map((member) => member.memberSessionId))
  )
  const paneSessions = sessionPane.sessions.filter((session) =>
    paneSessionMemberIds.has(session.memberSessionId)
  )
  const crewAgentRunGroups = resolveActiveSidebarCrewAgentRunGroups({
    activeSessionId: chatSessionList.activeSessionId,
    sessions: chatSessionList.sessions,
  })
  const activeSessionKind = sessionPane.mode
  const sessionListActions = {
    onNavigateChat: () => routeToSessionKind('chat'),
    onStartNewFolder: (): string => {
      const kind = resolveSidebarNewSessionKind({
        requestedKind: activeSessionKind ?? 'chat',
      })
      const folderId = chatSessionList.startNewFolder(kind)
      routeToSessionKind(kind)
      return folderId
    },
    onAddWorkspaceToFolder: (folderId: string, space: WorkspaceSpaceKind): void => {
      void chatSessionList.addWorkspaceToFolder(folderId, space).then((added) => {
        if (!added) return
        routeToSessionKind(activeSessionKind ?? 'chat')
        // 浏览器工作区:成员已建好,翻开浏览器起始页进入浏览器视图。
        if (space === WorkspaceSpaceKind.Browser) onShowBrowserStartPage?.()
      })
    },
    onOpenFolderMemory: (folderId: string): void => {
      // 记忆成员留在 chat pane：创建/选中后停在 chat 路由，主内容渲染记忆视图。
      chatSessionList.openFolderMemory(folderId, t('sidebar.folderMemory'))
      routeToSessionKind('chat')
    },
    onReorderFolders: chatSessionList.reorderSidebarFolders,
    onMoveSession: chatSessionList.moveSidebarFolderMember,
    onSetFolderPinned: chatSessionList.setSidebarFolderPinned,
    onSetSessionPinned: chatSessionList.setSidebarFolderMemberPinned,
    onSelectSession: chatSessionList.selectSession,
    onDeleteSession: chatSessionList.deleteSession,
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
            onNavigateChat: () => routeToSessionKind('chat'),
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
                sessions: paneSessions,
                folderGroups: paneFolderGroups,
                newSessionKind: activeSessionKind,
                activeSessionId: chatSessionList.activeSessionId,
                activeMemberSessionId: chatSessionList.activeMemberSessionId,
                isDeleteDisabled: chatSessionList.isStreaming,
                deletingSessionId: chatSessionList.deletingSessionId,
                state: sessionListState,
                actions: sessionListActions,
                onToggleSidebar,
              }}
            />
            {!collapsed && !crewAgentRunGroups.isEmpty ? (
              <section className={styles.crewLaneSection} aria-label="Workspace lanes">
                <Text className={styles.crewLaneHeader}>Workspace lanes</Text>
                <ul className={styles.crewLaneList}>
                  {crewAgentRunGroups.map((group) => {
                    const latestRun = group.runs.at(-1)
                    if (!latestRun) return null
                    const cancellable = isSidebarCrewAgentRunGroupCancellable(group)
                    const statusClass = cx(
                      'crewLaneStatusDot',
                      latestRun.runStatus === 'running' ? 'crewLaneStatusRunning' : '',
                      latestRun.runStatus === 'blocked' ||
                        latestRun.runStatus === 'awaiting-input'
                        ? 'crewLaneStatusBlocked'
                        : '',
                      latestRun.runStatus === 'failed' ||
                        latestRun.runStatus === 'interrupted'
                        ? 'crewLaneStatusFailed'
                        : '',
                      latestRun.runStatus === 'completed' ? 'crewLaneStatusCompleted' : ''
                    )
                    return (
                      <li
                        key={`${group.parentCrewSessionId}:${group.instanceId}`}
                        className={styles.crewLaneItem}
                      >
                        <button
                          type="button"
                          className={styles.crewLaneSelectButton}
                          aria-label={`Inspect workspace lane ${latestRun.title}`}
                          title={`Inspect workspace lane ${latestRun.title}`}
                          onClick={() => {
                            selectWorkspaceCrewDebugScopeForSession(
                              group.parentCrewSessionId,
                              {
                                kind: 'instance',
                                instanceId: group.instanceId,
                              }
                            )
                            onOpenChatDebugPanel?.()
                          }}
                        >
                          <span className={statusClass} />
                          <div className={styles.crewLaneText}>
                            <Text className={styles.crewLaneTitle}>{latestRun.title}</Text>
                            <Text className={styles.crewLaneMeta}>
                              {group.workspaceRoot ?? group.spaceKind} - {latestRun.runStatus}
                            </Text>
                          </div>
                        </button>
                        {cancellable ? (
                          <button
                            type="button"
                            className={styles.crewLaneCancelButton}
                            aria-label={`Stop workspace lane ${latestRun.title}`}
                            title={`Stop workspace lane ${latestRun.title}`}
                            onClick={(event) => {
                              event.preventDefault()
                              event.stopPropagation()
                              void cancelWorkspaceCrewInstance({
                                sessionId: group.parentCrewSessionId,
                                instanceId: group.instanceId,
                                reason: 'Workspace crew lane cancelled from sidebar.',
                              })
                            }}
                          >
                            <StopIcon size={12} />
                          </button>
                        ) : null}
                      </li>
                    )
                  })}
                </ul>
              </section>
            ) : null}
          </>
        ) : null}
      </Stack>
    </aside>
  )
}
