import { type ReactElement, useEffect, useId, useRef, useState } from 'react'
import { ArrowsSplitIcon } from '@phosphor-icons/react/dist/csr/ArrowsSplit'
import { ChatCircleTextIcon } from '@phosphor-icons/react/dist/csr/ChatCircleText'
import { FileXIcon } from '@phosphor-icons/react/dist/csr/FileX'
import { PencilSimpleIcon } from '@phosphor-icons/react/dist/csr/PencilSimple'
import { PushPinSimpleIcon } from '@phosphor-icons/react/dist/csr/PushPinSimple'
import { PushPinSimpleSlashIcon } from '@phosphor-icons/react/dist/csr/PushPinSimpleSlash'
import { SpinnerGapIcon } from '@phosphor-icons/react/dist/csr/SpinnerGap'
import { useLatest } from 'ahooks'

import { MarqueeText, StyleUtils } from '@velaros-ai/ui'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'
import { optionalWhen, toNullable } from '@velaros-ai/velaros/core'

import { useSessionMarqueeTitle } from '@/hooks/chat/runtime/hooks/useSessionMarqueeTitle'
import { useTimerScope } from '@/hooks/ui/useTimerScope'
import { useStableGlobalMessageTranslate } from '@/hooks/useStableMessaging'
import { translateAppErrorMessage } from '@/i18n/core/errorMessage'

import {
  getSidebarSessionDisplayTitle,
  getSidebarItemId,
  SidebarItemAttribute,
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

import { SessionMenuItems, useArchiveWorkspace } from './SessionMenuItems'

import branchStyles from '@/styles/components/chat/conversation/ChatBranch.module.css'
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
  const [hovered, setHovered] = useState(false)
  /** 右键菜单锚点，坐标相对当前行（侧栏根节点有 backdrop-filter，fixed 定位会错位）。 */
  const [menuPoint, setMenuPoint] = useState<Nullable<{ x: number; y: number }>>(null)
  const [runIndicatorFeatureActivatedAt] = useState(() =>
    readSidebarRunIndicatorFeatureActivatedAt()
  )
  const [viewedRunIndicatorKey, setViewedRunIndicatorKey] = useState<Nullable<string>>(() =>
    readSidebarRunIndicatorViewedKey(session.id)
  )
  const actionsLatest = useLatest(actions)
  const isEditing = state.editingSessionId === session.id
  const resolvedSessionTitle = getSidebarSessionDisplayTitle(session, {
    chat: t('sidebar.newChat'),
  })
  const [titleRenderState, setTitleRenderState] = useState<SessionTitleRenderState>(() => {
    const frame = getSidebarSessionTitleDoneFrame(resolvedSessionTitle)
    return {
      key: 0,
      frame,
      frames: [frame],
      frameIndex: 0,
      stepMs: getSidebarSessionTitleAnimationStepMs(resolvedSessionTitle),
    }
  })
  const targetDisplayTitleRef = useRef(resolvedSessionTitle)
  const visibleTitleFrameRef = useRef(titleRenderState.frame)
  const titleAnimationActive = titleRenderState.frame.caretVisible
  const marqueeTitle = useSessionMarqueeTitle(
    session.id,
    resolvedSessionTitle,
    hovered && !isEditing && !titleAnimationActive && !control.memberDrag.draggingMemberSessionId
  )
  const isPendingThisSession = control.pendingOperationIds.has(session.id)
  const runIndicator = resolveSidebarSessionRunIndicator({
    interactionState: session.interactionState,
    runtimeStatus: session.runtimeStatus,
    lastRunStartedAt: session.lastRunStartedAt,
    lastRunFinishedAt: session.lastRunFinishedAt,
    updatedAt: session.updatedAt,
  })
  const isCurrentSessionVisible =
    control.activeSessionVisible && session.id === control.activeSessionId
  const runIndicatorKey = toNullable(runIndicator?.key)
  const runIndicatorTone = toNullable(runIndicator?.tone)
  const isRunningSession = runIndicatorTone === 'running'
  const isWaitingForInteraction = runIndicatorTone === 'blocked'
  const waitingBadgeId = useId()
  const showRunIndicator =
    !isEditing &&
    shouldShowSidebarSessionRunIndicator(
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
        return session.interactionState === 'awaiting-input'
          ? t('sidebar.sessionRunStatusAwaitingInput')
          : t('sidebar.sessionRunStatusAwaitingApproval')
      case 'completed':
        return t('sidebar.sessionRunStatusCompleted')
      case 'failed':
        return t('sidebar.sessionRunStatusFailed')
    }
  }

  const runIndicatorLabel =
    showRunIndicator && runIndicatorTone ? getRunIndicatorLabel(runIndicatorTone) : undefined

  const markRunIndicatorViewed = (): void => {
    if (!runIndicator || isWaitingForInteraction) return

    writeSidebarRunIndicatorViewedKey(session.id, runIndicator.key)
    setViewedRunIndicatorKey(runIndicator.key)
  }

  useEffect(() => {
    setViewedRunIndicatorKey(readSidebarRunIndicatorViewedKey(session.id))
  }, [session.id])

  useEffect(() => {
    if (
      !isCurrentSessionVisible ||
      !runIndicatorKey ||
      (runIndicatorTone !== 'completed' && runIndicatorTone !== 'failed')
    )
      return

    writeSidebarRunIndicatorViewedKey(session.id, runIndicatorKey)
    setViewedRunIndicatorKey((current) => (current === runIndicatorKey ? current : runIndicatorKey))
  }, [isCurrentSessionVisible, runIndicatorKey, runIndicatorTone, session.id])

  useEffect(() => {
    visibleTitleFrameRef.current = titleRenderState.frame
  }, [titleRenderState.frame])

  useEffect(() => {
    if (targetDisplayTitleRef.current === resolvedSessionTitle) return

    targetDisplayTitleRef.current = resolvedSessionTitle
    const previousVisibleTitle = visibleTitleFrameRef.current.text
    const frames = isEditing
      ? [getSidebarSessionTitleDoneFrame(resolvedSessionTitle)]
      : buildSidebarSessionTitleAnimationFrames(previousVisibleTitle, resolvedSessionTitle)
    const firstFrame = frames[0] ?? getSidebarSessionTitleDoneFrame(resolvedSessionTitle)

    setTitleRenderState((current) => ({
      key: current.key + 1,
      frame: firstFrame,
      frames,
      frameIndex: 0,
      stepMs: getSidebarSessionTitleAnimationStepMs(resolvedSessionTitle),
    }))
  }, [resolvedSessionTitle, isEditing])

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
        session.id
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

  const handleArchiveWorkspace = useArchiveWorkspace(session.id, actions.onArchiveWorkspace)

  return (
    <li
      className={cx(
        'sessionItem',
        isCurrentSessionVisible ? 'sessionItemActive' : 'sessionItemInactive'
      )}
      data-corrupted={session.corrupted}
      draggable={!session.corrupted && !isEditing && !isPendingThisSession}
      data-dragging={control.memberDrag.draggingMemberSessionId === session.id}
      data-drop-placement={optionalWhen(
        !!control.memberDrag.dropPlacement,
        control.memberDrag.dropPlacement
      )}
      onDragStart={(event) => control.memberDrag.onBeginSessionDrag(event, session)}
      onDragOver={(event) => control.memberDrag.onUpdateSessionDragTarget(event, session)}
      onDrop={(event) => control.memberDrag.onFinishSessionDrop(event, session)}
      onDragEnd={control.memberDrag.onEndSessionDrag}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onContextMenu={(event) => {
        if (isEditing || isPendingThisSession) return
        event.preventDefault()
        const rect = event.currentTarget.getBoundingClientRect()
        setMenuPoint({ x: event.clientX - rect.left, y: event.clientY - rect.top })
      }}
    >
      <Button
        {...{
          [SidebarItemAttribute]: getSidebarItemId('session', session.id),
        }}
        variant="ghost"
        size="sm"
        className={styles.sessionMain}
        aria-label={isEditing ? undefined : resolvedSessionTitle}
        aria-describedby={optionalWhen(showRunIndicator && isWaitingForInteraction, waitingBadgeId)}
        aria-current={isCurrentSessionVisible ? 'true' : undefined}
        disabled={isPendingThisSession}
        aria-disabled={(session.corrupted && session.isEmpty) || undefined}
        onClick={() => {
          if (session.corrupted && session.isEmpty) return
          markRunIndicatorViewed()
          actions.onSelectSession(session.id)
          actions.onNavigateChat()
        }}
      >
        {session.corrupted ? (
          <FileXIcon size={16} aria-hidden />
        ) : session.isFork ? (
          <ArrowsSplitIcon
            size={16}
            className={cx(branchStyles.icon, isRunningSession && 'sessionRunningIcon')}
            aria-hidden
          />
        ) : (
          <ChatCircleTextIcon
            size={16}
            className={cx(isRunningSession && 'sessionRunningIcon')}
            aria-hidden
          />
        )}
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
              if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return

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
              <MarqueeText title="" disabled={titleAnimationActive} active={marqueeTitle !== null}>
                {marqueeTitle ?? titleRenderState.frame.text}
              </MarqueeText>
            </span>
          </span>
        )}
        {showRunIndicator && runIndicator && (
          <span
            className={
              isWaitingForInteraction ? styles.sessionWaitingBadge : styles.sessionRunIndicator
            }
            data-tone={runIndicator.tone}
            id={optionalWhen(isWaitingForInteraction, waitingBadgeId)}
            role="status"
            aria-label={optionalWhen(!isWaitingForInteraction, runIndicatorLabel)}
            title={runIndicatorLabel}
          >
            {isWaitingForInteraction && runIndicatorLabel}
          </span>
        )}
      </Button>

      <div
        className={cx(
          'sessionActions',
          (control.hasRunningBackgroundTasks || terminatingBackgroundTasks) &&
            'sessionActionsWithStatus'
        )}
        data-member-pinned={session.isMemberPinned}
        data-session-drag-exempt="true"
        draggable={false}
      >
        {!session.corrupted && !isEditing && (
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
                disabled={isPendingThisSession || terminatingBackgroundTasks}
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
              disabled={isPendingThisSession}
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.stopPropagation()
                actions.onSetSessionPinned(session.id, !session.isMemberPinned)
              }}
            >
              {session.isMemberPinned ? (
                <PushPinSimpleSlashIcon className={styles.sessionActionIcon} />
              ) : (
                <PushPinSimpleIcon className={styles.sessionActionIcon} />
              )}
            </IconButton>
            <IconButton
              label={t('sidebar.rename')}
              size="icon-sm"
              className={styles.sessionAction}
              disabled={isPendingThisSession}
              onClick={(event) => {
                event.stopPropagation()
                actions.onBeginRename(session.id, resolvedSessionTitle)
              }}
            >
              <PencilSimpleIcon className={styles.sessionActionIcon} />
            </IconButton>
          </>
        )}
      </div>

      <Popover
        open={!!menuPoint}
        onOpenChange={(open) => {
          if (!open) setMenuPoint(null)
        }}
      >
        <PopoverAnchor asChild>
          <span
            className={styles.sessionContextMenuAnchor}
            style={{ left: menuPoint?.x ?? 0, top: menuPoint?.y ?? 0 }}
            aria-hidden
          />
        </PopoverAnchor>
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={2}
          className={styles.sessionContextMenu}
          data-session-drag-exempt="true"
        >
          <SessionMenuItems
            session={session}
            onClose={() => setMenuPoint(null)}
            onRename={() => actions.onBeginRename(session.id, resolvedSessionTitle)}
            onPin={actions.onSetSessionPinned}
            resolveLink={actions.onResolveSessionLink}
            onArchive={handleArchiveWorkspace}
            onDelete={() => control.onRequestDelete(session.id, resolvedSessionTitle)}
          />
        </PopoverContent>
      </Popover>
    </li>
  )
}
