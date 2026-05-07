import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import useSetState from 'ahooks/lib/useSetState'
import { ExternalLink, MessageSquare } from 'lucide-react'
import type {
  AgentSkillConfig,
  ChatMessage,
  ChatPromptFeatureId,
  TextBlock,
  TeamStrategy,
} from '@shared/types'
import { BROWSER_TOPBAR_CONTROLS_ID } from '@/components/chat/browser/browserTopBar'
import { BrowserChatPopoutWindow } from '@/components/chat/browser/BrowserChatPopoutWindow'
import { BrowserHeaderControls } from '@/components/chat/browser/BrowserHeaderControls'
import { BrowserWorkspaceStage } from '@/components/chat/browser/BrowserWorkspaceStage'
import { useBrowserPageStage } from '@/components/chat/browser/useBrowserPageStage'
import { ChatComposer } from '@/components/chat/composer/ChatComposer'
import type { ChatConversationState } from '@/components/chat/conversation/ChatConversationPane'
import { ChatConversationSkeleton } from '@/components/chat/conversation/ChatConversationSkeleton'
import { ChatDebugPane } from '@/components/chat/panes/ChatDebugPane'
import { ChatLandingPane } from '@/components/chat/panes/ChatLandingPane'
import { ChatWindow } from '@/components/chat/ChatWindow'
import { IconButton } from '@/components/ui/IconButton'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import { useChatConfig } from '@/hooks/chat'
import { useChat } from '@/hooks/chat'
import { useChatPreflight } from '@/hooks/chat'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useI18n } from '@/i18n'
import { useScrollToBottom } from '@/hooks/ui/useScrollToBottom'
import { normalizeBrowserWorkspaceUrls } from '@/components/chat/workspace/workspaceSessionControl.shared'
import {
  markWorkbenchActionRunDispatched,
  markWorkbenchActionRunFinished,
} from '@/features/workbench/workbenchActionRuns'
import { buildWorkbenchActionRunResultEvidence } from '@/features/workbench/workbenchActionResultEvidence'
import {
  takeWorkbenchChatDraftHandoff,
  WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY,
} from '@/features/workbench/workbenchChatDraftHandoff'
import styles from '@/styles/ChatWindow.module.css'
import { buildComposerMessage } from '@/utils/chatComposer.utils'
import {
  appendChatDraftText,
  claimInsertChatDraftText,
  InsertChatDraftEventName,
} from '@/utils/chatDraftInsertion.utils'
import { getLiveTraceSummary } from '@/utils/chatTrace.utils'
import { buildComposerModelOptions } from '@/utils/modelOptions.utils'
import { formatWorkspacePathForDisplay, resolveWorkspacePath } from '@/utils/workspacePath.utils'

interface ChatPageProps {
  onOpenSettingsLocation?: (tab: 'system' | 'model' | 'tools', focus: 'provider') => void
  onBrowserLayoutActiveChange?: (active: boolean) => void
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'
type ChatConversationPaneModule = typeof import('@/components/chat/conversation/ChatConversationPane')
type ChatConversationPaneComponent = ChatConversationPaneModule['ChatConversationPane']

let loadedChatConversationPane: ChatConversationPaneComponent | null = null
let chatConversationPanePreload: Promise<ChatConversationPaneComponent> | null = null

function preloadChatConversationPane(): Promise<ChatConversationPaneComponent> {
  if (loadedChatConversationPane) {
    return Promise.resolve(loadedChatConversationPane)
  }

  chatConversationPanePreload ??= import('@/components/chat/conversation/ChatConversationPane').then(
    (module) => {
      loadedChatConversationPane = module.ChatConversationPane

      return module.ChatConversationPane
    }
  )

  return chatConversationPanePreload
}

void preloadChatConversationPane()
const PluginPromptFeatureIds = new Set<ChatPromptFeatureId>([
  'office',
  'office-document',
  'office-spreadsheet',
  'office-presentation',
  'office-pdf-convert',
  'office-pdf-edit',
  'office-latex-pdf',
  'browser',
  'widget',
])

interface QueuedComposerDraft {
  id: string
  value: string
  files: File[]
  promptFeatures: ChatPromptFeatureId[]
  selectedSkillIds: string[]
  workbenchActionRunId: string | null
  createdAt: number
}

function getMessageDraftText(message: ChatMessage | null | undefined): string {
  if (!message) {
    return ''
  }

  const blockText = (message.blocks ?? [])
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text.trim())
    .filter((text) => !text.isBlank)
    .join('\n\n')
    .trim()

  if (!blockText.isBlank) {
    return blockText
  }

  return (message.serialized?.textBlocks ?? [])
    .map((text) => text.trim())
    .filter((text) => !text.isBlank)
    .join('\n\n')
    .trim()
}

function ChatConversationFallback({
  variant = 'default',
  composer,
}: {
  variant?: 'default' | 'side'
  composer?: ReactNode
}): React.ReactElement {
  if (!composer) {
    return <ChatConversationSkeleton variant={variant} />
  }

  return (
    <section
      className={`${styles.chatPane} ${variant === 'side' ? styles.chatPaneSide : ''}`.trim()}
      aria-busy="true"
    >
      <div className={styles.messageList}>
        <div
          className={`${styles.messageListInner} ${
            variant === 'side' ? styles.messageListInnerSide : ''
          }`.trim()}
        />
      </div>
      <div className={styles.inputDock}>
        <div
          className={`${styles.inputDockInner} ${
            variant === 'side' ? styles.inputDockInnerSide : ''
          }`.trim()}
        >
          {composer}
        </div>
      </div>
    </section>
  )
}

function createQueuedComposerDraftId(): string {
  return typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

export function ChatPage({
  onOpenSettingsLocation,
  onBrowserLayoutActiveChange,
  debugOpen = false,
  onDebugOpenChange,
}: ChatPageProps): React.ReactElement {
  const { t, locale } = useI18n()
  const [showSessionTransition, setShowSessionTransition] = useState(false)
  const [browserTopBarControlsHost, setBrowserTopBarControlsHost] = useState<HTMLElement | null>(
    null
  )
  const [browserChatPopoutOpen, setBrowserChatPopoutOpen] = useState(false)
  const [pendingWorkbenchActionRunId, setPendingWorkbenchActionRunId] = useState<string | null>(
    null
  )
  const [activeWorkbenchActionRunId, setActiveWorkbenchActionRunId] = useState<string | null>(null)
  const [queuedDraftsBySession, setQueuedDraftsBySession] = useState<
    Record<string, QueuedComposerDraft[]>
  >({})
  const [drainingQueuedDraftId, setDrainingQueuedDraftId] = useState<string | null>(null)
  const [blockedQueuedDraftId, setBlockedQueuedDraftId] = useState<string | null>(null)
  const [ChatConversationPaneComponent, setChatConversationPaneComponent] =
    useState<ChatConversationPaneComponent | null>(() => loadedChatConversationPane)
  const closeBrowserChatPopout = useCallback(() => setBrowserChatPopoutOpen(false), [])
  const { agentExperienceMode, skills } = useSystemConfig()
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
    executionGraph,
    conversationVersion,
  } = useChat()
  const { preflightNotice, preflightFocus, clearPreflightNotice, validateBeforeSend } =
    useChatPreflight(runtime.status)
  const [draft, setDraft] = useSetState({
    input: '',
    files: [] as File[],
    promptFeatures: [] as ChatPromptFeatureId[],
    selectedSkillIds: [] as string[],
  })
  const message = useGlobalMessage()
  const { config, modelOptions, isSaving: isModelSaving } = useChatConfig()
  const workspaceRefreshKey = currentSession.workspaceVersion + conversationVersion
  const {
    overview: workspaceOverview,
    persistedWorkspace,
    isMutating: isWorkspaceMutating,
    enterBrowserSite,
    leaveBrowserSite,
  } = useSessionWorkspace(currentSession.id, workspaceRefreshKey)
  const browserContext = workspaceOverview?.browserSiteContext ?? null
  const isBrowserLayoutActive = !!browserContext
  const currentQueuedDrafts = useMemo(
    () => queuedDraftsBySession[currentSession.id] ?? [],
    [currentSession.id, queuedDraftsBySession]
  )
  const browserSiteUrls = useMemo(
    () =>
      normalizeBrowserWorkspaceUrls([
        browserContext?.url ?? null,
        ...persistedWorkspace.browserSiteUrls,
      ]),
    [browserContext?.url, persistedWorkspace.browserSiteUrls]
  )
  const browserNavigationHistory = useMemo(
    () => ({
      entries: persistedWorkspace.browserNavigationHistory,
      index: persistedWorkspace.browserNavigationHistoryIndex,
    }),
    [persistedWorkspace.browserNavigationHistory, persistedWorkspace.browserNavigationHistoryIndex]
  )
  const browserStage = useBrowserPageStage({
    sessionId: currentSession.id,
    browserContext,
    navigationHistory: browserNavigationHistory,
    onExit: leaveBrowserSite,
  })
  const handleRewindToMessage = useCallback(
    async (messageId: string): Promise<void> => {
      const fallbackMessage = currentSession.messages.find((message) => message.id === messageId)
      const fallbackDraftText = getMessageDraftText(fallbackMessage)

      if (!fallbackDraftText.isBlank) {
        setDraft({ input: fallbackDraftText, files: [] })
      }

      const rewoundMessage = await rewindToMessage(messageId)
      const draftText = getMessageDraftText(rewoundMessage ?? fallbackMessage)

      if (!draftText.isBlank && draftText !== fallbackDraftText) {
        setDraft({ input: draftText, files: [] })
      }
    },
    [currentSession.messages, rewindToMessage, setDraft]
  )
  const handleOpenBrowserLink = useCallback(
    (url: string): void => {
      void enterBrowserSite(url)
    },
    [enterBrowserSite]
  )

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

  useEffect(() => {
    if (ChatConversationPaneComponent) {
      return
    }

    let isMounted = true

    void preloadChatConversationPane().then((component) => {
      if (isMounted) {
        setChatConversationPaneComponent(() => component)
      }
    })

    return () => {
      isMounted = false
    }
  }, [ChatConversationPaneComponent])

  useEffect(() => {
    const handleInsertDraft = (event: Event): void => {
      const text = claimInsertChatDraftText(event)

      if (!text) {
        return
      }

      setDraft((previous) => ({
        input: appendChatDraftText(previous.input, text),
      }))
    }

    window.addEventListener(InsertChatDraftEventName, handleInsertDraft)
    return () => window.removeEventListener(InsertChatDraftEventName, handleInsertDraft)
  }, [setDraft])

  useEffect(() => {
    const enabledSkillIds = new Set(
      skills.entries.filter((skill) => skill.enabled).map((skill) => skill.id)
    )
    const nextSelectedSkillIds = draft.selectedSkillIds.filter((id) => enabledSkillIds.has(id))

    if (nextSelectedSkillIds.length !== draft.selectedSkillIds.length) {
      setDraft({ selectedSkillIds: nextSelectedSkillIds })
    }
  }, [draft.selectedSkillIds, setDraft, skills.entries])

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
    currentQueuedDrafts.length,
    currentQueuedDrafts[0]?.id ?? '',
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
  const hasActiveRun = isStreaming || runtime.status === 'running'
  const hasDeferredQueuedMessages = queuedMessages.length > 0
  const canQueueComposerDraft = hasActiveRun && !isAwaitingInteraction
  const teamStrategyOptions = [
    { value: 'fast' as const, label: t('settings.teamStrategyFast') },
    { value: 'balanced' as const, label: t('settings.teamStrategyBalanced') },
    { value: 'deep' as const, label: t('settings.teamStrategyDeep') },
  ] satisfies Array<{ value: TeamStrategy; label: string }>

  function updateCurrentQueuedDrafts(
    updater: (items: QueuedComposerDraft[]) => QueuedComposerDraft[]
  ): void {
    setQueuedDraftsBySession((previous) => {
      const currentItems = previous[currentSession.id] ?? []
      const nextItems = updater(currentItems)
      const nextBySession = { ...previous }

      if (nextItems.length) {
        nextBySession[currentSession.id] = nextItems
      } else {
        delete nextBySession[currentSession.id]
      }

      return nextBySession
    })
  }

  async function submitComposerDraft({
    input,
    files,
    promptFeatures,
    selectedSkillIds,
    workbenchActionRunId,
    onWillDispatch,
  }: {
    input: string
    files: File[]
    promptFeatures: ChatPromptFeatureId[]
    selectedSkillIds: string[]
    workbenchActionRunId: string | null
    onWillDispatch?: () => void
  }): Promise<boolean> {
    const submission = {
      ...(await buildComposerMessage(input, files, locale)),
      promptFeatures,
      selectedSkillIds,
    }
    if (
      submission.displayText.isBlank &&
      submission.attachments.isEmpty &&
      submission.serialized.textBlocks.isEmpty
    ) {
      return false
    }

    const canProceed = await validateBeforeSend()
    if (!canProceed) {
      return false
    }

    clearPreflightNotice()
    onWillDispatch?.()
    await sendMessage(submission)
    if (workbenchActionRunId) {
      markWorkbenchActionRunDispatched(workbenchActionRunId, currentSession.id)
      setActiveWorkbenchActionRunId(workbenchActionRunId)
    }

    return true
  }

  function enqueueComposerDraft(input: string, files: File[]): void {
    updateCurrentQueuedDrafts((items) => [
      ...items,
      {
        id: createQueuedComposerDraftId(),
        value: input,
        files,
        promptFeatures: draft.promptFeatures,
        selectedSkillIds: draft.selectedSkillIds,
        workbenchActionRunId: pendingWorkbenchActionRunId,
        createdAt: Date.now(),
      },
    ])
    setDraft({
      input: '',
      files: [],
    })
    setPendingWorkbenchActionRunId(null)
    setBlockedQueuedDraftId(null)
  }

  async function handleSend(nextDraft?: { value?: string; files?: File[] }): Promise<void> {
    const input = nextDraft?.value ?? draft.input
    const files = nextDraft?.files ?? draft.files

    if (input.isBlank && files.isEmpty) {
      return
    }

    if (canQueueComposerDraft) {
      enqueueComposerDraft(input, files)
      return
    }

    const sent = await submitComposerDraft({
      input,
      files,
      promptFeatures: draft.promptFeatures,
      selectedSkillIds: draft.selectedSkillIds,
      workbenchActionRunId: pendingWorkbenchActionRunId,
      onWillDispatch: () => {
        setDraft({
          input: '',
          files: [],
        })
        setPendingWorkbenchActionRunId(null)
      },
    })

    if (!sent) {
      return
    }
  }

  function removeQueuedComposerDraft(id: string): void {
    updateCurrentQueuedDrafts((items) => items.filter((item) => item.id !== id))
    setBlockedQueuedDraftId((blockedId) => (blockedId === id ? null : blockedId))
  }

  function moveQueuedComposerDraft(id: string, direction: 'up' | 'down'): void {
    updateCurrentQueuedDrafts((items) => {
      const index = items.findIndex((item) => item.id === id)
      const targetIndex = direction === 'up' ? index - 1 : index + 1

      if (index < 0 || targetIndex < 0 || targetIndex >= items.length) {
        return items
      }

      const nextItems = [...items]
      const [item] = nextItems.splice(index, 1)
      nextItems.splice(targetIndex, 0, item)
      return nextItems
    })
    setBlockedQueuedDraftId(null)
  }

  function updateQueuedComposerDraft(id: string, value: string): void {
    updateCurrentQueuedDrafts((items) =>
      items.map((item) => (item.id === id ? { ...item, value } : item))
    )
    setBlockedQueuedDraftId((blockedId) => (blockedId === id ? null : blockedId))
  }

  function returnQueuedComposerDraftToInput(id: string): void {
    const item = currentQueuedDrafts.find((queuedDraft) => queuedDraft.id === id)
    if (!item) {
      return
    }

    removeQueuedComposerDraft(id)
    setDraft((previous) => ({
      input: previous.input.isBlank
        ? item.value
        : [previous.input.trimEnd(), item.value.trim()].filter(Boolean).join('\n\n'),
      files: [...previous.files, ...item.files],
      promptFeatures: [...new Set([...previous.promptFeatures, ...item.promptFeatures])],
      selectedSkillIds: [...new Set([...previous.selectedSkillIds, ...item.selectedSkillIds])],
    }))
    if (item.workbenchActionRunId) {
      setPendingWorkbenchActionRunId(item.workbenchActionRunId)
    }
  }

  async function runQueuedComposerDraftNow(id: string): Promise<void> {
    if (
      hasActiveRun ||
      hasDeferredQueuedMessages ||
      isAwaitingInteraction ||
      drainingQueuedDraftId
    ) {
      return
    }

    const item = currentQueuedDrafts.find((queuedDraft) => queuedDraft.id === id)
    if (!item) {
      return
    }

    setBlockedQueuedDraftId(null)
    setDrainingQueuedDraftId(item.id)
    try {
      const sent = await submitComposerDraft({
        input: item.value,
        files: item.files,
        promptFeatures: item.promptFeatures,
        selectedSkillIds: item.selectedSkillIds,
        workbenchActionRunId: item.workbenchActionRunId,
      })

      if (sent) {
        removeQueuedComposerDraft(item.id)
      } else {
        setBlockedQueuedDraftId(item.id)
      }
    } finally {
      setDrainingQueuedDraftId(null)
    }
  }

  useEffect(() => {
    const nextItem = currentQueuedDrafts[0] ?? null

    if (
      !nextItem ||
      hasActiveRun ||
      hasDeferredQueuedMessages ||
      isAwaitingInteraction ||
      drainingQueuedDraftId ||
      blockedQueuedDraftId === nextItem.id
    ) {
      return
    }

    setDrainingQueuedDraftId(nextItem.id)
    void (async () => {
      try {
        const sent = await submitComposerDraft({
          input: nextItem.value,
          files: nextItem.files,
          promptFeatures: nextItem.promptFeatures,
          selectedSkillIds: nextItem.selectedSkillIds,
          workbenchActionRunId: nextItem.workbenchActionRunId,
        })

        if (sent) {
          removeQueuedComposerDraft(nextItem.id)
        } else {
          setBlockedQueuedDraftId(nextItem.id)
        }
      } finally {
        setDrainingQueuedDraftId(null)
      }
    })()
  }, [
    blockedQueuedDraftId,
    currentQueuedDrafts,
    drainingQueuedDraftId,
    hasDeferredQueuedMessages,
    hasActiveRun,
    isAwaitingInteraction,
  ])

  async function handleAwaitingInputSubmit(answer: string): Promise<void> {
    const submission = await buildComposerMessage(answer, [], locale)

    clearPreflightNotice()
    await sendMessage(submission)
  }

  const consumeWorkbenchChatDraftHandoff = useCallback((): void => {
    const handoff = takeWorkbenchChatDraftHandoff()
    if (!handoff) {
      return
    }

    setDraft((previous) => ({
      input: previous.input.isBlank
        ? handoff.prompt
        : `${previous.input.trimEnd()}\n\n${handoff.prompt}`,
      files: [],
    }))
    setPendingWorkbenchActionRunId(handoff.actionRunId)
  }, [setDraft])

  useEffect(() => {
    consumeWorkbenchChatDraftHandoff()
  }, [consumeWorkbenchChatDraftHandoff])

  useEffect(() => {
    const handleStorage = (event: StorageEvent): void => {
      if (event.key === WORKBENCH_CHAT_DRAFT_HANDOFF_STORAGE_KEY && event.newValue) {
        consumeWorkbenchChatDraftHandoff()
      }
    }

    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [consumeWorkbenchChatDraftHandoff])

  useEffect(() => {
    if (!activeWorkbenchActionRunId || !runtime.lastRunFinishedAt) {
      return
    }

    if (!['completed', 'failed', 'aborted', 'max-steps'].includes(runtime.status)) {
      return
    }

    const latestAssistantMessage = [...messages]
      .reverse()
      .find((message) => message.role === 'assistant')
    const isCompleted = runtime.status === 'completed'
    const resultEvidence = buildWorkbenchActionRunResultEvidence(
      latestAssistantMessage,
      runtime.lastError
    )
    markWorkbenchActionRunFinished(activeWorkbenchActionRunId, {
      status: isCompleted ? 'completed' : 'failed',
      resultStatus: runtime.status,
      resultSummary: resultEvidence.resultSummary,
      resultDetails: resultEvidence.resultDetails,
      changedFiles: resultEvidence.changedFiles,
      verificationEvidence: resultEvidence.verificationEvidence,
    })
    setActiveWorkbenchActionRunId(null)
  }, [
    activeWorkbenchActionRunId,
    messages,
    runtime.lastError,
    runtime.lastRunFinishedAt,
    runtime.status,
  ])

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
  const availableSkillOptions = useMemo(
    () =>
      skills.entries
        .filter((skill): skill is AgentSkillConfig => skill.enabled)
        .map((skill) => ({
          id: skill.id,
          label: skill.label,
          description: skill.description,
        })),
    [skills.entries]
  )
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
      : agentExperienceMode === 'solo' && !!composerModelOptions.length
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
      availableSkills: availableSkillOptions,
      selectedSkillIds: draft.selectedSkillIds,
      queuedDrafts: currentQueuedDrafts,
      isQueueDraining: !!drainingQueuedDraftId,
      placeholder: t('chat.placeholder'),
      disabled: isAwaitingInteraction,
      isStreaming,
      onValueChange: (input: string) => setDraft({ input }),
      onFilesChange: isAwaitingInput ? undefined : (files: File[]) => setDraft({ files }),
      onPromptFeaturesChange: (promptFeatures: ChatPromptFeatureId[]) =>
        setDraft({ promptFeatures }),
      onSelectedSkillIdsChange: (selectedSkillIds: string[]) => setDraft({ selectedSkillIds }),
      onSend: handleSend,
      onStop: stopStreaming,
      onQueuedDraftMove: moveQueuedComposerDraft,
      onQueuedDraftRemove: removeQueuedComposerDraft,
      onQueuedDraftUpdate: updateQueuedComposerDraft,
      onQueuedDraftReturnToInput: returnQueuedComposerDraftToInput,
      onQueuedDraftRunNow: runQueuedComposerDraftNow,
    },
    selector: composerSelector,
  }
  const composer = (
    <ChatComposer
      control={composerControl}
      density={browserChatPopoutOpen ? 'compact' : 'default'}
    />
  )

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
  const conversationState: ChatConversationState = {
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
  }
  const chatPane = isLanding ? (
    <ChatLandingPane
      sessionId={currentSession.id}
      workspaceVersion={currentSession.workspaceVersion}
      composer={composer}
      variant={chatPaneVariant}
    />
  ) : ChatConversationPaneComponent ? (
    <ChatConversationPaneComponent
      conversation={conversationState}
      composer={composer}
      scrollRef={scrollRef}
      variant={chatPaneVariant}
      onOpenBrowserLink={handleOpenBrowserLink}
      onResolveConfirmation={(approved, rejectionMessage) => {
        void resolveConfirmation(approved, rejectionMessage)
      }}
      onSubmitInput={handleAwaitingInputSubmit}
      onRewindToMessage={handleRewindToMessage}
    />
  ) : (
    <ChatConversationFallback variant={chatPaneVariant} composer={composer} />
  )
  const mainPane = isBrowserLayoutActive ? (
    <BrowserWorkspaceStage
      viewportRef={browserStage.viewportRef}
      webviewRef={browserStage.webviewRef}
      currentUrl={browserStage.addressUrl ?? browserContext?.url ?? null}
      currentUrlLabel={browserStage.addressLabel}
      isNavigating={browserStage.isNavigating}
      isPagePending={browserStage.isPagePending}
      presentationError={browserStage.presentationError}
      onReload={() => {
        void browserStage.navigate('reload')
      }}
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
  const debugSidePane = debugOpen ? (
    <ChatDebugPane
      debug={{
        open: debugOpen,
        onOpenChange: onDebugOpenChange,
        turnContexts: currentSession.turnContexts,
      }}
    />
  ) : undefined
  const sidePane = debugSidePane ?? browserSidePane
  const sidePaneClassName = debugSidePane ? styles.debugSidePaneSlot : undefined
  const browserChatPopout =
    isBrowserLayoutActive && browserChatPopoutOpen ? (
      <BrowserChatPopoutWindow
        title={t('browser.linkedChatWindow')}
        onClose={closeBrowserChatPopout}
      >
        <section
          className={styles.browserChatPopoutWindow}
          role="dialog"
          aria-label={t('browser.linkedChatWindow')}
        >
          <div className={styles.browserChatPopoutBody}>{chatPane}</div>
        </section>
      </BrowserChatPopoutWindow>
    ) : null
  const browserHeaderControls =
    isBrowserLayoutActive && browserTopBarControlsHost
      ? createPortal(
          <BrowserHeaderControls
            controller={browserStage}
            browserSiteUrls={browserSiteUrls}
            isSwitchingBrowserSite={browserStage.isNavigating || isWorkspaceMutating}
            onSelectBrowserSite={(url) => {
              void enterBrowserSite(url)
            }}
          />,
          browserTopBarControlsHost
        )
      : null

  return (
    <>
      {browserHeaderControls}
      <ChatWindow
        mainPane={mainPane}
        sidePane={sidePane}
        sidePaneClassName={sidePaneClassName}
        overlay={
          <>
            <div
              className={`${styles.sessionTransitionOverlay} ${
                showSessionTransition ? styles.sessionTransitionOverlayActive : ''
              }`.trim()}
              aria-hidden="true"
            />
          </>
        }
      />
      {browserChatPopout}
    </>
  )
}
