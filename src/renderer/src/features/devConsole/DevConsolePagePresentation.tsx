/**
 * Dev Console 主界面拼装：顶部栏 portal、ChatWindow、侧栏、流式卡与背景控制台浮层。
 */
import { type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { TerminalWindowIcon, WarningCircleIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils'

import { IconButton, Inline, Paragraph } from '@velaros/ui-foundation'

import {
  ChatBrowserWindowSurface,
  ChatDebugPaneSurface,
  ChatSessionPaneSurface,
} from '@/features/chat'
import { BackgroundConsoleOverlay } from '@/features/devConsole/components/BackgroundConsoleOverlay'
import { ComposerClosedLoopToolbar } from '@/features/devConsole/components/ComposerClosedLoopToolbar'
import { ExternalTaskDecisionCard } from '@/features/devConsole/components/ExternalTaskDecisionCard'
import { SupervisorLaneSidePane } from '@/features/devConsole/components/SupervisorLaneSidePane'
import { TargetRuntimeStreamCard } from '@/features/devConsole/components/TargetRuntimeStreamCard'
import { TopBarPortalContent } from '@/features/devConsole/components/TopBarPortalContent'
import { useDevConsolePageContext } from '@/features/devConsole/DevConsolePageModelContext'

import chatWindowLayoutStyles from '@/styles/components/chat/ChatWindow.module.css'
import styles from '@/styles/features/devConsole/DevConsolePage.module.css'

const cx = StyleUtils.bindCx(styles)

export function DevConsolePagePresentation(): ReactElement {
  const objectAssemblySource45 = useDevConsolePageContext()
  const {
    backgroundConsole,
    browser,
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
  const targetIsLive = target.isLive
  const workspaceLock = target.workspaceLock
  const formatTargetWatchdogStatus = target.formatTargetWatchdogStatus
  const formatTargetProcessStatus = target.formatTargetProcessStatus
  const targetDiagnostic = target.diagnostic
  const selfTarget = target.selfTarget
  const targetOverlayStopPending = target.overlayStopPending
  const handleStopTargetFromOverlay = target.handleStopTargetFromOverlay
  const targetRuntimeSnapshot = target.runtimeSnapshot
  const shouldShowTargetRuntimeOverlay = target.shouldShowRuntimeOverlay
  const composerControl = composerModel.control
  const composerInput = composerControl.input.input
  const composerFiles = composerControl.input.attachments.files
  const { isAwaitingInteraction } = composerModel
  const currentSession = chat.currentSession
  const liveTraceSummary = chat.liveTraceSummary
  const resolveConfirmation = chat.resolveConfirmation
  const rewindToMessage = chat.rewindToMessage
  const restoreContextView = chat.restoreContextView
  const runtime = chat.runtime
  const turnContexts = chat.turnContexts
  const {
    drag: backgroundConsoleDrag,
    items: backgroundConsoleItems,
    open: backgroundConsoleOpen,
  } = backgroundConsole

  const canRunDevConsoleAction =
    !devControlBusy &&
    !isAwaitingInteraction &&
    (!composerInput.value.trim().isBlank || !composerFiles.isEmpty)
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
          mergeDevConsole((prev) => ({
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
      supervisorLaneCount={
        currentSession.trace.length + supervisorLaneItems.length + managerHistoryItems.length
      }
      onToggleSupervisorLane={toggleSupervisorLane}
    />
  )

  const devComposerControl = {
    ...composerControl,
    input: {
      ...composerControl.input,
      chrome: {
        ...composerControl.input.chrome,
        submitSlot: composerDevSubmitControl,
      },
    },
    rightSlot: (
      <>
        {composerControl.rightSlot}
        {composerDevControls}
      </>
    ),
  }
  const supervisorLanePane = supervisorLaneOpen ? (
    <SupervisorLaneSidePane
      trace={currentSession.trace}
      runtime={runtime}
      liveTraceSummary={liveTraceSummary || undefined}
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
  const devConsoleSidePaneClassName = cx(
    chatWindowLayoutStyles.debugSidePaneSlot,
    'devExecutionSidePane'
  )

  const targetRuntimeLocation =
    targetState?.workspace?.targetRoot ?? targetState?.cwd ?? t('devConsole.unavailable')
  const targetRuntimeProblem =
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
      watchdogMeta={`${t('devConsole.externalDirectivesWatchdog')}: ${formatTargetWatchdogStatus(
        targetDiagnostic?.watchdog.status
      )}`}
      branchMeta={`${t('devConsole.externalDirectivesBranch')}: ${targetState?.workspace?.branchName ?? '-'}`}
      pidMeta={`${t('devConsole.pid')}: ${targetState?.pid ?? '-'}`}
      location={targetRuntimeLocation}
      lastTraceLabel={t('devConsole.externalDirectivesLastTrace')}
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
        const input = JSON.stringify(latestExternalTaskDecision.repairRequest, null, 2)
        composerInput.onValueChange(input)
        composerInput.onSelectionChange?.({
          start: input.length,
          end: input.length,
        })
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
  const devChatPane = (
    <ChatSessionPaneSurface
      composerControl={devComposerControl}
      composerDensity={browser.chrome.browserChatPopoutOpen ? 'compact' : 'default'}
      conversation={chat.conversation.conversationState}
      isLanding={chat.conversation.isLanding}
      scrollRef={chat.conversation.scrollRef}
      sessionId={currentSession.id}
      streamSlot={devChatStreamSlot}
      workspaceVersion={currentSession.workspaceVersion}
      variant={browser.workspace.isBrowserLayoutActive ? 'side' : 'default'}
      onOpenBrowserLink={browser.workspace.openBrowserLink}
      onResolveConfirmation={(approved, rejectionMessage) => {
        void resolveConfirmation(approved, rejectionMessage)
      }}
      onSubmitInput={composerModel.submitAwaitingInput}
      onRewindToMessage={async (messageId) => {
        const rewoundMessage = await rewindToMessage(messageId)
        await composerModel.restoreMessageToInput(rewoundMessage)
      }}
      onDismissStickyDockItem={chat.dismissStickyDockItem}
    />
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
      <ChatBrowserWindowSurface
        browserSurface={browser.workspace}
        chatPane={<div className={styles.devChatShell}>{devChatPane}</div>}
        chromeState={browser.chrome}
        debugPane={devConsoleDebugSidePane}
        isWorkspaceMutating={browser.isWorkspaceMutating}
        overlay={chatOverlay}
        sidePaneOverride={supervisorLanePane}
        sidePaneOverrideClassName={devConsoleSidePaneClassName}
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
