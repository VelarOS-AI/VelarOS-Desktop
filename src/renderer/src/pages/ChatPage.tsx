import React, { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import useSetState from 'ahooks/lib/useSetState'
import { ExternalLink, MessageSquare, X } from 'lucide-react'
import type { ChatPromptFeatureId, TeamStrategy } from '@shared/types'
import {
  BROWSER_TOPBAR_CONTROLS_ID,
  BrowserHeaderControls,
  BrowserWorkspaceStage,
  ChatComposer,
  ChatConversationPane,
  ChatLandingPane,
  ChatWindow,
  useBrowserPageStage,
} from '@/components/chat'
import { IconButton } from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import { useChatConfig } from '@/hooks/chat'
import { useChat } from '@/hooks/chat'
import { useChatPreflight } from '@/hooks/chat'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useI18n } from '@/i18n'
import { useScrollToBottom } from '@/hooks/ui/useScrollToBottom'
import styles from '@/styles/ChatWindow.module.css'
import { buildComposerMessage } from '@/utils/chatComposer.utils'
import { getLiveTraceSummary } from '@/utils/chatTrace.utils'
import { buildComposerModelOptions } from '@/utils/modelOptions.utils'
import { formatWorkspacePathForDisplay, resolveWorkspacePath } from '@/utils/workspacePath.utils'

interface ChatPageProps {
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
  onBrowserLayoutActiveChange?: (active: boolean) => void
}

const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'
const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>([
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'browser',
  'widget',
])

export function ChatPage({
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
}: ChatPageProps): React.ReactElement {
  const { t, locale } = useI18n()
  const [showSessionTransition, setShowSessionTransition] = useState(false)
  const [browserTopBarControlsHost, setBrowserTopBarControlsHost] = useState<HTMLElement | null>(
    null
  )
  const [browserChatPopoutOpen, setBrowserChatPopoutOpen] = useState(false)
  const { agentExperienceMode } = useSystemConfig()
  const {
    isStreaming,
    messages,
    queuedMessages,
    runtime,
    sendMessage,
    resolveConfirmation,
    stopStreaming,
    currentSession,
    setSessionTeamStrategy,
    setSessionModel,
    trace,
    executionGraph,
    conversationVersion,
  } = useChat()
  const { preflightNotice, preflightFocus, clearPreflightNotice, validateBeforeSend } =
    useChatPreflight(runtime.status)
  const [draft, setDraft] = useSetState({
    input: '',
    files: [] as File[],
    promptFeatures: [] as ChatPromptFeatureId[],
  })
  const message = useGlobalMessage()
  const { config, modelOptions, isSaving: isModelSaving } = useChatConfig()
  const workspaceRefreshKey = currentSession.workspaceVersion + conversationVersion
  const { overview: workspaceOverview, refresh: refreshWorkspaceOverview } = useSessionWorkspace(
    currentSession.id,
    workspaceRefreshKey
  )
  const browserContext = workspaceOverview?.browserSiteContext ?? null
  const isBrowserLayoutActive = !!browserContext
  const browserStage = useBrowserPageStage({
    sessionId: currentSession.id,
    browserContext,
    onExit: refreshWorkspaceOverview,
  })

  useEffect(() => {
    const handlePromptFeaturesEnabled = (event: Event): void => {
      if (!(event instanceof CustomEvent)) {
        return
      }

      if (event.detail?.sessionId !== currentSession.id) {
        return
      }

      const promptFeatures = Array.isArray(event.detail?.promptFeatures)
        ? event.detail.promptFeatures.filter(
            (feature: unknown): feature is ChatPromptFeatureId =>
              typeof feature === 'string' &&
              PluginPromptFeatureIds.has(feature as ChatPromptFeatureId)
          )
        : []

      if (!promptFeatures.length) {
        return
      }

      setDraft((previous) => ({
        promptFeatures: [...new Set([...previous.promptFeatures, ...promptFeatures])],
      }))
    }

    window.addEventListener(PromptFeaturesEnabledEventName, handlePromptFeaturesEnabled)
    return () =>
      window.removeEventListener(PromptFeaturesEnabledEventName, handlePromptFeaturesEnabled)
  }, [currentSession.id, setDraft])

  const lastMessage = messages.last
  const lastBlock = lastMessage?.blocks.last
  const lastQueuedMessage = queuedMessages.last
  const scrollKey = [
    currentSession.id,
    messages.length,
    lastMessage?.id ?? '',
    lastMessage?.blocks.length ?? 0,
    lastBlock?.type ?? '',
    lastBlock?.type === 'text' || lastBlock?.type === 'thinking' ? lastBlock.text.length : '',
    queuedMessages.length,
    lastQueuedMessage?.id ?? '',
    runtime.status,
    runtime.awaitingInputQuestion ?? '',
    runtime.awaitingConfirmationMessage ?? '',
  ].join(':')
  const scrollRef = useScrollToBottom<HTMLDivElement>(scrollKey)
  const formatTracePathForDisplay = (path: string): string =>
    formatWorkspacePathForDisplay(
      resolveWorkspacePath(path, workspaceOverview?.activeWorkspaceRoot ?? null),
      workspaceOverview?.workspaceRoots ?? []
    )
  const liveTraceSummary = getLiveTraceSummary(trace, locale, formatTracePathForDisplay)
  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const isAwaitingInput = runtime.status === 'awaiting-input'
  const isAwaitingInteraction = isAwaitingConfirmation || isAwaitingInput
  const teamStrategyOptions = [
    { value: 'fast' as const, label: t('settings.teamStrategyFast') },
    { value: 'balanced' as const, label: t('settings.teamStrategyBalanced') },
    { value: 'deep' as const, label: t('settings.teamStrategyDeep') },
  ] satisfies Array<{ value: TeamStrategy; label: string }>

  async function handleSend(nextDraft?: { value?: string; files?: File[] }): Promise<void> {
    const input = nextDraft?.value ?? draft.input
    const files = nextDraft?.files ?? draft.files

    if (input.isBlank && files.isEmpty) {
      return
    }

    const submission = {
      ...(await buildComposerMessage(input, files, locale)),
      promptFeatures: draft.promptFeatures,
    }
    if (
      submission.displayText.isBlank &&
      submission.attachments.isEmpty &&
      submission.serialized.textBlocks.isEmpty
    ) {
      return
    }

    const canProceed = await validateBeforeSend()
    if (!canProceed) {
      return
    }

    setDraft({
      input: '',
      files: [],
    })
    clearPreflightNotice()
    await sendMessage(submission)
  }

  async function handleAwaitingInputSubmit(answer: string): Promise<void> {
    const submission = await buildComposerMessage(answer, [], locale)

    clearPreflightNotice()
    await sendMessage(submission)
  }

  useEffect(() => {
    const handleWidgetPrompt = (event: Event): void => {
      const prompt =
        event instanceof CustomEvent && typeof event.detail?.prompt === 'string'
          ? event.detail.prompt.trim()
          : ''

      if (prompt.isBlank) {
        return
      }

      if (isAwaitingInteraction) {
        setDraft({ input: prompt, files: [] })
        return
      }

      void (async () => {
        const submission = await buildComposerMessage(prompt, [], locale)
        const canProceed = await validateBeforeSend()
        if (!canProceed) {
          setDraft({ input: prompt, files: [] })
          return
        }

        clearPreflightNotice()
        await sendMessage(submission)
      })()
    }

    window.addEventListener('velaros:widget-prompt', handleWidgetPrompt)
    return () => window.removeEventListener('velaros:widget-prompt', handleWidgetPrompt)
  }, [
    clearPreflightNotice,
    isAwaitingInteraction,
    isStreaming,
    locale,
    sendMessage,
    setDraft,
    validateBeforeSend,
  ])

  useEffect(() => {
    if (!isAwaitingInput || draft.files.isEmpty) {
      return
    }

    setDraft({ files: [] })
  }, [draft.files.length, isAwaitingInput, setDraft])

  const streamingAssistantMessage =
    isStreaming && messages.last?.role === 'assistant' ? messages.last : undefined
  const hasStreamingThinkingBlock =
    streamingAssistantMessage?.blocks.some((block) => block.type === 'thinking') ?? false
  const composerModelOptions = useMemo(
    () =>
      buildComposerModelOptions({
        provider: config.provider,
        defaultModel: config.model,
        selectedModel: currentSession.selectedModel,
        options: modelOptions,
      }),
    [config.model, config.provider, currentSession.selectedModel, modelOptions]
  )
  const composerSelector =
    agentExperienceMode === 'team-agent'
      ? {
          label: t('settings.teamStrategyLabel'),
          value: currentSession.teamStrategy,
          options: teamStrategyOptions,
          disabled: isStreaming || isAwaitingInteraction,
          onChange: (strategy: string) => {
            setSessionTeamStrategy(strategy as TeamStrategy)
          },
        }
      : agentExperienceMode === 'direct-model' && !!composerModelOptions.length
        ? {
            label: t('chat.selectModel'),
            value: currentSession.selectedModel || config.model,
            options: composerModelOptions,
            disabled: isStreaming || isModelSaving || isAwaitingInteraction,
            onChange: (model: string) => {
              setSessionModel(model, config.model)
            },
          }
        : undefined
  const composerControl = {
    input: {
      value: draft.input,
      files: draft.files,
      promptFeatures: draft.promptFeatures,
      placeholder: t('chat.placeholder'),
      disabled: isAwaitingInteraction,
      isStreaming,
      onValueChange: (input: string) => setDraft({ input }),
      onFilesChange: isAwaitingInput ? undefined : (files: File[]) => setDraft({ files }),
      onPromptFeaturesChange: (promptFeatures: ChatPromptFeatureId[]) =>
        setDraft({ promptFeatures }),
      onSend: handleSend,
      onStop: stopStreaming,
    },
    selector: composerSelector,
  }
  const composer = <ChatComposer control={composerControl} />

  useEffect(() => {
    if (!preflightNotice) {
      return
    }

    message.open({
      title: preflightNotice.title,
      description: preflightNotice.description,
      tone: preflightNotice.tone === 'warning' ? 'warning' : 'error',
      showClose: true,
      actionLabel: t('chat.openModelSettings'),
      onAction: () => onOpenSettingsLocation?.('model', preflightFocus),
      onClose: clearPreflightNotice,
    })
  }, [clearPreflightNotice, message, onOpenSettingsLocation, preflightFocus, preflightNotice, t])

  useEffect(() => {
    let raf1 = 0
    let raf2 = 0

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        setShowSessionTransition(true)
      })
    })

    return () => {
      window.cancelAnimationFrame(raf1)
      window.cancelAnimationFrame(raf2)
    }
  }, [])

  useEffect(() => {
    setBrowserTopBarControlsHost(document.getElementById(BROWSER_TOPBAR_CONTROLS_ID))
  }, [])

  useEffect(() => {
    onBrowserLayoutActiveChange?.(isBrowserLayoutActive)
  }, [isBrowserLayoutActive, onBrowserLayoutActiveChange])

  useEffect(() => {
    if (!isBrowserLayoutActive) {
      setBrowserChatPopoutOpen(false)
    }
  }, [isBrowserLayoutActive])

  const isLanding = messages.isEmpty && queuedMessages.isEmpty && !isStreaming
  const chatPaneVariant = isBrowserLayoutActive ? 'side' : 'default'
  const chatPane = isLanding ? (
    <ChatLandingPane
      sessionId={currentSession.id}
      workspaceVersion={currentSession.workspaceVersion}
      composer={composer}
      variant={chatPaneVariant}
    />
  ) : (
    <ChatConversationPane
      conversation={{
        sessionId: currentSession.id,
        messages,
        queuedMessages,
        messageRunMarkers: currentSession.messageRunMarkers,
        turnContexts: currentSession.turnContexts,
        runtime,
        isStreaming,
        streamingAssistantMessageId: streamingAssistantMessage?.id,
        hasStreamingThinkingBlock,
        liveTraceSummary,
        runningLabel: t('chat.running'),
        activeWorkspaceRoot: workspaceOverview?.activeWorkspaceRoot ?? null,
        workspaceRoots: workspaceOverview?.workspaceRoots ?? [],
        billingModel: {
          provider: config.provider,
          model: currentSession.selectedModel || config.model,
        },
      }}
      composer={composer}
      scrollRef={scrollRef}
      variant={chatPaneVariant}
      onResolveConfirmation={(approved, rejectionMessage) => {
        void resolveConfirmation(approved, rejectionMessage)
      }}
      onSubmitInput={handleAwaitingInputSubmit}
    />
  )
  const mainPane = isBrowserLayoutActive ? (
    <BrowserWorkspaceStage
      viewportRef={browserStage.viewportRef}
      presentationError={browserStage.presentationError}
    />
  ) : (
    chatPane
  )
  const browserSidePane =
    isBrowserLayoutActive && !browserChatPopoutOpen ? (
      <section className={styles.browserSideChatPanel} aria-label={t('browser.linkedChat')}>
        <header className={styles.browserSideChatHeader}>
          <div className={styles.browserSideChatTitle}>
            <MessageSquare size={14} strokeWidth={1.8} />
            <span>{t('browser.linkedChat')}</span>
          </div>
          <IconButton
            label={t('browser.openLinkedChatWindow')}
            size="icon-sm"
            variant="ghost"
            className={styles.browserSideChatAction}
            onClick={() => setBrowserChatPopoutOpen(true)}
          >
            <ExternalLink size={14} strokeWidth={1.8} />
          </IconButton>
        </header>
        <div className={styles.browserSideChatBody}>{chatPane}</div>
      </section>
    ) : undefined
  const browserChatPopout =
    isBrowserLayoutActive && browserChatPopoutOpen ? (
      <section
        className={styles.browserChatPopout}
        role="dialog"
        aria-label={t('browser.linkedChatWindow')}
      >
        <header className={styles.browserChatPopoutHeader}>
          <div className={styles.browserSideChatTitle}>
            <MessageSquare size={14} strokeWidth={1.8} />
            <span>{t('browser.linkedChatWindow')}</span>
          </div>
          <IconButton
            label={t('browser.closeLinkedChatWindow')}
            size="icon-sm"
            variant="ghost"
            className={styles.browserSideChatAction}
            onClick={() => setBrowserChatPopoutOpen(false)}
          >
            <X size={14} strokeWidth={1.8} />
          </IconButton>
        </header>
        <div className={styles.browserChatPopoutBody}>{chatPane}</div>
      </section>
    ) : null
  const browserHeaderControls =
    isBrowserLayoutActive && browserTopBarControlsHost
      ? createPortal(<BrowserHeaderControls controller={browserStage} />, browserTopBarControlsHost)
      : null

  return (
    <>
      {browserHeaderControls}
      <ChatWindow
        mainPane={mainPane}
        sidePane={browserSidePane}
        overlay={
          <>
            <div
              className={`${styles.sessionTransitionOverlay} ${
                showSessionTransition ? styles.sessionTransitionOverlayActive : ''
              }`.trim()}
              aria-hidden="true"
            />
            {browserChatPopout}
          </>
        }
      />
    </>
  )
}
