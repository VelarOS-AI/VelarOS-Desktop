/**
 * 开发工作台页面 model：内部 AI debug chat、运行/验证账本；布局由 `DevWorkbenchPagePresentation` 消费 context。
 */
import { useEffect, useMemo, useRef } from 'react'

import type { ChatPromptFeatureId } from '@velaros/core/types'
import { useRendererPreferences, useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useChatConfig } from '@hooks/chat/config/useChatConfig'
import { useChat } from '@hooks/chat/runtime/hooks/useChat'
import { useChatPageChromeState } from '@hooks/chat/browser/useChatPageChromeState'
import { useChatConversationViewModel } from '@hooks/chat/conversation/useChatConversationViewModel'
import { useChatExecutionDvdReplay } from '@hooks/chat/replay/useChatExecutionDvdReplay'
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
import { resolveAgentSurfaceComposerCapabilities } from '@/features/agentSurface/models/agentSurfaceComposerCapabilities'
import { buildChatManualTestPrompts } from '@/features/chat/models/chatManualTestPrompts'
import { buildDevWorkbenchBackgroundConsoleItems } from '@/features/devWorkbench/buildDevWorkbenchBackgroundConsoleItems'
import {
  getLatestVerificationEvidence,
  isFailedVerificationEvidence,
  summarizeVerificationEvidence,
} from '@/features/devWorkbench/devWorkbench/devWorkbenchVerification'
import { useDevelopmentWorkspaceLock } from '@/features/devWorkbench/hooks/useDevelopmentWorkspaceLock'
import { useDevWorkbenchLedger } from '@/features/devWorkbench/hooks/useDevWorkbenchLedger'
import { useDevWorkbenchLocalState } from '@/features/devWorkbench/hooks/useDevWorkbenchLocalState'
import { useDevWorkbenchVerificationLedgerEffect } from '@/features/devWorkbench/hooks/useDevWorkbenchVerificationLedgerEffect'
import { DEV_WORKBENCH_TOPBAR_CONTROLS_ID } from '@/features/devWorkbench/models/devWorkbenchTopBar'
import { rendererIpc } from '@/ipc'

const BrowserWorkspacePromptFeatureId = 'browser' satisfies ChatPromptFeatureId
const BrowserWorkspaceLockedPromptFeatures: ChatPromptFeatureId[] = [
  BrowserWorkspacePromptFeatureId,
]
const EmptyLockedPromptFeatures: ChatPromptFeatureId[] = []

export interface DevWorkbenchPageProps {
  debugOpen?: boolean
  onBrowserLayoutActiveChange?: (active: boolean) => void
  onDebugOpenChange?: (open: boolean) => void
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
}

export function useDevWorkbenchPageModel({
  debugOpen = false,
  onBrowserLayoutActiveChange,
  onDebugOpenChange,
  onOpenSettingsLocation,
}: DevWorkbenchPageProps) {
  const { t, locale, messageLatest } = useStableGlobalMessageTranslate()
  const { modelProvider, skills } = useSystemConfig()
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
    setSessionModelSelection,
    setSessionPermissionApprovalMode,
    setSessionAutoMemoryEnabled,
    setSessionGoalMode,
    setSessionPureChatMode,
    setSessionWebSearchEnabled,
    setSessionWorkspaceSandboxEnabled,
    setSessionRunProfile,
  } = chatRuntime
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

  const [localState, mergeLocalState, localRefs] = useDevWorkbenchLocalState(currentSession.id)
  const { iterationWorkspaceRoot, topBarControlsHost, backgroundConsoleOpen, runLedgerOpen } =
    localState
  const { recordedVerificationTraceIdsRef } = localRefs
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
  const sendDevWorkbenchSubmission = async (submission: ChatComposerSubmission): Promise<void> => {
    await sendMessage({
      ...submission,
      developerContext: submission.developerContext ?? 'dev-workbench',
    })
  }
  const manualTestPrompts = useMemo(
    () => optionalWhenLazy(debugFeaturesEnabled, () => buildChatManualTestPrompts(t)),
    [debugFeaturesEnabled, t]
  )
  const composerSurface = useAgentSurfaceComposer({
    composerCapabilities: resolveAgentSurfaceComposerCapabilities('dev-workbench'),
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
    sendMessage: sendDevWorkbenchSubmission,
    agentSurfaceId: 'dev-workbench',
    developerContext: 'dev-workbench',
    setSessionModelSelection,
    setSessionPermissionApprovalMode,
    setSessionAutoMemoryEnabled,
    setSessionGoalMode,
    setSessionPureChatMode,
    setSessionWebSearchEnabled,
    setSessionWorkspaceSandboxEnabled,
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

  useEffect(() => {
    if (isBrowserLayoutActive) return

    composerSurface.clearBrowserElementSelections()
  }, [composerSurface.clearBrowserElementSelections, isBrowserLayoutActive])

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
  const dvdReplay = useChatExecutionDvdReplay({
    sessionId: currentSession.id,
    refreshKey: conversationVersion,
  })
  const replaySession = dvdReplay.replayState?.session ?? currentSession
  const replayConversation = useChatConversationViewModel({
    activeWorkspaceRoot: toNullable(workspaceBrowser.workspaceOverview?.activeWorkspaceRoot),
    billingModel: {
      provider: currentSession.selectedProvider ?? config.provider,
      model: currentSession.selectedModel || config.model,
    },
    currentSession: replaySession,
    isStreaming: dvdReplay.replayState?.status === 'playing',
    locale,
    messages: replaySession.messages,
    queuedComposerDrafts: [],
    queuedMessages: [],
    runningLabel: t('chat.executionDvdPlaying'),
    runtime: replaySession.runtime,
    trace: replaySession.trace,
    workspaceRoots: workspaceBrowser.workspaceOverview?.workspaceRoots ?? [],
    hasOlderMessages: false,
    isLoadingOlderMessages: false,
  })
  const getDvdAction = useMemo(
    () => (message: (typeof messages)[number]) =>
      dvdReplay.canPlayMessage(message)
        ? {
            label: t('chat.executionDvdPlay'),
            disabled: dvdReplay.active,
            onPlay: dvdReplay.openForMessage,
          }
        : null,
    [dvdReplay.active, dvdReplay.canPlayMessage, dvdReplay.openForMessage, t]
  )
  const activeRoot = workspaceLock.activeRoot ?? workspaceLock.developmentRoot
  const lockedWorkspaceRoot = workspaceLock.developmentRoot ?? activeRoot
  const ledger = useDevWorkbenchLedger({
    sessionId: currentSession.id,
    workspaceRoot: lockedWorkspaceRoot,
    runtimeStatus: runtime.status,
    runtimePhase: runtime.teamPhase,
    trace,
    scope: 'workspace',
    syncRuntime: false,
  })
  const activeRun = ledger.activeRun
  const latestVerification = useMemo(() => getLatestVerificationEvidence(trace), [trace])
  const latestVerificationFailed = isFailedVerificationEvidence(latestVerification)
  const latestVerificationLabel = latestVerification
    ? summarizeVerificationEvidence(latestVerification)
    : null

  const latestTraceTurnSummary = useMemo(
    () =>
      getLatestTraceTurnActivitySummary(trace, locale, undefined, runtime.connectionRetryAttempt),
    [locale, runtime.connectionRetryAttempt, trace]
  )
  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const isAwaitingInput = runtime.status === 'awaiting-input'
  const isAwaitingInteraction = isAwaitingConfirmation || isAwaitingInput
  const devControlBusy = isStreaming

  const toggleRunLedger = (): void => {
    mergeLocalState((prev) => ({
      runLedgerOpen: !prev.runLedgerOpen,
    }))
  }

  const backgroundConsoleItems = useMemo(
    () =>
      buildDevWorkbenchBackgroundConsoleItems({
        translate: t,
        latestTraceTurnSummary,
        isStreaming,
        devWorkbenchEvents: ledger.events,
      }),
    [t, isStreaming, latestTraceTurnSummary, ledger.events]
  )

  useDevWorkbenchVerificationLedgerEffect({
    activeSelfRun: activeRun?.sessionId === currentSession.id ? activeRun : null,
    latestVerification,
    latestVerificationFailed,
    recordedVerificationTraceIdsRef,
    devWorkbench: ledger,
  })

  async function handleSendDevWorkbenchMessage(): Promise<void> {
    await composerSurface.control.input.input.onSend()
  }

  useEffect(() => {
    mergeLocalState({
      topBarControlsHost: document.getElementById(DEV_WORKBENCH_TOPBAR_CONTROLS_ID),
    })
  }, [mergeLocalState])

  return {
    chrome: {
      debugOpen,
      onDebugOpenChange,
      mergeDevWorkbench: mergeLocalState,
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
    runLedger: {
      activeRun,
      events: ledger.events,
      latestVerificationLabel,
      latestVerificationFailed,
      open: runLedgerOpen,
      toggle: toggleRunLedger,
    },
    runControls: {
      isStreaming,
      devControlBusy,
      handleSendDevWorkbenchMessage,
      handleStopDevWorkbenchRun: stopStreaming,
    },
    composer: {
      control: composerSurface.control,
      restoreMessageToInput: composerSurface.restoreMessageToInput,
      submitAwaitingInput: composerSurface.submitAwaitingInput,
      isAwaitingInteraction,
      isAwaitingInput,
    },
    target: {
      activeSelfRun: activeRun,
      workspaceLock,
    },
    chat: {
      conversationVersion,
      currentSession,
      turnContexts,
      messages,
      queuedMessages,
      runtime,
      conversation,
      replayConversation,
      dvdReplay: {
        ...dvdReplay,
        getDvdAction,
      },
      resolveConfirmation,
      rewindToMessage,
      translateThinkingBlock,
      restoreContextView,
      dismissStickyDockItem,
    },
  }
}

export type DevWorkbenchPageSnapshot = ReturnType<typeof useDevWorkbenchPageModel>
