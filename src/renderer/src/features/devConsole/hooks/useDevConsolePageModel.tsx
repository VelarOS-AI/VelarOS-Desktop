/**
 * Dev Console 页面 model：外部任务观察、内部 AI debug chat、外部指令轨迹与运行账本；布局由 `DevConsolePagePresentation` 消费 context。
 */
import { useEffect, useMemo } from 'react'

import { normalizeTeamStepCount } from '@shared/constants/steps'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChat, useChatConfig, useChatPreflight } from '@hooks/chat'
import { useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'
import { useChatConversationViewModel } from '@hooks/chat/conversation/useChatConversationViewModel'
import { useChatPreflightNoticeToast } from '@hooks/chat/conversation/useChatPreflightNoticeToast'
import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import { useDraggableOverlay } from '@hooks/ui/useDraggableOverlay'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { getLatestTraceTurnActivitySummary } from '@utils/chat/chatTrace.utils'
import { useChatPageComposerSurface } from '@/features/chat/hooks/useChatPageComposerSurface'
import {
  chatPageWorkspaceRefreshKey,
  useChatPageWorkspaceBrowserSlice,
} from '@/features/chat/hooks/useChatPageSurface'
import { buildChatManualTestPrompts } from '@/features/chat/models/chatManualTestPrompts'
import { buildDevConsoleBackgroundConsoleItems } from '@/features/devConsole/buildDevConsoleBackgroundConsoleItems'
import { useDevConsolePageTargetInspectionActions } from '@/features/devConsole/hooks/devConsolePageTargetInspectionActions'
import { useAiManagerHistory } from '@/features/devConsole/hooks/useAiManagerHistory'
import { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import { useDevConsoleTargetRuntimeActions } from '@/features/devConsole/hooks/useDevConsoleTargetRuntimeActions'
import { useDevConsoleVerificationLedgerEffect } from '@/features/devConsole/hooks/useDevConsoleVerificationLedgerEffect'
import { useDevConsoleWorktreeGitSyncEffects } from '@/features/devConsole/hooks/useDevConsoleWorktreeGitSyncEffects'
import { useDevelopmentWorkspaceLock } from '@/features/devConsole/hooks/useDevelopmentWorkspaceLock'
import { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import { useSelfIterationSupervisorEventStream } from '@/features/devConsole/hooks/useSelfIterationSupervisorEventStream'
import { useSelfIterationTarget } from '@/features/devConsole/hooks/useSelfIterationTarget'
import { useSelfIterationTargetInspection } from '@/features/devConsole/hooks/useSelfIterationTargetInspection'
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
  onBrowserLayoutActiveChange?: (active: boolean) => void
  onDebugOpenChange?: (open: boolean) => void
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
}

export function useDevConsolePageModel({
  debugOpen = false,
  onBrowserLayoutActiveChange,
  onDebugOpenChange,
  onOpenSettingsLocation,
}: DevConsolePageProps) {
  const { t, locale, messageLatest, tLatest } = useStableGlobalMessageTranslate()
  const { formatTargetProcessStatus, formatTargetWatchdogStatus } = useMemo(
    () => createDevConsoleTargetStatusFormatters(t),
    [t]
  )
  const { execution, modelProvider, skills, teamModel } = useSystemConfig()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const { config, isSaving: isModelSaving } = useChatConfig()
  const chatRuntime = useChat()
  const { currentSession, messages, queuedMessages, runtime, trace } = chatRuntime
  const {
    conversationVersion,
    hasOlderMessages,
    isLoadingOlderMessages,
    isStreaming,
    turnContexts,
  } = chatRuntime
  const { loadOlderMessages, resolveConfirmation, sendMessage, stopStreaming } = chatRuntime
  const { dismissStickyDockItem, restoreContextView, rewindToMessage } = chatRuntime
  const {
    setSessionAgentExperienceMode,
    setSessionModelSelection,
    setSessionPermissionApprovalMode,
    setSessionThinkingDepth,
  } = chatRuntime
  const agentExperienceMode = currentSession.agentExperienceMode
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
    onOpenSettingsLocation,
  })
  useEffect(
    () =>
      rendererIpc.app.onBackendLogNotification((event) => {
        messageLatest.current.open({
          title: event.title,
          tone: event.tone,
          showClose: true,
        })
      }),
    [messageLatest]
  )

  const [devConsole, mergeDevConsole, devConsoleRefs] = useDevConsoleLocalState(currentSession.id)
  const {
    iterationWorkspaceRoot,
    topBarControlsHost,
    backgroundConsoleOpen,
    supervisorLaneOpen,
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
  const workspaceRefreshKey = chatPageWorkspaceRefreshKey(
    currentSession.workspaceVersion,
    conversationVersion
  )
  const workspaceBrowser = useChatPageWorkspaceBrowserSlice({
    sessionId: currentSession.id,
    workspaceRefreshKey,
  })
  const browserChrome = useChatPageChromeState({
    isBrowserLayoutActive: workspaceBrowser.browserSurface.isBrowserLayoutActive,
    onBrowserLayoutActiveChange,
  })
  const sendDevConsoleSubmission = async (submission: ChatComposerSubmission): Promise<void> => {
    await sendMessage({
      ...submission,
      developerContext: submission.developerContext ?? 'self-iteration-workbench',
      maxSteps: devConsoleMaxSteps,
    })
  }
  const manualTestPrompts = useMemo(
    () => (debugFeaturesEnabled ? buildChatManualTestPrompts(t) : undefined),
    [debugFeaturesEnabled, t]
  )
  const composerSurface = useChatPageComposerSurface({
    agentExperienceMode,
    clearPreflightNotice,
    config,
    currentSession,
    isModelSaving,
    isStreaming,
    locale,
    manualTestPrompts,
    messages,
    placeholder: t('devConsole.selfCommandPlaceholder'),
    providerRuntimeConfigs: modelProvider.providerRuntimeConfigs,
    queuedMessages,
    runtime,
    sendMessage: sendDevConsoleSubmission,
    developerContext: 'self-iteration-workbench',
    setSessionModelSelection,
    setSessionAgentExperienceMode,
    setSessionPermissionApprovalMode,
    setSessionThinkingDepth,
    skills: skills.config.entries,
    stopStreaming,
    validateBeforeSend,
  })
  const conversation = useChatConversationViewModel({
    activeWorkspaceRoot: toNullable(workspaceBrowser.workspaceOverview?.activeWorkspaceRoot),
    billingModel: {
      provider: currentSession.selectedProvider ?? config.provider,
      model: currentSession.selectedModel || config.model,
    },
    currentSession,
    isStreaming,
    locale,
    messages,
    queuedComposerDrafts: composerSurface.queuedDrafts,
    queuedMessages,
    runningLabel: t('chat.running'),
    runtime,
    trace,
    workspaceRoots: workspaceBrowser.workspaceOverview?.workspaceRoots ?? [],
    hasOlderMessages,
    isLoadingOlderMessages,
    onLoadOlderMessages: loadOlderMessages,
  })
  const liveTraceSummary = toNullable(conversation.conversationState.liveTraceSummary)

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
  useEffect(() => {
    if (targetState?.workspace?.mode === 'worktree' && targetWorkspaceRoot) {
      mergeDevConsole({ iterationWorkspaceRoot: targetWorkspaceRoot })
    }
  }, [targetState?.workspace?.mode, targetWorkspaceRoot])

  const latestTraceTurnSummary = useMemo(
    () =>
      getLatestTraceTurnActivitySummary(trace, locale, undefined, runtime.connectionRetryAttempt),
    [locale, runtime.connectionRetryAttempt, trace]
  )
  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const isAwaitingInput = runtime.status === 'awaiting-input'
  const isAwaitingInteraction = isAwaitingConfirmation || isAwaitingInput
  const devControlBusy =
    isStreaming ||
    isExternalTaskRepairDispatching ||
    selfTarget.isMutating ||
    targetInspection.isInspecting
  const shouldShowTargetRuntimeOverlay =
    !!targetState && (targetState.status !== 'idle' || !!targetState.workspace || !!targetState.cwd)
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

  useDevConsoleVerificationLedgerEffect({
    activeSelfRun: activeSelfRun?.sessionId === currentSession.id ? activeSelfRun : null,
    latestVerification,
    latestVerificationFailed,
    recordedVerificationTraceIdsRef,
    selfIteration,
  })

  async function handleSendDevConsoleMessage(): Promise<void> {
    await composerSurface.control.input.input.onSend()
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
    browser: {
      workspace: workspaceBrowser.browserSurface,
      chrome: browserChrome,
      isWorkspaceMutating: workspaceBrowser.isWorkspaceMutating,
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
      control: composerSurface.control,
      restoreMessageToInput: composerSurface.restoreMessageToInput,
      submitAwaitingInput: composerSurface.submitAwaitingInput,
      isAwaitingInteraction,
      isAwaitingInput,
    },
    target: {
      state: targetState,
      workspaceRoot: targetWorkspaceRoot,
      worktreeGitSummary,
      activeSelfRun,
      isLive: targetIsLive,
      workspaceLock,
      formatTargetWatchdogStatus,
      formatTargetProcessStatus,
      diagnostic: targetDiagnostic,
      selfTarget,
      overlayStopPending: targetOverlayStopPending,
      handleStopTargetFromOverlay: devConsoleTargetRuntime.handleStopTargetFromOverlay,
      runtimeSnapshot: targetRuntimeSnapshot,
      shouldShowRuntimeOverlay: shouldShowTargetRuntimeOverlay,
    },
    chat: {
      currentSession,
      turnContexts,
      messages,
      queuedMessages,
      runtime,
      conversation,
      liveTraceSummary,
      resolveConfirmation,
      rewindToMessage,
      restoreContextView,
      dismissStickyDockItem,
    },
  }

  return snapshot
}

export type DevConsolePageSnapshot = ReturnType<typeof useDevConsolePageModel>
