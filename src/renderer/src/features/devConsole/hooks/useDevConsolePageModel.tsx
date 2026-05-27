/**
 * Dev Console 页面 model：外部任务观察、内部 AI debug chat、外部指令轨迹与运行账本；布局由 `DevConsolePagePresentation` 消费 context。
 */
import { useEffect, useMemo, useRef } from 'react'

import { normalizeTeamStepCount } from '@shared/constants/steps'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { ChatPromptFeatureId } from '@shared/types'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChat, useChatConfig } from '@hooks/chat'
import { useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'
import { useChatConversationViewModel } from '@hooks/chat/conversation/useChatConversationViewModel'
import type { ChatComposerSubmission } from '@hooks/chat/runtime/models/chatTypes'
import { useDraggableOverlay } from '@hooks/ui/useDraggableOverlay'
import { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import { getLatestTraceTurnActivitySummary } from '@utils/chat/chatTrace.utils'
import {
  agentSurfaceWorkspaceRefreshKey,
  useAgentSurfaceComposer,
  useAgentSurfacePreflight,
  useAgentSurfaceWorkspaceBrowser,
} from '@/features/agentSurface'
import { buildChatManualTestPrompts } from '@/features/chat/models/chatManualTestPrompts'
import { buildDevConsoleBackgroundConsoleItems } from '@/features/devConsole/buildDevConsoleBackgroundConsoleItems'
import { useAiManagerHistory } from '@/features/devConsole/hooks/useAiManagerHistory'
import { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import { useDevConsoleVerificationLedgerEffect } from '@/features/devConsole/hooks/useDevConsoleVerificationLedgerEffect'
import { useDevelopmentWorkspaceLock } from '@/features/devConsole/hooks/useDevelopmentWorkspaceLock'
import { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import { useSelfIterationSupervisorEventStream } from '@/features/devConsole/hooks/useSelfIterationSupervisorEventStream'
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

const BrowserWorkspacePromptFeatureId = 'browser' satisfies ChatPromptFeatureId
const BrowserWorkspaceLockedPromptFeatures: ChatPromptFeatureId[] = [BrowserWorkspacePromptFeatureId]
const EmptyLockedPromptFeatures: ChatPromptFeatureId[] = []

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
  const { translateThinkingBlock } = chatRuntime
  const {
    setSessionAgentExperienceMode,
    setSessionModelSelection,
    setSessionPermissionApprovalMode,
    setSessionThinkingDepth,
    setSessionToolSurfaceProfile,
    setSessionRunProfile,
  } = chatRuntime
  const agentExperienceMode = currentSession.agentExperienceMode
  const globalRunMaxSteps =
    agentExperienceMode === 'team' ? teamModel.teamMaxSteps : execution.maxSteps
  const { clearPreflightNotice, validateBeforeSend } = useAgentSurfacePreflight({
    runtimeStatus: runtime.status,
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
  const workspaceRefreshKey = agentSurfaceWorkspaceRefreshKey(
    currentSession.workspaceVersion,
    conversationVersion
  )
  const workspaceBrowser = useAgentSurfaceWorkspaceBrowser({
    sessionId: currentSession.id,
    workspaceRefreshKey,
  })
  const browserChrome = useChatPageChromeState({
    isBrowserLayoutActive: workspaceBrowser.browserSurface.isBrowserLayoutActive,
    onBrowserLayoutActiveChange,
  })
  const isBrowserLayoutActive = workspaceBrowser.browserSurface.isBrowserLayoutActive
  const lockedPromptFeatures = isBrowserLayoutActive
    ? BrowserWorkspaceLockedPromptFeatures
    : EmptyLockedPromptFeatures
  const sendDevConsoleSubmission = async (submission: ChatComposerSubmission): Promise<void> => {
    await sendMessage({
      ...submission,
      developerContext: submission.developerContext ?? 'self-iteration-workbench',
      maxSteps: devConsoleMaxSteps,
    })
  }
  const manualTestPrompts = useMemo(
    () => (optionalWhenLazy(debugFeaturesEnabled, () => buildChatManualTestPrompts(t))),
    [debugFeaturesEnabled, t]
  )
  const composerSurface = useAgentSurfaceComposer({
    agentExperienceMode,
    clearPreflightNotice,
    config,
    currentSession,
    isModelSaving,
    isStreaming,
    locale,
    lockedPromptFeatures,
    manualTestPrompts,
    messages,
    placeholder: t('chat.placeholder'),
    providerRuntimeConfigs: modelProvider.providerRuntimeConfigs,
    queuedMessages,
    runtime,
    sendMessage: sendDevConsoleSubmission,
    agentSurfaceId: 'dev-console',
    developerContext: 'self-iteration-workbench',
    setSessionModelSelection,
    setSessionAgentExperienceMode,
    setSessionPermissionApprovalMode,
    setSessionThinkingDepth,
    setSessionToolSurfaceProfile,
    setSessionRunProfile,
    skills: skills.config.entries,
    stopStreaming,
    validateBeforeSend,
  })
  const composerPromptFeatures = composerSurface.control.input.features?.promptFeatures ?? []
  const setComposerPromptFeatures = composerSurface.control.input.features?.onPromptFeaturesChange
  const wasBrowserLayoutActiveRef = useRef(isBrowserLayoutActive)

  useEffect(() => {
    if (!setComposerPromptFeatures) {
      wasBrowserLayoutActiveRef.current = isBrowserLayoutActive
      return
    }

    const hasBrowserPlugin = composerPromptFeatures.includes(BrowserWorkspacePromptFeatureId)
    if (isBrowserLayoutActive) {
      if (!hasBrowserPlugin) {
        setComposerPromptFeatures([...composerPromptFeatures, BrowserWorkspacePromptFeatureId])
      }
      wasBrowserLayoutActiveRef.current = true
      return
    }

    if (wasBrowserLayoutActiveRef.current && hasBrowserPlugin) {
      setComposerPromptFeatures(
        composerPromptFeatures.filter((feature) => feature !== BrowserWorkspacePromptFeatureId)
      )
    }

    wasBrowserLayoutActiveRef.current = false
  }, [composerPromptFeatures, isBrowserLayoutActive, setComposerPromptFeatures])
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
  const latestVerification = useMemo(() => getLatestVerificationEvidence(trace), [trace])
  const latestVerificationFailed = isFailedVerificationEvidence(latestVerification)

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
    isExternalTaskRepairDispatching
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
        latestTraceTurnSummary,
        latestExternalTaskDecision,
        isStreaming,
        selfIterationEvents: selfIteration.events,
      }),
    [
      t,
      isStreaming,
      latestTraceTurnSummary,
      latestExternalTaskDecision,
      selfIteration.events,
    ]
  )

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
      activeSelfRun,
      workspaceLock,
    },
    chat: {
      currentSession,
      turnContexts,
      messages,
      queuedMessages,
      runtime,
      conversation,
      resolveConfirmation,
      rewindToMessage,
      translateThinkingBlock,
      restoreContextView,
      dismissStickyDockItem,
    },
  }

  return snapshot
}

export type DevConsolePageSnapshot = ReturnType<typeof useDevConsolePageModel>
