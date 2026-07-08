import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChatCircleTextIcon, PlusIcon, SpinnerGapIcon, TrashIcon } from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui/primitives/overlays/Dialog'

import {
  BusinessCascadingMenu,
  BusinessCascadingMenuSelectedIndicator,
  type BusinessCascadingMenuRenderProps,
} from '@components/business/menu'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useChat, useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import type { ChatFolderSurfaceScope } from '@hooks/chat/runtime/models/chatTypes'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import { useWorkbenchAgentSurface } from '@/features/workbench/hooks/useWorkbenchAgentSurface'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

type WorkbenchChatFolderGroup = ReturnType<typeof useChatSessionList>['folderGroups'][number]
type WorkbenchChatFolderMember = WorkbenchChatFolderGroup['members'][number]

interface WorkbenchChatPanelProps {
  projectRoot: string
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

interface WorkbenchChatSessionPanelProps {
  conversationRefreshKey: number
  projectRoot: string
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

interface WorkbenchChatSessionMenuProps {
  activeFolderId: string
  currentTitle: string
  disabled: boolean
  fallbackTitle: string
  groups: WorkbenchChatFolderGroup[]
  open: boolean
  title: string
  onOpenChange: (open: boolean) => void
  onSelectGroup: (group: WorkbenchChatFolderGroup) => void
}

function normalizeWorkbenchProjectRoot(projectRoot: string): string {
  return projectRoot.trim()
}

function createWorkbenchChatSurfaceScope(projectRoot: string): ChatFolderSurfaceScope {
  return {
    surface: 'workbench',
    projectRoot,
  }
}

function isWorkbenchChatSessionGroup(
  group: WorkbenchChatFolderGroup,
  projectRoot: string
): boolean {
  return (
    group.kind === 'chat' &&
    group.surfaceScope?.surface === 'workbench' &&
    group.surfaceScope.projectRoot === projectRoot
  )
}

function getWorkbenchChatProjectMember(
  group: WorkbenchChatFolderGroup,
  projectRoot: string
): WorkbenchChatFolderMember | undefined {
  return (
    group.members.find((member) => member.workspaceRoot?.trim() === projectRoot) ??
    getWorkbenchChatActiveMember(group)
  )
}

function getWorkbenchChatActiveMember(
  group: WorkbenchChatFolderGroup
): WorkbenchChatFolderMember | undefined {
  return (
    group.members.find((member) => member.itemId === group.activeMemberItemId) ??
    group.members[0]
  )
}

function resolveWorkbenchChatSessionLabel(
  group: WorkbenchChatFolderGroup,
  fallbackTitle: string
): string {
  return group.title.trim() || fallbackTitle
}

function isWorkbenchChatSessionGroupUnstarted(group: WorkbenchChatFolderGroup): boolean {
  return !group.members.isEmpty && group.members.every((member) => member.isEmpty)
}

function WorkbenchChatSessionMenu({
  activeFolderId,
  currentTitle,
  disabled,
  fallbackTitle,
  groups,
  open,
  title,
  onOpenChange,
  onSelectGroup,
}: WorkbenchChatSessionMenuProps): ReactElement {
  const renderItems = (menu: BusinessCascadingMenuRenderProps): ReactElement => (
    <div
      {...menu.getPrimaryPanelProps({
        role: 'menu',
        className: styles.workbenchChatSessionMenuList,
      })}
    >
      {groups.isEmpty ? (
        <Button
          variant="ghost"
          size="block"
          className={styles.workbenchChatSessionMenuItem}
          disabled
        >
          <span className={styles.workbenchChatSessionMenuText}>
            <span className={styles.workbenchChatSessionMenuTitle}>{fallbackTitle}</span>
          </span>
        </Button>
      ) : (
        groups.map((group) => {
          const active = group.folderId === activeFolderId

          return (
            <Button
              key={group.folderId}
              variant="ghost"
              size="block"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: styles.workbenchChatSessionMenuItem,
                role: 'menuitem',
              })}
              data-active={optionalWhen(active, 'true')}
              onClick={() => {
                menu.close()
                onSelectGroup(group)
              }}
            >
              <span className={styles.workbenchChatSessionMenuText}>
                <span className={styles.workbenchChatSessionMenuTitle}>
                  {resolveWorkbenchChatSessionLabel(group, fallbackTitle)}
                </span>
              </span>
              {active ? (
                <BusinessCascadingMenuSelectedIndicator
                  menu={menu}
                  className={styles.workbenchChatSessionMenuCheck}
                  size={12}
                />
              ) : null}
            </Button>
          )
        })
      )}
    </div>
  )

  return (
    <BusinessCascadingMenu
      open={open}
      onOpenChange={onOpenChange}
      activeSubmenuId={null}
      onActiveSubmenuChange={() => undefined}
      onCloseSubmenus={() => undefined}
      anchorClassName={styles.workbenchChatSessionMenuAnchor}
      className={styles.workbenchChatSessionMenuPanel}
      side="bottom"
      align="start"
      sideOffset={8}
      widthStrategy="content"
      anchor={({ getAnchorProps }) => (
        <Button
          {...getAnchorProps<HTMLButtonElement>({
            disabled,
          })}
          variant="ghost"
          size="sm"
          hoverBackground={false}
          className={styles.workbenchChatSessionMenuButton}
          title={title}
          aria-label={title}
          data-open={optionalWhen(open, 'true')}
          disabled={disabled}
        >
          <ChatCircleTextIcon
            className={styles.workbenchChatSessionMenuIcon}
            size={16}
            weight="duotone"
          />
          <span className={styles.workbenchChatSessionCurrentTitle}>{currentTitle}</span>
        </Button>
      )}
    >
      {renderItems}
    </BusinessCascadingMenu>
  )
}

function WorkbenchChatSessionPanel({
  conversationRefreshKey,
  projectRoot,
  onOpenFileChange,
  onOpenWorkspacePath,
  onReviewFileChanges,
}: WorkbenchChatSessionPanelProps): ReactElement {
  const { composer, conversation, execution, session } = useWorkbenchAgentSurface({ projectRoot })
  const scopedConversationRefreshKey = [
    conversationRefreshKey,
    conversation.conversationState.activeMemberSessionId,
  ].join(':workspace:')

  return (
    <ChatSessionPaneSurface
      capabilities={{ composer, execution }}
      composerControl={composer.control}
      composerDensity="compact"
      conversation={conversation.conversationState}
      conversationRefreshKey={scopedConversationRefreshKey}
      isLanding={conversation.isLanding}
      landingSideLayout="center"
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      showLandingWorkspaceControl={false}
      workspaceVersion={session.workspaceVersion}
      variant="side"
      onOpenFileChange={onOpenFileChange}
      onOpenWorkspacePath={onOpenWorkspacePath}
      onReviewFileChanges={onReviewFileChanges}
    />
  )
}

export function WorkbenchChatPanel({
  projectRoot,
  onOpenFileChange,
  onOpenWorkspacePath,
  onReviewFileChanges,
}: WorkbenchChatPanelProps): ReactElement {
  const normalizedProjectRoot = normalizeWorkbenchProjectRoot(projectRoot)
  const { t, tLatest, messageLatest } = useStableGlobalMessageTranslate()
  const { currentSession, conversationVersion } = useChat()
  const {
    activeSessionId,
    deleteSession,
    deletingSessionId,
    folderGroups,
    selectSession,
    startNewChat,
  } = useChatSessionList()
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false)
  const pendingStartFolderIdRef = useRef<Nullable<string>>(null)
  const [pendingStartFolderId, setPendingStartFolderId] = useState<Nullable<string>>(null)

  const workbenchChatSessionGroups = useMemo(
    () =>
      folderGroups.filter((group) =>
        isWorkbenchChatSessionGroup(group, normalizedProjectRoot)
      ),
    [folderGroups, normalizedProjectRoot]
  )
  const activeGroup = workbenchChatSessionGroups.find(
    (group) => group.folderId === activeSessionId
  )
  const activeGroupLabel = activeGroup
    ? resolveWorkbenchChatSessionLabel(activeGroup, t('sidebar.newChat'))
    : t('sidebar.newChat')
  const activeGroupId = activeGroup?.folderId ?? ''
  const unstartedWorkbenchChatSessionGroup = workbenchChatSessionGroups.find(
    isWorkbenchChatSessionGroupUnstarted
  )
  const isActiveWorkbenchChatSessionUnstarted =
    !!activeGroup && isWorkbenchChatSessionGroupUnstarted(activeGroup)
  const isActiveGroupStreaming = !!activeGroup?.members.some((member) => member.isStreaming)
  const isDeletingActiveGroup = !!activeGroup && deletingSessionId === activeGroup.folderId
  const isDeleteDisabled = !activeGroup || isActiveGroupStreaming || !!deletingSessionId
  const isStartNewChatDisabled =
    !normalizedProjectRoot || !!pendingStartFolderId || isActiveWorkbenchChatSessionUnstarted
  const ready =
    !!activeGroup &&
    currentSession.kind === 'chat' &&
    currentSession.folderId === activeGroup.folderId &&
    currentSession.rootPath?.trim() === normalizedProjectRoot

  const selectWorkbenchChatSession = useCallback(
    (group: WorkbenchChatFolderGroup): void => {
      const targetMember = getWorkbenchChatProjectMember(group, normalizedProjectRoot)
      if (!targetMember) return

      selectSession(group.folderId, targetMember.memberSessionId)
    },
    [normalizedProjectRoot, selectSession]
  )

  const startWorkbenchChatSession = useCallback((): Nullable<string> => {
    if (!normalizedProjectRoot) return null
    if (pendingStartFolderIdRef.current) return null

    if (unstartedWorkbenchChatSessionGroup) {
      if (unstartedWorkbenchChatSessionGroup.folderId !== activeGroupId) {
        selectWorkbenchChatSession(unstartedWorkbenchChatSessionGroup)
      }
      return unstartedWorkbenchChatSessionGroup.folderId
    }

    const createdFolderId = startNewChat({
      projectRef: normalizedProjectRoot,
      surfaceScope: createWorkbenchChatSurfaceScope(normalizedProjectRoot),
    })
    pendingStartFolderIdRef.current = createdFolderId
    setPendingStartFolderId(createdFolderId)
    return createdFolderId
  }, [
    activeGroupId,
    normalizedProjectRoot,
    selectWorkbenchChatSession,
    startNewChat,
    unstartedWorkbenchChatSessionGroup,
  ])

  useEffect(() => {
    if (pendingStartFolderIdRef.current === activeGroupId) {
      pendingStartFolderIdRef.current = null
      setPendingStartFolderId(null)
    }
  }, [activeGroupId])

  useEffect(() => {
    if (!normalizedProjectRoot || activeGroupId) return

    const existingGroup = workbenchChatSessionGroups[0]
    if (existingGroup) {
      selectWorkbenchChatSession(existingGroup)
      return
    }

    startWorkbenchChatSession()
  }, [
    activeGroupId,
    normalizedProjectRoot,
    selectWorkbenchChatSession,
    startWorkbenchChatSession,
    workbenchChatSessionGroups,
  ])

  const handleStartNewChat = (): void => {
    if (isStartNewChatDisabled) return

    startWorkbenchChatSession()
    setDeleteDialogOpen(false)
    setSessionMenuOpen(false)
  }

  const handleDeleteSession = async (): Promise<void> => {
    if (isDeleteDisabled || !activeGroup) return

    try {
      await deleteSession(activeGroup.folderId)
      setDeleteDialogOpen(false)
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.open({
        title: tLatest.current('sidebar.deleteErrorTitle'),
        description:
          appError.message.trim() || tLatest.current('sidebar.deleteErrorFallback'),
        tone:
          appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND'
            ? 'warning'
            : 'error',
        showClose: true,
      })
    }
  }

  return (
    <section
      className={`${styles.workbenchChatPanel} ${styles.toolWindowPanel}`}
      aria-label={t('workbench.aiChatToolWindow')}
    >
      <header className={styles.workbenchChatTopBar}>
        <WorkbenchChatSessionMenu
          activeFolderId={activeGroupId}
          currentTitle={activeGroupLabel}
          disabled={!normalizedProjectRoot || workbenchChatSessionGroups.isEmpty}
          fallbackTitle={t('sidebar.newChat')}
          groups={workbenchChatSessionGroups}
          open={sessionMenuOpen}
          title={t('workbench.chatSessionSelect')}
          onOpenChange={setSessionMenuOpen}
          onSelectGroup={selectWorkbenchChatSession}
        />
        <IconButton
          variant="ghost"
          size="icon-sm"
          hoverBackground={false}
          className={styles.workbenchChatIconButton}
          label={t('workbench.newChatSession')}
          title={t('workbench.newChatSession')}
          disabled={isStartNewChatDisabled}
          data-active={optionalWhen(!!pendingStartFolderId, 'true')}
          onClick={handleStartNewChat}
        >
          <PlusIcon size={15} weight="bold" />
        </IconButton>
        <IconButton
          variant="destructiveGhost"
          size="icon-sm"
          hoverBackground={false}
          className={styles.workbenchChatIconButton}
          label={t('workbench.deleteChatSession')}
          title={t('workbench.deleteChatSession')}
          disabled={isDeleteDisabled}
          onClick={() => setDeleteDialogOpen(true)}
        >
          {isDeletingActiveGroup ? (
            <SpinnerGapIcon size={15} className={styles.spinIcon} />
          ) : (
            <TrashIcon size={15} />
          )}
        </IconButton>
      </header>
      <div className={styles.workbenchChatBody}>
        {ready ? (
          <WorkbenchChatSessionPanel
            conversationRefreshKey={conversationVersion}
            projectRoot={normalizedProjectRoot}
            onOpenFileChange={onOpenFileChange}
            onOpenWorkspacePath={onOpenWorkspacePath}
            onReviewFileChanges={onReviewFileChanges}
          />
        ) : (
          <div className={styles.workbenchChatLoading}>
            <SpinnerGapIcon size={16} className={styles.spinIcon} />
            <Text tone="caption">{t('chat.running')}</Text>
          </div>
        )}
      </div>
      <Dialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <DialogContent
          showClose={!isDeletingActiveGroup}
          className="velar-confirm-dialog"
          onInteractOutside={(event) => {
            event.preventDefault()
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {t('sidebar.deleteDialogTitle', { title: activeGroupLabel })}
            </DialogTitle>
            <DialogDescription>{t('sidebar.deleteDialogDescription')}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              size="sm"
              disabled={isDeletingActiveGroup}
              onClick={() => setDeleteDialogOpen(false)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={isDeleteDisabled}
              onClick={() => void handleDeleteSession()}
            >
              {isDeletingActiveGroup && (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              )}
              {isDeletingActiveGroup
                ? t('sidebar.deletePendingAction')
                : t('sidebar.deleteConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
