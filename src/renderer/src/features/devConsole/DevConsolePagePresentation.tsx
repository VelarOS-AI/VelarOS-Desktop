/**
 * Dev Console 主界面拼装：顶部栏 portal、ChatWindow、侧栏、流式卡与背景控制台浮层。
 */
import { lazy, type ReactElement, Suspense, useMemo } from 'react'
import { createPortal } from 'react-dom'
import { TerminalWindowIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { IconButton, Inline, Paragraph, Text } from '@velaros/ui-foundation'

import type { ChatMessage, ChatPromptFeatureId, CodingOrchestratorMode } from '@shared/types'
import { ChatWindow } from '@components/chat/ChatWindow'
import { ChatComposer } from '@components/chat/composer/ChatComposer'
import { ChatInput } from '@components/chat/composer/ChatInput'
import { ChatConversationSkeleton } from '@components/chat/conversation/cards/ChatConversationSkeleton'
import type { ChatConversationState } from '@components/chat/conversation/layout/ChatConversationPane'
import { ChatLandingPane } from '@components/chat/panes/ChatLandingPane'
import { useChat } from '@hooks/chat'
import type { ChatRuntimeState } from '@hooks/chat/runtime/models/chatTypes'
import { createRuntimeState } from '@hooks/chat/state/session/chatSessionFactories'
import { ChatDebugPaneSurface } from '@/features/chat'
import { BackgroundConsoleOverlay } from '@/features/devConsole/components/BackgroundConsoleOverlay'
import { ComposerClosedLoopToolbar } from '@/features/devConsole/components/ComposerClosedLoopToolbar'
import { ExternalTaskDecisionCard } from '@/features/devConsole/components/ExternalTaskDecisionCard'
import { SupervisorLaneSidePane } from '@/features/devConsole/components/SupervisorLaneSidePane'
import { TargetChatSidePane } from '@/features/devConsole/components/TargetChatSidePane'
import { TargetRuntimeStreamCard } from '@/features/devConsole/components/TargetRuntimeStreamCard'
import { TopBarPortalContent } from '@/features/devConsole/components/TopBarPortalContent'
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
  const objectAssemblySource45 = useDevConsolePageContext()
  const { dismissStickyDockItem } = useChat()
  const {
    backgroundConsole,
    chat,
    chrome,
    composer: composerModel,
    runControls,
    supervisor,
    target,
  } = objectAssemblySource45
  const { debugOpen, mergeDevConsole, onDebugOpenChange, t, topBarControlsHost } = chrome
  const {
    handleExecuteExternalTaskRepair,
    isExternalTaskRepairDispatching,
    items: supervisorLaneItems,
    latestExternalTaskDecision,
    managerHistoryItems,
    managerHistoryStatus,
    open: supervisorLaneOpen,
    status: supervisorLaneStatus,
    toggle: toggleSupervisorLane,
  } = supervisor
  const {
    devConsoleMaxSteps,
    devControlBusy,
    handleSendDevConsoleMessage,
    handleStopDevConsoleRun,
    isStreaming,
  } = runControls
  const targetState = target.state
  const targetWorkspaceRoot = target.workspaceRoot
  const worktreeGitSummary = target.worktreeGitSummary
  const targetChatOpen = target.chatOpen
  const toggleTargetChat = target.toggleChat
  const targetChatResult = target.chatResult
  const targetChatDraft = target.chatDraft
  const targetChatTranscript = target.chatTranscript
  const isTargetChatSending = target.isTargetChatSending
  const targetIsLive = target.isLive
  const targetChatFullscreen = target.chatFullscreen
  const targetChatScrollRef = target.chatScrollRef
  const workspaceLock = target.workspaceLock
  const formatTargetWatchdogStatus = target.formatTargetWatchdogStatus
  const formatTargetProcessStatus = target.formatTargetProcessStatus
  const targetDiagnostic = target.diagnostic
  const selfTarget = target.selfTarget
  const targetOverlayStopPending = target.overlayStopPending
  const handleStopTargetFromOverlay = target.handleStopTargetFromOverlay
  const targetRuntimeSnapshot = target.runtimeSnapshot
  const shouldShowTargetRuntimeOverlay = target.shouldShowRuntimeOverlay
  const handleSendTargetChat = target.handleSendTargetChat
  const {
    availableSkillOptions,
    canUseOrchestrator,
    devComposerBusy,
    draft,
    execution: composerExecution,
    isAwaitingInput,
    isAwaitingInteraction,
    manualTestPrompts,
    modelSelector: composerModelSelector,
  } = composerModel
  const currentSession = chat.currentSession
  const devConsoleChatMessages = chat.devConsoleChatMessages
  const handleAwaitingInputSubmit = chat.handleAwaitingInputSubmit
  const hasStreamingThinkingBlock = chat.hasStreamingThinkingBlock
  const liveTraceSummary = chat.liveTraceSummary
  const messages = chat.messages
  const queuedMessages = chat.queuedMessages
  const resolveConfirmation = chat.resolveConfirmation
  const restoreContextView = chat.restoreContextView
  const runtime = chat.runtime
  const scrollRef = chat.scrollRef
  const streamingAssistantMessage = chat.streamingAssistantMessage
  const turnContexts = chat.turnContexts
  const {
    drag: backgroundConsoleDrag,
    items: backgroundConsoleItems,
    open: backgroundConsoleOpen,
  } = backgroundConsole

  const canRunDevConsoleAction =
    !devControlBusy &&
    !isAwaitingInteraction &&
    (!draft.input.trim().isBlank || !draft.files.isEmpty)
  const composerDevSubmitControl = (
    <ComposerClosedLoopToolbar
      maxStepsAriaLabel={t('devConsole.maxStepsOverrideAriaLabel')}
      maxStepsTitle={t('devConsole.maxStepsOverrideTitle')}
      closedLoopActionLabel={isStreaming ? t('chat.stopStreaming') : t('chat.sendMessage')}
      closedLoopActionIsSending={devControlBusy && !isStreaming}
      closedLoopActionCanStop={isStreaming}
      canRunClosedLoopAction={canRunDevConsoleAction}
      maxSteps={devConsoleMaxSteps}
      maxStepsDisabled={devControlBusy || isAwaitingInteraction}
      onClosedLoopPrimaryClick={async () => {
        if (isStreaming) {
          await handleStopDevConsoleRun()
          return
        }

        await handleSendDevConsoleMessage()
      }}
      onMaxStepsChange={(next: number) => {
        mergeDevConsole({ maxStepsOverride: next })
      }}
    />
  )
  const composerDevControls = (
    <Inline className={styles.composerDevControls} gap="xs">
      <IconButton
        variant="outline"
        size="icon-sm"
        label={t('devConsole.backgroundConsoleTitle')}
        aria-pressed={backgroundConsoleOpen}
        className="shadow-none"
        onClick={() => {
          mergeDevConsole((prev: DevConsoleLocalStateSnapshot) => ({
            backgroundConsoleOpen: !prev.backgroundConsoleOpen,
          }))
        }}
      >
        <TerminalWindowIcon size={14} />
      </IconButton>
    </Inline>
  )
  const topBarPortalContent = (
    <TopBarPortalContent
      worktreeGit={
        targetState?.workspace?.mode === 'worktree' && targetWorkspaceRoot
          ? { rootPath: targetWorkspaceRoot, summary: worktreeGitSummary }
          : null
      }
      supervisorLaneOpen={supervisorLaneOpen}
      supervisorLaneCount={supervisorLaneItems.length + managerHistoryItems.length}
      onToggleSupervisorLane={toggleSupervisorLane}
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
            onSend: handleSendDevConsoleMessage,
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
              void handleStopDevConsoleRun()
            },
          },
          execution: composerExecution,
          orchestrator: {
            orchestratorMode: draft.orchestratorMode,
            canUseOrchestrator,
            onOrchestratorModeChange: (orchestratorMode: CodingOrchestratorMode) => {
              mergeDevConsole((prev: DevConsoleLocalStateSnapshot) => ({
                draft: {
                  ...prev.draft,
                  orchestratorMode,
                },
              }))
            },
          },
          features: {
            promptFeatures: draft.promptFeatures,
            availableSkills: availableSkillOptions,
            selectedSkillIds: draft.selectedSkillIds,
            manualTestPrompts,
            onPromptFeaturesChange: (promptFeatures: ChatPromptFeatureId[]) => {
              mergeDevConsole((prev: DevConsoleLocalStateSnapshot) => ({
                draft: {
                  ...prev.draft,
                  promptFeatures,
                },
              }))
            },
            onSelectedSkillIdsChange: (selectedSkillIds: string[]) => {
              mergeDevConsole((prev: DevConsoleLocalStateSnapshot) => ({
                draft: {
                  ...prev.draft,
                  selectedSkillIds,
                },
              }))
            },
          },
          chrome: {
            submitSlot: composerDevSubmitControl,
          },
        },
        modelSelector: composerModelSelector,
        rightSlot: composerDevControls,
      }}
    />
  )
  const targetChatStatus = toNullable(targetChatResult?.status)
  const targetChatRuntime = useMemo<ChatRuntimeState>(() => {
    const isRunning = isTargetChatSending || targetChatStatus?.isStreaming

    return {
      ...createRuntimeState(),
      status: isRunning ? 'running' : targetChatResult?.error ? 'failed' : 'idle',
      teamPhase: isRunning ? 'executing' : null,
      completedTurns: targetChatTranscript.filter(
        (entry: TargetChatTranscriptEntry) => entry.role === 'user'
      ).length,
      lastError: toNullable(targetChatResult?.error),
      lastRunFinishedAt: toNullable(targetChatResult?.generatedAt),
    }
  }, [
    isTargetChatSending,
    targetChatResult?.error,
    targetChatResult?.generatedAt,
    targetChatStatus?.isStreaming,
    targetChatTranscript,
  ])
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
      subtitle={
        targetState?.workspace?.branchName
          ? `${t('devConsole.targetChatBranch')}: ${targetState.workspace.branchName}`
          : targetIsLive
            ? t('devConsole.targetChatSubtitle')
            : t('devConsole.targetChatTargetUnavailable')
      }
      conversation={targetChatConversation}
      composer={targetChatComposer}
      scrollRef={targetChatScrollRef}
    />
  ) : undefined
  const supervisorLanePane = supervisorLaneOpen ? (
    <SupervisorLaneSidePane
      items={supervisorLaneItems}
      managerItems={managerHistoryItems}
      managerStatus={managerHistoryStatus}
      status={supervisorLaneStatus}
      onRefresh={supervisor.refresh}
      onRequestClose={() => {
        mergeDevConsole({ supervisorLaneOpen: false })
      }}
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
  const chatWindowSidePane = devConsoleDebugSidePane ?? targetChatPane ?? supervisorLanePane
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
    (targetRuntimeSnapshot && !targetRuntimeSnapshot.runtimeErrors.isEmpty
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
  const externalTaskDecisionCard = latestExternalTaskDecision ? (
    <ExternalTaskDecisionCard
      decision={latestExternalTaskDecision}
      title={t('devConsole.externalTaskDecisionTitle')}
      labels={{
        action: t('devConsole.externalTaskDecisionAction'),
        summary: t('devConsole.externalTaskDecisionSummary'),
        request: t('devConsole.externalTaskDecisionRequest'),
        quality: t('devConsole.externalTaskDecisionQuality'),
        runner: t('devConsole.externalTaskDecisionRunner'),
        events: t('devConsole.externalTaskDecisionEvents'),
        nextActions: t('devConsole.externalTaskDecisionNextActions'),
        signals: t('devConsole.externalTaskDecisionSignals'),
        none: t('devConsole.externalTaskDecisionNone'),
        mode: t('devConsole.externalTaskDecisionMode'),
        policy: t('devConsole.externalTaskDecisionPolicy'),
        run: t('devConsole.externalTaskDecisionRun'),
        qualityRun: t('devConsole.externalTaskDecisionQualityRun'),
        qualityFresh: t('devConsole.externalTaskDecisionQualityFresh'),
        runJson: t('devConsole.externalTaskDecisionRunJson'),
        summaryPath: t('devConsole.externalTaskDecisionSummaryPath'),
        htmlPath: t('devConsole.externalTaskDecisionHtmlPath'),
        eventCount: t('devConsole.externalTaskDecisionEventCount'),
      }}
      repairButtonLabel={t('devConsole.externalTaskUseRepairRequest')}
      executeRepairButtonLabel={
        isExternalTaskRepairDispatching
          ? t('devConsole.externalTaskRepairDispatching')
          : t('devConsole.externalTaskRunRepairRequest')
      }
      isExecutingRepair={isExternalTaskRepairDispatching}
      executeRepairDisabled={devControlBusy}
      onUseRepairRequest={() => {
        if (!latestExternalTaskDecision.repairRequest) return
        mergeDevConsole((prev: DevConsoleLocalStateSnapshot) => ({
          draft: {
            ...prev.draft,
            input: JSON.stringify(latestExternalTaskDecision.repairRequest, null, 2),
          },
        }))
      }}
      onExecuteRepairRequest={() => {
        void handleExecuteExternalTaskRepair()
      }}
    />
  ) : null
  const devChatStreamSlot =
    externalTaskDecisionCard || targetRuntimeFlowCard ? (
      <div className={styles.streamSlotStack}>
        {externalTaskDecisionCard}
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
            liveTraceSummary: liveTraceSummary || undefined,
            runningLabel: t('chat.running'),
          }}
          composer={composer}
          scrollRef={scrollRef}
          streamSlot={devChatStreamSlot}
          onResolveConfirmation={(approved, rejectionMessage) => {
            void resolveConfirmation(approved, rejectionMessage)
          }}
          onSubmitInput={handleAwaitingInputSubmit}
          onDismissStickyDockItem={dismissStickyDockItem}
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
