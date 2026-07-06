import { type ReactElement, useEffect, useRef, useState } from 'react'
import {
  PencilSimpleIcon,
  PushPinSimpleIcon,
  PushPinSimpleSlashIcon,
  SpinnerGapIcon,
  TrashIcon,
} from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Input } from '@velaros/ui/primitives/forms/Input'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@velaros/ui/primitives/overlays/Dialog'

import { useLatest, useMemoizedFn, useTimerScope } from '@hooks/generic'
import { useSidebarSessionRowWorktree } from '@hooks/shell/useSidebarSessionRowWorktree'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { StyleUtils } from '@utils/style/style.utils'

import {
  getSidebarSessionDisplayTitle,
  getSidebarSessionKeyboardItemId,
  isSidebarSessionRenameAllowed,
  SidebarSessionKeyboardItemAttribute,
  type SidebarSessionRowControl,
} from './sidebarSessionList.shared'
import {
  buildSidebarSessionTitleAnimationFrames,
  getSidebarSessionTitleAnimationStepMs,
  getSidebarSessionTitleDoneFrame,
  type SidebarSessionTitleAnimationFrame,
} from './sidebarSessionTitleAnimation.pure'
import { SidebarMarqueeTitle } from './SidebarMarqueeTitle'
import { SidebarSessionWorkspaceIcon } from './SidebarSessionWorkspaceIcon'

import styles from '@/styles/components/shell/Sidebar.module.css'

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
  const [terminatingBackgroundTasks, setTerminatingBackgroundTasks] = useState(false)
  const { session, state, actions } = control
  const actionsLatest = useLatest(actions)
  const showDeleteError = useMemoizedFn((error: AppError): void => {
    messageLatest.current.open({
      title: tLatest.current('sidebar.deleteErrorTitle'),
      description: error.message.trim() || tLatest.current('sidebar.deleteErrorFallback'),
      tone: error.code === 'VALIDATION' || error.code === 'NOT_FOUND' ? 'warning' : 'error',
      showClose: true,
    })
  })
  const worktree = useSidebarSessionRowWorktree({
    session,
    actions,
    showDeleteError,
  })
  // 重命名作用于成员（工作区）会话：用 workspaceContextId（成员 id），而非 session.id（=folderId）。
  const canRenameSession = isSidebarSessionRenameAllowed(session)
  const isEditing =
    canRenameSession &&
    state.editingSessionId === session.memberSessionId &&
    state.editingItemId === session.itemId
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
  const isDeletingThisSession = control.deletingSessionId === session.id
  const isDeleteActionDisabled = control.isDeleteDisabled || isPresent(control.deletingSessionId)
  const isEmptySession = session.isEmpty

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
      control.onRefreshRunningBackgroundTasks()
    }
  }

  return (
    <li
      className={cx(
        'sessionItem',
        session.id === control.activeSessionId &&
          session.memberSessionId === control.activeMemberSessionId
          ? 'sessionItemActive'
          : 'sessionItemInactive'
      )}
      draggable={!isEditing && !isDeletingThisSession}
      data-dragging={optionalWhen(
        control.memberDrag.draggingMemberSessionId === session.memberSessionId,
        'true'
      )}
      data-drop-placement={optionalWhen(
        !!control.memberDrag.dropPlacement,
        control.memberDrag.dropPlacement
      )}
      onDragStart={(event) => control.memberDrag.onBeginSessionDrag(event, session)}
      onDragOver={(event) => control.memberDrag.onUpdateSessionDragTarget(event, session)}
      onDrop={(event) => control.memberDrag.onFinishSessionDrop(event, session)}
      onDragEnd={control.memberDrag.onEndSessionDrag}
    >
      <Button
        {...{
          [SidebarSessionKeyboardItemAttribute]: getSidebarSessionKeyboardItemId(
            'session',
            session.itemId
          ),
        }}
        variant="ghost"
        size="sm"
        className={styles.sessionMain}
        disabled={isDeletingThisSession}
        onClick={() => {
          actions.onSelectSession(session.id, session.memberSessionId)
          if (session.kind === 'dev') {
            actions.onNavigateDev()
          } else {
            actions.onNavigateChat()
          }
        }}
      >
        <SidebarSessionWorkspaceIcon
          space={session.workspaceSpace}
          running={session.isStreaming}
        />
        {isEditing ? (
          <Input
            value={state.editingTitle}
            variant="ghost"
            size="sm"
            className={styles.sessionInput}
            data-session-drag-exempt="true"
            draggable={false}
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
            <SidebarMarqueeTitle
              key={`${session.id}:${titleAnimationKey}`}
              className={cx('sessionTitle', titleAnimationActive && 'sessionTitleTyping')}
              textClassName={styles.sessionTitleText}
              title={displayTitle}
              disabled={titleAnimationActive}
            >
              {titleRenderState.frame.text}
            </SidebarMarqueeTitle>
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
          (control.hasRunningBackgroundTasks || terminatingBackgroundTasks) &&
            'sessionActionsWithStatus'
        )}
        data-can-rename={optionalWhen(canRenameSession, 'true')}
        data-session-drag-exempt="true"
        draggable={false}
      >
        {isEditing ? null : (
          <>
            {(control.hasRunningBackgroundTasks || terminatingBackgroundTasks) && (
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
                  <span className={styles.sessionStopIcon} aria-hidden />
                )}
              </IconButton>
            )}
            <IconButton
              label={session.isMemberPinned ? t('sidebar.unpinWorkspace') : t('sidebar.pinWorkspace')}
              size="icon-sm"
              className={cx('sessionAction', 'sessionMemberPinButton')}
              data-pinned={optionalWhen(session.isMemberPinned, 'true')}
              disabled={isDeletingThisSession}
              onClick={(event) => {
                event.stopPropagation()
                actions.onSetSessionPinned(session.memberSessionId, !session.isMemberPinned)
              }}
            >
              {session.isMemberPinned ? (
                <PushPinSimpleSlashIcon className={styles.sessionActionIcon} />
              ) : (
                <PushPinSimpleIcon className={styles.sessionActionIcon} />
              )}
            </IconButton>
            {canRenameSession ? (
              <IconButton
                label={t('sidebar.rename')}
                size="icon-sm"
                className={styles.sessionAction}
                disabled={isDeletingThisSession}
                onClick={(event) => {
                  event.stopPropagation()
                  actions.onBeginRename(
                    session.memberSessionId,
                    session.itemId,
                    resolvedSessionTitle
                  )
                }}
              >
                <PencilSimpleIcon className={styles.sessionActionIcon} />
              </IconButton>
            ) : null}
            <IconButton
              label={t('sidebar.delete')}
              variant="destructiveGhost"
              size="icon-sm"
              className={cx('sessionAction', 'sessionActionDanger')}
              disabled={isDeleteActionDisabled}
              onClick={(event) => {
                event.stopPropagation()
                if (isEmptySession) {
                  void worktree.deleteSessionDirectly()
                  return
                }
                worktree.beginDeleteFlow()
              }}
            >
              <TrashIcon className={styles.sessionActionIcon} />
            </IconButton>
          </>
        )}
      </div>

      <Dialog
        open={worktree.deleteDialogOpen}
        onOpenChange={(nextOpen) => {
          if (!isDeletingThisSession) {
            worktree.setDeleteDialogOpen(nextOpen)
            if (!nextOpen) {
              worktree.resetWorktreeDialog()
            }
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
          {worktree.worktreeStep === 'idle' && (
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
                  onClick={() => worktree.setDeleteDialogOpen(false)}
                >
                  {t('common.cancel')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className={styles.deleteConfirmButton}
                  disabled={isDeleteActionDisabled}
                  onClick={() => void worktree.confirmDelete()}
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
          {worktree.worktreeStep === 'ask-worktree' && (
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
                  onClick={() => void worktree.deleteKeepingWorktree()}
                >
                  {t('sidebar.devWorktreeKeepBranch')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className={styles.deleteConfirmButton}
                  disabled={isDeletingThisSession}
                  onClick={() => void worktree.deleteWithWorktree()}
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
          {worktree.worktreeStep === 'ask-force' && (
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
                  onClick={worktree.cancelUnmergedDelete}
                >
                  {t('sidebar.devWorktreeWaitMerge')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className={styles.deleteConfirmButton}
                  disabled={isDeletingThisSession}
                  onClick={() => void worktree.deleteWithWorktree(true)}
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
