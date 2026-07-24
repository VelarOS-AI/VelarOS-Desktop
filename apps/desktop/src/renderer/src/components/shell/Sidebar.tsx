import { type ReactElement, useEffect, useMemo, useState } from 'react'
import { PictureInPictureIcon, StopIcon } from '@phosphor-icons/react'

import { isEmpty,Log, optionalWhenLazy } from '@velaros/core'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { StyleUtils } from '@velaros/ui'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Divider } from '@velaros/ui/primitives/layout/Divider'
import { Stack } from '@velaros/ui/primitives/layout/Stack'

import { WorkspaceSpaceStatusIcon } from '@components/business/workspace'
import {
  isRootBoundSpace,
  isSiteBoundSpace,
} from '@components/business/workspace/workspaceSpaceDescriptors'
import { useRendererPreferences } from '@hooks/app/provider/AppConfigProvider'
import { useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import { cancelWorkspaceCrewInstance } from '@hooks/chat/runtime/ipc/chatDebugIpcEffects'
import { terminateSessionBackgroundTasks } from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { useSidebarSessionState } from '@hooks/useSidebarSessionState'
import { resolveSidebarNewSessionKind } from '@utils/app/sidebarNewSession.utils'
import {
  isSidebarCrewAgentRunGroupCancellable,
  isSidebarSessionFolderGroupVisibleInGlobalPane,
  resolveActiveSidebarCrewAgentRunGroups,
  resolveSidebarCrewBrowserPreviewTarget,
  resolveSidebarSessionPane,
} from '@utils/app/sidebarSessionPane.utils'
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
import { clearRemoteSessionSelection } from '@/features/chat/remote-session/remoteSessionSelectionStore'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

import { SidebarAccountMenu } from './sidebar/SidebarAccountMenu'
import { SidebarBrandTitle, SidebarHeader } from './sidebar/SidebarHeader'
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
            <SidebarBrandTitle edition="DEV" />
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
                <WorkspaceSpaceStatusIcon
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
const log = Log.tag('sidebar-crew-browser-preview-window')

function getCrewBrowserPreviewWindowKey(identity: {
  parentCrewSessionId: string
  instanceId: string
}): string {
  return `${identity.parentCrewSessionId}\u0000${identity.instanceId}`
}

export function Sidebar({ control }: SidebarProps): ReactElement {
  const {
    activePageId,
    onNavigate,
    collapsed,
    onToggleSidebar,
    onOpenChatDebugPanel,
    onShowBrowserStartPage,
  } = control
  const { locale, t } = useI18n()
  const [openBrowserPreviewKeys, setOpenBrowserPreviewKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  )
  const { debugFeaturesEnabled } = useRendererPreferences()
  const featureAccess = useCloudFeatureAccess()
  const pageGateContext: PageGateContext = { debugFeaturesEnabled }
  const visibleNavigationPages = getVisibleNavigationPageDefinitions(pageGateContext).filter(
    (page) => page.id !== 'workbench' || featureAccess.workbenchEditor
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
    const sessionPageDefinition = getPageDefinitionForSessionKind(kind)
    if (sessionPageDefinition && isPageVisible(sessionPageDefinition, pageGateContext)) {
      onNavigate(sessionPageDefinition.id)
      return
    }

    routeToDefaultPage()
  }
  const navigateToPage = (pageId: PageId): void => {
    clearRemoteSessionSelection()
    const pageDefinition = getPageDefinition(pageId)

    if (
      !isPageVisible(pageDefinition, pageGateContext) ||
      (pageId === 'workbench' && !featureAccess.workbenchEditor)
    ) {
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
  const activePageDefinition = getPageDefinition(activePageId)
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
  const crewAgentRunGroups = useMemo(
    () =>
      resolveActiveSidebarCrewAgentRunGroups({
        activeSessionId: chatSessionList.activeSessionId,
        sessions: chatSessionList.sessions,
      }),
    [chatSessionList.activeSessionId, chatSessionList.sessions]
  )
  useEffect(() => {
    let mounted = true
    const applyWindowIdentities = (
      identities: Array<{ parentCrewSessionId: string; instanceId: string }>
    ): void => {
      if (!mounted) return
      setOpenBrowserPreviewKeys(
        new Set(identities.map((identity) => getCrewBrowserPreviewWindowKey(identity)))
      )
    }
    const unsubscribe = rendererIpc.app.onCrewBrowserPreviewWindowsChanged(applyWindowIdentities)
    void rendererIpc.app
      .getCrewBrowserPreviewWindows()
      .then(applyWindowIdentities)
      .catch((error) => {
        log.debug('读取浏览器观察窗状态失败', { error: String(error) })
      })

    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])
  const activeSessionKind = sessionPane.mode
  const activeSessionVisible =
    isPageVisible(activePageDefinition, pageGateContext) &&
    activePageDefinition.sessionKind === activeSessionKind
  const sessionListActions = {
    onNavigateChat: () => routeToSessionKind('chat'),
    onStartNewFolder: (): string => {
      clearRemoteSessionSelection()
      const kind = resolveSidebarNewSessionKind({
        requestedKind: activeSessionKind ?? 'chat',
      })
      const folderId = chatSessionList.startNewFolder(kind)
      routeToSessionKind(kind)
      return folderId
    },
    onAddWorkspaceToFolder: (folderId: string, space: WorkspaceSpaceKind): void => {
      clearRemoteSessionSelection()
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
    onReorderFolders: chatSessionList.reorderSidebarFolders,
    onMoveSession: chatSessionList.moveSidebarFolderMember,
    onSetFolderPinned: chatSessionList.setSidebarFolderPinned,
    onSetSessionPinned: chatSessionList.setSidebarFolderMemberPinned,
    onSelectSession: (sessionId: string, memberSessionId?: LooseOptional<string>): void => {
      clearRemoteSessionSelection()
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
            onNavigateChat: () => navigateToPage('chat'),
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
            {!collapsed && !isEmpty(crewAgentRunGroups) && (
              <section className={styles.crewLaneSection} aria-label={t('sidebar.workspaceLanes')}>
                <Text className={styles.crewLaneHeader}>{t('sidebar.workspaceLanes')}</Text>
                <ul className={styles.crewLaneList}>
                  {crewAgentRunGroups.map((group) => {
                    const latestRun = group.runs.at(-1)
                    if (!latestRun) return null
                    const cancellable = isSidebarCrewAgentRunGroupCancellable(group)
                    const resolvedBrowserPreviewTarget =
                      resolveSidebarCrewBrowserPreviewTarget(group)
                    const browserPreviewOpen = openBrowserPreviewKeys.has(
                      getCrewBrowserPreviewWindowKey(group)
                    )
                    const browserPreviewLabelKey = browserPreviewOpen
                      ? 'sidebar.hideCrewBrowserPreview'
                      : 'sidebar.showCrewBrowserPreview'
                    const statusClass = cx(
                      'crewLaneStatusDot',
                      latestRun.runStatus === 'running' ? 'crewLaneStatusRunning' : '',
                      latestRun.runStatus === 'blocked' || latestRun.runStatus === 'awaiting-input'
                        ? 'crewLaneStatusBlocked'
                        : '',
                      latestRun.runStatus === 'failed' || latestRun.runStatus === 'interrupted'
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
                          aria-label={t('sidebar.inspectWorkspaceLane', {
                            title: latestRun.title,
                          })}
                          title={t('sidebar.inspectWorkspaceLane', {
                            title: latestRun.title,
                          })}
                          onClick={() => {
                            selectWorkspaceCrewDebugScopeForSession(group.parentCrewSessionId, {
                              kind: 'instance',
                              instanceId: group.instanceId,
                            })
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
                        {!!resolvedBrowserPreviewTarget && (
                          <button
                            type="button"
                            className={styles.crewLanePreviewButton}
                            data-active={browserPreviewOpen}
                            aria-pressed={browserPreviewOpen}
                            aria-label={t(browserPreviewLabelKey)}
                            title={t(browserPreviewLabelKey)}
                            onClick={(event) => {
                              event.preventDefault()
                              event.stopPropagation()
                              void rendererIpc.app
                                .toggleCrewBrowserPreviewWindow({
                                  parentCrewSessionId:
                                    resolvedBrowserPreviewTarget.parentCrewSessionId,
                                  instanceId: resolvedBrowserPreviewTarget.instanceId,
                                  title: resolvedBrowserPreviewTarget.title,
                                  locale,
                                })
                                .catch((error) => {
                                  log.caught('切换浏览器观察窗失败', error)
                                })
                            }}
                          >
                            <PictureInPictureIcon
                              size={14}
                              weight={browserPreviewOpen ? 'fill' : 'regular'}
                            />
                          </button>
                        )}
                        {!!cancellable && (
                          <button
                            type="button"
                            className={styles.crewLaneCancelButton}
                            aria-label={t('sidebar.stopWorkspaceLane', {
                              title: latestRun.title,
                            })}
                            title={t('sidebar.stopWorkspaceLane', {
                              title: latestRun.title,
                            })}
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
                        )}
                      </li>
                    )
                  })}
                </ul>
              </section>
            )}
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
