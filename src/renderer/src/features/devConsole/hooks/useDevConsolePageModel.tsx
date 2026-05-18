/**
 * Dev Console 页面 model：自我迭代闭环、监督循环、目标 chat 等 state 与 handlers；布局由 `DevConsolePagePresentation` 消费 context。
 */
import { useEffect, useMemo } from 'react'

import type { TeamStrategy } from '@shared/types'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChat, useChatConfig, useChatPreflight } from '@hooks/chat'
import { useDraggableOverlay } from '@hooks/ui/useDraggableOverlay'
import { useScrollToBottom } from '@hooks/ui/useScrollToBottom'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'
import { getLatestTraceTurnActivitySummary, getLiveTraceSummary } from '@utils/chat/chatTrace.utils'
import { buildDevConsoleBackgroundConsoleItems } from '@/features/devConsole/buildDevConsoleBackgroundConsoleItems'
import { createDevConsoleRunClosedLoopPass } from '@/features/devConsole/devConsoleRunClosedLoopPass'
import { createDispatchSelfIterationPrompt } from '@/features/devConsole/devConsoleSelfIterationDispatch'
import { createDevConsoleSupervisorLoopHandlers } from '@/features/devConsole/devConsoleSupervisorLoopHandlers'
import { useDevConsolePageTargetInspectionActions } from '@/features/devConsole/hooks/devConsolePageTargetInspectionActions'
import { useDevConsoleDraftActions } from '@/features/devConsole/hooks/useDevConsoleDraftActions'
import { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import { useDevConsoleSelfIterationPromotionActions } from '@/features/devConsole/hooks/useDevConsoleSelfIterationPromotionActions'
import { useDevConsoleSupervisorLoopDrive } from '@/features/devConsole/hooks/useDevConsoleSupervisorLoopDrive'
import { useDevConsoleTargetChatExchange } from '@/features/devConsole/hooks/useDevConsoleTargetChatExchange'
import { useDevConsoleTargetRuntimeActions } from '@/features/devConsole/hooks/useDevConsoleTargetRuntimeActions'
import { useDevConsoleVerificationLedgerEffect } from '@/features/devConsole/hooks/useDevConsoleVerificationLedgerEffect'
import { useDevConsoleWorktreeGitSyncEffects } from '@/features/devConsole/hooks/useDevConsoleWorktreeGitSyncEffects'
import { useDevelopmentWorkspaceLock } from '@/features/devConsole/hooks/useDevelopmentWorkspaceLock'
import { useSelfIterationAutoRepair } from '@/features/devConsole/hooks/useSelfIterationAutoRepair'
import { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import { useSelfIterationTarget } from '@/features/devConsole/hooks/useSelfIterationTarget'
import { useSelfIterationTargetInspection } from '@/features/devConsole/hooks/useSelfIterationTargetInspection'
import { pickLatestClosedLoopStageFromEvents } from '@/features/devConsole/models/devConsolePageClosedLoopDerived'
import {
  pickLatestAssistantPromotionIntent,
  stripPromotionIntentFromAssistantMessages,
} from '@/features/devConsole/models/devConsolePagePromotionMessages'
import { conversationScrollKey } from '@/features/devConsole/models/devConsolePageScrollKeys'
import { createDevConsoleTargetStatusFormatters } from '@/features/devConsole/models/devConsolePageStatusFormatters'
import { worktreeGitRefreshKey as buildDevConsoleWorktreeGitRefreshKey } from '@/features/devConsole/models/devConsolePageWorktreeGitDerived'
import { DEV_CONSOLE_TOPBAR_CONTROLS_ID } from '@/features/devConsole/models/devConsoleTopBar'
import {
  hasSelfIterationRuntimeSettled,
  isSelfIterationSupervisorLoopActive,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLoop'
import {
  getLatestVerificationEvidence,
  isFailedVerificationEvidence,
} from '@/features/devConsole/selfIteration/selfIterationVerification'

export interface DevConsolePageProps {
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

export function useDevConsolePageModel({
  debugOpen = false,
  onDebugOpenChange,
}: DevConsolePageProps) {
  const { t, locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { formatTargetProcessStatus, formatTargetRuntimeStatus, formatTargetWatchdogStatus } =
    useMemo(() => createDevConsoleTargetStatusFormatters(t), [t])
  const { execution } = useSystemConfig()
  const agentExperienceMode = execution.agentExperienceMode
  const { config, modelOptions, isSaving: isModelSaving } = useChatConfig()
    const objectAssemblySource65 = useChat()
  const { currentSession, messages, queuedMessages, runtime, trace, turnContexts, sendMessage, restoreContextView, stopStreaming, resolveConfirmation } = objectAssemblySource65
  const { isStreaming, setSessionTeamStrategy, setSessionModel } = objectAssemblySource65
  const { preflightNotice, clearPreflightNotice, validateBeforeSend } = useChatPreflight(
    runtime.status
  )
  const [devConsole, mergeDevConsole, devConsoleRefs] = useDevConsoleLocalState(currentSession.id)
  const {
    draft,
    targetCommand,
    iterationWorkspaceRoot,
    isSendingSelfCommand,
    isPreparingClosedLoop,
    isRestartingSelf,
    hostRestartRequest,
    topBarControlsHost,
    isSupervisorLoopDispatching,
    loopMaxRounds,
    supervisorLoopTick,
    supervisorLoopPlan,
    closedLoopPreparationKey,
    backgroundConsoleOpen,
    targetChatOpen,
    targetChatFullscreen,
    targetChatDraft,
    targetChatResult,
    targetChatTranscript,
    isTargetChatSending,
    targetOverlayStopPending,
    promotionMergeHandledForKey,
    worktreeGitHasPendingChanges,
    worktreeGitSummary,
  } = devConsole
  const {
    recordedVerificationTraceIdsRef,
    consumedRestartResumeRef,
    handledSupervisorLoopDecisionRef,
  } = devConsoleRefs
  const workspaceLock = useDevelopmentWorkspaceLock(
    currentSession.id,
    currentSession.workspaceVersion,
    iterationWorkspaceRoot
  )
  const backgroundConsoleDrag = useDraggableOverlay<HTMLElement>()

  const activeRoot = workspaceLock.activeRoot ?? workspaceLock.developmentRoot
  const lockedWorkspaceRoot = workspaceLock.developmentRoot ?? activeRoot
  const selfIteration = useSelfIterationLedger({
    sessionId: currentSession.id,
    workspaceRoot: lockedWorkspaceRoot,
    runtimeStatus: runtime.status,
    runtimePhase: runtime.teamPhase,
    trace,
  })
  const selfTarget = useSelfIterationTarget(lockedWorkspaceRoot, currentSession.id)
  const targetInspection = useSelfIterationTargetInspection(lockedWorkspaceRoot, currentSession.id)
  const activeSelfRun = selfIteration.activeRun
  const targetState = selfTarget.target
  const targetDiagnostic = selfTarget.diagnostic
  const targetRuntimeSnapshot = targetInspection.snapshot
  const targetWorkspaceRoot = (isPresent(targetState?.workspace?.targetRoot) ? targetState?.workspace?.targetRoot : null)
  const latestVerification = useMemo(() => getLatestVerificationEvidence(trace), [trace])
  const latestVerificationFailed = isFailedVerificationEvidence(latestVerification)
  const currentSupervisorLoopPlan =
    supervisorLoopPlan?.sessionId === currentSession.id ? supervisorLoopPlan : null
  const supervisorLoopIsActive =
    !!currentSupervisorLoopPlan &&
    isSelfIterationSupervisorLoopActive(currentSupervisorLoopPlan) &&
    currentSupervisorLoopPlan.runId === activeSelfRun?.id
  const targetIsLive =
    targetState?.status === 'starting' ||
    targetState?.status === 'running' ||
    targetState?.status === 'stopping'
  const { handleSendTargetChat, toggleTargetChat, targetChatScrollRef } =
    useDevConsoleTargetChatExchange({
      sessionId: currentSession.id,
      lockedWorkspaceRoot,
      targetIsLive,
      targetChatDraft,
      targetChatTranscript,
      isTargetChatSending,
      mergeDevConsole,
      appendSelfIterationEvent: selfIteration.appendEvent,
      t,
      tLatest,
      messageLatest,
      formatTargetProcessStatus,
      formatTargetRuntimeStatus,
    })
  useDevConsolePageTargetInspectionActions({
    mergeDevConsole,
    targetInspection,
    selfIteration,
  })
  const devConsoleTargetRuntime = useDevConsoleTargetRuntimeActions({
    targetIsLive,
    targetCommand,
    draftObjective: draft.input,
    activeSelfRun,
    mergeDevConsole,
    selfTarget,
    selfIteration,
    workspaceLock,
    messageLatest,
    tLatest,
    closedLoopDefaultObjective: t('devConsole.closedLoopDefaultObjective'),
  })
  useDevConsoleDraftActions({
    mergeDevConsole,
    locale,
    t,
    resumeBrief: selfIteration.snapshot?.resumeBrief,
    targetDiagnostic,
    targetRuntimeSnapshot,
  })
  useEffect(() => {
    if (targetState?.workspace?.mode === 'worktree' && targetWorkspaceRoot) {
      mergeDevConsole({ iterationWorkspaceRoot: targetWorkspaceRoot })
    }
  }, [targetState?.workspace?.mode, targetWorkspaceRoot])

  useEffect(() => {
    mergeDevConsole({ promotionMergeHandledForKey: null })
  }, [activeSelfRun?.id])

  const lastMessage = messages.last
  const lastBlock = lastMessage?.blocks.last
  const lastQueuedMessage = queuedMessages.last
  const scrollKey = conversationScrollKey({
    sessionId: currentSession.id,
    messageCount: messages.length,
    lastMessageId: lastMessage?.id ?? '',
    lastMessageBlockCount: lastMessage?.blocks.length ?? 0,
    lastBlockType: lastBlock?.type ?? '',
    lastBlockTextLength:
      lastBlock?.type === 'text' || lastBlock?.type === 'thinking' ? lastBlock.text.length : '',
    queuedMessageCount: queuedMessages.length,
    lastQueuedMessageId: lastQueuedMessage?.id ?? '',
    runtimeStatus: runtime.status,
    awaitingInputQuestion: runtime.awaitingInputQuestion ?? '',
    awaitingConfirmationMessage: runtime.awaitingConfirmationMessage ?? '',
  })
  const scrollRef = useScrollToBottom<HTMLDivElement>(scrollKey)
  const liveTraceSummary = useMemo(
    () => getLiveTraceSummary(trace, locale, undefined, runtime.connectionRetryAttempt),
    [locale, runtime.connectionRetryAttempt, trace]
  )
  const latestTraceTurnSummary = useMemo(
    () =>
      getLatestTraceTurnActivitySummary(trace, locale, undefined, runtime.connectionRetryAttempt),
    [locale, runtime.connectionRetryAttempt, trace]
  )
  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const isAwaitingInput = runtime.status === 'awaiting-input'
  const isAwaitingInteraction = isAwaitingConfirmation || isAwaitingInput
  const devComposerBusy =
    isStreaming ||
    isSendingSelfCommand ||
    isPreparingClosedLoop ||
    isSupervisorLoopDispatching ||
    isRestartingSelf ||
    isTargetChatSending
  const devControlBusy =
    isStreaming ||
    isSendingSelfCommand ||
    isPreparingClosedLoop ||
    isSupervisorLoopDispatching ||
    isRestartingSelf ||
    isTargetChatSending ||
    selfTarget.isMutating ||
    targetInspection.isInspecting
  const hasDraftObjective = !draft.input.trim().isEmpty
  const shouldShowTargetRuntimeOverlay =
    !!targetState && (targetState.status !== 'idle' || !!targetState.workspace || !!targetState.cwd)
  const streamingAssistantMessage =
    isStreaming && messages.last?.role === 'assistant' ? messages.last : undefined
  const hasStreamingThinkingBlock =
    streamingAssistantMessage?.blocks.some((block) => block.type === 'thinking') ?? false
  const latestClosedLoopStage = useMemo(
    () => pickLatestClosedLoopStageFromEvents(selfIteration.events),
    [selfIteration.events]
  )
  const backgroundConsoleItems = useMemo(
    () =>
      buildDevConsoleBackgroundConsoleItems({
        translate: t,
        closedLoopPreparationKey,
        activeSelfRunObjective: (isPresent(activeSelfRun?.objective) ? activeSelfRun?.objective : null),
        targetState,
        targetDiagnostic,
        latestTraceTurnSummary,
        isStreaming,
        selfIterationEvents: selfIteration.events,
        formatTargetProcessStatus,
        formatTargetWatchdogStatus,
      }),
    [
      t,
      activeSelfRun?.objective,
      closedLoopPreparationKey,
      formatTargetProcessStatus,
      formatTargetWatchdogStatus,
      isStreaming,
      latestTraceTurnSummary,
      selfIteration.events,
      targetDiagnostic,
      targetState,
    ]
  )
  const latestPromotionIntent = useMemo(
    () => pickLatestAssistantPromotionIntent(messages),
    [messages]
  )

  const devConsoleChatMessages = useMemo(
    () => stripPromotionIntentFromAssistantMessages(messages),
    [messages]
  )

  const promotionIntentMergeBaseEligible = useMemo(
    () =>
      !!(
        activeSelfRun &&
          latestPromotionIntent &&
          latestVerification &&
          !latestVerificationFailed &&
          targetState?.workspace?.mode === 'worktree' &&
          hasSelfIterationRuntimeSettled(runtime.status) &&
          !isStreaming &&
          !isSendingSelfCommand &&
          !isPreparingClosedLoop &&
          !isSupervisorLoopDispatching &&
          !isRestartingSelf &&
          !selfIteration.isMutating &&
          !selfTarget.isMutating &&
          !targetInspection.isInspecting
      ),
    [
      activeSelfRun,
      latestPromotionIntent,
      latestVerification,
      latestVerificationFailed,
      targetState?.workspace?.mode,
      runtime.status,
      isStreaming,
      isSendingSelfCommand,
      isPreparingClosedLoop,
      isSupervisorLoopDispatching,
      isRestartingSelf,
      selfIteration.isMutating,
      selfTarget.isMutating,
      targetInspection.isInspecting,
    ],
  )

  const canShowPromotionIntentMerge =
    promotionIntentMergeBaseEligible && worktreeGitHasPendingChanges === true

  const latestUserMessageForWorktreeGit = useMemo(
    () => [...messages].reverse().find((entry) => entry.role === 'user'),
    [messages]
  )
  const worktreeGitRefreshKey = useMemo(
    () =>
      buildDevConsoleWorktreeGitRefreshKey({
        sessionId: currentSession.id,
        workspaceVersion: currentSession.workspaceVersion,
        latestUserMessageId: latestUserMessageForWorktreeGit?.id ?? '',
        lastRunFinishedAt: runtime.lastRunFinishedAt ?? '',
        runtimeStatus: runtime.status,
        targetWorkspaceRoot: targetWorkspaceRoot ?? '',
        targetWorkspaceMode: targetState?.workspace?.mode ?? '',
        targetBranchName: targetState?.workspace?.branchName ?? '',
      }),
    [
      currentSession.id,
      currentSession.workspaceVersion,
      latestUserMessageForWorktreeGit?.id,
      runtime.lastRunFinishedAt,
      runtime.status,
      targetWorkspaceRoot,
      targetState?.workspace?.mode,
      targetState?.workspace?.branchName,
    ]
  )

  useDevConsoleWorktreeGitSyncEffects({
    mergeDevConsole,
    sessionId: currentSession.id,
    lockedWorkspaceRoot,
    promotionIntentMergeBaseEligible,
    latestPromotionIntentMessageId: latestPromotionIntent?.messageId,
    targetBranchName: targetState?.workspace?.branchName,
    targetRoot: targetState?.workspace?.targetRoot,
    targetWorkspaceRoot,
    targetWorkspaceMode: targetState?.workspace?.mode,
    worktreeGitRefreshKey,
  })

  const promotionIntentMergeActionKey =
    latestPromotionIntent && activeSelfRun
      ? `${activeSelfRun.id}:${latestPromotionIntent.messageId}`
      : null

  const showPromotionIntentMergeCard =
    !!promotionIntentMergeActionKey &&
    canShowPromotionIntentMerge &&
    promotionMergeHandledForKey !== promotionIntentMergeActionKey

  const teamStrategyOptions = [
    { value: 'fast' as const, label: t('settings.teamStrategyFast') },
    { value: 'balanced' as const, label: t('settings.teamStrategyBalanced') },
    { value: 'deep' as const, label: t('settings.teamStrategyDeep') },
  ] satisfies Array<{ value: TeamStrategy; label: string }>
  const composerSelector =
    agentExperienceMode === 'team'
      ? {
          label: t('settings.teamStrategyLabel'),
          value: currentSession.teamStrategy,
          options: teamStrategyOptions,
          disabled: isStreaming || isAwaitingInteraction,
          onChange: (strategy: string) => {
            setSessionTeamStrategy(strategy as TeamStrategy)
          },
        }
      : agentExperienceMode === 'solo' && !!modelOptions.length
        ? {
            kind: 'model' as const,
            label: t('chat.selectModel'),
            value: currentSession.selectedModel || config.model,
            options: modelOptions,
            disabled: isStreaming || isModelSaving || isAwaitingInteraction,
            onChange: (model: string) => {
              setSessionModel(model, config.model)
            },
          }
        : undefined

  useDevConsoleVerificationLedgerEffect({
    activeSelfRun,
    latestVerification,
    latestVerificationFailed,
    recordedVerificationTraceIdsRef,
    selfIteration,
  })

  const dispatchSelfIterationPrompt = createDispatchSelfIterationPrompt({
    isSendingSelfCommand,
    validateBeforeSend,
    preflightNotice,
    messageLatest,
    mergeDevConsole,
    selfIteration,
    locale,
    sendMessage,
    sessionId: currentSession.id,
    clearPreflightNotice,
  })

  const autoRepair = useSelfIterationAutoRepair({
    activeRun: activeSelfRun,
    runtimeStatus: runtime.status,
    isStreaming,
    isBusy: isSendingSelfCommand || isPreparingClosedLoop || selfIteration.isMutating,
    latestVerification,
    latestVerificationFailed,
    lockedWorkspaceRoot,
    resumeBrief: (<T,>(value: T) => (isPresent(value) ? value : null))(activeSelfRun?.continuationBrief ?? selfIteration.snapshot?.resumeBrief),
    targetDiagnostic,
    targetRuntimeSnapshot,
    ensureRun: selfIteration.ensureRun,
    dispatchPrompt: dispatchSelfIterationPrompt,
    refreshLedger: selfIteration.refresh,
    onAutoRepairError: (error) => {
      messageLatest.current.open({
        title: tLatest.current('devConsole.repairFailedTitle'),
        description: error.message,
        tone: 'error',
        showClose: true,
      })
    },
  })

  const runClosedLoopPass = createDevConsoleRunClosedLoopPass({
    sessionId: currentSession.id,
    locale,
    mergeDevConsole,
    draftFiles: draft.files,
    draftObjective: draft.input,
    targetCommand,
    lockedWorkspaceRoot,
    latestClosedLoopStage,
    latestVerification,
    latestVerificationFailed,
    selfIteration,
    selfTarget,
    targetInspection,
    targetRuntimeSnapshot,
    workspaceLock,
    dispatchSelfIterationPrompt,
    autoRepair,
    messageLatest,
    tLatest,
  })

  const {
    commitSupervisorLoopPlan,
    finishSupervisorLoop,
    dispatchSupervisorLoopRound,
    handleStartSupervisorLoop,
  } = createDevConsoleSupervisorLoopHandlers({
    sessionId: currentSession.id,
    lockedWorkspaceRoot,
    loopMaxRounds,
    draftObjective: draft.input,
    mergeDevConsole,
    selfIteration: {
      activeRun: activeSelfRun,
      ensureRun: selfIteration.ensureRun,
      refresh: selfIteration.refresh,
      snapshot: selfIteration.snapshot,
    },
    latestVerification,
    runClosedLoopPass,
    messageLatest,
    tLatest,
  })

  const { handleConfirmPromotionIntentMerge, handleApproveHostRestartRequest } =
    useDevConsoleSelfIterationPromotionActions({
    mergeDevConsole,
    sessionId: currentSession.id,
    draftObjective: draft.input,
    targetCommand,
    lockedWorkspaceRoot,
    activeSelfRun,
    latestVerification,
    latestVerificationFailed,
    ledgerSnapshot: selfIteration.snapshot,
    targetDiagnostic,
    targetRuntimeSnapshot,
    selfTarget,
    targetInspection,
    workspaceLock,
    selfIteration: {
      ensureRun: selfIteration.ensureRun,
      appendEvent: selfIteration.appendEvent,
    },
    t,
    tLatest,
    messageLatest,
    hostRestartRequest,
    promotionMergeHandledForKey,
    latestPromotionIntent,
    promotionIntentMergeBaseEligible,
    targetWorkspaceMode: targetState?.workspace?.mode,
    finishSupervisorLoop,
    supervisorLoopIsActive,
    currentSupervisorLoopPlan,
  })

  const { handleStopSupervisorLoop, handleAbortSelfRun } = useDevConsoleSupervisorLoopDrive({
    currentSessionId: currentSession.id,
    mergeDevConsole,
    supervisorLoopIsActive,
    currentSupervisorLoopPlan,
    activeSelfRun,
    supervisorLoopTick,
    canShowPromotionIntentMerge,
    runtimeStatus: runtime.status,
    isStreaming,
    isSendingSelfCommand,
    isPreparingClosedLoop,
    isSupervisorLoopDispatching,
    isRestartingSelf,
    selfIterationIsMutating: selfIteration.isMutating,
    selfTargetIsMutating: selfTarget.isMutating,
    targetInspectionIsInspecting: targetInspection.isInspecting,
    latestVerification,
    latestVerificationFailed,
    latestPromotionIntent,
    autoRepairPlanStatus: (isPresent(autoRepair.plan?.status) ? autoRepair.plan?.status : null),
    handledSupervisorLoopDecisionRef,
    consumedRestartResumeRef,
    dispatchSupervisorLoopRound,
    finishSupervisorLoop,
    commitSupervisorLoopPlan,
    dispatchSelfIterationPrompt,
    selfIteration,
    stopTargetAfterInterruption: devConsoleTargetRuntime.stopTargetAfterInterruption,
    stopStreaming,
  })

  async function handleRunClosedLoopOnce(): Promise<void> {
    await runClosedLoopPass({
      clearComposer: true,
      armAutoRepair: true,
    })
  }

  async function handleAwaitingInputSubmit(answer: string): Promise<void> {
    const submission = {
      ...(await buildComposerMessage(answer, [], locale)),
      developerContext: 'self-iteration-workbench' as const,
    }

    await sendMessage(submission)
  }

  useEffect(() => {
    if (!isAwaitingInput || draft.files.isEmpty) {
      return
    }

    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        files: [],
      },
    }))
  }, [draft.files.length, isAwaitingInput])

  useEffect(() => {
    mergeDevConsole({
      topBarControlsHost: document.getElementById(DEV_CONSOLE_TOPBAR_CONTROLS_ID),
    })
  }, [])

  const snapshot = ({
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
    handleStopTargetFromOverlay: devConsoleTargetRuntime.handleStopTargetFromOverlay,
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
  })

  return snapshot
}

export type DevConsolePageSnapshot = ReturnType<typeof useDevConsolePageModel>
