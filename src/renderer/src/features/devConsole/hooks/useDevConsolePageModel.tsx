/**
 * Dev Console 页面 model：外部任务观察、内部 AI debug chat、目标 chat 与运行账本；布局由 `DevConsolePagePresentation` 消费 context。
 */
import { useEffect, useMemo } from 'react'

import { normalizeTeamStepCount } from '@shared/constants/steps'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { ChatProviderId } from '@shared/types'
import {
  useRendererPreferences,
  useSystemConfig,
} from '@hooks/app/provider/AppConfigProvider'
import { useChat, useChatConfig, useChatPreflight } from '@hooks/chat'
import { useChatComposerOptions } from '@hooks/chat/composer/useChatComposerOptions'
import { useChatPreflightNoticeToast } from '@hooks/chat/conversation/useChatPreflightNoticeToast'
import { useDraggableOverlay } from '@hooks/ui/useDraggableOverlay'
import { useScrollToBottom } from '@hooks/ui/useScrollToBottom'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'
import {
  formatChatComposerLimitViolation,
  getChatComposerDraftLimitViolation,
} from '@utils/chat/chatComposerLimits'
import { getLatestTraceTurnActivitySummary, getLiveTraceSummary } from '@utils/chat/chatTrace.utils'
import { buildChatManualTestPrompts } from '@/features/chat/models/chatManualTestPrompts'
import { buildDevConsoleBackgroundConsoleItems } from '@/features/devConsole/buildDevConsoleBackgroundConsoleItems'
import { useDevConsolePageTargetInspectionActions } from '@/features/devConsole/hooks/devConsolePageTargetInspectionActions'
import { useAiManagerHistory } from '@/features/devConsole/hooks/useAiManagerHistory'
import { useDevConsoleDraftActions } from '@/features/devConsole/hooks/useDevConsoleDraftActions'
import { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import { useDevConsoleTargetChatExchange } from '@/features/devConsole/hooks/useDevConsoleTargetChatExchange'
import { useDevConsoleTargetRuntimeActions } from '@/features/devConsole/hooks/useDevConsoleTargetRuntimeActions'
import { useDevConsoleVerificationLedgerEffect } from '@/features/devConsole/hooks/useDevConsoleVerificationLedgerEffect'
import { useDevConsoleWorktreeGitSyncEffects } from '@/features/devConsole/hooks/useDevConsoleWorktreeGitSyncEffects'
import { useDevelopmentWorkspaceLock } from '@/features/devConsole/hooks/useDevelopmentWorkspaceLock'
import { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import { useSelfIterationSupervisorEventStream } from '@/features/devConsole/hooks/useSelfIterationSupervisorEventStream'
import { useSelfIterationTarget } from '@/features/devConsole/hooks/useSelfIterationTarget'
import { useSelfIterationTargetInspection } from '@/features/devConsole/hooks/useSelfIterationTargetInspection'
import { conversationScrollKey } from '@/features/devConsole/models/devConsolePageScrollKeys'
import { createDevConsoleTargetStatusFormatters } from '@/features/devConsole/models/devConsolePageStatusFormatters'
import { worktreeGitRefreshKey as buildDevConsoleWorktreeGitRefreshKey } from '@/features/devConsole/models/devConsolePageWorktreeGitDerived'
import { DEV_CONSOLE_TOPBAR_CONTROLS_ID } from '@/features/devConsole/models/devConsoleTopBar'
import { pickLatestExternalTaskDecision } from '@/features/devConsole/selfIteration/selfIterationExternalTaskDecision'
import {
  buildSupervisorLaneItems,
  buildSupervisorLaneItemsFromEventSummaries,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLane'
import {
  getLatestVerificationEvidence,
  isFailedVerificationEvidence,
} from '@/features/devConsole/selfIteration/selfIterationVerification'
import { rendererIpc } from '@/ipc'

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
  const { execution, modelProvider, skills, teamModel } = useSystemConfig()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { config, isSaving: isModelSaving } = useChatConfig()
  const objectAssemblySource65 = useChat()
  const {
    currentSession,
    messages,
    queuedMessages,
    runtime,
    trace,
    turnContexts,
    sendMessage,
    restoreContextView,
    stopStreaming,
    resolveConfirmation,
  } = objectAssemblySource65
  const {
    isStreaming,
    setSessionThinkingDepth,
    setSessionAgentExperienceMode,
    setSessionPermissionApprovalMode,
    setSessionModelSelection,
  } = objectAssemblySource65
  const agentExperienceMode = currentSession.agentExperienceMode
  const canUseOrchestrator = agentExperienceMode === 'solo'
  const globalRunMaxSteps =
    agentExperienceMode === 'team' ? teamModel.teamMaxSteps : execution.maxSteps
  const {
    preflightNotice,
    preflightFocus,
    preflightNoticeKey,
    clearPreflightNotice,
    validateBeforeSend,
  } = useChatPreflight(runtime.status)
  useChatPreflightNoticeToast({
    clearPreflightNotice,
    notice: preflightNotice,
    noticeFocus: preflightFocus,
    noticeKey: preflightNoticeKey,
  })
  const [devConsole, mergeDevConsole, devConsoleRefs] = useDevConsoleLocalState(currentSession.id)
  const {
    draft,
    iterationWorkspaceRoot,
    topBarControlsHost,
    backgroundConsoleOpen,
    targetChatOpen,
    supervisorLaneOpen,
    targetChatFullscreen,
    targetChatDraft,
    targetChatResult,
    targetChatTranscript,
    isTargetChatSending,
    isExternalTaskRepairDispatching,
    targetOverlayStopPending,
    worktreeGitSummary,
  } = devConsole
  const { recordedVerificationTraceIdsRef } = devConsoleRefs
  const devConsoleMaxSteps = useMemo(
    () =>
      normalizeTeamStepCount(devConsole.maxStepsOverride ?? globalRunMaxSteps, globalRunMaxSteps),
    [devConsole.maxStepsOverride, globalRunMaxSteps]
  )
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
    scope: 'workspace',
    syncRuntime: false,
  })
  const activeSelfRun = selfIteration.activeRun
  const observedSelfIterationSessionId = activeSelfRun?.sessionId ?? currentSession.id
  const selfTarget = useSelfIterationTarget(lockedWorkspaceRoot, observedSelfIterationSessionId)
  const targetInspection = useSelfIterationTargetInspection(
    lockedWorkspaceRoot,
    observedSelfIterationSessionId
  )
  const targetState = selfTarget.target
  const targetDiagnostic = selfTarget.diagnostic
  const targetRuntimeSnapshot = targetInspection.snapshot
  const targetWorkspaceRoot = toNullable(targetState?.workspace?.targetRoot)
  const latestVerification = useMemo(() => getLatestVerificationEvidence(trace), [trace])
  const latestVerificationFailed = isFailedVerificationEvidence(latestVerification)
  const targetIsLive =
    targetState?.status === 'starting' ||
    targetState?.status === 'running' ||
    targetState?.status === 'stopping'
  const { handleSendTargetChat, toggleTargetChat, targetChatScrollRef } =
    useDevConsoleTargetChatExchange({
      sessionId: observedSelfIterationSessionId,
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
    mergeDevConsole,
    selfTarget,
    selfIteration,
    messageLatest,
    tLatest,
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
  const devComposerBusy = isStreaming || isTargetChatSending
  const devControlBusy =
    isStreaming ||
    isTargetChatSending ||
    isExternalTaskRepairDispatching ||
    selfTarget.isMutating ||
    targetInspection.isInspecting
  const shouldShowTargetRuntimeOverlay =
    !!targetState && (targetState.status !== 'idle' || !!targetState.workspace || !!targetState.cwd)
  const streamingAssistantMessage =
    isStreaming && messages.last?.role === 'assistant' ? messages.last : undefined
  const hasStreamingThinkingBlock = !!streamingAssistantMessage?.blocks.some(
    (block) => block.type === 'thinking'
  )
  const latestExternalTaskDecision = useMemo(
    () => pickLatestExternalTaskDecision(selfIteration.events),
    [selfIteration.events]
  )
  const supervisorEventStream = useSelfIterationSupervisorEventStream({
    workspaceRoot: lockedWorkspaceRoot,
    taskId: toNullable(latestExternalTaskDecision?.taskId),
    runId: toNullable(latestExternalTaskDecision?.runId ?? activeSelfRun?.id),
    sessionId: toNullable(activeSelfRun?.sessionId),
    enabled: supervisorLaneOpen || !!latestExternalTaskDecision,
  })
  const aiManagerHistory = useAiManagerHistory({
    workspaceRoot: lockedWorkspaceRoot,
    taskId: toNullable(latestExternalTaskDecision?.taskId),
    enabled: !!lockedWorkspaceRoot,
  })
  const supervisorLaneItems = useMemo(
    () =>
      supervisorEventStream.stream
        ? buildSupervisorLaneItemsFromEventSummaries(supervisorEventStream.stream.controls)
        : buildSupervisorLaneItems(selfIteration.events),
    [selfIteration.events, supervisorEventStream.stream]
  )
  const supervisorLaneStatus = useMemo(
    () => ({
      source: supervisorEventStream.stream ? ('stream' as const) : ('ledger' as const),
      isLoading: supervisorEventStream.isLoading,
      error: supervisorEventStream.error,
      taskId: toNullable(
        supervisorEventStream.stream?.taskId ?? latestExternalTaskDecision?.taskId
      ),
      runId: toNullable(
        supervisorEventStream.stream?.runId ??
          latestExternalTaskDecision?.runId ??
          activeSelfRun?.id
      ),
      controlCount: supervisorEventStream.stream?.controlCount ?? supervisorLaneItems.length,
      latestEventCreatedAt: toNullable(supervisorEventStream.stream?.latestEventCreatedAt),
    }),
    [
      activeSelfRun?.id,
      latestExternalTaskDecision?.runId,
      latestExternalTaskDecision?.taskId,
      supervisorEventStream.error,
      supervisorEventStream.isLoading,
      supervisorEventStream.stream,
      supervisorLaneItems.length,
    ]
  )
  const aiManagerHistoryStatus = useMemo(
    () => ({
      isLoading: aiManagerHistory.isLoading,
      error: aiManagerHistory.error,
      directiveCount: aiManagerHistory.directives?.recordCount ?? 0,
      actionCount: aiManagerHistory.actions?.recordCount ?? 0,
      latestRecordCreatedAt: toNullable(aiManagerHistory.items[0]?.createdAt),
    }),
    [
      aiManagerHistory.actions?.recordCount,
      aiManagerHistory.directives?.recordCount,
      aiManagerHistory.error,
      aiManagerHistory.isLoading,
      aiManagerHistory.items,
    ]
  )
  const refreshSupervisorObservation = async (): Promise<void> => {
    await Promise.all([supervisorEventStream.refresh(), aiManagerHistory.refresh()])
  }
  const toggleSupervisorLane = (): void => {
    mergeDevConsole((prev) => {
      const nextOpen = !prev.supervisorLaneOpen
      return {
        supervisorLaneOpen: nextOpen,
        targetChatOpen: nextOpen ? false : prev.targetChatOpen,
        targetChatFullscreen: nextOpen ? false : prev.targetChatFullscreen,
      }
    })
  }
  const backgroundConsoleItems = useMemo(
    () =>
      buildDevConsoleBackgroundConsoleItems({
        translate: t,
        targetState,
        targetDiagnostic,
        latestTraceTurnSummary,
        latestExternalTaskDecision,
        isStreaming,
        selfIterationEvents: selfIteration.events,
        formatTargetProcessStatus,
        formatTargetWatchdogStatus,
      }),
    [
      t,
      formatTargetProcessStatus,
      formatTargetWatchdogStatus,
      isStreaming,
      latestTraceTurnSummary,
      latestExternalTaskDecision,
      selfIteration.events,
      targetDiagnostic,
      targetState,
    ]
  )
  const devConsoleChatMessages = messages
  const latestUserMessageForWorktreeGit = useMemo(
    () => [...messages].reverse().find((entry) => entry.role === 'user'),
    [messages]
  )
  const worktreeGitRefreshKey = useMemo(
    () =>
      buildDevConsoleWorktreeGitRefreshKey({
        sessionId: observedSelfIterationSessionId,
        workspaceVersion: currentSession.workspaceVersion,
        latestUserMessageId: latestUserMessageForWorktreeGit?.id ?? '',
        lastRunFinishedAt: runtime.lastRunFinishedAt ?? '',
        runtimeStatus: runtime.status,
        targetWorkspaceRoot: targetWorkspaceRoot ?? '',
        targetWorkspaceMode: targetState?.workspace?.mode ?? '',
        targetBranchName: targetState?.workspace?.branchName ?? '',
      }),
    [
      currentSession.workspaceVersion,
      latestUserMessageForWorktreeGit?.id,
      runtime.lastRunFinishedAt,
      runtime.status,
      observedSelfIterationSessionId,
      targetWorkspaceRoot,
      targetState?.workspace?.mode,
      targetState?.workspace?.branchName,
    ]
  )

  useDevConsoleWorktreeGitSyncEffects({
    mergeDevConsole,
    sessionId: observedSelfIterationSessionId,
    targetWorkspaceRoot,
    targetWorkspaceMode: targetState?.workspace?.mode,
    worktreeGitRefreshKey,
  })

  const handleDevConsoleModelSelectionChange = (provider: ChatProviderId, model: string): void => {
    setSessionModelSelection(provider, model, {
      provider: config.provider,
      model: config.model,
    })
  }

  const composerOptions = useChatComposerOptions({
    agentExperienceMode,
    config,
    isAwaitingInteraction,
    isModelSaving,
    isStreaming,
    onAgentExperienceModeChange: setSessionAgentExperienceMode,
    onModelSelectionChange: handleDevConsoleModelSelectionChange,
    onPermissionApprovalModeChange: setSessionPermissionApprovalMode,
    onThinkingDepthChange: setSessionThinkingDepth,
    providerRuntimeConfigs: modelProvider.providerRuntimeConfigs,
    selectedProvider: currentSession.selectedProvider,
    selectedModel: currentSession.selectedModel,
    skills: skills.config.entries,
    permissionApprovalMode: currentSession.permissionApprovalMode,
    thinkingDepth: currentSession.thinkingDepth,
  })
  const manualTestPrompts = useMemo(
    () => (debugFeaturesEnabled ? buildChatManualTestPrompts(t) : undefined),
    [debugFeaturesEnabled, t]
  )
  const composerExecution = composerOptions.execution
  const composerModelSelector = composerOptions.modelSelector

  useEffect(() => {
    const enabledSkillIds = new Set(composerOptions.enabledSkillIds)
    const selectedSkillIds = draft.selectedSkillIds.filter((id) => enabledSkillIds.has(id))

    if (selectedSkillIds.length === draft.selectedSkillIds.length) {
      return
    }

    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        selectedSkillIds,
      },
    }))
  }, [composerOptions.enabledSkillIds, draft.selectedSkillIds, mergeDevConsole])

  useEffect(() => {
    if (canUseOrchestrator || draft.orchestratorMode === 'off') {
      return
    }

    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        orchestratorMode: 'off',
      },
    }))
  }, [canUseOrchestrator, draft.orchestratorMode, mergeDevConsole])

  useDevConsoleVerificationLedgerEffect({
    activeSelfRun: activeSelfRun?.sessionId === currentSession.id ? activeSelfRun : null,
    latestVerification,
    latestVerificationFailed,
    recordedVerificationTraceIdsRef,
    selfIteration,
  })

  async function handleSendDevConsoleMessage(nextDraft?: {
    value?: string
    files?: File[]
  }): Promise<void> {
    const input = nextDraft?.value ?? draft.input
    const files = nextDraft?.files ?? draft.files

    if (input.trim().isBlank && files.isEmpty) {
      return
    }

    const violation = getChatComposerDraftLimitViolation({ input, files })
    if (violation) {
      messageLatest.current.warning({
        title: tLatest.current('chat.composerLimitTitle'),
        description: formatChatComposerLimitViolation(violation, tLatest.current),
      })
      return
    }

    if (!(await validateBeforeSend())) {
      return
    }

    const submission = {
      ...(await buildComposerMessage(input, files, locale)),
      developerContext: 'self-iteration-workbench' as const,
      maxSteps: devConsoleMaxSteps,
      orchestratorMode: canUseOrchestrator ? draft.orchestratorMode : 'off',
      promptFeatures: draft.promptFeatures,
      selectedSkillIds: [...draft.selectedSkillIds],
    }

    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: '',
        files: [],
      },
    }))
    await sendMessage(submission)
    clearPreflightNotice()
  }

  async function handleAwaitingInputSubmit(answer: string): Promise<void> {
    const violation = getChatComposerDraftLimitViolation({ input: answer, files: [] })
    if (violation) {
      messageLatest.current.warning({
        title: tLatest.current('chat.composerLimitTitle'),
        description: formatChatComposerLimitViolation(violation, tLatest.current),
      })
      return
    }

    const submission = {
      ...(await buildComposerMessage(answer, [], locale)),
      developerContext: 'self-iteration-workbench' as const,
      maxSteps: devConsoleMaxSteps,
    }

    await sendMessage(submission)
  }

  async function handleExecuteExternalTaskRepair(): Promise<void> {
    const repairRequest = latestExternalTaskDecision?.repairRequest
    if (!repairRequest) {
      return
    }

    mergeDevConsole({
      backgroundConsoleOpen: true,
      isExternalTaskRepairDispatching: true,
    })

    try {
      const execution = Result.unwrap(
        await rendererIpc.selfIteration.executeSelfIterationTaskRun({
          request: repairRequest,
          sessionId: observedSelfIterationSessionId,
        })
      )
      await selfIteration.refresh()
      const tone =
        execution.evaluation.outcome === 'passed'
          ? 'success'
          : execution.evaluation.outcome === 'blocked'
            ? 'warning'
            : 'info'

      messageLatest.current.open({
        title: tLatest.current('devConsole.externalTaskRepairCompletedTitle'),
        description: execution.evaluation.summary,
        tone,
        showClose: true,
      })
    } catch (error) {
      messageLatest.current.open({
        title: tLatest.current('devConsole.externalTaskRepairFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    } finally {
      mergeDevConsole({ isExternalTaskRepairDispatching: false })
    }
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

  const snapshot = {
    chrome: {
      debugOpen,
      onDebugOpenChange,
      mergeDevConsole,
      t,
      topBarControlsHost,
    },
    backgroundConsole: {
      drag: backgroundConsoleDrag,
      items: backgroundConsoleItems,
      open: backgroundConsoleOpen,
    },
    supervisor: {
      latestExternalTaskDecision,
      managerHistoryItems: aiManagerHistory.items,
      managerHistoryStatus: aiManagerHistoryStatus,
      items: supervisorLaneItems,
      status: supervisorLaneStatus,
      refresh: refreshSupervisorObservation,
      open: supervisorLaneOpen,
      toggle: toggleSupervisorLane,
      isExternalTaskRepairDispatching,
      handleExecuteExternalTaskRepair,
    },
    runControls: {
      isStreaming,
      devControlBusy,
      devConsoleMaxSteps,
      handleSendDevConsoleMessage,
      handleStopDevConsoleRun: stopStreaming,
    },
    composer: {
      execution: composerExecution,
      modelSelector: composerModelSelector,
      canUseOrchestrator,
      availableSkillOptions: composerOptions.availableSkillOptions,
      manualTestPrompts,
      draft,
      isAwaitingInteraction,
      devComposerBusy,
      isAwaitingInput,
    },
    target: {
      state: targetState,
      workspaceRoot: targetWorkspaceRoot,
      worktreeGitSummary,
      activeSelfRun,
      chatOpen: targetChatOpen,
      toggleChat: toggleTargetChat,
      chatResult: targetChatResult,
      chatDraft: targetChatDraft,
      chatTranscript: targetChatTranscript,
      isTargetChatSending,
      isLive: targetIsLive,
      chatFullscreen: targetChatFullscreen,
      chatScrollRef: targetChatScrollRef,
      workspaceLock,
      formatTargetWatchdogStatus,
      formatTargetProcessStatus,
      diagnostic: targetDiagnostic,
      selfTarget,
      overlayStopPending: targetOverlayStopPending,
      handleStopTargetFromOverlay: devConsoleTargetRuntime.handleStopTargetFromOverlay,
      runtimeSnapshot: targetRuntimeSnapshot,
      shouldShowRuntimeOverlay: shouldShowTargetRuntimeOverlay,
      handleSendTargetChat,
    },
    chat: {
      currentSession,
      turnContexts,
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
      restoreContextView,
    },
  }

  return snapshot
}

export type DevConsolePageSnapshot = ReturnType<typeof useDevConsolePageModel>
