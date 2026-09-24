import { type ReactElement, useEffect, useRef, useState } from 'react'
import {
  ArchiveIcon,
  PencilSimpleIcon,
  ProhibitIcon,
  PushPinSimpleIcon,
  PushPinSimpleSlashIcon,
  SpinnerGapIcon,
} from '@phosphor-icons/react'
import { optionalWhen } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { MarqueeText, StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'

import { WorkspaceSpaceStatusIcon } from '@components/business/workspace'
import { resolveSpaceRuntimeGateHint } from '@components/business/workspace/spaceRuntimeGatePresentation'
import { useLatest, useTimerScope } from '@hooks/generic'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n'

import {
  getSidebarSessionDisplayTitle,
  getSidebarSessionKeyboardItemId,
  isSidebarSessionRenameAllowed,
  SidebarSessionKeyboardItemAttribute,
  type SidebarSessionRowControl,
} from './sidebarSessionList.shared'
import {
  resolveSidebarSessionRunIndicator,
  shouldShowSidebarSessionRunIndicator,
  type SidebarSessionRunIndicatorTone,
} from './sidebarSessionRunIndicator.pure'
import {
  readSidebarRunIndicatorFeatureActivatedAt,
  readSidebarRunIndicatorViewedKey,
  writeSidebarRunIndicatorViewedKey,
} from './sidebarSessionRunIndicatorStore'
import {
  buildSidebarSessionTitleAnimationFrames,
  getSidebarSessionTitleAnimationStepMs,
  getSidebarSessionTitleDoneFrame,
  type SidebarSessionTitleAnimationFrame,
} from './sidebarSessionTitleAnimation.pure'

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
  const { t, locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const titleAnimationTimers = useTimerScope('SidebarSessionRow.titleAnimation')
  const { session, state, actions } = control
  const [terminatingBackgroundTasks, setTerminatingBackgroundTasks] = useState(false)
  const [marqueeActive, setMarqueeActive] = useState(false)
  const [runIndicatorFeatureActivatedAt] = useState(() =>
    readSidebarRunIndicatorFeatureActivatedAt()
  )
  const [viewedRunIndicatorKey, setViewedRunIndicatorKey] = useState<Nullable<string>>(() =>
    readSidebarRunIndicatorViewedKey(session.memberSessionId)
  )
  const actionsLatest = useLatest(actions)
  const runtimeGate = session.runtimeGate
  const isRuntimeDisabled = !!runtimeGate
  // 重命名作用于成员（工作区）会话：用 workspaceContextId（成员 id），而非 session.id（=folderId）。
  const canRenameSession = !isRuntimeDisabled && isSidebarSessionRenameAllowed(session)
  const isEditing =
    canRenameSession &&
    state.editingSessionId === session.memberSessionId &&
    state.editingItemId === session.itemId
  const resolvedSessionTitle = getSidebarSessionDisplayTitle(session, {
    chat: t('sidebar.newChat'),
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
  const isDeletingThisSession =
    control.deletingSessionId === session.id ||
    control.deletingSessionId === session.memberSessionId
  const runIndicator = resolveSidebarSessionRunIndicator({
    interactionState: session.interactionState,
    runtimeStatus: session.runtimeStatus,
    lastRunStartedAt: session.lastRunStartedAt,
    lastRunFinishedAt: session.lastRunFinishedAt,
    updatedAt: session.updatedAt,
  })
  const isCurrentSessionVisible =
    control.activeSessionVisible && session.memberSessionId === control.activeMemberSessionId
  const runIndicatorKey = runIndicator?.key ?? null
  const runIndicatorTone = runIndicator?.tone ?? null
  const showRunIndicator = shouldShowSidebarSessionRunIndicator(
    runIndicator,
    viewedRunIndicatorKey,
    runIndicatorFeatureActivatedAt,
    isCurrentSessionVisible
  )

  const getRunIndicatorLabel = (tone: SidebarSessionRunIndicatorTone): string => {
    switch (tone) {
      case 'running':
        return t('sidebar.sessionRunStatusRunning')
      case 'blocked':
        return t('sidebar.sessionRunStatusBlocked')
      case 'completed':
        return t('sidebar.sessionRunStatusCompleted')
      case 'failed':
        return t('sidebar.sessionRunStatusFailed')
    }
  }

  const markRunIndicatorViewed = (): void => {
    if (!runIndicator) return

    writeSidebarRunIndicatorViewedKey(session.memberSessionId, runIndicator.key)
    setViewedRunIndicatorKey(runIndicator.key)
  }

  useEffect(() => {
    setViewedRunIndicatorKey(readSidebarRunIndicatorViewedKey(session.memberSessionId))
  }, [session.memberSessionId])

  useEffect(() => {
    if (
      !isCurrentSessionVisible ||
      !runIndicatorKey ||
      (runIndicatorTone !== 'completed' && runIndicatorTone !== 'failed')
    )
      return

    writeSidebarRunIndicatorViewedKey(session.memberSessionId, runIndicatorKey)
    setViewedRunIndicatorKey((current) => (current === runIndicatorKey ? current : runIndicatorKey))
  }, [isCurrentSessionVisible, runIndicatorKey, runIndicatorTone, session.memberSessionId])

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
        )
          return current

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
      const terminatedCount = await actionsLatest.current.onTerminateSessionBackgroundTasks(
        session.memberSessionId
      )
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
      messageLatest.current.open({
        title: tLatest.current('sidebar.terminateBackgroundTasksErrorTitle'),
        description:
          translateAppErrorMessage(locale, error).trim() ||
          tLatest.current('sidebar.terminateBackgroundTasksErrorFallback'),
        tone: 'error',
        showClose: true,
      })
    } finally {
      setTerminatingBackgroundTasks(false)
      control.onRefreshRunningBackgroundTasks()
    }
  }

  const handleArchiveWorkspace = async (): Promise<void> => {
    try {
      await actionsLatest.current.onArchiveWorkspace(session.memberSessionId)
    } catch (error) {
      const appError = AppError.from(error)
      messageLatest.current.open({
        title: tLatest.current('sidebar.archiveWorkspaceErrorTitle'),
        description:
          appError.message.trim() || tLatest.current('sidebar.archiveWorkspaceErrorFallback'),
        tone: appError.code === 'VALIDATION' ? 'warning' : 'error',
        showClose: true,
      })
    }
  }

  return (
    <li
      className={cx(
        'sessionItem',
        isRuntimeDisabled && 'sessionItemRuntimeDisabled',
        session.id === control.activeSessionId &&
          session.memberSessionId === control.activeMemberSessionId
          ? 'sessionItemActive'
          : 'sessionItemInactive'
      )}
      draggable={!isRuntimeDisabled && !isEditing && !isDeletingThisSession}
      aria-disabled={isRuntimeDisabled}
      data-dragging={control.memberDrag.draggingMemberSessionId === session.memberSessionId}
      data-drop-placement={optionalWhen(
        !!control.memberDrag.dropPlacement,
        control.memberDrag.dropPlacement
      )}
      onDragStart={
        isRuntimeDisabled
          ? undefined
          : (event) => control.memberDrag.onBeginSessionDrag(event, session)
      }
      onDragOver={(event) => {
        if (isRuntimeDisabled) {
          event.preventDefault()
          event.stopPropagation()
          event.dataTransfer.dropEffect = 'none'
          return
        }

        control.memberDrag.onUpdateSessionDragTarget(event, session)
      }}
      onDrop={(event) => {
        if (isRuntimeDisabled) {
          event.preventDefault()
          event.stopPropagation()
          return
        }

        control.memberDrag.onFinishSessionDrop(event, session)
      }}
      onDragEnd={control.memberDrag.onEndSessionDrag}
      onMouseEnter={() => setMarqueeActive(true)}
      onMouseLeave={() => setMarqueeActive(false)}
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
        disabled={isDeletingThisSession || isRuntimeDisabled}
        onClick={() => {
          if (isRuntimeDisabled) return
          markRunIndicatorViewed()
          actions.onSelectSession(session.id, session.memberSessionId)
          actions.onNavigateChat()
        }}
      >
        <WorkspaceSpaceStatusIcon
          space={session.workspaceSpace}
          engineId={session.engineId}
          running={runIndicator?.tone === 'running'}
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
            <span className={cx('sessionTitle', titleAnimationActive && 'sessionTitleTyping')}>
              <MarqueeText
                key={`${session.id}:${titleAnimationKey}`}
                title={displayTitle}
                disabled={titleAnimationActive}
                active={marqueeActive}
              >
                {titleRenderState.frame.text}
              </MarqueeText>
            </span>
          </span>
        )}
        {!isRuntimeDisabled && !isEditing && showRunIndicator && runIndicator && (
          <span
            className={styles.sessionRunIndicator}
            data-tone={runIndicator.tone}
            role="status"
            aria-label={getRunIndicatorLabel(runIndicator.tone)}
            title={getRunIndicatorLabel(runIndicator.tone)}
          />
        )}
      </Button>

      {runtimeGate && (
        <span
          className={styles.sessionRuntimeGateStatus}
          role="img"
          aria-label={t('workspace.runtimeGateDisabledBadge')}
          title={resolveSpaceRuntimeGateHint(runtimeGate, t)}
        >
          <ProhibitIcon className={styles.sessionRuntimeGateIcon} aria-hidden="true" />
        </span>
      )}

      <div
        className={cx(
          'sessionActions',
          isRuntimeDisabled && 'sessionActionsRuntimeDisabled',
          (control.hasRunningBackgroundTasks || terminatingBackgroundTasks) &&
            !isRuntimeDisabled &&
            'sessionActionsWithStatus'
        )}
        data-can-rename={canRenameSession}
        data-member-pinned={!isRuntimeDisabled && session.isMemberPinned}
        data-session-drag-exempt="true"
        draggable={false}
      >
        {!isEditing && isRuntimeDisabled && (
          <IconButton
            label={t('sidebar.archiveWorkspace')}
            size="icon-sm"
            className={styles.sessionAction}
            disabled={isDeletingThisSession}
            onClick={(event) => {
              event.stopPropagation()
              void handleArchiveWorkspace()
            }}
          >
            <ArchiveIcon className={styles.sessionActionIcon} />
          </IconButton>
        )}
        {!isEditing && !isRuntimeDisabled && (
          <>
            {(control.hasRunningBackgroundTasks || terminatingBackgroundTasks) && (
              <IconButton
                label={
                  terminatingBackgroundTasks
                    ? t('sidebar.terminateBackgroundTasksPending')
                    : t('sidebar.terminateBackgroundTasks')
                }
                size="icon-sm"
                className={cx('sessionAction', 'sessionTerminateBackgroundButton')}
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
              label={
                session.isMemberPinned ? t('sidebar.unpinWorkspace') : t('sidebar.pinWorkspace')
              }
              size="icon-sm"
              className={cx('sessionAction', 'sessionMemberPinButton')}
              data-pinned={session.isMemberPinned}
              disabled={isDeletingThisSession}
              onMouseDown={(event) => event.preventDefault()}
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
            {canRenameSession && (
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
            )}
            <IconButton
              label={t('sidebar.archiveWorkspace')}
              size="icon-sm"
              className={styles.sessionAction}
              disabled={isDeletingThisSession}
              onClick={(event) => {
                event.stopPropagation()
                void handleArchiveWorkspace()
              }}
            >
              <ArchiveIcon className={styles.sessionActionIcon} />
            </IconButton>
          </>
        )}
      </div>
    </li>
  )
}
