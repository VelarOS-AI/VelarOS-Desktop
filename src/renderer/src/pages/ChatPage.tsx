import React, { useEffect, useState } from 'react'
import useSetState from 'ahooks/lib/useSetState'
import { Button } from '@/components/ui'
import type { TeamStrategy } from '@shared/types'
import {
  BrowserWorkspaceStage,
  BrowserWorkspacePanel,
  ChatComposer,
  ChatConversationPane,
  ChatLandingPane,
  ChatWindow,
} from '@/components/chat'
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

interface ChatPageProps {
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
}

export function ChatPage({ onOpenSettingsLocation }: ChatPageProps): React.ReactElement {
  const { t, locale } = useI18n()
  const [showSessionTransition, setShowSessionTransition] = useState(false)
  const { agentExperienceMode } = useSystemConfig()
  const {
    isStreaming,
    messages,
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
  })
  const message = useGlobalMessage()
  const { config, modelOptions, isSaving: isModelSaving } = useChatConfig()
  const workspaceRefreshKey = currentSession.workspaceVersion + conversationVersion
  const { overview: workspaceOverview } = useSessionWorkspace(currentSession.id, workspaceRefreshKey)
  const isBrowserLayoutActive = !!workspaceOverview?.browserSiteContext

  const lastMessage = messages.last
  const lastBlock = lastMessage?.blocks.last
  const scrollKey = [
    currentSession.id,
    messages.length,
    lastMessage?.id ?? '',
    lastMessage?.blocks.length ?? 0,
    lastBlock?.type ?? '',
    lastBlock?.type === 'text' || lastBlock?.type === 'thinking' ? lastBlock.text.length : '',
  ].join(':')
  const scrollRef = useScrollToBottom<HTMLDivElement>(scrollKey)
  const liveTraceSummary = getLiveTraceSummary(trace, locale)
  const isAwaitingConfirmation = runtime.status === 'awaiting-confirmation'
  const isAwaitingInput = runtime.status === 'awaiting-input'
  const teamStrategyOptions = [
    { value: 'fast' as const, label: t('settings.teamStrategyFast') },
    { value: 'balanced' as const, label: t('settings.teamStrategyBalanced') },
    { value: 'deep' as const, label: t('settings.teamStrategyDeep') },
  ] satisfies Array<{ value: TeamStrategy; label: string }>

  const confirmationActions = isAwaitingConfirmation ? (
    <>
      <Button
        type="button"
        size="sm"
        variant="outline"
        onClick={() => {
          void resolveConfirmation(false)
        }}
      >
        {t('common.reject')}
      </Button>
      <Button
        type="button"
        size="sm"
        onClick={() => {
          void resolveConfirmation(true)
        }}
      >
        {t('common.approve')}
      </Button>
    </>
  ) : undefined

  async function handleSend(): Promise<void> {
    if (draft.input.isBlank && draft.files.isEmpty) {
      return
    }

    const submission = await buildComposerMessage(draft.input, draft.files, locale)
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

  async function handleBrowserPrompt(prompt: string): Promise<boolean> {
    if (prompt.trim().length === 0) {
      return false
    }

    const canProceed = await validateBeforeSend()
    if (!canProceed) {
      return false
    }

    const submission = await buildComposerMessage(prompt, [], locale)
    clearPreflightNotice()
    await sendMessage(submission)
    return true
  }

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
  const composerSelector =
    agentExperienceMode === 'team-agent'
      ? {
          label: t('settings.teamStrategyLabel'),
          value: currentSession.teamStrategy,
          options: teamStrategyOptions,
          disabled: isStreaming || isAwaitingConfirmation,
          onChange: (strategy: string) => {
            setSessionTeamStrategy(strategy as TeamStrategy)
          },
        }
      : agentExperienceMode === 'direct-model' && !!modelOptions.length
        ? {
            label: t('chat.selectModel'),
            value: currentSession.selectedModel || config.model,
            options: modelOptions,
            disabled: isStreaming || isModelSaving,
            onChange: (model: string) => {
              setSessionModel(model, config.model)
            },
          }
        : undefined
  const composerControl = {
    input: {
      value: draft.input,
      files: draft.files,
      placeholder: t('chat.placeholder'),
      disabled: isAwaitingConfirmation,
      isStreaming,
      onValueChange: (input: string) => setDraft({ input }),
      onFilesChange: isAwaitingInput ? undefined : (files: File[]) => setDraft({ files }),
      onSend: handleSend,
      onStop: stopStreaming,
    },
    selector: composerSelector,
    bottomSlot: isAwaitingConfirmation ? confirmationActions : undefined,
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

  const isLanding = messages.isEmpty && !isStreaming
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
        messageRunMarkers: currentSession.messageRunMarkers,
        runtime,
        isStreaming,
        streamingAssistantMessageId: streamingAssistantMessage?.id,
        hasStreamingThinkingBlock,
        liveTraceSummary,
        executionGraph,
        runningLabel: t('chat.running'),
      }}
      composer={composer}
      scrollRef={scrollRef}
      variant={chatPaneVariant}
    />
  )
  const mainPane = isBrowserLayoutActive ? (
    <BrowserWorkspaceStage
      sessionId={currentSession.id}
      refreshKey={workspaceRefreshKey}
      disabled={isStreaming || isAwaitingConfirmation || isAwaitingInput}
      onSubmitBrowserPrompt={handleBrowserPrompt}
    />
  ) : (
    chatPane
  )

  return (
    <ChatWindow
      mainPane={mainPane}
      sidePane={
        isBrowserLayoutActive ? (
          chatPane
        ) : (
          <BrowserWorkspacePanel
            sessionId={currentSession.id}
            refreshKey={workspaceRefreshKey}
            disabled={isStreaming || isAwaitingConfirmation || isAwaitingInput}
            onSubmitBrowserPrompt={handleBrowserPrompt}
          />
        )
      }
      sidePaneKind={isBrowserLayoutActive ? 'chat' : 'browser'}
      overlay={
        <div
          className={`${styles.sessionTransitionOverlay} ${
            showSessionTransition ? styles.sessionTransitionOverlayActive : ''
          }`.trim()}
          aria-hidden="true"
        />
      }
    />
  )
}
