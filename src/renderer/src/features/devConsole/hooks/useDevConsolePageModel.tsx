/**
 * Dev Console 页面 model：外部任务观察、内部 AI debug chat、目标 chat 与运行账本；布局由 `DevConsolePagePresentation` 消费 context。
 */
import { useEffect, useMemo } from 'react'

import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { TeamStrategy } from '@shared/types'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChat, useChatConfig, useChatPreflight } from '@hooks/chat'
import { useChatPreflightNoticeToast } from '@hooks/chat/conversation/useChatPreflightNoticeToast'
import { useDraggableOverlay } from '@hooks/ui/useDraggableOverlay'
import { useScrollToBottom } from '@hooks/ui/useScrollToBottom'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { buildComposerMessage } from '@utils/chat/chatComposer.utils'
import { getLatestTraceTurnActivitySummary, getLiveTraceSummary } from '@utils/chat/chatTrace.utils'
import { buildDevConsoleBackgroundConsoleItems } from '@/features/devConsole/buildDevConsoleBackgroundConsoleItems'
import { useDevConsolePageTargetInspectionActions } from '@/features/devConsole/hooks/devConsolePageTargetInspectionActions'
import { useDevConsoleDraftActions } from '@/features/devConsole/hooks/useDevConsoleDraftActions'
import { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import { useDevConsoleTargetChatExchange } from '@/features/devConsole/hooks/useDevConsoleTargetChatExchange'
import { useDevConsoleTargetRuntimeActions } from '@/features/devConsole/hooks/useDevConsoleTargetRuntimeActions'
import { useDevConsoleVerificationLedgerEffect } from '@/features/devConsole/hooks/useDevConsoleVerificationLedgerEffect'
import { useDevConsoleWorktreeGitSyncEffects } from '@/features/devConsole/hooks/useDevConsoleWorktreeGitSyncEffects'
import { useDevelopmentWorkspaceLock } from '@/features/devConsole/hooks/useDevelopmentWorkspaceLock'
import { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import { useSelfIterationTarget } from '@/features/devConsole/hooks/useSelfIterationTarget'
import { useSelfIterationTargetInspection } from '@/features/devConsole/hooks/useSelfIterationTargetInspection'
import { pickLatestClosedLoopStageFromEvents } from '@/features/devConsole/models/devConsolePageClosedLoopDerived'
import { conversationScrollKey } from '@/features/devConsole/models/devConsolePageScrollKeys'
import { createDevConsoleTargetStatusFormatters } from '@/features/devConsole/models/devConsolePageStatusFormatters'
import { worktreeGitRefreshKey as buildDevConsoleWorktreeGitRefreshKey } from '@/features/devConsole/models/devConsolePageWorktreeGitDerived'
import { DEV_CONSOLE_TOPBAR_CONTROLS_ID } from '@/features/devConsole/models/devConsoleTopBar'
import { pickLatestExternalTaskDecision } from '@/features/devConsole/selfIteration/selfIterationExternalTaskDecision'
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
  const { execution } = useSystemConfig()
  const agentExperienceMode = execution.agentExperienceMode
  const { config, modelOptions, isSaving: isModelSaving } = useChatConfig()
  const objectAssemblySource65 = useChat()
  const { currentSession, messages, queuedMessages, runtime, trace, turnContexts, sendMessage, restoreContextView, stopStreaming, resolveConfirmation } = objectAssemblySource65
  const { isStreaming, setSessionTeamStrategy, setSessionModel } = objectAssemblySource65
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
  const targetWorkspaceRoot = (isPresent(targetState?.workspace?.targetRoot) ? targetState?.workspace?.targetRoot : null)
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
  const hasStreamingThinkingBlock =
    streamingAssistantMessage?.blocks.some((block) => block.type === 'thinking') ?? false
  const latestClosedLoopStage = useMemo(
    () => pickLatestClosedLoopStageFromEvents(selfIteration.events),
    [selfIteration.events]
  )
  const latestExternalTaskDecision = useMemo(
    () => pickLatestExternalTaskDecision(selfIteration.events),
    [selfIteration.events]
  )
  const backgroundConsoleItems = useMemo(
    () =>
      buildDevConsoleBackgroundConsoleItems({
        translate: t,
        closedLoopPreparationKey: null,
        activeSelfRunObjective: (isPresent(activeSelfRun?.objective) ? activeSelfRun?.objective : null),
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
      activeSelfRun?.objective,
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
    lockedWorkspaceRoot,
    promotionIntentMergeBaseEligible: false,
    targetBranchName: targetState?.workspace?.branchName,
    targetRoot: targetState?.workspace?.targetRoot,
    targetWorkspaceRoot,
    targetWorkspaceMode: targetState?.workspace?.mode,
    worktreeGitRefreshKey,
  })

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
    activeSelfRun: activeSelfRun?.sessionId === currentSession.id ? activeSelfRun : null,
    latestVerification,
    latestVerificationFailed,
    recordedVerificationTraceIdsRef,
    selfIteration,
  })

  async function handleSendDevConsoleMessage(
    nextDraft?: { value?: string; files?: File[] }
  ): Promise<void> {
    const input = nextDraft?.value ?? draft.input
    const files = nextDraft?.files ?? draft.files

    if (input.trim().isBlank && files.isEmpty) {
      return
    }

    if (!(await validateBeforeSend())) {
      return
    }

    const submission = {
      ...(await buildComposerMessage(input, files, locale)),
      developerContext: 'self-iteration-workbench' as const,
    }

    mergeDevConsole({
      draft: {
        input: '',
        files: [],
      },
    })
    await sendMessage(submission)
    clearPreflightNotice()
  }

  async function handleAwaitingInputSubmit(answer: string): Promise<void> {
    const submission = {
      ...(await buildComposerMessage(answer, [], locale)),
      developerContext: 'self-iteration-workbench' as const,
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

  const snapshot = ({
    debugOpen,
    onDebugOpenChange,
    mergeDevConsole,
    t,
    backgroundConsoleDrag,
    latestClosedLoopStage,
    latestExternalTaskDecision,
    isExternalTaskRepairDispatching,
    backgroundConsoleItems,
    topBarControlsHost,
    isStreaming,
    devControlBusy,
    handleSendDevConsoleMessage,
    handleStopDevConsoleRun: stopStreaming,
    handleExecuteExternalTaskRepair,
    targetState,
    targetWorkspaceRoot,
    worktreeGitSummary,
    activeSelfRun,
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
