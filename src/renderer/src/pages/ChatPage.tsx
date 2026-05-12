import type { ReactElement } from 'react'
import { useRendererPreferences, useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChatConfig, useChat, useChatPreflight } from '@/hooks/chat'
import {
  ChatBrowserWindowSurface,
  ChatDebugPaneSurface,
  ChatManualTestPrompts,
  ChatSessionPaneSurface,
  useChatPageComposerSurface,
} from '@/features/chat'
import { useChatBrowserWorkspaceSurface } from '@/hooks/chat/browser/useChatBrowserWorkspaceSurface'
import { useChatConversationViewModel } from '@/hooks/chat/conversation/useChatConversationViewModel'
import { useChatPageChromeState } from '@/hooks/chat/browser/useChatPageChromeState'
import { useChatPreflightNoticeToast } from '@/hooks/chat/conversation/useChatPreflightNoticeToast'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useI18n } from '@/i18n'

interface ChatPageProps {
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
  onBrowserLayoutActiveChange?: (active: boolean) => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

export function ChatPage({
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
  debugOpen = false,
  onDebugOpenChange,
}: ChatPageProps): ReactElement {
  const { t, locale } = useI18n()
  const { agentExperienceMode, skills } = useSystemConfig()
  const { debugFeaturesEnabled } = useRendererPreferences()
  const {
    isStreaming,
    messages,
    queuedMessages,
    runtime,
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    rewindToMessage,
    currentSession,
    setSessionTeamStrategy,
    setSessionModel,
    trace,
    conversationVersion,
    hasOlderMessages,
    isLoadingOlderMessages,
    loadOlderMessages,
  } = useChat()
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
  const { config, modelOptions, isSaving: isModelSaving } = useChatConfig()
  const workspaceRefreshKey = currentSession.workspaceVersion + conversationVersion
  const {
    overview: workspaceOverview,
    persistedWorkspace,
    isMutating: isWorkspaceMutating,
    enterBrowserSite,
    leaveBrowserSite,
  } = useSessionWorkspace(currentSession.id, workspaceRefreshKey)
  const browserSurface = useChatBrowserWorkspaceSurface({
    browserContext: workspaceOverview?.browserSiteContext ?? null,
    enterBrowserSite,
    leaveBrowserSite,
    persistedBrowserNavigationHistory: persistedWorkspace.browserNavigationHistory,
    persistedBrowserNavigationHistoryIndex: persistedWorkspace.browserNavigationHistoryIndex,
    persistedBrowserSiteUrls: persistedWorkspace.browserSiteUrls,
    sessionId: currentSession.id,
  })
  const { isBrowserLayoutActive } = browserSurface
  const chromeState = useChatPageChromeState({
    isBrowserLayoutActive,
    onBrowserLayoutActiveChange,
  })
  const composerSurface = useChatPageComposerSurface({
    agentExperienceMode,
    clearPreflightNotice,
    config,
    currentSession,
    isModelSaving,
    isStreaming,
    locale,
    manualTestPrompts: debugFeaturesEnabled ? ChatManualTestPrompts : undefined,
    messages,
    modelOptions,
    placeholder: t('chat.placeholder'),
    queuedMessages,
    runtime,
    sendMessage,
    setSessionModel,
    setSessionTeamStrategy,
    skills: skills.entries,
    stopStreaming,
    validateBeforeSend,
  })
  const conversationViewModel = useChatConversationViewModel({
    activeWorkspaceRoot: workspaceOverview?.activeWorkspaceRoot ?? null,
    billingModel: {
      provider: config.provider,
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
    workspaceRoots: workspaceOverview?.workspaceRoots ?? [],
    hasOlderMessages,
    isLoadingOlderMessages,
    onLoadOlderMessages: loadOlderMessages,
  })
  const chatPaneVariant = isBrowserLayoutActive ? 'side' : 'default'
  const chatPane = (
    <ChatSessionPaneSurface
      composerControl={composerSurface.control}
      composerDensity={chromeState.browserChatPopoutOpen ? 'compact' : 'default'}
      conversation={conversationViewModel.conversationState}
      isLanding={conversationViewModel.isLanding}
      scrollRef={conversationViewModel.scrollRef}
      sessionId={currentSession.id}
      workspaceVersion={currentSession.workspaceVersion}
      variant={chatPaneVariant}
      onOpenBrowserLink={browserSurface.openBrowserLink}
      onResolveConfirmation={(approved, rejectionMessage) => {
        void resolveConfirmation(approved, rejectionMessage)
      }}
      onSubmitInput={composerSurface.submitAwaitingInput}
      onRewindToMessage={async (messageId) => {
        const rewoundMessage = await rewindToMessage(messageId)
        await composerSurface.restoreMessageToInput(rewoundMessage)
      }}
    />
  )
  const debugPane = debugOpen ? (
    <ChatDebugPaneSurface
      open={debugOpen}
      onOpenChange={onDebugOpenChange}
      turnContexts={currentSession.turnContexts}
    />
  ) : undefined

  return (
    <ChatBrowserWindowSurface
      browserSurface={browserSurface}
      chatPane={chatPane}
      chromeState={chromeState}
      debugPane={debugPane}
      isWorkspaceMutating={isWorkspaceMutating}
    />
  )
}
