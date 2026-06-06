import { type ReactElement, useEffect, useRef, useState } from 'react'
import {
  DotsThreeIcon,
  FolderSimpleIcon,
  PencilSimpleIcon,
  SpinnerGapIcon,
  StopIcon,
  TrashIcon,
} from '@phosphor-icons/react'

import { Button } from '@velaros/ui-foundation/buttons/Button'
import { IconButton } from '@velaros/ui-foundation/buttons/IconButton'
import { Text } from '@velaros/ui-foundation/display/Text'
import { Input } from '@velaros/ui-foundation/forms/Input'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros/ui-foundation/overlays/Dialog'

import { AppError } from '@shared/error'
import {
  deleteSessionWorktree,
  getWorktreeStatus,
} from '@hooks/chat/runtime/ipc/chatSessionIpcEffects'
import { useLatest, useTimerScope } from '@hooks/generic'
import { SidebarSessionMenuRootAttribute } from '@hooks/useSidebarSessionState'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { loadPersistedSessionWorkspace } from '@hooks/workspace/sessionWorkspacePersistence'
import { StyleUtils } from '@utils/style/style.utils'

import {
  getSidebarSessionDisplayTitle,
  getSidebarSessionKeyboardItemId,
  SidebarSessionKeyboardItemAttribute,
  type SidebarSessionRowControl,
} from './sidebarSessionList.shared'
import {
  buildSidebarSessionTitleAnimationFrames,
  getSidebarSessionTitleAnimationStepMs,
  getSidebarSessionTitleDoneFrame,
  type SidebarSessionTitleAnimationFrame,
} from './sidebarSessionTitleAnimation.pure'

import styles from '@/styles/components/shell/Sidebar.module.css'

const log = Log.tag('sidebar-session-row')
const cx = StyleUtils.bindCx(styles)

interface SidebarSessionRowProps {
  control: SidebarSessionRowControl
}

interface SessionTitleRenderState {
  key: number
  frame: SidebarSessionTitleAnimationFrame
  frames: readonly SidebarSessionTitleAnimationFrame[]
  frameIndex: number
  stepMs: number
}

export function SidebarSessionRow({ control }: SidebarSessionRowProps): ReactElement {
  const { t, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const titleAnimationTimers = useTimerScope('SidebarSessionRow.titleAnimation')
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false)
  const [folderMenuOpen, setFolderMenuOpen] = useState(false)
  const [terminatingBackgroundTasks, setTerminatingBackgroundTasks] = useState(false)
  // dev session worktree 弹窗：'idle' | 'ask-worktree' | 'ask-force'
  const [worktreeStep, setWorktreeStep] = useState<'idle' | 'ask-worktree' | 'ask-force'>('idle')
  const [worktreeRoot, setWorktreeRoot] = useState<Nullable<string>>(null)
  const {
    session,
    folders,
    sessionFolderId,
    activeSessionId,
    isDeleteDisabled,
    deletingSessionId,
    state,
    actions,
    onAssignSessionToFolder,
  } = control
  const actionsLatest = useLatest(actions)
  const isEditing = state.editingSessionId === session.id
  const resolvedSessionTitle = getSidebarSessionDisplayTitle(session, {
    chat: t('sidebar.newChat'),
    dev: t('sidebar.newDevSession'),
  })
  const displayTitle = resolvedSessionTitle
  const [titleRenderState, setTitleRenderState] = useState<SessionTitleRenderState>(() => {
    const frame = getSidebarSessionTitleDoneFrame(displayTitle)
    return {
      key: 0,
      frame,
      frames: [frame],
      frameIndex: 0,
      stepMs: getSidebarSessionTitleAnimationStepMs(displayTitle),
    }
  })
  const targetDisplayTitleRef = useRef(displayTitle)
  const visibleTitleFrameRef = useRef(titleRenderState.frame)
  const titleAnimationKey = titleRenderState.key
  const titleAnimationActive = titleRenderState.frame.caretVisible
  const isDeletingThisSession = deletingSessionId === session.id
  const isDeleteActionDisabled = isDeleteDisabled || isPresent(deletingSessionId)
  const isEmptySession = session.messages.isEmpty && (session.messagePaging?.totalCount ?? 0) === 0
  const hasFolderTargets = folders.length > 0

  useEffect(() => {
    visibleTitleFrameRef.current = titleRenderState.frame
  }, [titleRenderState.frame])

  useEffect(() => {
    if (targetDisplayTitleRef.current === displayTitle) return

    targetDisplayTitleRef.current = displayTitle
    const previousVisibleTitle = visibleTitleFrameRef.current.text
    const frames = isEditing
      ? [getSidebarSessionTitleDoneFrame(displayTitle)]
      : buildSidebarSessionTitleAnimationFrames(previousVisibleTitle, displayTitle)
    const firstFrame = frames[0] ?? getSidebarSessionTitleDoneFrame(displayTitle)

    setTitleRenderState((current) => ({
      key: current.key + 1,
      frame: firstFrame,
      frames,
      frameIndex: 0,
      stepMs: getSidebarSessionTitleAnimationStepMs(displayTitle),
    }))
  }, [displayTitle, isEditing])

  useEffect(() => {
    if (titleRenderState.frameIndex >= titleRenderState.frames.length - 1) return

    const frameTimer = titleAnimationTimers.after(titleRenderState.stepMs, () => {
      setTitleRenderState((current) => {
        if (
          current.key !== titleRenderState.key ||
          current.frameIndex !== titleRenderState.frameIndex
        ) return current

        const nextFrameIndex = current.frameIndex + 1
        const nextFrame = current.frames[nextFrameIndex]

        if (!nextFrame) return current

        return {
          ...current,
          frame: nextFrame,
          frameIndex: nextFrameIndex,
        }
      })
    })

    return () => {
      frameTimer.cancel()
    }
  }, [
    titleAnimationTimers,
    titleRenderState.frameIndex,
    titleRenderState.frames,
    titleRenderState.key,
    titleRenderState.stepMs,
  ])

  useEffect(() => {
    if (state.openMenuSessionId !== session.id) {
      setFolderMenuOpen(false)
    }
  }, [session.id, state.openMenuSessionId])

  const doDelete = async (deleteWorktree: boolean, force?: boolean): Promise<void> => {
    try {
      if (deleteWorktree && worktreeRoot) {
        await deleteSessionWorktree(worktreeRoot, session.id, !!force)
      }
      await actionsLatest.current.onDeleteSession(session.id)
      setDeleteDialogOpen(false)
      setWorktreeStep('idle')
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.open({
        title: tLatest.current('sidebar.deleteErrorTitle'),
        description: appError.message.trim() || tLatest.current('sidebar.deleteErrorFallback'),
        tone: appError.code === 'VALIDATION' || appError.code === 'NOT_FOUND' ? 'warning' : 'error',
        showClose: true,
      })
    }
  }

  const handleTerminateSessionBackgroundTasks = async (): Promise<void> => {
    if (terminatingBackgroundTasks) return

    setTerminatingBackgroundTasks(true)

    try {
      const terminatedCount =
        await actionsLatest.current.onTerminateSessionBackgroundTasks(session.id)
      messageLatest.current.open({
        title:
          terminatedCount > 0
            ? tLatest.current('sidebar.terminateBackgroundTasksSuccess', {
                count: terminatedCount,
              })
            : tLatest.current('sidebar.terminateBackgroundTasksEmpty'),
        tone: terminatedCount > 0 ? 'success' : 'info',
      })
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.open({
        title: tLatest.current('sidebar.terminateBackgroundTasksErrorTitle'),
        description:
          appError.message.trim() ||
          tLatest.current('sidebar.terminateBackgroundTasksErrorFallback'),
        tone: 'error',
        showClose: true,
      })
    } finally {
      setTerminatingBackgroundTasks(false)
    }
  }

  const handleConfirmDelete = async (): Promise<void> => {
    // 非 dev session：直接删除
    if (session.kind !== 'dev') {
      await doDelete(false)
      return
    }

    // dev session：先查 worktree 状态，再决策弹窗步骤
    const activeRoot = loadPersistedSessionWorkspace(session.id).activeRoot
    setWorktreeRoot(activeRoot)

    if (!activeRoot) {
      // 没有关联的 workspaceRoot，直接删 session
      await doDelete(false)
      return
    }

    let status: { exists: boolean; merged: boolean }
    try {
      status = await getWorktreeStatus(activeRoot, session.id)
    } catch (error) {
      log.debug('查询 dev session worktree 状态失败，按普通删除流程降级', {
        sessionId: session.id,
        rootPath: activeRoot,
        error: String(error),
      })
      await doDelete(false)
      return
    }

    if (!status.exists) {
      // worktree 不存在，直接删 session
      await doDelete(false)
      return
    }

    if (status.merged) {
      // worktree 已合并，询问是否一并删除
      setWorktreeStep('ask-worktree')
    } else {
      // worktree 未合并，询问强制删除还是取消
      setWorktreeStep('ask-force')
    }
  }

  return (
    <li
      className={cx(
        'sessionItem',
        session.id === activeSessionId ? 'sessionItemActive' : 'sessionItemInactive'
      )}
    >
      <Button
        {...{
          [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
            'session',
            session.id
          ),
        }}
        variant="ghost"
        size="sm"
        className={styles.sessionMain}
        disabled={isDeletingThisSession}
        onClick={() => {
          actions.onSelectSession(session.id)
          if (session.kind === 'dev') {
            actions.onNavigateDev()
          } else {
            actions.onNavigateChat()
          }
        }}
      >
        <span className={cx('sessionDot', session.isStreaming && 'sessionDotRunning')} />
        {isEditing ? (
          <Input
            value={state.editingTitle}
            variant="ghost"
            size="sm"
            className={styles.sessionInput}
            autoFocus
            onChange={(event) => actions.onEditingTitleChange(event.target.value)}
            onClick={(event) => event.stopPropagation()}
            onBlur={actions.onCommitRename}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                actions.onCommitRename()
              }

              if (event.key === 'Escape') {
                event.preventDefault()
                actions.onCancelRename()
              }
            }}
          />
        ) : (
          <span className={styles.sessionTitleWrap}>
            <Text
              key={`${session.id}:${titleAnimationKey}`}
              className={cx('sessionTitle', titleAnimationActive && 'sessionTitleTyping')}
              title={displayTitle}
            >
              <span className={styles.sessionTitleText}>{titleRenderState.frame.text}</span>
            </Text>
            {session.kind === 'dev' && (
              <Text
                className={cx('sessionKindBadge', session.isStreaming && 'sessionKindBadgeRunning')}
              >
                {t('sidebar.devSessionBadge')}
              </Text>
            )}
          </span>
        )}
      </Button>

      <div
        className={cx(
          'sessionActions',
          state.openMenuSessionId === session.id && 'sessionActionsOpen'
        )}
      >
        {isEditing ? null : (
          <>
            <IconButton
              label={
                terminatingBackgroundTasks
                  ? t('sidebar.terminateBackgroundTasksPending')
                  : t('sidebar.terminateBackgroundTasks')
              }
              size="icon-sm"
              className={styles.sessionAction}
              disabled={isDeletingThisSession || terminatingBackgroundTasks}
              onClick={(event) => {
                event.stopPropagation()
                void handleTerminateSessionBackgroundTasks()
              }}
            >
              {terminatingBackgroundTasks ? (
                <SpinnerGapIcon size={14} className={styles.spinIcon} />
              ) : (
                <StopIcon size={14} />
              )}
            </IconButton>
            <div
              {...{ [SidebarSessionMenuRootAttribute]: 'true' }}
              className={cx(
                'sessionMenuRoot',
                state.openMenuSessionId === session.id && 'sessionMenuRootOpen'
              )}
            >
            <IconButton
              label={t('sidebar.more')}
              size="icon-sm"
              className={styles.sessionAction}
              aria-expanded={state.openMenuSessionId === session.id}
              onClick={(event) => {
                event.stopPropagation()
                actions.onToggleMenu(session.id)
              }}
            >
              <DotsThreeIcon size={14} weight="bold" />
            </IconButton>

            {state.openMenuSessionId === session.id && (
              <div className={styles.sessionMenu} onClick={(event) => event.stopPropagation()}>
                <IconButton
                  label={t('sidebar.rename')}
                  size="icon-sm"
                  className={styles.sessionMenuItem}
                  disabled={isDeletingThisSession}
                  onClick={(event) => {
                    event.stopPropagation()
                    actions.onCloseMenu()
                    actions.onBeginRename(session.id, resolvedSessionTitle)
                  }}
                >
                  <PencilSimpleIcon size={12} />
                </IconButton>
                <div className={styles.sessionFolderMenuRoot}>
                  <IconButton
                    label={t('sidebar.moveToFolder')}
                    size="icon-sm"
                    className={styles.sessionMenuItem}
                    disabled={isDeletingThisSession || !hasFolderTargets}
                    aria-expanded={folderMenuOpen}
                    onClick={(event) => {
                      event.stopPropagation()
                      setFolderMenuOpen((open) => !open)
                    }}
                  >
                    <FolderSimpleIcon size={12} />
                  </IconButton>

                  {folderMenuOpen && (
                    <div className={styles.sessionFolderSubmenu}>
                      {folders.map((folder) => (
                        <Button
                          key={folder.id}
                          variant="ghost"
                          size="sm"
                          className={styles.sessionFolderSubmenuItem}
                          disabled={folder.id === sessionFolderId}
                          onClick={(event) => {
                            event.stopPropagation()
                            onAssignSessionToFolder(session.id, folder.id)
                            actions.onCloseMenu()
                          }}
                        >
                          <FolderSimpleIcon size={13} />
                          <Text className={styles.sessionFolderSubmenuLabel} truncate>
                            {folder.name}
                          </Text>
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
                <IconButton
                  label={t('sidebar.delete')}
                  variant="destructiveGhost"
                  size="icon-sm"
                  className={cx('sessionMenuItem', 'sessionMenuItemDanger')}
                  disabled={isDeleteActionDisabled}
                  onClick={(event) => {
                    event.stopPropagation()
                    actions.onCloseMenu()
                    if (isEmptySession) {
                      void doDelete(false)
                      return
                    }
                    setDeleteDialogOpen(true)
                  }}
                >
                  <TrashIcon size={12} />
                </IconButton>
              </div>
            )}
          </div>
          </>
        )}
      </div>

      <Dialog
        open={deleteDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!isDeletingThisSession) {
            setDeleteDialogOpen(nextOpen)
            setWorktreeStep('idle')
          }
        }}
      >
        <DialogContent
          showClose={!isDeletingThisSession}
          className="velar-confirm-dialog"
          onInteractOutside={(event) => {
            event.preventDefault()
          }}
        >
          {/* 默认确认删除弹窗 */}
          {worktreeStep === 'idle' && (
            <>
              <DialogHeader>
                <DialogTitle>{t('sidebar.deleteDialogTitle', { title: displayTitle })}</DialogTitle>
                <DialogDescription>{t('sidebar.deleteDialogDescription')}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isDeletingThisSession}
                  onClick={() => setDeleteDialogOpen(false)}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className={styles.deleteConfirmButton}
                  disabled={isDeleteActionDisabled}
                  onClick={() => void handleConfirmDelete()}
                >
                  {isDeletingThisSession && (
                    <SpinnerGapIcon size={14} className={styles.spinIcon} />
                  )}
                  {isDeletingThisSession
                    ? t('sidebar.deletePendingAction')
                    : t('sidebar.deleteConfirmAction')}
                </Button>
              </DialogFooter>
            </>
          )}

          {/* dev session：worktree 已合并，询问是否一并删除分支 */}
          {worktreeStep === 'ask-worktree' && (
            <>
              <DialogHeader>
                <DialogTitle>{t('sidebar.devWorktreeDialogTitle')}</DialogTitle>
                <DialogDescription>{t('sidebar.devWorktreeDialogDescription')}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isDeletingThisSession}
                  onClick={() => void doDelete(false)}
                >
                  {t('sidebar.devWorktreeKeepBranch')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className={styles.deleteConfirmButton}
                  disabled={isDeletingThisSession}
                  onClick={() => void doDelete(true)}
                >
                  {isDeletingThisSession && (
                    <SpinnerGapIcon size={14} className={styles.spinIcon} />
                  )}
                  {t('sidebar.devWorktreeDeleteBranch')}
                </Button>
              </DialogFooter>
            </>
          )}

          {/* dev session：worktree 未合并，询问强制删除还是等待 */}
          {worktreeStep === 'ask-force' && (
            <>
              <DialogHeader>
                <DialogTitle>{t('sidebar.devWorktreeUnmergedTitle')}</DialogTitle>
                <DialogDescription>{t('sidebar.devWorktreeUnmergedDescription')}</DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isDeletingThisSession}
                  onClick={() => {
                    setDeleteDialogOpen(false)
                    setWorktreeStep('idle')
                  }}
                >
                  {t('sidebar.devWorktreeWaitMerge')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className={styles.deleteConfirmButton}
                  disabled={isDeletingThisSession}
                  onClick={() => void doDelete(true, true)}
                >
                  {isDeletingThisSession && (
                    <SpinnerGapIcon size={14} className={styles.spinIcon} />
                  )}
                  {t('sidebar.devWorktreeForceDelete')}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </li>
  )
}
