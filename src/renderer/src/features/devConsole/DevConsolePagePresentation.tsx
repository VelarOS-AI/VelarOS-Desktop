/**
 * Dev Console 主界面拼装：顶部栏 portal、ChatWindow、侧栏、流式卡与背景控制台浮层。
 */
import { lazy, type ReactElement, Suspense, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { WarningCircleIcon } from '@phosphor-icons/react'

import { Paragraph, Text } from '@velaros/ui-foundation'

import type { ChatMessage } from '@shared/types'
import { ChatWindow } from '@components/chat/ChatWindow'
import { ChatComposer } from '@components/chat/composer/ChatComposer'
import { ChatInput } from '@components/chat/composer/ChatInput'
import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'
import type { ChatConversationState } from '@components/chat/conversation/layout/ChatConversationPane'
import { ChatLandingPane } from '@components/chat/panes/ChatLandingPane'
import type { ChatRuntimeState } from '@hooks/chat/runtime/models/chatTypes'
import { StyleUtils } from '@utils/style/style.utils'
import { ChatDebugPaneSurface } from '@/features/chat'
import { BackgroundConsoleOverlay } from '@/features/devConsole/components/BackgroundConsoleOverlay'
import { ComposerClosedLoopToolbar } from '@/features/devConsole/components/ComposerClosedLoopToolbar'
import { HostRestartRequestCard } from '@/features/devConsole/components/HostRestartRequestCard'
import { PromotionIntentMergeCard } from '@/features/devConsole/components/PromotionIntentMergeCard'
import { TargetChatSidePane } from '@/features/devConsole/components/TargetChatSidePane'
import { TargetRuntimeStreamCard } from '@/features/devConsole/components/TargetRuntimeStreamCard'
import { TopBarPortalContent } from '@/features/devConsole/components/TopBarPortalContent'
import { translateClosedLoopStageTitle } from '@/features/devConsole/devConsoleClosedLoopStage.utils'
import { useDevConsolePageContext } from '@/features/devConsole/DevConsolePageModelContext'
import type { DevConsoleLocalStateSnapshot } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import type { TargetChatTranscriptEntry } from '@/features/devConsole/models/devConsolePageState.types'

import chatWindowLayoutStyles from '@/styles/components/chat/ChatWindow.module.css'
import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const LazyChatConversationPane = lazy(async () => {
  const module = await import('@components/chat/conversation/layout/ChatConversationPane')

  return { default: module.ChatConversationPane }
})

const cx = StyleUtils.bindCx(styles)

export function DevConsolePagePresentation(): ReactElement {
  const {
    debugOpen,
    onDebugOpenChange,
    mergeDevConsole,
    t,
    backgroundConsoleDrag,
    latestClosedLoopStage,
    backgroundConsoleItems,
    topBarControlsHost,
    isSendingSelfCommand,
    isPreparingClosedLoop,
    isSupervisorLoopDispatching,
    isStreaming,
    supervisorLoopIsActive,
    hasDraftObjective,
    devControlBusy,
    loopMaxRounds,
    handleStopSupervisorLoop,
    handleAbortSelfRun,
    handleStartSupervisorLoop,
    handleRunClosedLoopOnce,
    targetState,
    targetWorkspaceRoot,
    worktreeGitSummary,
    latestPromotionIntent,
    activeSelfRun,
    canShowPromotionIntentMerge,
    isRestartingSelf,
    handleConfirmPromotionIntentMerge,
    targetChatOpen,
    toggleTargetChat,
    composerSelector,
    draft,
    isAwaitingInteraction,
    devComposerBusy,
    isAwaitingInput,
    backgroundConsoleOpen,
    targetChatResult,
    targetChatDraft,
    targetChatTranscript,
    isTargetChatSending,
    targetIsLive,
    currentSession,
    targetChatFullscreen,
    targetChatScrollRef,
    turnContexts,
    workspaceLock,
    formatTargetWatchdogStatus,
    formatTargetProcessStatus,
    targetDiagnostic,
    selfTarget,
    targetOverlayStopPending,
    handleStopTargetFromOverlay,
    hostRestartRequest,
    handleApproveHostRestartRequest,
    showPromotionIntentMergeCard,
    messages,
    devConsoleChatMessages,
    queuedMessages,
    runtime,
    streamingAssistantMessage,
    hasStreamingThinkingBlock,
    liveTraceSummary,
    resolveConfirmation,
    handleAwaitingInputSubmit,
    scrollRef,
    targetRuntimeSnapshot,
    shouldShowTargetRuntimeOverlay,
    handleSendTargetChat,
    restoreContextView,
  } = useDevConsolePageContext()

    const closedLoopActionIsSending =
      isSendingSelfCommand || isPreparingClosedLoop || isSupervisorLoopDispatching
    const closedLoopActionCanStop = isStreaming || closedLoopActionIsSending || supervisorLoopIsActive
    const canRunClosedLoopAction = hasDraftObjective && !devControlBusy && !supervisorLoopIsActive
    const shouldRunSupervisorLoop = loopMaxRounds > 1
    const closedLoopActionLabel = closedLoopActionIsSending
      ? t('devConsole.preparingClosedLoop')
      : closedLoopActionCanStop
        ? t('devConsole.abortRun')
        : shouldRunSupervisorLoop
          ? t('devConsole.startSupervisorLoop')
          : t('devConsole.runClosedLoopPass')
  
    const composerDevControls = (
      <ComposerClosedLoopToolbar
        backgroundConsoleAriaLabel={t('devConsole.backgroundConsoleTitle')}
        supervisorLoopBudgetAriaLabel={t('devConsole.supervisorLoopBudget')}
        supervisorLoopBudgetTitle={t('devConsole.supervisorLoopBudget')}
        backgroundConsoleActive={backgroundConsoleOpen}
      onToggleBackgroundConsole={() => {
        mergeDevConsole((prev: DevConsoleLocalStateSnapshot) => ({
          backgroundConsoleOpen: !prev.backgroundConsoleOpen,
        }))
      }}
        closedLoopActionLabel={closedLoopActionLabel}
        closedLoopActionIsSending={closedLoopActionIsSending}
        closedLoopActionCanStop={closedLoopActionCanStop}
        canRunClosedLoopAction={canRunClosedLoopAction}
        loopMaxRounds={loopMaxRounds}
        loopBudgetDisabled={closedLoopActionCanStop || devControlBusy}
        onLoopMaxRoundsChange={(rounds: number) => mergeDevConsole({ loopMaxRounds: rounds })}
        onClosedLoopPrimaryClick={() => {
          if (supervisorLoopIsActive) {
            void handleStopSupervisorLoop()
            return
          }
          if (closedLoopActionCanStop) {
            void handleAbortSelfRun()
            return
          }
          if (shouldRunSupervisorLoop) {
            void handleStartSupervisorLoop()
            return
          }
          void handleRunClosedLoopOnce()
        }}
      />
    )
    const topBarPortalContent = (
      <TopBarPortalContent
        worktreeGit={
          targetState?.workspace?.mode === 'worktree' && targetWorkspaceRoot
            ? { rootPath: targetWorkspaceRoot, summary: worktreeGitSummary }
            : null
        }
        promotionMerge={
          latestPromotionIntent && activeSelfRun
            ? {
                canMerge: canShowPromotionIntentMerge,
                isWorking: isRestartingSelf,
                onMerge: handleConfirmPromotionIntentMerge,
              }
            : null
        }
        targetChatOpen={targetChatOpen}
        onToggleTargetChat={toggleTargetChat}
      />
    )
  
    const composer = (
      <ChatComposer
        control={{
          input: {
            input: {
              value: draft.input,
              placeholder: t('devConsole.selfCommandPlaceholder'),
              disabled: isAwaitingInteraction,
              onValueChange: (input: string) => {
                mergeDevConsole((prev: DevConsoleLocalStateSnapshot) => ({
                  draft: {
                    ...prev.draft,
                    input,
                  },
                }))
              },
              onSend: handleRunClosedLoopOnce,
            },
            attachments: {
              files: draft.files,
              onFilesChange: isAwaitingInput
                ? undefined
                : (files: File[]) => {
                    mergeDevConsole((prev: DevConsoleLocalStateSnapshot) => ({
                      draft: {
                        ...prev.draft,
                        files,
                      },
                    }))
                  },
            },
            streaming: {
              isStreaming: devComposerBusy,
              onStop: () => {
                void handleAbortSelfRun()
              },
            },
            chrome: {
              hideSubmit: true,
            },
          },
          selector: composerSelector,
          rightSlot: composerDevControls,
        }}
      />
    )
    const targetChatStatus = targetChatResult?.status ?? null
    const targetChatRuntime = useMemo<ChatRuntimeState>(
      () => ({
        status:
          isTargetChatSending || targetChatStatus?.isStreaming
            ? 'running'
            : targetChatResult?.error
              ? 'failed'
              : 'idle',
        teamPhase: isTargetChatSending || targetChatStatus?.isStreaming ? 'executing' : null,
        activeTurn: null,
        completedTurns: targetChatTranscript.filter((entry: TargetChatTranscriptEntry) => entry.role === 'user').length,
        isContextCompacting: false,
        contextCompaction: {
          status: 'idle',
          requestedAt: null,
          startedAt: null,
          finishedAt: null,
          error: null,
        },
        lastContextCompactionAt: null,
        lastContextUsageEstimate: null,
        usageTelemetry: [],
        evidenceLedger: [],
        lastError: targetChatResult?.error ?? null,
        connectionRetryAttempt: null,
        connectionRetryMaxAttempts: null,
        connectionRetryMessage: null,
        lastRunStartedAt: null,
        lastRunFinishedAt: targetChatResult?.generatedAt ?? null,
        awaitingConfirmationExecutionId: null,
        awaitingConfirmationMessage: null,
        awaitingInputExecutionId: null,
        awaitingInputQuestion: null,
      }),
      [
        isTargetChatSending,
        targetChatResult?.error,
        targetChatResult?.generatedAt,
        targetChatStatus?.isStreaming,
        targetChatTranscript,
      ]
    )
    const targetChatMessages = useMemo<ChatMessage[]>(
      () =>
        targetChatTranscript.map(
          (entry: TargetChatTranscriptEntry): ChatMessage => ({
            id: entry.id,
            role: entry.role,
            blocks: [
              {
                type: 'text' as const,
                text:
                  entry.role === 'assistant' && entry.detail
                    ? `${entry.text}\n\n${t('devConsole.targetChatRunSummary')}\n${entry.detail}`
                    : entry.text,
                tone: entry.tone ?? 'default',
              },
            ],
            timestamp: entry.timestamp,
          })
        ),
      [targetChatTranscript, t]
    )
    const targetChatComposer = (
      <ChatInput
        addMenuSubmenuLayout="inline"
        control={{
          input: {
            value: targetChatDraft,
            placeholder: t('devConsole.targetChatPlaceholder'),
            disabled: isTargetChatSending || !targetIsLive,
            onValueChange: (value) => mergeDevConsole({ targetChatDraft: value }),
            onSend: handleSendTargetChat,
          },
          attachments: {
            files: [],
          },
          streaming: {
            isStreaming: false,
            onStop: () => undefined,
          },
          chrome: {
            bottomSlot: (
              <Text className={styles.targetChatComposerHint}>
                {targetIsLive
                  ? t('devConsole.targetChatReady')
                  : t('devConsole.targetChatTargetUnavailable')}
              </Text>
            ),
          },
        }}
      />
    )
    const targetChatConversation: ChatConversationState = {
      sessionId: `${currentSession.id}:target`,
      messages: targetChatMessages,
      messageRunMarkers: [],
      runtime: targetChatRuntime,
      isStreaming: isTargetChatSending || !!targetChatStatus?.isStreaming,
      streamingAssistantMessageId: undefined,
      hasStreamingThinkingBlock: false,
      liveTraceSummary:
        targetChatStatus?.lastTraceSummary ??
        (isTargetChatSending ? t('devConsole.targetChatSending') : undefined),
      runningLabel: t('devConsole.targetChatSending'),
    }
    const targetChatPane = targetChatOpen ? (
      <TargetChatSidePane
        fullscreen={targetChatFullscreen}
        onToggleFullscreen={() => {
          mergeDevConsole((prev: DevConsoleLocalStateSnapshot) => ({
            targetChatFullscreen: !prev.targetChatFullscreen,
          }))
        }}
        subtitleBranchName={targetState?.workspace?.branchName}
        conversation={targetChatConversation}
        composer={targetChatComposer}
        scrollRef={targetChatScrollRef}
      />
    ) : undefined
  
    const devConsoleDebugSidePane = debugOpen ? (
      <ChatDebugPaneSurface
        sessionId={currentSession.id}
        open={debugOpen}
        onOpenChange={onDebugOpenChange}
        turnContexts={turnContexts}
        contextView={currentSession.contextView}
        contextViews={currentSession.contextViewStore.views}
        onRestoreContextView={restoreContextView}
      />
    ) : undefined
    const chatWindowSidePane = devConsoleDebugSidePane ?? targetChatPane
    const chatWindowSidePaneClassName = debugOpen
      ? chatWindowLayoutStyles.debugSidePaneSlot
      : targetChatFullscreen
        ? cx('targetChatSidePane', 'targetChatSidePaneFullscreen')
        : cx(chatWindowLayoutStyles.debugSidePaneSlot, 'targetChatSidePane')
    const chatWindowSidePaneStyle = debugOpen
      ? undefined
      : targetChatFullscreen
        ? {
            display: 'flex',
            flexBasis: '100%',
            height: '100%',
            width: '100%',
            maxWidth: 'none',
          }
        : undefined
  
    const targetRuntimeLocation =
      targetState?.workspace?.targetRoot ?? targetState?.cwd ?? t('devConsole.unavailable')
    const targetRuntimeProblem =
      targetChatResult?.error ??
      (targetChatStatus?.runtimeStatus === 'failed'
        ? (targetChatStatus.lastAssistantText ??
          targetChatStatus.lastTraceSummary ??
          t('status.failed'))
        : null) ??
      targetRuntimeSnapshot?.error ??
      (targetRuntimeSnapshot?.runtimeErrors.length
        ? targetRuntimeSnapshot.runtimeErrors
            .map((entry: { message: string }) => entry.message)
            .slice(0, 2)
            .join('; ')
        : null)
    const targetRuntimeStatusLabel =
      targetRuntimeProblem ?? formatTargetProcessStatus(targetState?.status)
    const targetRuntimeStatusTone =
      targetRuntimeProblem ||
      targetState?.status === 'failed' ||
      targetDiagnostic?.watchdog.status === 'stale'
        ? 'error'
        : targetState?.status === 'running'
          ? 'success'
          : targetState?.status === 'starting' || targetState?.status === 'stopping'
            ? 'active'
            : targetState?.status === 'exited'
              ? 'warning'
              : 'default'
    const targetRuntimeFlowCard = shouldShowTargetRuntimeOverlay ? (
      <TargetRuntimeStreamCard
        title={t('devConsole.runtimeTargetOverlayTitle')}
        statusTone={targetRuntimeStatusTone}
        statusLabel={targetRuntimeStatusLabel}
        targetProcessStatus={targetState?.status}
        watchdogMeta={`${t('devConsole.targetChatWatchdog')}: ${formatTargetWatchdogStatus(
          targetDiagnostic?.watchdog.status
        )}`}
        branchMeta={`${t('devConsole.targetChatBranch')}: ${targetState?.workspace?.branchName ?? '-'}`}
        pidMeta={`${t('devConsole.pid')}: ${targetState?.pid ?? '-'}`}
        location={targetRuntimeLocation}
        lastTraceLabel={t('devConsole.targetChatLastTrace')}
        problem={targetRuntimeProblem}
        stopDisabled={!targetIsLive || selfTarget.isMutating || targetOverlayStopPending}
        stopPending={selfTarget.isMutating || targetOverlayStopPending}
        stopLabelStopping={t('devConsole.runtimeTargetStopping')}
        stopLabel={t('devConsole.stopRuntimeTarget')}
        onStop={() => {
          void handleStopTargetFromOverlay()
        }}
      />
    ) : null
    const hostRestartRequestCard = hostRestartRequest ? (
      <HostRestartRequestCard
        request={hostRestartRequest}
        isRestartingSelf={isRestartingSelf}
        onApprove={handleApproveHostRestartRequest}
      />
    ) : null
    const promotionIntentMergeCard =
      showPromotionIntentMergeCard && latestPromotionIntent ? (
        <PromotionIntentMergeCard
          intent={latestPromotionIntent.intent}
          isRestartingSelf={isRestartingSelf}
          onMerge={handleConfirmPromotionIntentMerge}
        />
      ) : null
    const devChatStreamSlot =
      promotionIntentMergeCard || targetRuntimeFlowCard || hostRestartRequestCard ? (
        <div className={styles.streamSlotStack}>
          {promotionIntentMergeCard}
          {hostRestartRequestCard}
          {targetRuntimeFlowCard}
        </div>
      ) : null
    const devChatPane =
      messages.length === 0 && !isStreaming ? (
        <ChatLandingPane
          sessionId={currentSession.id}
          workspaceVersion={currentSession.workspaceVersion}
          composer={composer}
          workspaceControl={{
            mode: 'default',
            readOnly: true,
            showAddButton: false,
          }}
        />
      ) : (
        <Suspense fallback={<ChatConversationSkeleton />}>
          <LazyChatConversationPane
            conversation={{
              sessionId: currentSession.id,
              messages: devConsoleChatMessages,
              queuedMessages,
              messageRunMarkers: currentSession.messageRunMarkers,
              runtime,
              isStreaming,
              streamingAssistantMessageId: streamingAssistantMessage?.id,
              hasStreamingThinkingBlock,
              liveTraceSummary,
              runningLabel: t('chat.running'),
            }}
            composer={composer}
            scrollRef={scrollRef}
            streamSlot={devChatStreamSlot}
            onResolveConfirmation={(approved, rejectionMessage) => {
              void resolveConfirmation(approved, rejectionMessage)
            }}
            onSubmitInput={handleAwaitingInputSubmit}
          />
        </Suspense>
      )
    const backgroundConsoleOverlay = backgroundConsoleOpen ? (
      <BackgroundConsoleOverlay
        dragRef={backgroundConsoleDrag.elementRef}
        dragStyle={backgroundConsoleDrag.style}
        headerDragProps={backgroundConsoleDrag.handleProps}
        overlayAriaLabel={t('devConsole.backgroundConsoleTitle')}
        titleText={t('devConsole.backgroundConsoleTitle')}
        stageLine={
          latestClosedLoopStage
            ? translateClosedLoopStageTitle(latestClosedLoopStage.stage, t)
            : null
        }
        closeAriaLabel={t('devConsole.hideBackgroundConsole')}
        emptyText={t('devConsole.backgroundConsoleEmpty')}
        items={backgroundConsoleItems}
        onRequestClose={() => {
          mergeDevConsole({ backgroundConsoleOpen: false })
        }}
      />
    ) : null
    const chatOverlay = <>{backgroundConsoleOverlay}</>
  
    return (
      <div className={styles.root}>
        {topBarControlsHost ? createPortal(topBarPortalContent, topBarControlsHost) : null}
        <ChatWindow
          mainPane={<div className={styles.devChatShell}>{devChatPane}</div>}
          sidePane={chatWindowSidePane}
          sidePaneClassName={chatWindowSidePaneClassName}
          sidePaneStyle={chatWindowSidePaneStyle}
          overlay={chatOverlay}
        />
        {workspaceLock.error && (
          <div className={cx('floatingNotice', 'noticeWarning')}>
            <WarningCircleIcon size={16} />
            <Paragraph spacing="none">{workspaceLock.error}</Paragraph>
          </div>
        )}
      </div>
    )
}
