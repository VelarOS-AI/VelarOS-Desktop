import { type ReactElement, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArchiveIcon, ChatCircleTextIcon, PlusIcon, SpinnerGapIcon } from '@phosphor-icons/react'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { AppError } from '@velaros/core/error'
import type { BrowserElementSelection } from '@velaros/core/types'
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
  type BusinessCascadingMenuRenderProps,
  BusinessCascadingMenuSelectedIndicator,
} from '@components/business/menu'
import type { ChatInputCommentMentions } from '@components/chat/composer/chatInputTypes'
import type { FileChangeSummaryListEntry } from '@components/chat/conversation/files/FileChangeSummaryList'
import { useChat, useChatSessionList } from '@hooks/chat/runtime/hooks/useChat'
import type { ChatFolderSurfaceScope } from '@hooks/chat/runtime/models/chatTypes'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { ChatSessionPaneSurface } from '@/features/chat/surfaces/ChatSessionPaneSurface'
import { useWorkbenchAgentSurface } from '@/features/workbench/hooks/useWorkbenchAgentSurface'
import { buildWorkbenchCommentsContext } from '@/features/workbench/models/actions/workbenchCommentHandoff'
import {
  getMostRecentlyUpdatedWorkbenchProjectChatGroup,
  isWorkbenchProjectChatGroup,
} from '@/features/workbench/models/chat/workbenchChatSessionGroups'
import {
  formatWorkbenchCommentLocation,
  removeWorkbenchComment,
  removeWorkbenchComments,
  useWorkbenchComments,
} from '@/features/workbench/models/comments/workbenchCommentStore'
import { useI18n } from '@/i18n'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

type WorkbenchChatFolderGroup = ReturnType<typeof useChatSessionList>['folderGroups'][number]
type WorkbenchChatFolderMember = WorkbenchChatFolderGroup['members'][number]

interface WorkbenchBrowserElementSelectionDelivery {
  deliveryId: string
  targetSessionId: string
  selection: BrowserElementSelection
}

const EmptyWorkbenchBrowserElementSelections: readonly WorkbenchBrowserElementSelectionDelivery[] =
  []

interface WorkbenchChatPanelProps {
  projectRoot: string
  currentFilePath: Nullable<string>
  pendingBrowserElementSelections?: readonly WorkbenchBrowserElementSelectionDelivery[]
  onBrowserElementSelectionsConsumed?: (deliveryIds: readonly string[]) => void
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

interface WorkbenchChatSessionPanelProps {
  conversationRefreshKey: number
  projectRoot: string
  currentFilePath: Nullable<string>
  pendingBrowserElementSelections: readonly WorkbenchBrowserElementSelectionDelivery[]
  onBrowserElementSelectionsConsumed?: (deliveryIds: readonly string[]) => void
  onOpenFileChange?: (entry: FileChangeSummaryListEntry) => void | Promise<void>
  onOpenWorkspacePath?: (path: string) => unknown
  onReviewFileChanges?: (entries: FileChangeSummaryListEntry[]) => void | Promise<void>
}

interface WorkbenchChatSessionMenuProps {
  activeMemberSessionId: string
  currentTitle: string
  disabled: boolean
  fallbackTitle: string
  members: WorkbenchChatFolderMember[]
  open: boolean
  title: string
  onOpenChange: (open: boolean) => void
  onSelectMember: (member: WorkbenchChatFolderMember) => void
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
  return isWorkbenchProjectChatGroup(group, projectRoot)
}

function getWorkbenchChatProjectMembers(
  group: Nullable<WorkbenchChatFolderGroup>,
  projectRoot: string
): WorkbenchChatFolderMember[] {
  if (!group) return []

  return group.members.filter((member) => member.workspaceRoot?.trim() === projectRoot)
}

function getWorkbenchChatActiveMember(
  group: WorkbenchChatFolderGroup
): WorkbenchChatFolderMember | undefined {
  return (
    group.members.find((member) => member.itemId === group.activeMemberItemId) ?? group.members[0]
  )
}

function getWorkbenchChatActiveProjectMember(
  group: Nullable<WorkbenchChatFolderGroup>,
  projectRoot: string
): WorkbenchChatFolderMember | undefined {
  if (!group) return undefined

  const activeMember = getWorkbenchChatActiveMember(group)
  if (activeMember?.workspaceRoot?.trim() === projectRoot) return activeMember

  return getWorkbenchChatProjectMembers(group, projectRoot)[0]
}

function resolveWorkbenchChatSessionLabel(
  member: WorkbenchChatFolderMember,
  fallbackTitle: string
): string {
  return member.title.trim() || member.workspaceTitle.trim() || fallbackTitle
}

function isWorkbenchChatSessionMemberUnstarted(member: WorkbenchChatFolderMember): boolean {
  return member.isEmpty
}

function WorkbenchChatSessionMenu({
  activeMemberSessionId,
  currentTitle,
  disabled,
  fallbackTitle,
  members,
  open,
  title,
  onOpenChange,
  onSelectMember,
}: WorkbenchChatSessionMenuProps): ReactElement {
  const renderItems = (menu: BusinessCascadingMenuRenderProps): ReactElement => (
    <div
      {...menu.getPrimaryPanelProps({
        role: 'menu',
        className: styles.workbenchChatSessionMenuList,
      })}
    >
      {members.isEmpty ? (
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
        members.map((member) => {
          const active = member.memberSessionId === activeMemberSessionId

          return (
            <Button
              key={member.memberSessionId}
              variant="ghost"
              size="block"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: styles.workbenchChatSessionMenuItem,
                role: 'menuitem',
              })}
              data-active={active}
              onClick={() => {
                menu.close()
                onSelectMember(member)
              }}
            >
              <span className={styles.workbenchChatSessionMenuText}>
                <span className={styles.workbenchChatSessionMenuTitle}>
                  {resolveWorkbenchChatSessionLabel(member, fallbackTitle)}
                </span>
              </span>
              {active && (
                <BusinessCascadingMenuSelectedIndicator
                  menu={menu}
                  className={styles.workbenchChatSessionMenuCheck}
                  size={12}
                />
              )}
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
          data-open={open}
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
  currentFilePath,
  pendingBrowserElementSelections,
  onBrowserElementSelectionsConsumed,
  onOpenFileChange,
  onOpenWorkspacePath,
  onReviewFileChanges,
}: WorkbenchChatSessionPanelProps): ReactElement {
  const { composer, conversation, execution, session } = useWorkbenchAgentSurface({ projectRoot })
  const { t, locale } = useI18n()
  const scopedConversationRefreshKey = [
    conversationRefreshKey,
    conversation.conversationState.activeMemberSessionId,
  ].join(':workspace:')

  const comments = useWorkbenchComments(projectRoot)
  const [selectedCommentIds, setSelectedCommentIds] = useState<string[]>([])

  // Browser picker 与右栏可独立挂载；待选元素在真实 composer 就绪后一次性送入，
  // 共享 composer 会负责去重、chip 展示和发送序列化。
  useEffect(() => {
    const sessionSelections = pendingBrowserElementSelections.filter(
      (item) => item.targetSessionId === session.id
    )
    if (sessionSelections.isEmpty) return

    sessionSelections.forEach((item) => {
      composer.addBrowserElementSelection(item.selection)
    })
    onBrowserElementSelectionsConsumed?.(sessionSelections.map((item) => item.deliveryId))
  }, [
    composer.addBrowserElementSelection,
    onBrowserElementSelectionsConsumed,
    pendingBrowserElementSelections,
    session.id,
  ])

  // 选中集合随存储收敛：评论被删除/消费后自动移出选择。
  useEffect(() => {
    setSelectedCommentIds((prev) => {
      const next = prev.filter((id) => comments.some((comment) => comment.id === id))
      return next.length === prev.length ? prev : next
    })
  }, [comments])

  const commentMentions = useMemo<ChatInputCommentMentions>(
    () => ({
      available: comments.map((comment) => ({
        id: comment.id,
        label: formatWorkbenchCommentLocation(comment),
        body: comment.body,
      })),
      selectedIds: selectedCommentIds,
      onToggleSelected: (id, selected) =>
        setSelectedCommentIds((prev) =>
          selected
            ? prev.includes(id)
              ? prev
              : [...prev, id]
            : prev.filter((existing) => existing !== id)
        ),
      onDelete: (id) => removeWorkbenchComment(id),
    }),
    [comments, selectedCommentIds]
  )

  const composerControl = useMemo(() => {
    const base = composer.control
    const inner = base.input
    const field = inner.input
    const originalOnSend = field.onSend
    return {
      ...base,
      input: {
        ...inner,
        input: {
          ...field,
          placeholder:
            comments.length > 0 ? t('workbench.chatCommentMentionHint') : field.placeholder,
          onSend: async (draft?: Parameters<typeof originalOnSend>[0]) => {
            const chosen = comments.filter((comment) => selectedCommentIds.includes(comment.id))
            const outgoing = chosen.isEmpty
              ? draft
              : {
                  ...draft,
                  value: (() => {
                    const context = buildWorkbenchCommentsContext(chosen, locale)
                    const text = draft?.value ?? ''
                    return text ? `${context}\n\n${text}` : context
                  })(),
                }
            await originalOnSend(outgoing)
            if (!chosen.isEmpty) {
              removeWorkbenchComments(selectedCommentIds)
              setSelectedCommentIds([])
            }
          },
        },
        features: {
          ...inner.features,
          commentMentions,
          workbenchCurrentFilePath: toOptional(currentFilePath?.trim()),
          workbenchEditorControlAvailable: true,
        },
      },
    }
  }, [composer.control, comments, currentFilePath, selectedCommentIds, commentMentions, t, locale])

  return (
    <ChatSessionPaneSurface
      capabilities={{ composer, execution }}
      composerControl={composerControl}
      composerDensity="compact"
      conversation={conversation.conversationState}
      conversationRefreshKey={scopedConversationRefreshKey}
      followLocked={conversation.followLocked}
      isLanding={conversation.isLanding}
      landingSideLayout="center"
      scrollRef={conversation.scrollRef}
      sessionId={session.id}
      showLandingWorkspaceControl={false}
      workspaceVersion={session.workspaceVersion}
      workspaceSpace={session.space}
      variant="side"
      onOpenFileChange={onOpenFileChange}
      onOpenWorkspacePath={onOpenWorkspacePath}
      onReviewFileChanges={onReviewFileChanges}
      onFollowLockedChange={conversation.setFollowLocked}
    />
  )
}

export function WorkbenchChatPanel({
  projectRoot,
  currentFilePath,
  pendingBrowserElementSelections = EmptyWorkbenchBrowserElementSelections,
  onBrowserElementSelectionsConsumed,
  onOpenFileChange,
  onOpenWorkspacePath,
  onReviewFileChanges,
}: WorkbenchChatPanelProps): ReactElement {
  const normalizedProjectRoot = normalizeWorkbenchProjectRoot(projectRoot)
  const workbenchSurfaceScope = useMemo(
    () => createWorkbenchChatSurfaceScope(normalizedProjectRoot),
    [normalizedProjectRoot]
  )
  const { t, tLatest, messageLatest } = useStableGlobalMessageTranslate()
  const { currentSession, conversationVersion } = useChat({ surfaceScope: workbenchSurfaceScope })
  const {
    activeMemberSessionId,
    activeSessionId,
    addWorkspaceToFolder,
    archiveSession,
    deletingSessionId,
    diskSessionHydrated,
    folderGroups,
    selectSession,
    startNewChat,
  } = useChatSessionList({ surfaceScope: workbenchSurfaceScope })
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false)
  const pendingStartFolderIdRef = useRef<Nullable<string>>(null)
  const restoredProjectRootRef = useRef<Nullable<string>>(null)
  const [pendingStartFolderId, setPendingStartFolderId] = useState<Nullable<string>>(null)

  const workbenchChatSessionGroups = useMemo(
    () => folderGroups.filter((group) => isWorkbenchChatSessionGroup(group, normalizedProjectRoot)),
    [folderGroups, normalizedProjectRoot]
  )
  const workbenchProjectFolderGroup = useMemo(
    () => getMostRecentlyUpdatedWorkbenchProjectChatGroup(workbenchChatSessionGroups),
    [workbenchChatSessionGroups]
  )
  const workbenchProjectChatMembers = useMemo(
    () =>
      getWorkbenchChatProjectMembers(
        toNullable(workbenchProjectFolderGroup),
        normalizedProjectRoot
      ),
    [normalizedProjectRoot, workbenchProjectFolderGroup]
  )
  const activeGroup = workbenchProjectFolderGroup
  const activeProjectMember = getWorkbenchChatActiveProjectMember(
    toNullable(activeGroup),
    normalizedProjectRoot
  )
  const activeGroupLabel = activeProjectMember
    ? resolveWorkbenchChatSessionLabel(activeProjectMember, t('sidebar.newChat'))
    : t('sidebar.newChat')
  const activeGroupId = activeGroup?.folderId ?? ''
  const unstartedWorkbenchChatSessionMember = workbenchProjectChatMembers.find(
    isWorkbenchChatSessionMemberUnstarted
  )
  const isActiveWorkbenchChatSessionUnstarted = !!activeProjectMember && activeProjectMember.isEmpty
  const isActiveGroupStreaming = workbenchProjectChatMembers.some((member) => member.isStreaming)
  const isDeletingActiveGroup = !!activeGroup && deletingSessionId === activeGroup.folderId
  const isDeleteDisabled = !activeGroup || isActiveGroupStreaming || !!deletingSessionId
  const isStartNewChatDisabled =
    !normalizedProjectRoot || !!pendingStartFolderId || isActiveWorkbenchChatSessionUnstarted
  const ready =
    !!activeGroup &&
    activeGroup.folderId === activeSessionId &&
    currentSession.kind === 'chat' &&
    currentSession.folderId === activeGroup.folderId &&
    currentSession.rootPath?.trim() === normalizedProjectRoot

  const selectWorkbenchChatSessionMember = useCallback(
    (member: WorkbenchChatFolderMember): void => {
      if (!workbenchProjectFolderGroup) return

      selectSession(workbenchProjectFolderGroup.folderId, member.memberSessionId)
    },
    [selectSession, workbenchProjectFolderGroup]
  )

  const startWorkbenchChatSession = useCallback(async (): Promise<Nullable<string>> => {
    if (!normalizedProjectRoot) return null
    if (pendingStartFolderIdRef.current) return null

    if (workbenchProjectFolderGroup) {
      if (unstartedWorkbenchChatSessionMember) {
        selectWorkbenchChatSessionMember(unstartedWorkbenchChatSessionMember)
        return workbenchProjectFolderGroup.folderId
      }

      pendingStartFolderIdRef.current = workbenchProjectFolderGroup.folderId
      setPendingStartFolderId(workbenchProjectFolderGroup.folderId)
      try {
        const added = await addWorkspaceToFolder(
          workbenchProjectFolderGroup.folderId,
          WorkspaceSpaceKind.Project,
          {
            projectRef: normalizedProjectRoot,
            forceNew: true,
          }
        )
        return added ? workbenchProjectFolderGroup.folderId : null
      } finally {
        pendingStartFolderIdRef.current = null
        setPendingStartFolderId(null)
      }
    }

    const createdFolderId = startNewChat({
      projectRef: normalizedProjectRoot,
      surfaceScope: createWorkbenchChatSurfaceScope(normalizedProjectRoot),
    })
    pendingStartFolderIdRef.current = createdFolderId
    setPendingStartFolderId(createdFolderId)
    return createdFolderId
  }, [
    addWorkspaceToFolder,
    normalizedProjectRoot,
    selectWorkbenchChatSessionMember,
    startNewChat,
    unstartedWorkbenchChatSessionMember,
    workbenchProjectFolderGroup,
  ])

  useEffect(() => {
    if (pendingStartFolderIdRef.current === activeGroupId) {
      pendingStartFolderIdRef.current = null
      setPendingStartFolderId(null)
    }
  }, [activeGroupId])

  useEffect(() => {
    if (!normalizedProjectRoot || !diskSessionHydrated) return
    if (restoredProjectRootRef.current === normalizedProjectRoot) return

    restoredProjectRootRef.current = normalizedProjectRoot

    if (workbenchProjectFolderGroup) {
      const targetMember = getWorkbenchChatActiveProjectMember(
        workbenchProjectFolderGroup,
        normalizedProjectRoot
      )
      if (targetMember && workbenchProjectFolderGroup.folderId !== activeSessionId) {
        selectWorkbenchChatSessionMember(targetMember)
      }
      return
    }

    if (activeGroupId) return

    void startWorkbenchChatSession()
  }, [
    activeGroupId,
    activeSessionId,
    diskSessionHydrated,
    normalizedProjectRoot,
    selectWorkbenchChatSessionMember,
    startWorkbenchChatSession,
    workbenchProjectFolderGroup,
  ])

  const handleStartNewChat = (): void => {
    if (isStartNewChatDisabled) return

    void startWorkbenchChatSession()
    setDeleteDialogOpen(false)
    setSessionMenuOpen(false)
  }

  const handleArchiveSession = async (): Promise<void> => {
    if (isDeleteDisabled || !activeGroup) return

    try {
      await archiveSession(activeGroup.folderId)
      setDeleteDialogOpen(false)
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.open({
        title: tLatest.current('sidebar.archiveErrorTitle'),
        description: appError.message.trim() || tLatest.current('sidebar.archiveErrorFallback'),
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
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
          activeMemberSessionId={activeMemberSessionId}
          currentTitle={activeGroupLabel}
          disabled={!normalizedProjectRoot || workbenchProjectChatMembers.isEmpty}
          fallbackTitle={t('sidebar.newChat')}
          members={workbenchProjectChatMembers}
          open={sessionMenuOpen}
          title={t('workbench.chatSessionSelect')}
          onOpenChange={setSessionMenuOpen}
          onSelectMember={selectWorkbenchChatSessionMember}
        />
        <IconButton
          variant="ghost"
          size="icon-sm"
          hoverBackground={false}
          className={styles.workbenchChatIconButton}
          label={t('workbench.newChatSession')}
          title={t('workbench.newChatSession')}
          disabled={isStartNewChatDisabled}
          data-active={!!pendingStartFolderId}
          onClick={handleStartNewChat}
        >
          <PlusIcon size={15} weight="bold" />
        </IconButton>
        <IconButton
          variant="ghost"
          size="icon-sm"
          hoverBackground={false}
          className={styles.workbenchChatIconButton}
          label={t('workbench.archiveChatSession')}
          title={t('workbench.archiveChatSession')}
          disabled={isDeleteDisabled}
          onClick={() => setDeleteDialogOpen(true)}
        >
          {isDeletingActiveGroup ? (
            <SpinnerGapIcon size={15} className={styles.spinIcon} />
          ) : (
            <ArchiveIcon size={15} />
          )}
        </IconButton>
      </header>
      <div className={styles.workbenchChatBody}>
        {ready ? (
          <WorkbenchChatSessionPanel
            conversationRefreshKey={conversationVersion}
            projectRoot={normalizedProjectRoot}
            currentFilePath={currentFilePath}
            pendingBrowserElementSelections={pendingBrowserElementSelections}
            onBrowserElementSelectionsConsumed={onBrowserElementSelectionsConsumed}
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
              {t('sidebar.archiveDialogTitle', { title: activeGroupLabel })}
            </DialogTitle>
            <DialogDescription>{t('sidebar.archiveDialogDescription')}</DialogDescription>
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
              onClick={() => void handleArchiveSession()}
            >
              {isDeletingActiveGroup && <SpinnerGapIcon size={14} className={styles.spinIcon} />}
              {isDeletingActiveGroup
                ? t('sidebar.archivePendingAction')
                : t('sidebar.archiveConfirmAction')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  )
}
