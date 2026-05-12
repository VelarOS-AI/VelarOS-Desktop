import { Suspense, lazy, useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowsInSimpleIcon,
  ArrowsOutSimpleIcon,
  BrowserIcon,
  CameraIcon,
  ChatCircleTextIcon,
  CodeIcon,
  GitBranchIcon,
  PlayIcon,
  ShieldCheckIcon,
  SpinnerGapIcon,
  StopCircleIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
  XIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { TeamStrategy } from '@shared/types'
import type {
  SelfIterationRunRecord,
  SelfIterationTargetChatResult,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
  SystemWorkspaceGitSummary,
  SystemWindowScreenshotResult,
} from '@shared/types'
import type { ChatMessage } from '@shared/types'
import { ChatWindow } from '@/components/chat/ChatWindow'
import { ChatDebugPaneSurface } from '@/features/chat'
import { ChatComposer } from '@/components/chat/composer/ChatComposer'
import { ChatInput } from '@/components/chat/composer/ChatInput'
import type { ChatConversationState } from '@/components/chat/conversation/layout/ChatConversationPane'
import { ChatConversationSkeleton } from '@/components/chat/conversation/cards/ChatConversationSkeleton'
import { ChatLandingPane } from '@/components/chat/panes/ChatLandingPane'
import type { ChatRuntimeState } from '@/hooks/chat/runtime/models/chatTypes'
import {
  Button,
  Inline,
  Panel,
  Stack,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useChat, useChatConfig, useChatPreflight } from '@/hooks/chat'
import { useDraggableOverlay } from '@/hooks/ui/useDraggableOverlay'
import { useScrollToBottom } from '@/hooks/ui/useScrollToBottom'
import { buildComposerMessage } from '@/utils/chat/chatComposer.utils'
import { getLatestTraceTurnActivitySummary, getLiveTraceSummary } from '@/utils/chat/chatTrace.utils'
import {
  buildSelfIterationProjectGuidancePrompt,
  SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND,
} from '@/utils/selfIteration/selfIterationProjectGuidance.utils'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/features/devConsole/DevConsolePage.module.css'
import chatWindowLayoutStyles from '@/styles/components/chat/ChatWindow.module.css'
import { collectDomOutline, formatDomOutline } from '@/features/devConsole/models/devConsoleInspection'
import { DEV_CONSOLE_TOPBAR_CONTROLS_ID } from '@/features/devConsole/models/devConsoleTopBar'
import {
  getLatestVerificationEvidence,
  isFailedVerificationEvidence,
  summarizeVerificationEvidence,
} from '@/features/devConsole/selfIteration/selfIterationVerification'
import {
  buildTargetSnapshotLedgerPayload,
  buildTargetSnapshotSummary,
  formatTargetDomOutline,
  formatTargetRuntimeSnapshotForPrompt,
} from '@/features/devConsole/selfIteration/selfIterationRuntimeSnapshot'
import {
  extractSelfIterationPromotionIntent,
  SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION,
  stripSelfIterationPromotionIntentFromText,
} from '@/features/devConsole/selfIteration/selfIterationPromotionIntent'
import {
  buildSelfIterationRestartResumePrompt,
  clearPendingSelfIterationRestartResume,
  readPendingSelfIterationRestartResume,
  savePendingSelfIterationRestartResume,
} from '@/features/devConsole/selfIteration/selfIterationRestartResume'
import {
  clearSelfIterationHostRestartRequest,
  createSelfIterationHostRestartRequest,
  readSelfIterationHostRestartRequest,
  saveSelfIterationHostRestartRequest,
  type SelfIterationHostRestartRequest,
} from '@/features/devConsole/selfIteration/selfIterationHostRestart'
import {
  buildSelfIterationSupervisorContinuationPrompt,
  clearSelfIterationSupervisorLoopPlan,
  createSelfIterationSupervisorLoopPlan,
  evaluateSelfIterationSupervisorLoop,
  finishSelfIterationSupervisorLoop,
  hasSelfIterationRuntimeSettled,
  isSelfIterationSupervisorLoopActive,
  markSelfIterationSupervisorLoopDispatched,
  normalizeSelfIterationLoopMaxRounds,
  readSelfIterationSupervisorLoopPlan,
  saveSelfIterationSupervisorLoopPlan,
  type SelfIterationSupervisorLoopPlan,
} from '@/features/devConsole/selfIteration/selfIterationSupervisorLoop'
import { useDevelopmentWorkspaceLock } from '@/features/devConsole/hooks/useDevelopmentWorkspaceLock'
import { useRuntimeConsoleBuffer } from '@/features/devConsole/hooks/useRuntimeConsoleBuffer'
import { useSelfIterationAutoRepair } from '@/features/devConsole/hooks/useSelfIterationAutoRepair'
import { useSelfIterationLedger } from '@/features/devConsole/hooks/useSelfIterationLedger'
import { useSelfIterationTarget } from '@/features/devConsole/hooks/useSelfIterationTarget'
import { useSelfIterationTargetInspection } from '@/features/devConsole/hooks/useSelfIterationTargetInspection'

const LazyChatConversationPane = lazy(async () => {
  const module = await import('@/components/chat/conversation/layout/ChatConversationPane')

  return { default: module.ChatConversationPane }
})

type DevConsoleTab = 'observer' | 'self-lab' | 'inspector'
type ClosedLoopPreparationMessageKey =
  | 'devConsole.closedLoopPreparingLedger'
  | 'devConsole.closedLoopPreparingTarget'
  | 'devConsole.closedLoopPreparingEvidence'
  | 'devConsole.closedLoopPreparingTargetChat'
  | 'devConsole.closedLoopDispatching'
type ClosedLoopStage =
  | 'prepare-ledger'
  | 'prepare-target'
  | 'inspect-target'
  | 'target-chat'
  | 'dispatch-model'
  | 'dispatch-complete'

interface RunClosedLoopPassOptions {
  objective?: string
  files?: File[]
  run?: SelfIterationRunRecord
  supervisorLoop?: {
    round: number
    maxRounds: number
    reason?: string
  }
  clearComposer?: boolean
  armAutoRepair?: boolean
}

interface ClosedLoopStageSnapshot {
  stage: ClosedLoopStage
  summary: string | null
  createdAt: number
}

type BackgroundConsoleTone = 'active' | 'default' | 'error' | 'success' | 'warning'

interface BackgroundConsoleItem {
  id: string
  tone: BackgroundConsoleTone
  createdAt: number
  label: string
  title: string
  summary: string | null
}

interface TargetChatTranscriptEntry {
  id: string
  role: 'user' | 'assistant'
  text: string
  detail: string | null
  tone?: 'default' | 'error'
  timestamp: number
}

const cx = StyleUtils.bindCx(styles)
const CLOSED_LOOP_TARGET_READY_TIMEOUT_MS = 22_000
const CLOSED_LOOP_TARGET_CHAT_TIMEOUT_MS = 90_000

function formatTime(timestamp: number | null | undefined): string {
  if (!timestamp) {
    return '-'
  }

  return new Date(timestamp).toLocaleTimeString()
}

function toStatusLabel(status: string): string {
  return status.replace(/-/g, ' ')
}

function readClosedLoopStage(value: unknown): ClosedLoopStage | null {
  switch (value) {
    case 'prepare-ledger':
    case 'prepare-target':
    case 'inspect-target':
    case 'target-chat':
    case 'dispatch-model':
    case 'dispatch-complete':
      return value
    default:
      return null
  }
}

function formatClosedLoopStageForPrompt(stage: ClosedLoopStageSnapshot | null): string | null {
  return stage
    ? `Durable closed-loop stage: ${stage.stage} at ${new Date(stage.createdAt).toISOString()}${
        stage.summary ? ` (${stage.summary})` : ''
      }`
    : null
}

function formatTargetChatResultForPrompt(result: SelfIterationTargetChatResult | null): string {
  if (!result) {
    return '分身对话结果：不可用。'
  }

  const status = result.status
  return [
    '[分身对话结果]',
    `已发送：${result.sent ? '是' : '否'}`,
    `错误：${result.error ?? '-'}`,
    `运行状态：${status?.runtimeStatus ?? '-'}`,
    `流式中：${status?.isStreaming ? '是' : '否'}`,
    `会话：${status?.sessionId ?? '-'} (${status?.sessionKind ?? '-'})`,
    `消息数：${status?.messageCount ?? 0}`,
    status?.lastAssistantText ? `分身最近回复：\n${status.lastAssistantText}` : null,
    status?.lastTraceSummary ? `分身最近执行：${status.lastTraceSummary}` : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n')
}

function createTargetChatEntryId(prefix: string): string {
  return `target-chat-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

interface DevConsolePageProps {
  debugOpen?: boolean
  onDebugOpenChange?: (open: boolean) => void
}

export function DevConsolePage({
  debugOpen = false,
  onDebugOpenChange,
}: DevConsolePageProps): ReactElement {
  const { t, locale } = useI18n()
  const message = useGlobalMessage()
  const { agentExperienceMode } = useSystemConfig()
  const { config, modelOptions, isSaving: isModelSaving } = useChatConfig()
  const {
    currentSession,
    messages,
    queuedMessages,
    runtime,
    trace,
    turnContexts,
    executionGraph,
    sendMessage,
    stopStreaming,
    resolveConfirmation,
    isStreaming,
    setSessionTeamStrategy,
    setSessionModel,
  } = useChat()
  const { preflightNotice, clearPreflightNotice, validateBeforeSend } = useChatPreflight(
    runtime.status
  )
  const consoleEntries = useRuntimeConsoleBuffer()
  const [activeTab, setActiveTab] = useState<DevConsoleTab>('self-lab')
  const [draft, setDraft] = useState({
    input: '',
    files: [] as File[],
  })
  const [targetCommand, setTargetCommand] = useState('')
  const [iterationWorkspaceRoot, setIterationWorkspaceRoot] = useState<string | null>(null)
  const workspaceLock = useDevelopmentWorkspaceLock(
    currentSession.id,
    currentSession.workspaceVersion,
    iterationWorkspaceRoot
  )
  const [isSendingSelfCommand, setIsSendingSelfCommand] = useState(false)
  const [isPreparingClosedLoop, setIsPreparingClosedLoop] = useState(false)
  const [isRestartingSelf, setIsRestartingSelf] = useState(false)
  const [hostRestartRequest, setHostRestartRequest] =
    useState<SelfIterationHostRestartRequest | null>(() => {
      const request = readSelfIterationHostRestartRequest()

      return request?.sessionId === currentSession.id ? request : null
    })
  const [topBarControlsHost, setTopBarControlsHost] = useState<HTMLElement | null>(null)
  const [isSupervisorLoopDispatching, setIsSupervisorLoopDispatching] = useState(false)
  const [loopMaxRounds, setLoopMaxRounds] = useState(1)
  const [supervisorLoopTick, setSupervisorLoopTick] = useState(0)
  const [supervisorLoopPlan, setSupervisorLoopPlan] =
    useState<SelfIterationSupervisorLoopPlan | null>(() => readSelfIterationSupervisorLoopPlan())
  const [closedLoopPreparationKey, setClosedLoopPreparationKey] =
    useState<ClosedLoopPreparationMessageKey | null>(null)
  const [backgroundConsoleOpen, setBackgroundConsoleOpen] = useState(false)
  const backgroundConsoleDrag = useDraggableOverlay<HTMLElement>()
  const [targetChatOpen, setTargetChatOpen] = useState(false)
  const [targetChatFullscreen, setTargetChatFullscreen] = useState(false)
  const [targetChatDraft, setTargetChatDraft] = useState('')
  const [targetChatResult, setTargetChatResult] = useState<SelfIterationTargetChatResult | null>(
    null
  )
  const [targetChatTranscript, setTargetChatTranscript] = useState<TargetChatTranscriptEntry[]>([])
  const [isTargetChatSending, setIsTargetChatSending] = useState(false)
  const [screenshot, setScreenshot] = useState<SystemWindowScreenshotResult | null>(null)
  const [domOutline, setDomOutline] = useState('')
  const [inspectorError, setInspectorError] = useState<string | null>(null)
  const recordedVerificationTraceIdsRef = useRef<Set<string>>(new Set())
  const consumedRestartResumeRef = useRef<string | null>(null)
  const handledSupervisorLoopDecisionRef = useRef<string | null>(null)
  const [promotionMergeHandledForKey, setPromotionMergeHandledForKey] = useState<string | null>(null)
  const [worktreeGitHasPendingChanges, setWorktreeGitHasPendingChanges] = useState<boolean | null>(null)
  const [worktreeGitSummary, setWorktreeGitSummary] = useState<SystemWorkspaceGitSummary | null>(null)

  const latestTrace = trace.at(-1)
  const taskCount = executionGraph?.tasks.length ?? 0
  const eventCount = executionGraph?.events.length ?? trace.length
  const activeRoot = workspaceLock.activeRoot ?? workspaceLock.developmentRoot
  const lockedWorkspaceRoot = workspaceLock.developmentRoot ?? activeRoot
  const selfIteration = useSelfIterationLedger({
    sessionId: currentSession.id,
    workspaceRoot: lockedWorkspaceRoot,
    runtimeStatus: runtime.status,
    runtimePhase: runtime.teamPhase,
    trace,
  })
  const selfTarget = useSelfIterationTarget(lockedWorkspaceRoot)
  const targetInspection = useSelfIterationTargetInspection(lockedWorkspaceRoot)
  const activeSelfRun = selfIteration.activeRun
  const targetState = selfTarget.target
  const targetDiagnostic = selfTarget.diagnostic
  const targetRuntimeSnapshot = targetInspection.snapshot
  const targetWorkspaceRoot = targetState?.workspace?.targetRoot ?? null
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
  useEffect(() => {
    const request = readSelfIterationHostRestartRequest()
    setHostRestartRequest(request?.sessionId === currentSession.id ? request : null)
  }, [currentSession.id])

  useEffect(() => {
    if (targetState?.workspace?.mode === 'worktree' && targetWorkspaceRoot) {
      setIterationWorkspaceRoot(targetWorkspaceRoot)
    }
  }, [targetState?.workspace?.mode, targetWorkspaceRoot])

  useEffect(() => {
    setPromotionMergeHandledForKey(null)
  }, [activeSelfRun?.id])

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
  const targetChatScrollKey = [
    currentSession.id,
    targetChatTranscript.length,
    targetChatTranscript.at(-1)?.id ?? '',
    targetChatTranscript.at(-1)?.text.length ?? 0,
    targetChatTranscript.at(-1)?.detail?.length ?? 0,
    isTargetChatSending ? 'sending' : 'idle',
  ].join(':')
  const targetChatScrollRef = useScrollToBottom<HTMLDivElement>(targetChatScrollKey)
  const liveTraceSummary = getLiveTraceSummary(trace, locale)
  const latestTraceTurnSummary = useMemo(
    () => getLatestTraceTurnActivitySummary(trace, locale),
    [locale, trace]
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
  const hasDraftObjective = draft.input.trim().length > 0
  const shouldShowTargetRuntimeOverlay =
    !!targetState && (targetState.status !== 'idle' || !!targetState.workspace || !!targetState.cwd)
  const formatTargetProcessStatus = (status: string | null | undefined): string => {
    switch (status) {
      case 'idle':
        return t('devConsole.targetProcessStatus.idle')
      case 'starting':
        return t('devConsole.targetProcessStatus.starting')
      case 'running':
        return t('devConsole.targetProcessStatus.running')
      case 'stopping':
        return t('devConsole.targetProcessStatus.stopping')
      case 'exited':
        return t('devConsole.targetProcessStatus.exited')
      case 'failed':
        return t('devConsole.targetProcessStatus.failed')
      case null:
      case undefined:
        return '-'
      default:
        return toStatusLabel(status)
    }
  }
  const formatTargetRuntimeStatus = (status: string | null | undefined): string => {
    switch (status) {
      case 'idle':
        return t('status.idle')
      case 'running':
        return t('status.running')
      case 'completed':
        return t('status.completed')
      case 'aborted':
        return t('status.aborted')
      case 'failed':
        return t('status.failed')
      case 'max-steps':
        return t('status.maxSteps')
      case 'awaiting-confirmation':
        return t('status.awaitingConfirmation')
      case 'awaiting-input':
        return t('status.awaitingInput')
      case 'context-compacting':
        return t('status.contextCompacting')
      case null:
      case undefined:
        return '-'
      default:
        return toStatusLabel(status)
    }
  }
  const formatTargetWatchdogStatus = (status: string | null | undefined): string => {
    switch (status) {
      case 'ok':
        return t('devConsole.targetWatchdogStatus.ok')
      case 'warning':
        return t('devConsole.targetWatchdogStatus.warning')
      case 'stale':
        return t('devConsole.targetWatchdogStatus.stale')
      case 'unavailable':
        return t('devConsole.targetWatchdogStatus.unavailable')
      case null:
      case undefined:
        return '-'
      default:
        return toStatusLabel(status)
    }
  }
  const formatClosedLoopStageTitle = (stage: ClosedLoopStage): string => {
    switch (stage) {
      case 'prepare-ledger':
        return t('devConsole.closedLoopStage.prepareLedger')
      case 'prepare-target':
        return t('devConsole.closedLoopStage.prepareTarget')
      case 'inspect-target':
        return t('devConsole.closedLoopStage.inspectTarget')
      case 'target-chat':
        return t('devConsole.closedLoopStage.targetChat')
      case 'dispatch-model':
        return t('devConsole.closedLoopStage.dispatchModel')
      case 'dispatch-complete':
        return t('devConsole.closedLoopStage.dispatchComplete')
    }
  }
  const streamingAssistantMessage =
    isStreaming && messages.last?.role === 'assistant' ? messages.last : undefined
  const hasStreamingThinkingBlock =
    streamingAssistantMessage?.blocks.some((block) => block.type === 'thinking') ?? false
  const recentTrace = useMemo(() => [...trace].slice(-8).reverse(), [trace])
  const latestClosedLoopStage = useMemo<ClosedLoopStageSnapshot | null>(() => {
    for (const event of selfIteration.events) {
      const stage = readClosedLoopStage(event.payload.stage)
      if (stage) {
        return {
          stage,
          summary: event.summary,
          createdAt: event.createdAt,
        }
      }
    }

    return null
  }, [selfIteration.events])
  const backgroundConsoleItems = useMemo<BackgroundConsoleItem[]>(() => {
    const items: BackgroundConsoleItem[] = []

    if (closedLoopPreparationKey) {
      items.push({
        id: `preparing:${closedLoopPreparationKey}`,
        tone: 'active',
        createdAt: Date.now(),
        label: t('devConsole.backgroundConsoleActive'),
        title: t(closedLoopPreparationKey),
        summary: activeSelfRun?.objective ?? null,
      })
    }

    if (targetState && targetState.status !== 'idle') {
      const targetSummary = [
        targetState.workspace?.branchName ?? null,
        targetState.pid ? `${t('devConsole.pid')} ${targetState.pid}` : null,
        targetDiagnostic?.watchdog.status
          ? `${t('devConsole.targetChatWatchdog')} ${formatTargetWatchdogStatus(
              targetDiagnostic.watchdog.status
            )}`
          : null,
      ]
        .filter((value): value is string => !!value)
        .join(' · ')

      items.push({
        id: `target:${targetState.status}:${targetState.updatedAt ?? targetState.startedAt ?? 0}`,
        tone:
          targetState.status === 'failed' || targetDiagnostic?.watchdog.status === 'stale'
            ? 'error'
            : targetState.status === 'exited'
              ? 'warning'
              : 'active',
        createdAt: targetState.updatedAt ?? targetState.startedAt ?? Date.now(),
        label: t('devConsole.backgroundConsoleTarget'),
        title: `${t('devConsole.runtimeTargetOverlayTitle')} · ${formatTargetProcessStatus(
          targetState.status
        )}`,
        summary: targetSummary || targetState.cwd,
      })
    }

    if (latestTraceTurnSummary) {
      items.push({
        id: `trace-turn:${latestTraceTurnSummary.turn ?? 'current'}:${
          latestTraceTurnSummary.timestamp
        }`,
        tone:
          latestTraceTurnSummary.tone === 'error'
            ? 'error'
            : latestTraceTurnSummary.tone === 'warning'
              ? 'warning'
              : latestTraceTurnSummary.tone === 'success'
                ? 'success'
                : isStreaming || latestTraceTurnSummary.tone === 'running'
                  ? 'active'
                  : 'default',
        createdAt: latestTraceTurnSummary.timestamp,
        label: t('devConsole.backgroundConsoleExecution'),
        title: latestTraceTurnSummary.title,
        summary: latestTraceTurnSummary.detail ?? null,
      })
    }

    for (const event of selfIteration.events) {
      const stage = readClosedLoopStage(event.payload.stage)
      if (event.kind === 'trace') {
        continue
      }
      if (event.kind === 'status' && !stage) {
        continue
      }
      if (event.title === 'Run updated' && !stage) {
        continue
      }

      const tone: BackgroundConsoleTone =
        event.kind === 'error'
          ? 'error'
          : event.kind === 'abort'
            ? 'warning'
            : event.kind === 'verification' && event.payload.success === true
              ? 'success'
              : stage
                ? 'active'
                : 'default'

      const label =
        event.kind === 'verification'
          ? t('devConsole.backgroundConsoleVerification')
          : event.kind === 'resume'
            ? t('devConsole.backgroundConsoleResume')
            : event.kind === 'abort'
              ? t('devConsole.backgroundConsoleStop')
              : event.kind === 'error'
                ? t('devConsole.backgroundConsoleError')
                : stage
                  ? t('devConsole.backgroundConsoleStage')
                  : t('devConsole.backgroundConsoleLedger')

      items.push({
        id: event.id,
        tone,
        createdAt: event.createdAt,
        label,
        title: stage ? formatClosedLoopStageTitle(stage) : event.title,
        summary: event.summary,
      })
    }

    return items.sort((left, right) => right.createdAt - left.createdAt)
  }, [
    activeSelfRun?.objective,
    closedLoopPreparationKey,
    formatTargetProcessStatus,
    formatTargetWatchdogStatus,
    isStreaming,
    latestTraceTurnSummary,
    selfIteration.events,
    targetDiagnostic?.watchdog.status,
    targetState,
    t,
  ])
  const latestPromotionIntent = useMemo(() => {
    const assistantMessage = [...messages].reverse().find((entry) => entry.role === 'assistant')
    if (!assistantMessage) {
      return null
    }

    const text = assistantMessage.blocks
      .filter((block) => block.type === 'text')
      .map((block) => block.text)
      .join('\n')
    const intent = extractSelfIterationPromotionIntent(text)

    return intent
      ? {
          messageId: assistantMessage.id,
          intent,
        }
      : null
  }, [messages])

  const devConsoleChatMessages = useMemo(
    () =>
      messages.map((entry) => {
        if (entry.role !== 'assistant') {
          return entry
        }
        return {
          ...entry,
          blocks: entry.blocks.map((block) =>
            block.type === 'text'
              ? { ...block, text: stripSelfIterationPromotionIntentFromText(block.text) }
              : block
          ),
        }
      }),
    [messages]
  )

  const promotionIntentMergeBaseEligible = useMemo(() => {
    if (
      !activeSelfRun ||
      !latestPromotionIntent ||
      !latestVerification ||
      latestVerificationFailed ||
      targetState?.workspace?.mode !== 'worktree' ||
      !hasSelfIterationRuntimeSettled(runtime.status) ||
      isStreaming ||
      isSendingSelfCommand ||
      isPreparingClosedLoop ||
      isSupervisorLoopDispatching ||
      isRestartingSelf ||
      selfIteration.isMutating ||
      selfTarget.isMutating ||
      targetInspection.isInspecting
    ) {
      return false
    }
    return true
  }, [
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
  ])

  useEffect(() => {
    if (!promotionIntentMergeBaseEligible || !lockedWorkspaceRoot) {
      setWorktreeGitHasPendingChanges(null)
      return
    }

    let cancelled = false
    void (async () => {
      try {
        const pending = Result.unwrap(
          await window.api.getSelfIterationTargetWorktreeHasPendingChanges({
            workspaceRoot: lockedWorkspaceRoot,
          })
        )
        if (!cancelled) {
          setWorktreeGitHasPendingChanges(pending)
        }
      } catch {
        if (!cancelled) {
          setWorktreeGitHasPendingChanges(false)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [
    promotionIntentMergeBaseEligible,
    lockedWorkspaceRoot,
    latestPromotionIntent?.messageId,
    targetState?.workspace?.targetRoot,
    targetState?.workspace?.branchName,
  ])

  const canShowPromotionIntentMerge =
    promotionIntentMergeBaseEligible && worktreeGitHasPendingChanges === true

  const latestUserMessageForWorktreeGit = useMemo(
    () => [...messages].reverse().find((entry) => entry.role === 'user'),
    [messages]
  )
  const worktreeGitRefreshKey = useMemo(
    () =>
      [
        currentSession.id,
        currentSession.workspaceVersion,
        latestUserMessageForWorktreeGit?.id ?? '',
        runtime.lastRunFinishedAt ?? '',
        runtime.status,
        targetWorkspaceRoot ?? '',
        targetState?.workspace?.mode ?? '',
        targetState?.workspace?.branchName ?? '',
      ].join(':'),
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

  useEffect(() => {
    if (!targetWorkspaceRoot || targetState?.workspace?.mode !== 'worktree') {
      setWorktreeGitSummary(null)
      return
    }

    let cancelled = false
    void (async () => {
      try {
        const summary = Result.unwrap(
          await window.api.getWorkspaceGitSummaryAtPath(currentSession.id, targetWorkspaceRoot)
        )
        if (!cancelled) {
          setWorktreeGitSummary(summary)
        }
      } catch {
        if (!cancelled) {
          setWorktreeGitSummary(null)
        }
      }
    })()

    return () => {
      cancelled = true
    }
  }, [worktreeGitRefreshKey, currentSession.id, targetWorkspaceRoot, targetState?.workspace?.mode])

  const promotionIntentMergeActionKey =
    latestPromotionIntent && activeSelfRun
      ? `${activeSelfRun.id}:${latestPromotionIntent.messageId}`
      : null

  const showPromotionIntentMergeCard =
    Boolean(promotionIntentMergeActionKey) &&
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

  useEffect(() => {
    if (!activeSelfRun || !latestVerification) {
      return
    }
    if (recordedVerificationTraceIdsRef.current.has(latestVerification.traceId)) {
      return
    }

    recordedVerificationTraceIdsRef.current.add(latestVerification.traceId)
    void window.api
      .appendSelfIterationEvent({
        runId: activeSelfRun.id,
        kind: latestVerificationFailed ? 'error' : 'verification',
        title: latestVerificationFailed ? 'Verification failed' : 'Verification passed',
        summary: summarizeVerificationEvidence(latestVerification),
        payload: {
          traceId: latestVerification.traceId,
          toolCallId: latestVerification.toolCallId,
          toolName: latestVerification.toolName,
          command: latestVerification.command,
          cwd: latestVerification.cwd,
          exitCode: latestVerification.exitCode,
          signal: latestVerification.signal,
          durationMs: latestVerification.durationMs,
          timedOut: latestVerification.timedOut,
          success: latestVerification.success,
          verificationKind: latestVerification.verificationKind,
          verificationStatus: latestVerification.verificationStatus,
          issues: latestVerification.issues,
          error: latestVerification.error,
        },
      })
      .then(() => {
        void selfIteration.refresh()
      })
      .catch(() => null)
  }, [activeSelfRun, latestVerification, latestVerificationFailed, selfIteration])

  const autoRepair = useSelfIterationAutoRepair({
    activeRun: activeSelfRun,
    runtimeStatus: runtime.status,
    isStreaming,
    isBusy: isSendingSelfCommand || isPreparingClosedLoop || selfIteration.isMutating,
    latestVerification,
    latestVerificationFailed,
    lockedWorkspaceRoot,
    resumeBrief: activeSelfRun?.continuationBrief ?? selfIteration.snapshot?.resumeBrief ?? null,
    targetDiagnostic,
    targetRuntimeSnapshot,
    ensureRun: selfIteration.ensureRun,
    dispatchPrompt: dispatchSelfIterationPrompt,
    refreshLedger: selfIteration.refresh,
    onAutoRepairError: (error) => {
      message.open({
        title: t('devConsole.repairFailedTitle'),
        description: error.message,
        tone: 'error',
        showClose: true,
      })
    },
  })

  async function dispatchSelfIterationPrompt(options: {
    objective: string
    eventTitle: string
    buildPrompt: (run: SelfIterationRunRecord) => string
    displayText?: string
    files?: File[]
    clearComposer?: boolean
    run?: SelfIterationRunRecord
  }): Promise<boolean> {
    const objective = options.objective.trim()
    if (!objective || isSendingSelfCommand) {
      return false
    }

    const canProceed = await validateBeforeSend()
    if (!canProceed) {
      if (preflightNotice) {
        message.open({
          title: preflightNotice.title,
          description: preflightNotice.description,
          tone: preflightNotice.tone === 'warning' ? 'warning' : 'error',
          showClose: true,
          onClose: clearPreflightNotice,
        })
      }
      return false
    }

    let runId: string | null = null

    try {
      setIsSendingSelfCommand(true)
      const run = options.run ?? (await selfIteration.ensureRun(objective))
      runId = run.id
      const selfIterationPrompt = options.buildPrompt(run)
      const visibleText = options.displayText ?? selfIterationPrompt
      const visibleSubmission = await buildComposerMessage(visibleText, options.files ?? [], locale)
      const composerContent = visibleSubmission.serialized.textBlocks.join('\n\n')
      const modelTextBlocks = options.files?.length
        ? [
            selfIterationPrompt,
            '',
            '[Composer content and attachments]',
            composerContent || 'none',
          ].join('\n')
        : selfIterationPrompt
      const submission = {
        ...visibleSubmission,
        summary: objective.truncate(160),
        developerContext: 'self-iteration-workbench' as const,
        serialized: {
          ...visibleSubmission.serialized,
          textBlocks: [modelTextBlocks],
        },
      }
      if (options.clearComposer ?? true) {
        setDraft({
          input: '',
          files: [],
        })
      }
      await sendMessage(submission)
      Result.unwrap(
        await window.api.appendSelfIterationEvent({
          runId: run.id,
          kind: 'chat-dispatched',
          title: options.eventTitle,
          summary: objective,
          payload: {
            sessionId: currentSession.id,
          },
        })
      )
      await selfIteration.refresh()
      clearPreflightNotice()
      return true
    } catch (error) {
      if (runId) {
        await window.api
          .appendSelfIterationEvent({
            runId,
            kind: 'error',
            title: `${options.eventTitle} failed`,
            summary: AppError.from(error).message,
            payload: {},
          })
          .catch(() => null)
      }
      throw error
    } finally {
      setIsSendingSelfCommand(false)
    }
  }

  function buildClosedLoopPrompt(
    objective: string,
    run: SelfIterationRunRecord,
    diagnostic: SelfIterationTargetDiagnostic | null,
    runtimeSnapshot: SelfIterationTargetRuntimeSnapshot | null,
    supervisorLoop?: RunClosedLoopPassOptions['supervisorLoop'],
    resumeBrief: string | null = run.continuationBrief,
    targetChatResult: SelfIterationTargetChatResult | null = null
  ): string {
    return [
      '[Self Lab / 受监督闭环任务]',
      `运行账本：${run.id}`,
      `源工作区：${lockedWorkspaceRoot ?? '不可用'}`,
      `当前分身工作区：${diagnostic?.target.workspace?.targetRoot ?? '尚未启动'}`,
      `当前分身分支：${diagnostic?.target.workspace?.branchName ?? '尚未启动'}`,
      latestClosedLoopStage
        ? `最近持久化闭环阶段：${latestClosedLoopStage.stage} at ${new Date(
            latestClosedLoopStage.createdAt
          ).toISOString()}`
        : '最近持久化闭环阶段：不可用',
      `最新用户指令（最高优先级）：${objective}`,
      `目标：${objective}`,
      run.objective !== objective ? `原始运行目标：${run.objective}` : null,
      supervisorLoop ? `监督循环轮次：${supervisorLoop.round}/${supervisorLoop.maxRounds}` : null,
      supervisorLoop?.reason ? `监督循环原因：${supervisorLoop.reason}` : null,
      '',
      buildSelfIterationProjectGuidancePrompt(locale),
      '',
      '监督契约：',
      '1. 编辑前先检查当前 git diff 和相关文件。',
      '2. 不要触碰模型路由、OpenRouter 或模型选择代码，除非用户本轮明确要求。',
      '3. 一个 dev session 只维护当前 run 的隔离 worktree 分支；修改、验证和分身运行都留在该分支，不能直接写稳定源工作区。',
      '4. 分身运行目标按需调度：不要在任务开始时默认启动；只有需要隔离复现、冷启动检查或让分身验证时，才调用 start_self_iteration_target，默认 useWorktree=true。',
      '5. 需要分身验证时：先说明计划；如果分身工具尚未开放，先用 enable_tool_categories 申请 system-control 和 workspace-execute；再调用 start_self_iteration_target；随后用 chat_with_self_iteration_target。这个工具会生成开发者批准卡片，必须等我点击批准后才会发送给分身。',
      `6. 改动后必须运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND} 完整架构测试；如果失败，保留失败证据并继续修复后重跑。`,
      '7. 代码改动影响冷启动、页面布局或运行时状态时，再 inspect_self_iteration_target 收集截图、DOM、console 和日志证据。',
      '8. 轮次数是上限，不是目标；目标完成且验证通过后，用 promotion intent 行请求收尾。若 main/preload/shared/启动配置或冷启动行为改动需要宿主重启，在 intent 中设置 requiresHostRestart=true。',
      '9. 改动影响行为、架构、提示词、验证策略或长期约束时，同步更新对应文档。',
      '10. 非项目草稿、临时报告和生成文档写到 session 工区。',
      '11. 破坏性命令或不可逆 Git 操作前必须请求确认。',
      SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION,
      '',
      resumeBrief ? `账本续接摘要：\n${resumeBrief}` : '账本续接摘要：不可用',
      '',
      diagnostic
        ? `分身运行诊断：\n${diagnostic.resumePrompt}`
        : '分身运行诊断：尚未启动。需要时由你按需调用 start_self_iteration_target。',
      '',
      formatTargetRuntimeSnapshotForPrompt(runtimeSnapshot),
      '',
      formatTargetChatResultForPrompt(targetChatResult),
    ]
      .filter((line): line is string => line !== null)
      .join('\n')
  }

  async function recordClosedLoopStage(
    run: SelfIterationRunRecord,
    stage: ClosedLoopStage,
    payload: Record<string, unknown> = {}
  ): Promise<void> {
    const phase =
      stage === 'inspect-target' || stage === 'target-chat'
        ? 'verify'
        : stage === 'dispatch-model' || stage === 'dispatch-complete'
          ? 'plan'
          : 'discover'

    await Promise.all([
      window.api
        .updateSelfIterationRun({
          runId: run.id,
          status: 'running',
          phase,
          currentStep: `closed-loop:${stage}`,
        })
        .catch(() => null),
      window.api
        .appendSelfIterationEvent({
          runId: run.id,
          kind: 'status',
          title: '闭环阶段',
          summary: stage,
          payload: {
            stage,
            sessionId: currentSession.id,
            ...payload,
          },
        })
        .catch(() => null),
    ])
  }

  async function runClosedLoopPass(options: RunClosedLoopPassOptions = {}): Promise<boolean> {
    const files = options.files ?? draft.files
    const objective = options.objective?.trim() || draft.input.trim()

    if (!objective) {
      message.open({
        title: t('devConsole.objectiveRequiredTitle'),
        description: t('devConsole.objectiveRequiredDescription'),
        tone: 'warning',
        showClose: true,
      })
      return false
    }

    try {
      setIsPreparingClosedLoop(true)
      setClosedLoopPreparationKey('devConsole.closedLoopPreparingLedger')
      const run = options.run ?? (await selfIteration.ensureRun(objective))
      const durableStageBrief = formatClosedLoopStageForPrompt(latestClosedLoopStage)
      const dispatchResumeBrief =
        [durableStageBrief, run.continuationBrief || selfIteration.snapshot?.resumeBrief]
          .filter(Boolean)
          .join('\n\n') || null
      await recordClosedLoopStage(run, 'prepare-ledger', {
        objective,
        supervisorLoop: options.supervisorLoop ?? null,
      })
      await window.api
        .appendSelfIterationEvent({
          runId: run.id,
          kind: 'note',
          title: options.supervisorLoop ? '监督闭环轮次开始准备' : '闭环准备开始',
          summary: objective,
          payload: {
            timeoutMs: CLOSED_LOOP_TARGET_READY_TIMEOUT_MS,
            supervisorLoop: options.supervisorLoop ?? null,
          },
        })
        .catch(() => null)

      setClosedLoopPreparationKey('devConsole.closedLoopPreparingTarget')
      await recordClosedLoopStage(run, 'prepare-target', {
        targetStatus: selfTarget.target?.status ?? null,
      })
      let diagnostic = await selfTarget.refresh()
      const targetStatus = diagnostic?.target.status ?? selfTarget.target?.status
      const targetIsActive =
        targetStatus === 'starting' || targetStatus === 'running' || targetStatus === 'stopping'
      const targetBranchName = diagnostic?.target.workspace?.branchName ?? ''
      const runBranchToken = run.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 10)
      const targetBelongsToDifferentRun =
        diagnostic?.target.workspace?.mode === 'worktree' &&
        !!targetBranchName &&
        !targetBranchName.includes(runBranchToken)
      const targetWatchdogNeedsRestart =
        diagnostic?.watchdog.status === 'stale' && diagnostic.watchdog.canRestart
      const targetShouldRestart = targetBelongsToDifferentRun || targetWatchdogNeedsRestart

      if (!targetIsActive) {
        await window.api
          .appendSelfIterationEvent({
            runId: run.id,
            kind: 'note',
            title: '分身启动已延后',
            summary: '只有主模型判断需要隔离验证时才会启动分身。',
            payload: {
              targetStatus,
              watchdog: diagnostic?.watchdog ?? null,
            },
          })
          .catch(() => null)
        await window.api
          .updateSelfIterationRun({
            runId: run.id,
            status: 'running',
            phase: 'plan',
            currentStep: '等待主模型按需调度分身',
            continuationBrief:
              [
                dispatchResumeBrief,
                diagnostic ? `分身运行诊断：\n${diagnostic.resumePrompt}` : null,
              ]
                .filter(Boolean)
                .join('\n\n') ||
              dispatchResumeBrief ||
              undefined,
          })
          .catch(() => null)

        setClosedLoopPreparationKey('devConsole.closedLoopDispatching')
        await recordClosedLoopStage(run, 'dispatch-model', {
          targetDeferred: true,
          targetStatus,
        })
        const dispatched = await dispatchSelfIterationPrompt({
          objective,
          eventTitle: options.supervisorLoop ? '监督闭环轮次已发送' : '闭环任务已发送',
          displayText: objective,
          files,
          clearComposer: options.clearComposer,
          buildPrompt: (run) =>
            options.supervisorLoop
              ? buildSelfIterationSupervisorContinuationPrompt({
                  run,
                  objective,
                  workspaceRoot: lockedWorkspaceRoot,
                  nextRound: options.supervisorLoop.round,
                  maxRounds: options.supervisorLoop.maxRounds,
                  resumeBrief: [durableStageBrief, dispatchResumeBrief]
                    .filter(Boolean)
                    .join('\n\n'),
                  latestVerification,
                  latestVerificationFailed,
                  targetDiagnostic: diagnostic,
                  targetRuntimeSnapshot: null,
                })
              : buildClosedLoopPrompt(
                  objective,
                  run,
                  diagnostic,
                  null,
                  undefined,
                  dispatchResumeBrief,
                  null
                ),
          run,
        })
        if (!dispatched) {
          setClosedLoopPreparationKey(null)
          return false
        }
        await window.api
          .appendSelfIterationEvent({
            runId: run.id,
            kind: 'note',
            title: options.supervisorLoop ? '监督闭环轮次已请求' : '闭环任务已请求',
            summary: objective,
            payload: {
              targetDeferred: true,
              supervisorLoop: options.supervisorLoop ?? null,
            },
          })
          .catch(() => null)
        if (options.armAutoRepair ?? true) {
          await autoRepair.arm(run, objective)
        }
        await recordClosedLoopStage(run, 'dispatch-complete', {
          targetDeferred: true,
        })
        setClosedLoopPreparationKey(null)
        return true
      }

      let preparedTarget = selfTarget.target
      if (targetIsActive && targetShouldRestart) {
        await window.api
          .appendSelfIterationEvent({
            runId: run.id,
            kind: 'note',
            title: '分身看门狗触发重启',
            summary: targetBelongsToDifferentRun
              ? '当前分身 worktree 属于另一轮运行。'
              : (diagnostic?.watchdog.headline ?? '分身看门狗请求重启。'),
            payload: {
              targetBelongsToDifferentRun,
              watchdog: diagnostic?.watchdog ?? null,
              targetStatus,
              targetBranchName,
            },
          })
          .catch(() => null)
        await selfTarget.stop(true)
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, 800)
        })
        diagnostic = await selfTarget.refresh()
      }

      if (!targetIsActive || targetShouldRestart) {
        preparedTarget = await selfTarget.start(targetCommand.trim() || undefined, {
          runId: run.id,
          objective,
          useWorktree: true,
        })
        diagnostic = await selfTarget.refresh()
      }

      const preparedWorkspaceRoot =
        preparedTarget?.workspace?.targetRoot ?? diagnostic?.target.workspace?.targetRoot ?? null
      if (preparedWorkspaceRoot) {
        setIterationWorkspaceRoot(preparedWorkspaceRoot)
        await workspaceLock.ensureActiveRoot(preparedWorkspaceRoot)
      }

      setClosedLoopPreparationKey('devConsole.closedLoopPreparingEvidence')
      await recordClosedLoopStage(run, 'inspect-target', {
        targetWorkspace: preparedWorkspaceRoot,
        watchdog: diagnostic?.watchdog ?? null,
      })
      const runtimeSnapshot =
        (await targetInspection.waitForReady({
          includeConsole: true,
          includeDom: true,
          includeScreenshot: true,
          timeoutMs: CLOSED_LOOP_TARGET_READY_TIMEOUT_MS,
        })) ?? targetRuntimeSnapshot
      await recordClosedLoopStage(run, 'target-chat', {
        deferredToModel: true,
        runtimeSnapshotError: runtimeSnapshot?.error ?? null,
        pageUrl: runtimeSnapshot?.url ?? null,
      })
      const targetChatResult: SelfIterationTargetChatResult | null = null

      await window.api
        .appendSelfIterationEvent({
          runId: run.id,
          kind: runtimeSnapshot?.error ? 'error' : 'note',
          title: runtimeSnapshot?.error ? '分身证据采集失败' : '分身证据已采集',
          summary: buildTargetSnapshotSummary(runtimeSnapshot),
          payload: buildTargetSnapshotLedgerPayload(runtimeSnapshot),
        })
        .catch(() => null)

      await window.api
        .updateSelfIterationRun({
          runId: run.id,
          status: 'running',
          phase: 'plan',
          currentStep: runtimeSnapshot?.error
            ? '分身证据采集报告了问题'
            : '已为闭环任务采集分身运行证据',
          continuationBrief: [
            dispatchResumeBrief,
            '',
            formatTargetRuntimeSnapshotForPrompt(runtimeSnapshot),
            '',
            formatTargetChatResultForPrompt(targetChatResult),
          ]
            .filter(Boolean)
            .join('\n'),
        })
        .catch(() => null)

      setClosedLoopPreparationKey('devConsole.closedLoopDispatching')
      await recordClosedLoopStage(run, 'dispatch-model', {
        targetChatDeferredToModel: true,
      })
      const dispatched = await dispatchSelfIterationPrompt({
        objective,
        eventTitle: options.supervisorLoop ? '监督闭环轮次已发送' : '闭环任务已发送',
        displayText: objective,
        files,
        clearComposer: options.clearComposer,
        buildPrompt: (run) =>
          options.supervisorLoop
            ? buildSelfIterationSupervisorContinuationPrompt({
                run,
                objective,
                workspaceRoot: lockedWorkspaceRoot,
                nextRound: options.supervisorLoop.round,
                maxRounds: options.supervisorLoop.maxRounds,
                resumeBrief: [
                  durableStageBrief,
                  dispatchResumeBrief,
                  formatTargetChatResultForPrompt(targetChatResult),
                ]
                  .filter(Boolean)
                  .join('\n\n'),
                latestVerification,
                latestVerificationFailed,
                targetDiagnostic: diagnostic,
                targetRuntimeSnapshot: runtimeSnapshot,
              })
            : buildClosedLoopPrompt(
                objective,
                run,
                diagnostic,
                runtimeSnapshot,
                undefined,
                dispatchResumeBrief,
                targetChatResult
              ),
        run,
      })
      if (!dispatched) {
        setClosedLoopPreparationKey(null)
        return false
      }
      await window.api
        .appendSelfIterationEvent({
          runId: run.id,
          kind: 'note',
          title: options.supervisorLoop ? '监督闭环轮次已请求' : '闭环任务已请求',
          summary: objective,
          payload: {
            targetHealth: diagnostic?.health ?? null,
            targetInspectionError: runtimeSnapshot?.error ?? null,
            targetPageUrl: runtimeSnapshot?.url ?? null,
            supervisorLoop: options.supervisorLoop ?? null,
          },
        })
        .catch(() => null)
      if (options.armAutoRepair ?? true) {
        await autoRepair.arm(run, objective)
      }
      await recordClosedLoopStage(run, 'dispatch-complete', {
        targetHealth: diagnostic?.health ?? null,
        targetInspectionError: runtimeSnapshot?.error ?? null,
      })
      setClosedLoopPreparationKey(null)
      return true
    } catch (error) {
      message.open({
        title: t('devConsole.closedLoopFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
      setClosedLoopPreparationKey(null)
      return false
    } finally {
      setIsPreparingClosedLoop(false)
      setIsTargetChatSending(false)
      await selfIteration.refresh().catch(() => null)
    }
  }

  async function handleRunClosedLoopOnce(): Promise<void> {
    await runClosedLoopPass({
      clearComposer: true,
      armAutoRepair: true,
    })
  }

  function commitSupervisorLoopPlan(plan: SelfIterationSupervisorLoopPlan): void {
    setSupervisorLoopPlan(plan)
    saveSelfIterationSupervisorLoopPlan(plan)
  }

  async function finishSupervisorLoop(
    plan: SelfIterationSupervisorLoopPlan,
    status: 'completed' | 'stopped' | 'failed',
    reason: string
  ): Promise<void> {
    const nextPlan = finishSelfIterationSupervisorLoop(
      plan,
      status,
      reason,
      Date.now(),
      latestVerification?.traceId ?? plan.lastVerificationTraceId
    )
    commitSupervisorLoopPlan(nextPlan)

    await window.api
      .appendSelfIterationEvent({
        runId: plan.runId,
        kind: status === 'failed' ? 'error' : status === 'stopped' ? 'abort' : 'note',
        title:
          status === 'completed'
            ? '监督闭环已完成'
            : status === 'stopped'
              ? '监督闭环已停止'
              : '监督闭环失败',
        summary: reason,
        payload: {
          maxRounds: plan.maxRounds,
          dispatchedRounds: plan.dispatchedRounds,
          latestVerificationTraceId: latestVerification?.traceId ?? null,
        },
      })
      .catch(() => null)

    await window.api
      .updateSelfIterationRun({
        runId: plan.runId,
        status: status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : 'paused',
        phase: status === 'completed' ? 'review' : 'paused',
        currentStep: reason,
        continuationBrief: [
          selfIteration.snapshot?.resumeBrief ?? activeSelfRun?.continuationBrief,
          '',
          `监督闭环状态：${status}`,
          `原因：${reason}`,
        ]
          .filter(Boolean)
          .join('\n'),
      })
      .catch(() => null)
    await selfIteration.refresh().catch(() => null)
  }

  async function dispatchSupervisorLoopRound(
    plan: SelfIterationSupervisorLoopPlan,
    round: number,
    reason: string,
    runOverride?: SelfIterationRunRecord,
    options: { clearComposer?: boolean } = {}
  ): Promise<void> {
    const run = runOverride ?? activeSelfRun
    if (!run || run.id !== plan.runId) {
      await finishSupervisorLoop(plan, 'failed', '当前自迭代运行不可用。')
      return
    }

    setIsSupervisorLoopDispatching(true)
    try {
      const dispatched = await runClosedLoopPass({
        objective: plan.objective,
        run,
        supervisorLoop: {
          round,
          maxRounds: plan.maxRounds,
          reason,
        },
        clearComposer: options.clearComposer ?? false,
        armAutoRepair: true,
      })

      if (!dispatched) {
        await finishSupervisorLoop(plan, 'failed', '监督闭环轮次未能发送。')
        return
      }

      const nextPlan = markSelfIterationSupervisorLoopDispatched(plan, {
        now: Date.now(),
        dispatchedRounds: round,
        lastVerificationTraceId: latestVerification?.traceId ?? plan.lastVerificationTraceId,
      })
      commitSupervisorLoopPlan(nextPlan)

      await window.api
        .appendSelfIterationEvent({
          runId: plan.runId,
          kind: 'note',
          title: '监督闭环轮次已发送',
          summary: `${round}/${plan.maxRounds}: ${reason}`,
          payload: {
            round,
            maxRounds: plan.maxRounds,
            latestVerificationTraceId: latestVerification?.traceId ?? null,
          },
        })
        .catch(() => null)
    } finally {
      setIsSupervisorLoopDispatching(false)
    }
  }

  async function handleStartSupervisorLoop(): Promise<void> {
    const objective = draft.input.trim()
    const now = Date.now()

    if (!objective) {
      message.open({
        title: t('devConsole.objectiveRequiredTitle'),
        description: t('devConsole.objectiveRequiredDescription'),
        tone: 'warning',
        showClose: true,
      })
      return
    }

    try {
      const run = await selfIteration.ensureRun(objective)
      const plan = createSelfIterationSupervisorLoopPlan({
        sessionId: currentSession.id,
        runId: run.id,
        workspaceRoot: lockedWorkspaceRoot ?? run.workspaceRoot,
        objective,
        maxRounds: loopMaxRounds,
        now,
      })
      commitSupervisorLoopPlan(plan)

      await window.api
        .appendSelfIterationEvent({
          runId: run.id,
          kind: 'note',
          title: '监督闭环已启动',
          summary: objective,
          payload: {
            maxRounds: plan.maxRounds,
            sessionId: currentSession.id,
          },
        })
        .catch(() => null)

      await dispatchSupervisorLoopRound(plan, 1, '首轮监督闭环。', run, { clearComposer: true })
    } catch (error) {
      message.open({
        title: t('devConsole.supervisorLoopFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  }

  async function handleAwaitingInputSubmit(answer: string): Promise<void> {
    const submission = {
      ...(await buildComposerMessage(answer, [], locale)),
      developerContext: 'self-iteration-workbench' as const,
    }

    await sendMessage(submission)
  }

  async function handleStopSupervisorLoop(): Promise<void> {
    setIsSupervisorLoopDispatching(false)
    setIsPreparingClosedLoop(false)
    setIsTargetChatSending(false)
    setClosedLoopPreparationKey(null)
    stopStreaming()

    if (!currentSupervisorLoopPlan) {
      clearSelfIterationSupervisorLoopPlan()
      setSupervisorLoopPlan(null)
      await stopTargetAfterInterruption('supervisor-loop-stop-without-active-plan')
      return
    }

    await finishSupervisorLoop(
      currentSupervisorLoopPlan,
      'stopped',
      'User stopped the supervised self-iteration loop.'
    )
    await stopTargetAfterInterruption('supervisor-loop-stopped')
  }

  async function handleRepairFailedVerification(): Promise<void> {
    if (!latestVerificationFailed || !latestVerification) {
      message.open({
        title: t('devConsole.noFailedVerificationTitle'),
        description: t('devConsole.noFailedVerificationDescription'),
        tone: 'warning',
        showClose: true,
      })
      return
    }

    try {
      await autoRepair.dispatchManualRepair()
    } catch (error) {
      message.open({
        title: t('devConsole.repairFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  }

  async function handleAbortSelfRun(): Promise<void> {
    stopStreaming()
    await selfIteration
      .appendEvent({
        kind: 'abort',
        title: 'Abort requested',
        summary: 'User interrupted this self-iteration run.',
        payload: {},
      })
      .catch(() => null)
    await selfIteration
      .updateRun({
        status: 'aborted',
        phase: 'paused',
        currentStep: 'aborted by user',
      })
      .catch(() => null)
    await stopTargetAfterInterruption('self-iteration-aborted')
  }

  async function stopTargetAfterInterruption(reason: string): Promise<void> {
    if (!targetIsLive) {
      return
    }

    try {
      const target = await selfTarget.stop(true)
      await selfIteration
        .appendEvent({
          kind: 'abort',
          title: '中断后已停止分身',
          summary: reason,
          payload: {
            reason,
            pid: target?.pid ?? null,
            status: target?.status ?? null,
          },
        })
        .catch(() => null)
    } catch (error) {
      await selfIteration
        .appendEvent({
          kind: 'error',
          title: '分身中断清理失败',
          summary: AppError.from(error).message,
          payload: {
            reason,
          },
        })
        .catch(() => null)
    }
  }

  async function handleStopTargetFromOverlay(): Promise<void> {
    await stopTargetAfterInterruption('runtime-target-overlay-stop')
  }

  function handleResumeFromBrief(): void {
    const brief = selfIteration.snapshot?.resumeBrief
    if (!brief) {
      return
    }

    setDraft((current) => ({
      ...current,
      input: [
        '[Self Lab / 开发自迭代续接命令]',
        `从下面的持久化账本续接本轮自迭代。先检查当前 diff，并按项目文档路线恢复上下文，再继续最小有用下一步；收尾前运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}，必要时同步对应文档。`,
        '',
        brief,
      ].join('\n'),
    }))
  }

  function handlePrepareVerificationCommand(): void {
    setDraft((current) => ({
      ...current,
      input: t('devConsole.verifyCommandTemplate'),
    }))
  }

  async function handleStartTarget(): Promise<void> {
    try {
      const objective =
        draft.input.trim() || activeSelfRun?.objective || t('devConsole.closedLoopDefaultObjective')
      const run = activeSelfRun ?? (await selfIteration.ensureRun(objective))
      const target = await selfTarget.start(targetCommand.trim() || undefined, {
        runId: run.id,
        objective,
        useWorktree: true,
      })
      if (target) {
        if (target.workspace?.targetRoot) {
          setIterationWorkspaceRoot(target.workspace.targetRoot)
          await workspaceLock.ensureActiveRoot(target.workspace.targetRoot)
        }
        await selfIteration
          .appendEvent({
            kind: 'note',
            title: '分身已启动',
            summary: target.command,
            payload: {
              pid: target.pid,
              logPath: target.logPath,
              remoteDebuggingPort: target.remoteDebuggingPort,
              targetWorkspace: target.workspace,
            },
          })
          .catch(() => null)
      }
    } catch (error) {
      message.open({
        title: t('devConsole.targetStartFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  }

  async function handleStopTarget(force = false): Promise<void> {
    try {
      const target = await selfTarget.stop(force)
      if (target) {
        await selfIteration
          .appendEvent({
            kind: 'note',
            title: force ? '分身已强制停止' : '分身停止请求已发送',
            summary: target.command,
            payload: {
              pid: target.pid,
              status: target.status,
            },
          })
          .catch(() => null)
      }
    } catch (error) {
      message.open({
        title: t('devConsole.targetStopFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  }

  async function handleRestartTarget(): Promise<void> {
    try {
      const objective =
        draft.input.trim() || activeSelfRun?.objective || t('devConsole.closedLoopDefaultObjective')
      const run = activeSelfRun ?? (await selfIteration.ensureRun(objective))
      await selfTarget.stop(true)
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 800)
      })
      const target = await selfTarget.start(targetCommand.trim() || undefined, {
        runId: run.id,
        objective,
        useWorktree: true,
      })
      if (target) {
        if (target.workspace?.targetRoot) {
          setIterationWorkspaceRoot(target.workspace.targetRoot)
          await workspaceLock.ensureActiveRoot(target.workspace.targetRoot)
        }
        await selfIteration
          .appendEvent({
            kind: 'note',
            title: '分身已重启',
            summary: target.command,
            payload: {
              pid: target.pid,
              logPath: target.logPath,
              remoteDebuggingPort: target.remoteDebuggingPort,
              targetWorkspace: target.workspace,
            },
          })
          .catch(() => null)
      }
    } catch (error) {
      message.open({
        title: t('devConsole.targetRestartFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  }

  async function handleRestartSelfAndResume(
    promotionReason?: string,
    options: {
      modelRequiresHostRestart?: boolean
      modelRestartReason?: string | null
    } = {}
  ): Promise<boolean> {
    try {
      setIsRestartingSelf(true)
      const objective =
        draft.input.trim() || activeSelfRun?.objective || t('devConsole.closedLoopDefaultObjective')
      const run = activeSelfRun ?? (await selfIteration.ensureRun(objective))

      if (!latestVerification || latestVerificationFailed) {
        throw new AppError(
          'VALIDATION',
          'Cannot promote the self-iteration target without a passing verification result.'
        )
      }

      const diagnosticBeforeRestart = await selfTarget.refresh()
      if (diagnosticBeforeRestart?.target.workspace?.mode !== 'worktree') {
        throw new AppError(
          'VALIDATION',
          'Cannot promote because the runtime target is not running from an isolated branch worktree.'
        )
      }

      await selfTarget.stop(true)
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 800)
      })
      const restartedTarget = await selfTarget.start(targetCommand.trim() || undefined, {
        runId: run.id,
        objective,
        useWorktree: true,
      })
      if (restartedTarget?.workspace?.targetRoot) {
        setIterationWorkspaceRoot(restartedTarget.workspace.targetRoot)
        await workspaceLock.ensureActiveRoot(restartedTarget.workspace.targetRoot)
      }

      const restartSnapshot = await targetInspection.waitForReady({
        includeConsole: true,
        includeDom: true,
        includeScreenshot: true,
        timeoutMs: CLOSED_LOOP_TARGET_READY_TIMEOUT_MS,
      })
      const diagnosticAfterRestart = await selfTarget.refresh()

      await selfIteration
        .appendEvent({
          kind: restartSnapshot?.error ? 'error' : 'note',
          title: restartSnapshot?.error
            ? 'Promotion runtime restart failed'
            : 'Promotion runtime restart verified',
          summary: buildTargetSnapshotSummary(restartSnapshot),
          payload: {
            ...buildTargetSnapshotLedgerPayload(restartSnapshot),
            promotionReason: promotionReason ?? null,
          },
        })
        .catch(() => null)

      if (restartSnapshot?.error) {
        throw new AppError(
          'VALIDATION',
          `Cannot promote because target restart inspection failed: ${restartSnapshot.error}`
        )
      }
      if (restartSnapshot?.runtimeErrors.length) {
        throw new AppError(
          'VALIDATION',
          `Cannot promote because target restart reported runtime errors: ${restartSnapshot.runtimeErrors
            .map((entry) => entry.message)
            .slice(0, 3)
            .join('; ')}`
        )
      }
      if (diagnosticAfterRestart?.health !== 'healthy') {
        throw new AppError(
          'VALIDATION',
          `Cannot promote because target health is ${diagnosticAfterRestart?.health ?? 'unknown'}.`
        )
      }

      const promotion = Result.unwrap(
        await window.api.promoteSelfIterationTarget({
          workspaceRoot: lockedWorkspaceRoot ?? run.workspaceRoot,
          runId: run.id,
          commitMessage: `Self-iteration ${run.id}: ${objective}`,
        })
      )
      const prompt = [
        buildSelfIterationRestartResumePrompt({
          run,
          workspaceRoot: lockedWorkspaceRoot,
          resumeBrief: selfIteration.snapshot?.resumeBrief ?? run.continuationBrief,
          latestVerification,
          targetDiagnostic: diagnosticAfterRestart ?? targetDiagnostic,
          targetRuntimeSnapshot: restartSnapshot ?? targetRuntimeSnapshot,
        }),
        [
          '',
          '[Target Branch Promotion]',
          `Reason: ${promotionReason ?? 'Model requested promotion.'}`,
          `Branch: ${promotion.branchName}`,
          `Commit: ${promotion.commitSha ?? '-'}`,
          `Merged into: ${promotion.sourceBranch ?? 'current branch'}`,
          promotion.changedFiles.length
            ? `Changed files:\n${promotion.changedFiles.map((file) => `- ${file}`).join('\n')}`
            : 'Changed files: none',
          promotion.mergeOutput ? `Merge output:\n${promotion.mergeOutput}` : null,
        ]
          .filter((line): line is string => line !== null)
          .join('\n'),
      ]
        .filter((line): line is string => line !== null)
        .join('\n')

      const restartRequest = createSelfIterationHostRestartRequest({
        sessionId: currentSession.id,
        runId: run.id,
        promotion,
        modelRequiresRestart: options.modelRequiresHostRestart === true,
        modelRestartReason: options.modelRestartReason,
        promotionReason,
      })

      if (restartRequest) {
        savePendingSelfIterationRestartResume({
          version: 1,
          sessionId: currentSession.id,
          runId: run.id,
          workspaceRoot: lockedWorkspaceRoot ?? run.workspaceRoot,
          objective,
          prompt,
          autoDispatch: true,
          createdAt: Date.now(),
        })
        saveSelfIterationHostRestartRequest(restartRequest)
        setHostRestartRequest(restartRequest)

        await window.api
          .appendSelfIterationEvent({
            runId: run.id,
            kind: 'resume',
            title: 'Control app restart requested',
            summary: restartRequest.reason,
            payload: {
              sessionId: currentSession.id,
              autoDispatch: true,
              promotion,
              promotionReason: promotionReason ?? null,
              restartReason: restartRequest.reason,
              changedFiles: promotion.changedFiles,
            },
          })
          .catch(() => null)
        await window.api
          .updateSelfIterationRun({
            runId: run.id,
            status: 'paused',
            phase: 'paused',
            currentStep: 'waiting for developer host restart approval',
            continuationBrief: prompt,
          })
          .catch(() => null)
        setIsRestartingSelf(false)
        return true
      }

      clearPendingSelfIterationRestartResume()
      clearSelfIterationHostRestartRequest()
      setHostRestartRequest(null)
      await window.api
        .appendSelfIterationEvent({
          runId: run.id,
          kind: 'note',
          title: 'Target branch promoted without host restart',
          summary: promotionReason ?? objective,
          payload: {
            promotion,
            promotionReason: promotionReason ?? null,
            changedFiles: promotion.changedFiles,
          },
        })
        .catch(() => null)
      await window.api
        .updateSelfIterationRun({
          runId: run.id,
          status: 'completed',
          phase: 'review',
          currentStep: 'target branch promoted; host restart not required',
          continuationBrief: prompt,
        })
        .catch(() => null)
      setIsRestartingSelf(false)
      return true
    } catch (error) {
      setIsRestartingSelf(false)
      message.open({
        title: t('devConsole.restartSelfFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
      return false
    }
  }

  async function handleConfirmPromotionIntentMerge(): Promise<void> {
    if (
      !activeSelfRun ||
      !latestPromotionIntent ||
      !latestVerification ||
      latestVerificationFailed ||
      !promotionIntentMergeBaseEligible ||
      targetState?.workspace?.mode !== 'worktree' ||
      !lockedWorkspaceRoot
    ) {
      return
    }

    const actionKey = `${activeSelfRun.id}:${latestPromotionIntent.messageId}`
    if (promotionMergeHandledForKey === actionKey) {
      return
    }

    try {
      const stillPending = Result.unwrap(
        await window.api.getSelfIterationTargetWorktreeHasPendingChanges({
          workspaceRoot: lockedWorkspaceRoot,
        })
      )
      if (!stillPending) {
        message.open({
          title: t('devConsole.promotionIntentMergeNoChangesTitle'),
          description: t('devConsole.promotionIntentMergeNoChangesDescription'),
          tone: 'info',
          showClose: true,
        })
        return
      }

      await selfIteration
        .appendEvent({
          kind: 'note',
          title: 'Promotion intent accepted',
          summary: latestPromotionIntent.intent.reason,
          payload: {
            messageId: latestPromotionIntent.messageId,
            verificationTraceId: latestVerification.traceId,
          },
        })
        .catch(() => null)

      if (supervisorLoopIsActive && currentSupervisorLoopPlan?.runId === activeSelfRun.id) {
        await finishSupervisorLoop(
          currentSupervisorLoopPlan,
          'completed',
          latestPromotionIntent.intent.reason
        )
      }

      const promoted = await handleRestartSelfAndResume(latestPromotionIntent.intent.reason, {
        modelRequiresHostRestart: latestPromotionIntent.intent.requiresHostRestart,
        modelRestartReason: latestPromotionIntent.intent.restartReason,
      })
      if (promoted) {
        setPromotionMergeHandledForKey(actionKey)
      }
    } catch (error) {
      message.open({
        title: t('devConsole.promotionIntentMergeFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  }

  async function handleApproveHostRestartRequest(): Promise<void> {
    if (!hostRestartRequest) {
      return
    }

    const request = hostRestartRequest
    try {
      setIsRestartingSelf(true)
      await window.api
        .appendSelfIterationEvent({
          runId: request.runId,
          kind: 'resume',
          title: 'Control app restart approved',
          summary: request.reason,
          payload: {
            promotion: request.promotion,
            changedFiles: request.changedFiles,
          },
        })
        .catch(() => null)
      clearSelfIterationHostRestartRequest()
      setHostRestartRequest(null)

      Result.unwrap(
        await window.api.relaunchApp({
          reason: `Self-iteration host restart for ${request.runId}: ${request.reason}`,
        })
      )
    } catch (error) {
      saveSelfIterationHostRestartRequest(request)
      setHostRestartRequest(request)
      setIsRestartingSelf(false)
      message.open({
        title: t('devConsole.restartSelfFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    }
  }

  function handleUseTargetDiagnostic(): void {
    if (!targetDiagnostic) {
      return
    }

    setDraft((current) => ({
      ...current,
      input: [
        '[Self Lab / 分身运行诊断]',
        '把这份分身运行诊断作为当前调试上下文。编辑前先检查相关代码和 diff，然后运行最小有用验证。',
        '',
        targetDiagnostic.resumePrompt,
      ].join('\n'),
    }))
  }

  function handleUseFullSelfIterationContext(): void {
    const sections = [
      '[Self Lab / 完整恢复上下文]',
      `使用这份持久化自迭代账本和分身运行诊断继续闭环调试。先检查当前 diff，并按项目文档路线恢复上下文，保持改动聚焦；结束前运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}，必要时同步对应文档。`,
      '',
      buildSelfIterationProjectGuidancePrompt(locale),
      '',
      selfIteration.snapshot?.resumeBrief
        ? `账本续接摘要：\n${selfIteration.snapshot.resumeBrief}`
        : '账本续接摘要：不可用',
      '',
      targetDiagnostic
        ? `分身运行诊断：\n${targetDiagnostic.resumePrompt}`
        : '分身运行诊断：不可用',
      '',
      formatTargetRuntimeSnapshotForPrompt(targetRuntimeSnapshot),
    ]

    setDraft((current) => ({
      ...current,
      input: sections.join('\n'),
    }))
  }

  async function handleInspectTargetRuntime(): Promise<void> {
    try {
      setInspectorError(null)
      const snapshot = await targetInspection.waitForReady({
        includeConsole: true,
        includeDom: true,
        includeScreenshot: true,
        timeoutMs: 8_000,
      })
      if (snapshot) {
        await selfIteration
          .appendEvent({
            kind: snapshot.error ? 'error' : 'note',
            title: snapshot.error ? '分身运行检查失败' : '分身运行已检查',
            summary: snapshot.error ?? snapshot.url ?? snapshot.title,
            payload: {
              selectedPageId: snapshot.selectedPageId,
              pageCount: snapshot.pages.length,
              consoleCount: snapshot.consoleEntries.length,
              domCount: snapshot.domOutline.length,
            },
          })
          .catch(() => null)
      }
    } catch (error) {
      setInspectorError(AppError.from(error).message)
    }
  }

  function buildTargetChatReplyText(result: SelfIterationTargetChatResult): string {
    if (result.error) {
      return result.error
    }

    return (
      result.status?.lastAssistantText ??
      (result.sent ? t('devConsole.targetChatNoReply') : t('devConsole.targetChatNotSent'))
    )
  }

  function buildTargetChatDetail(result: SelfIterationTargetChatResult): string {
    const status = result.status
    const target = result.target
    const detail = [
      `${t('devConsole.targetChatRuntime')}: ${formatTargetRuntimeStatus(status?.runtimeStatus)}`,
      `${t('devConsole.targetChatBranch')}: ${target.workspace?.branchName ?? '-'}`,
      `${t('devConsole.targetChatTargetStatus')}: ${formatTargetProcessStatus(target.status)}`,
      `${t('devConsole.pid')}: ${target.pid ?? '-'}`,
      `${t('devConsole.debugPort')}: ${result.debugPort ?? '-'}`,
      `${t('devConsole.targetChatMessageCount')}: ${status?.messageCount ?? 0}`,
      status?.lastTraceSummary
        ? `${t('devConsole.targetChatLastTrace')}: ${status.lastTraceSummary}`
        : null,
    ]

    return detail.filter((line): line is string => line !== null).join('\n')
  }

  function appendTargetChatExchange(
    prompt: string,
    result: SelfIterationTargetChatResult,
    options: { source?: 'manual' | 'probe' } = {}
  ): void {
    setTargetChatOpen(true)
    const now = Date.now()
    const hostPrefix = options.source === 'probe' ? t('devConsole.targetChatAutoProbePrefix') : null
    const hostText = hostPrefix ? `${hostPrefix}\n\n${prompt}` : prompt
    const replyText = buildTargetChatReplyText(result)
    const detail = buildTargetChatDetail(result)

    setTargetChatTranscript((current) =>
      [
        ...current,
        {
          id: createTargetChatEntryId('host'),
          role: 'user' as const,
          text: hostText,
          detail: null,
          timestamp: now,
        },
        {
          id: createTargetChatEntryId('target'),
          role: 'assistant' as const,
          text: replyText,
          detail,
          tone: result.error ? ('error' as const) : ('default' as const),
          timestamp: result.generatedAt || now,
        },
      ].slice(-48)
    )
  }

  async function handleSendTargetChat(nextDraft?: { value?: string }): Promise<void> {
    const prompt = (nextDraft?.value ?? targetChatDraft).trim()
    if (!prompt) {
      message.open({
        title: t('devConsole.targetChatRequiredTitle'),
        description: t('devConsole.targetChatRequiredDescription'),
        tone: 'warning',
        showClose: true,
      })
      return
    }

    if (!lockedWorkspaceRoot || !targetIsLive) {
      message.open({
        title: t('devConsole.targetChatUnavailableTitle'),
        description: t('devConsole.targetChatUnavailableDescription'),
        tone: 'warning',
        showClose: true,
      })
      return
    }

    try {
      setTargetChatOpen(true)
      setIsTargetChatSending(true)
      setTargetChatDraft('')
      const result = Result.unwrap(
        await window.api.chatWithSelfIterationTarget({
          workspaceRoot: lockedWorkspaceRoot,
          message: prompt,
          waitForCompletion: true,
          timeoutMs: CLOSED_LOOP_TARGET_CHAT_TIMEOUT_MS,
        })
      )
      setTargetChatResult(result)
      appendTargetChatExchange(prompt, result)

      await selfIteration
        .appendEvent({
          kind: result.error ? 'error' : 'note',
          title: result.error ? 'Manual target chat failed' : 'Manual target chat completed',
          summary:
            result.error ??
            result.status?.lastAssistantText?.truncate(240) ??
            (result.sent ? t('devConsole.targetChatSent') : t('devConsole.targetChatNotSent')),
          payload: {
            prompt,
            sent: result.sent,
            error: result.error,
            status: result.status,
            debugPort: result.debugPort,
            pageId: result.pageId,
          },
        })
        .catch(() => null)
    } catch (error) {
      setTargetChatDraft(prompt)
      message.open({
        title: t('devConsole.targetChatFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
    } finally {
      setIsTargetChatSending(false)
    }
  }

  function handleUseTargetRuntimeSnapshot(): void {
    if (!targetRuntimeSnapshot) {
      return
    }

    setDraft((current) => ({
      ...current,
      input: [
        '[Self Lab / 分身运行快照]',
        `把这份已检查的分身运行快照作为当前 UI 调试上下文。把截图、DOM、控制台证据和当前代码对应起来，按项目文档路线恢复上下文，保持改动聚焦；收尾前运行 ${SELF_ITERATION_ARCHITECTURE_CHECK_COMMAND}，必要时同步对应文档。`,
        '',
        buildSelfIterationProjectGuidancePrompt(locale),
        '',
        formatTargetRuntimeSnapshotForPrompt(targetRuntimeSnapshot),
      ].join('\n'),
    }))
    setActiveTab('self-lab')
  }

  async function handleCaptureWindow(): Promise<void> {
    try {
      setInspectorError(null)
      setScreenshot(Result.unwrap(await window.api.captureWindow()))
    } catch (error) {
      setInspectorError(AppError.from(error).message)
    }
  }

  function handleCaptureDomOutline(): void {
    setInspectorError(null)
    setDomOutline(formatDomOutline(collectDomOutline()))
  }

  useEffect(() => {
    const restored = readSelfIterationSupervisorLoopPlan()
    setSupervisorLoopPlan(restored)
    if (restored?.sessionId === currentSession.id) {
      setLoopMaxRounds(restored.maxRounds)
    }
  }, [currentSession.id])

  useEffect(() => {
    if (!supervisorLoopIsActive || !currentSupervisorLoopPlan?.lastDispatchAt) {
      return
    }

    const elapsed = Date.now() - currentSupervisorLoopPlan.lastDispatchAt
    const remaining = 2_700 - elapsed
    if (remaining <= 0) {
      return
    }

    const timeout = window.setTimeout(() => {
      setSupervisorLoopTick((value) => value + 1)
    }, remaining)

    return () => window.clearTimeout(timeout)
  }, [currentSupervisorLoopPlan?.lastDispatchAt, supervisorLoopIsActive])

  useEffect(() => {
    if (!supervisorLoopIsActive || !currentSupervisorLoopPlan || !activeSelfRun) {
      return
    }

    const pendingRestartResume = readPendingSelfIterationRestartResume()
    if (
      pendingRestartResume?.sessionId === currentSession.id &&
      pendingRestartResume.runId === activeSelfRun.id
    ) {
      return
    }
    if (canShowPromotionIntentMerge) {
      return
    }

    const decision = evaluateSelfIterationSupervisorLoop({
      plan: currentSupervisorLoopPlan,
      runtimeStatus: runtime.status,
      isStreaming,
      isBusy:
        isSendingSelfCommand ||
        isPreparingClosedLoop ||
        isSupervisorLoopDispatching ||
        isRestartingSelf ||
        selfIteration.isMutating ||
        selfTarget.isMutating ||
        targetInspection.isInspecting,
      latestVerification,
      latestVerificationFailed,
      modelCompletionRequested: !!latestPromotionIntent,
      autoRepairStatus: autoRepair.plan?.status ?? null,
      now: Date.now(),
    })

    if (decision.kind === 'wait') {
      return
    }

    const decisionKey = [
      currentSupervisorLoopPlan.runId,
      currentSupervisorLoopPlan.dispatchedRounds,
      currentSupervisorLoopPlan.lastDispatchAt,
      latestVerification?.traceId ?? 'none',
      runtime.status,
      autoRepair.plan?.status ?? 'none',
      decision.kind,
    ].join(':')
    if (handledSupervisorLoopDecisionRef.current === decisionKey) {
      return
    }
    handledSupervisorLoopDecisionRef.current = decisionKey

    if (decision.kind === 'dispatch-next') {
      void dispatchSupervisorLoopRound(
        currentSupervisorLoopPlan,
        decision.nextRound,
        decision.reason
      )
      return
    }

    void finishSupervisorLoop(
      currentSupervisorLoopPlan,
      decision.kind === 'complete' ? 'completed' : 'failed',
      decision.reason
    )
  }, [
    activeSelfRun,
    autoRepair.plan?.status,
    currentSupervisorLoopPlan,
    currentSession.id,
    isPreparingClosedLoop,
    isRestartingSelf,
    isSendingSelfCommand,
    isStreaming,
    isSupervisorLoopDispatching,
    latestVerification,
    latestVerificationFailed,
    latestPromotionIntent,
    canShowPromotionIntentMerge,
    runtime.status,
    selfIteration.isMutating,
    selfTarget.isMutating,
    supervisorLoopIsActive,
    supervisorLoopTick,
    targetInspection.isInspecting,
  ])

  useEffect(() => {
    if (
      !import.meta.env.DEV ||
      !activeSelfRun ||
      isStreaming ||
      isSendingSelfCommand ||
      isPreparingClosedLoop ||
      selfIteration.isMutating
    ) {
      return
    }

    const pendingResume = readPendingSelfIterationRestartResume()
    if (
      !pendingResume ||
      pendingResume.sessionId !== currentSession.id ||
      pendingResume.runId !== activeSelfRun.id ||
      consumedRestartResumeRef.current === pendingResume.runId
    ) {
      return
    }

    consumedRestartResumeRef.current = pendingResume.runId
    setDraft((current) => ({
      ...current,
      input: pendingResume.prompt,
    }))

    void (async () => {
      await window.api
        .appendSelfIterationEvent({
          runId: pendingResume.runId,
          kind: 'resume',
          title: 'Control app restart resumed',
          summary: pendingResume.objective,
          payload: {
            sessionId: pendingResume.sessionId,
            autoDispatch: pendingResume.autoDispatch,
            createdAt: pendingResume.createdAt,
          },
        })
        .catch(() => null)

      clearPendingSelfIterationRestartResume()
      if (!pendingResume.autoDispatch) {
        await selfIteration.refresh().catch(() => null)
        return
      }

      const dispatched = await dispatchSelfIterationPrompt({
        objective: pendingResume.objective,
        eventTitle: 'Restart resume prompt dispatched',
        displayText: pendingResume.objective,
        buildPrompt: () => pendingResume.prompt,
        run: activeSelfRun,
      })

      if (dispatched) {
        const activeLoopPlan = readSelfIterationSupervisorLoopPlan()
        if (
          activeLoopPlan &&
          isSelfIterationSupervisorLoopActive(activeLoopPlan) &&
          activeLoopPlan.sessionId === pendingResume.sessionId &&
          activeLoopPlan.runId === pendingResume.runId
        ) {
          const resumedPlan = markSelfIterationSupervisorLoopDispatched(activeLoopPlan, {
            now: Date.now(),
            dispatchedRounds: Math.max(1, activeLoopPlan.dispatchedRounds),
            lastVerificationTraceId:
              latestVerification?.traceId ?? activeLoopPlan.lastVerificationTraceId,
          })
          commitSupervisorLoopPlan(resumedPlan)
        }
        await window.api
          .updateSelfIterationRun({
            runId: activeSelfRun.id,
            status: 'running',
            phase: 'discover',
            currentStep: 'resumed after control app restart',
            continuationBrief: pendingResume.prompt,
          })
          .catch(() => null)
      }
      await selfIteration.refresh().catch(() => null)
    })()
  }, [
    activeSelfRun,
    currentSession.id,
    isPreparingClosedLoop,
    isSendingSelfCommand,
    isStreaming,
    selfIteration,
  ])

  useEffect(() => {
    if (!isAwaitingInput || draft.files.length === 0) {
      return
    }

    setDraft((current) => ({
      ...current,
      files: [],
    }))
  }, [draft.files.length, isAwaitingInput])

  useEffect(() => {
    setTopBarControlsHost(document.getElementById(DEV_CONSOLE_TOPBAR_CONTROLS_ID))
  }, [])

  const toggleTargetChat = (): void => {
    setTargetChatOpen((isOpen) => {
      const nextOpen = !isOpen
      if (!nextOpen) {
        setTargetChatFullscreen(false)
      }
      return nextOpen
    })
  }
  const closedLoopActionIsSending =
    isSendingSelfCommand || isPreparingClosedLoop || isSupervisorLoopDispatching
  const closedLoopActionCanStop = isStreaming || closedLoopActionIsSending || supervisorLoopIsActive
  const canRunClosedLoopAction = hasDraftObjective && !devControlBusy && !supervisorLoopIsActive
  const shouldRunSupervisorLoop = loopMaxRounds > 1
  const closedLoopActionLabel = closedLoopActionIsSending
    ? t('devConsole.preparingClosedLoop')
    : closedLoopActionCanStop
      ? t('devConsole.abortRun')
      : shouldRunSupervisorLoop
        ? t('devConsole.startSupervisorLoop')
        : t('devConsole.runClosedLoopPass')

  const composerDevControls = (
    <Inline className={styles.composerDevControls} gap="xs">
      <Button
        type="button"
        variant={backgroundConsoleOpen ? 'secondary' : 'outline'}
        size="icon-sm"
        aria-label={t('devConsole.backgroundConsoleTitle')}
        onClick={() => {
          setBackgroundConsoleOpen((isOpen) => !isOpen)
        }}
      >
        <TerminalWindowIcon size={14} />
      </Button>
      <div className={styles.loopRoundsControl}>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={cx(
            'closedLoopPassAction',
            closedLoopActionIsSending && 'closedLoopPassActionSending',
            closedLoopActionCanStop && !closedLoopActionIsSending && 'closedLoopPassActionStop',
            !closedLoopActionCanStop && canRunClosedLoopAction && 'closedLoopPassActionReady'
          )}
          aria-label={closedLoopActionLabel}
          title={closedLoopActionLabel}
          disabled={closedLoopActionIsSending || (!closedLoopActionCanStop && !canRunClosedLoopAction)}
          onClick={() => {
            if (supervisorLoopIsActive) {
              void handleStopSupervisorLoop()
              return
            }
            if (closedLoopActionCanStop) {
              void handleAbortSelfRun()
              return
            }
            if (shouldRunSupervisorLoop) {
              void handleStartSupervisorLoop()
              return
            }
            void handleRunClosedLoopOnce()
          }}
        >
          {closedLoopActionIsSending ? (
            <SpinnerGapIcon size={14} className={styles.spinIcon} />
          ) : closedLoopActionCanStop ? (
            <StopCircleIcon size={14} />
          ) : (
            <PlayIcon size={14} />
          )}
        </Button>
        <input
          aria-label={t('devConsole.supervisorLoopBudget')}
          title={t('devConsole.supervisorLoopBudget')}
          type="number"
          min={1}
          max={8}
          step={1}
          value={loopMaxRounds}
          disabled={closedLoopActionCanStop || devControlBusy}
          onChange={(event) => {
            setLoopMaxRounds(normalizeSelfIterationLoopMaxRounds(event.currentTarget.value))
          }}
        />
      </div>
    </Inline>
  )
  const topBarWorktreeGitStats =
    targetState?.workspace?.mode === 'worktree' && targetWorkspaceRoot ? (
      worktreeGitSummary?.repository ? (
        <span
          className={cx('worktreeGitChip')}
          title={targetWorkspaceRoot}
          aria-label={t('devConsole.topBarWorktreeGitAria')}
        >
          <GitBranchIcon size={12} weight="bold" className={cx('worktreeGitChipIcon')} aria-hidden />
          <span className={cx('worktreeGitAdded')}>+{worktreeGitSummary.lineStats.additions}</span>
          <span className={cx('worktreeGitRemoved')}>-{worktreeGitSummary.lineStats.deletions}</span>
        </span>
      ) : (
        <span className={cx('worktreeGitChipMuted')} title={targetWorkspaceRoot}>
          —
        </span>
      )
    ) : null
  const topBarPromotionMergeButton =
    latestPromotionIntent && activeSelfRun ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className={cx('promotionMergeTopBarButton')}
        disabled={!canShowPromotionIntentMerge || isRestartingSelf}
        title={
          canShowPromotionIntentMerge ? undefined : t('devConsole.topBarPromotionMergeDisabledHint')
        }
        onClick={() => {
          void handleConfirmPromotionIntentMerge()
        }}
      >
        {isRestartingSelf ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <GitBranchIcon size={14} />
        )}
        {isRestartingSelf
          ? t('devConsole.promotionIntentMergeWorking')
          : t('devConsole.promotionIntentMergeButton')}
      </Button>
    ) : null
  const topBarPortalContent = (
    <Inline gap="sm" align="center" className="min-w-0 shrink-0">
      {topBarWorktreeGitStats}
      {topBarPromotionMergeButton}
      <Button
        type="button"
        variant={targetChatOpen ? 'secondary' : 'outline'}
        size="icon-sm"
        aria-label={t('devConsole.targetChatToggle')}
        onClick={toggleTargetChat}
      >
        <ChatCircleTextIcon size={14} />
      </Button>
    </Inline>
  )

  const composer = (
    <ChatComposer
      control={{
        input: {
          value: draft.input,
          files: draft.files,
          placeholder: t('devConsole.selfCommandPlaceholder'),
          disabled: isAwaitingInteraction,
          isStreaming: devComposerBusy,
          hideSubmit: true,
          onValueChange: (input) => {
            setDraft((current) => ({
              ...current,
              input,
            }))
          },
          onFilesChange: isAwaitingInput
            ? undefined
            : (files) => {
                setDraft((current) => ({
                  ...current,
                  files,
                }))
              },
          onSend: handleRunClosedLoopOnce,
          onStop: () => {
            void handleAbortSelfRun()
          },
        },
        selector: composerSelector,
        rightSlot: composerDevControls,
      }}
    />
  )
  const targetChatStatus = targetChatResult?.status ?? null
  const targetChatRuntime = useMemo<ChatRuntimeState>(
    () => ({
      status:
        isTargetChatSending || targetChatStatus?.isStreaming
          ? 'running'
          : targetChatResult?.error
            ? 'failed'
            : 'idle',
      teamPhase: isTargetChatSending || targetChatStatus?.isStreaming ? 'executing' : null,
      activeTurn: null,
      completedTurns: targetChatTranscript.filter((entry) => entry.role === 'user').length,
      isContextCompacting: false,
      lastContextCompactionAt: null,
      lastContextUsageEstimate: null,
      lastError: targetChatResult?.error ?? null,
      connectionRetryAttempt: null,
      connectionRetryMaxAttempts: null,
      connectionRetryMessage: null,
      lastRunStartedAt: null,
      lastRunFinishedAt: targetChatResult?.generatedAt ?? null,
      awaitingConfirmationExecutionId: null,
      awaitingConfirmationMessage: null,
      awaitingInputExecutionId: null,
      awaitingInputQuestion: null,
    }),
    [
      isTargetChatSending,
      targetChatResult?.error,
      targetChatResult?.generatedAt,
      targetChatStatus?.isStreaming,
      targetChatTranscript,
    ]
  )
  const targetChatMessages = useMemo<ChatMessage[]>(
    () =>
      targetChatTranscript.map(
        (entry): ChatMessage => ({
          id: entry.id,
          role: entry.role,
          blocks: [
            {
              type: 'text' as const,
              text:
                entry.role === 'assistant' && entry.detail
                  ? `${entry.text}\n\n${t('devConsole.targetChatRunSummary')}\n${entry.detail}`
                  : entry.text,
              tone: entry.tone ?? 'default',
            },
          ],
          timestamp: entry.timestamp,
        })
      ),
    [targetChatTranscript, t]
  )
  const targetChatComposer = (
    <ChatInput
      control={{
        value: targetChatDraft,
        files: [],
        placeholder: t('devConsole.targetChatPlaceholder'),
        disabled: isTargetChatSending || !targetIsLive,
        isStreaming: false,
        onValueChange: setTargetChatDraft,
        onSend: handleSendTargetChat,
        onStop: () => undefined,
        bottomSlot: (
          <span className={styles.targetChatComposerHint}>
            {targetIsLive
              ? t('devConsole.targetChatReady')
              : t('devConsole.targetChatTargetUnavailable')}
          </span>
        ),
      }}
    />
  )
  const targetChatConversation: ChatConversationState = {
    sessionId: `${currentSession.id}:target`,
    messages: targetChatMessages,
    messageRunMarkers: [],
    runtime: targetChatRuntime,
    isStreaming: isTargetChatSending || !!targetChatStatus?.isStreaming,
    streamingAssistantMessageId: undefined,
    hasStreamingThinkingBlock: false,
    liveTraceSummary:
      targetChatStatus?.lastTraceSummary ??
      (isTargetChatSending ? t('devConsole.targetChatSending') : undefined),
    runningLabel: t('devConsole.targetChatSending'),
  }
  const targetChatPane = targetChatOpen ? (
    <div className={styles.targetChatPane}>
      <header className={styles.targetChatHeader}>
        <div className={styles.targetChatHeaderCopy}>
          <h2 className={styles.targetChatTitle}>{t('devConsole.targetChatTitle')}</h2>
          <p className={styles.targetChatSubtitle}>
            {targetState?.workspace?.branchName ?? t('devConsole.targetChatTargetUnavailable')}
          </p>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={
            targetChatFullscreen
              ? t('devConsole.targetChatExitFullscreen')
              : t('devConsole.targetChatFullscreen')
          }
          onClick={() => {
            setTargetChatFullscreen((isFullscreen) => !isFullscreen)
          }}
        >
          {targetChatFullscreen ? (
            <ArrowsInSimpleIcon size={14} />
          ) : (
            <ArrowsOutSimpleIcon size={14} />
          )}
        </Button>
      </header>
      <div className={styles.targetChatConversation}>
        <Suspense fallback={<ChatConversationSkeleton />}>
          <LazyChatConversationPane
            variant="side"
            conversation={targetChatConversation}
            composer={targetChatComposer}
            scrollRef={targetChatScrollRef}
          />
        </Suspense>
      </div>
    </div>
  ) : undefined

  const devConsoleDebugSidePane = debugOpen ? (
    <ChatDebugPaneSurface
      open={debugOpen}
      onOpenChange={onDebugOpenChange}
      turnContexts={turnContexts}
    />
  ) : undefined
  const chatWindowSidePane = devConsoleDebugSidePane ?? targetChatPane
  const chatWindowSidePaneClassName = debugOpen
    ? chatWindowLayoutStyles.debugSidePaneSlot
    : targetChatFullscreen
      ? cx('targetChatSidePane', 'targetChatSidePaneFullscreen')
      : cx(chatWindowLayoutStyles.debugSidePaneSlot, 'targetChatSidePane')
  const chatWindowSidePaneStyle = debugOpen
    ? undefined
    : targetChatFullscreen
      ? {
          display: 'flex',
          flexBasis: '100%',
          height: '100%',
          width: '100%',
          maxWidth: 'none',
        }
      : undefined

  const targetRuntimeLocation =
    targetState?.workspace?.targetRoot ?? targetState?.cwd ?? t('devConsole.unavailable')
  const targetRuntimeProblem =
    targetChatResult?.error ??
    (targetChatStatus?.runtimeStatus === 'failed'
      ? (targetChatStatus.lastAssistantText ??
        targetChatStatus.lastTraceSummary ??
        t('status.failed'))
      : null) ??
    targetRuntimeSnapshot?.error ??
    (targetRuntimeSnapshot?.runtimeErrors.length
      ? targetRuntimeSnapshot.runtimeErrors
          .map((entry) => entry.message)
          .slice(0, 2)
          .join('; ')
      : null)
  const targetRuntimeStatusLabel =
    targetRuntimeProblem ?? formatTargetProcessStatus(targetState?.status)
  const targetRuntimeStatusTone =
    targetRuntimeProblem ||
    targetState?.status === 'failed' ||
    targetDiagnostic?.watchdog.status === 'stale'
      ? 'error'
      : targetState?.status === 'running'
        ? 'success'
        : targetState?.status === 'starting' || targetState?.status === 'stopping'
          ? 'active'
          : targetState?.status === 'exited'
            ? 'warning'
            : 'default'
  const targetRuntimeFlowCard = shouldShowTargetRuntimeOverlay ? (
    <section
      className={styles.targetRuntimeStreamCard}
      aria-label={t('devConsole.runtimeTargetOverlayTitle')}
    >
      <div className={styles.targetRuntimeInfo}>
        <span
          className={cx(
            'targetRuntimeStatusIcon',
            targetRuntimeStatusTone === 'error' && 'targetRuntimeStatusIconError',
            targetRuntimeStatusTone === 'success' && 'targetRuntimeStatusIconSuccess',
            targetRuntimeStatusTone === 'active' && 'targetRuntimeStatusIconActive',
            targetRuntimeStatusTone === 'warning' && 'targetRuntimeStatusIconWarning'
          )}
          title={targetRuntimeStatusLabel}
          aria-label={targetRuntimeStatusLabel}
        >
          {targetRuntimeStatusTone === 'error' ? (
            <WarningCircleIcon size={18} weight="fill" />
          ) : targetState?.status === 'running' ? (
            <ShieldCheckIcon size={18} weight="fill" />
          ) : targetState?.status === 'starting' ? (
            <PlayIcon size={18} weight="fill" />
          ) : (
            <StopCircleIcon size={18} weight="fill" />
          )}
        </span>
        <div className={styles.targetRuntimeCopy}>
          <div className={styles.targetRuntimeTitle}>
            {t('devConsole.runtimeTargetOverlayTitle')}
          </div>
          <div className={styles.targetRuntimeMeta}>
            <span>
              {t('devConsole.targetChatWatchdog')}:{' '}
              {formatTargetWatchdogStatus(targetDiagnostic?.watchdog.status)}
            </span>
            <span>
              {t('devConsole.targetChatBranch')}: {targetState?.workspace?.branchName ?? '-'}
            </span>
            <span>
              {t('devConsole.pid')}: {targetState?.pid ?? '-'}
            </span>
            <span className={styles.targetRuntimeLocation} title={targetRuntimeLocation}>
              {targetRuntimeLocation}
            </span>
            {targetRuntimeProblem ? (
              <span title={targetRuntimeProblem}>
                {t('devConsole.targetChatLastTrace')}: {targetRuntimeProblem.truncate(80)}
              </span>
            ) : null}
          </div>
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!targetIsLive || selfTarget.isMutating}
        onClick={() => {
          void handleStopTargetFromOverlay()
        }}
      >
        <StopCircleIcon size={14} />
        {selfTarget.isMutating
          ? t('devConsole.runtimeTargetStopping')
          : t('devConsole.stopRuntimeTarget')}
      </Button>
    </section>
  ) : null
  const hostRestartRequestCard = hostRestartRequest ? (
    <section
      className={`${styles.targetRuntimeStreamCard} ${styles.hostRestartRequestCard}`.trim()}
      aria-label={t('devConsole.hostRestartRequestTitle')}
    >
      <div className={styles.targetRuntimeInfo}>
        <span
          className={`${styles.targetRuntimeStatusIcon} ${styles.targetRuntimeStatusIconWarning}`.trim()}
          aria-hidden="true"
        >
          <WarningCircleIcon size={18} weight="fill" />
        </span>
        <div className={styles.targetRuntimeCopy}>
          <div className={styles.targetRuntimeTitle}>
            {t('devConsole.hostRestartRequestTitle')}
          </div>
          <div className={styles.targetRuntimeMeta}>
            <span title={hostRestartRequest.reason}>{hostRestartRequest.reason}</span>
            {hostRestartRequest.changedFiles.length ? (
              <span title={hostRestartRequest.changedFiles.join('\n')}>
                {t('devConsole.hostRestartChangedFiles', {
                  count: hostRestartRequest.changedFiles.length,
                })}
              </span>
            ) : null}
            <span>{hostRestartRequest.promotion.commitSha ?? '-'}</span>
          </div>
        </div>
      </div>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={isRestartingSelf}
        onClick={() => {
          void handleApproveHostRestartRequest()
        }}
      >
        {isRestartingSelf ? (
          <SpinnerGapIcon size={14} className={styles.spinIcon} />
        ) : (
          <PlayIcon size={14} />
        )}
        {isRestartingSelf ? t('devConsole.restartingSelf') : t('devConsole.restartSelfAndResume')}
      </Button>
    </section>
  ) : null
  const promotionIntentMergeCard =
    showPromotionIntentMergeCard && latestPromotionIntent ? (
      <section
        className={`${styles.targetRuntimeStreamCard} ${styles.promotionIntentMergeCard}`.trim()}
        aria-label={t('devConsole.promotionIntentMergeTitle')}
      >
        <div className={styles.targetRuntimeInfo}>
          <span
            className={`${styles.targetRuntimeStatusIcon} ${styles.targetRuntimeStatusIconActive}`.trim()}
            aria-hidden="true"
          >
            <GitBranchIcon size={18} weight="fill" />
          </span>
          <div className={styles.targetRuntimeCopy}>
            <div className={styles.targetRuntimeTitle}>{t('devConsole.promotionIntentMergeTitle')}</div>
            <div className={styles.targetRuntimeMeta}>
              <span>{t('devConsole.promotionIntentMergeDescription')}</span>
              <span title={latestPromotionIntent.intent.reason}>
                {latestPromotionIntent.intent.reason}
              </span>
              {latestPromotionIntent.intent.requiresHostRestart ? (
                <span>{t('devConsole.promotionIntentMergeRestartHint')}</span>
              ) : null}
            </div>
          </div>
        </div>
        <Button
          type="button"
          variant="default"
          size="sm"
          disabled={isRestartingSelf}
          onClick={() => {
            void handleConfirmPromotionIntentMerge()
          }}
        >
          {isRestartingSelf ? (
            <SpinnerGapIcon size={14} className={styles.spinIcon} />
          ) : (
            <GitBranchIcon size={14} />
          )}
          {isRestartingSelf
            ? t('devConsole.promotionIntentMergeWorking')
            : t('devConsole.promotionIntentMergeButton')}
        </Button>
      </section>
    ) : null
  const devChatStreamSlot =
    promotionIntentMergeCard || targetRuntimeFlowCard || hostRestartRequestCard ? (
      <div className={styles.streamSlotStack}>
        {promotionIntentMergeCard}
        {hostRestartRequestCard}
        {targetRuntimeFlowCard}
      </div>
    ) : null
  const devChatPane =
    messages.length === 0 && !isStreaming ? (
      <ChatLandingPane
        sessionId={currentSession.id}
        workspaceVersion={currentSession.workspaceVersion}
        composer={composer}
        workspaceControl={{
          mode: 'default',
          readOnly: true,
          showAddButton: false,
        }}
      />
    ) : (
      <Suspense fallback={<ChatConversationSkeleton />}>
        <LazyChatConversationPane
          conversation={{
            sessionId: currentSession.id,
            messages: devConsoleChatMessages,
            queuedMessages,
            messageRunMarkers: currentSession.messageRunMarkers,
            runtime,
            isStreaming,
            streamingAssistantMessageId: streamingAssistantMessage?.id,
            hasStreamingThinkingBlock,
            liveTraceSummary,
            runningLabel: t('chat.running'),
          }}
          composer={composer}
          scrollRef={scrollRef}
          streamSlot={devChatStreamSlot}
          onResolveConfirmation={(approved, rejectionMessage) => {
            void resolveConfirmation(approved, rejectionMessage)
          }}
          onSubmitInput={handleAwaitingInputSubmit}
        />
      </Suspense>
    )
  const backgroundConsoleOverlay = backgroundConsoleOpen ? (
    <section
      ref={backgroundConsoleDrag.elementRef}
      className={styles.backgroundConsoleOverlay}
      aria-label={t('devConsole.backgroundConsoleTitle')}
      style={backgroundConsoleDrag.style}
    >
      <header className={styles.backgroundConsoleHeader} {...backgroundConsoleDrag.handleProps}>
        <div className={styles.backgroundConsoleHeading}>
          <TerminalWindowIcon size={14} />
          <span>{t('devConsole.backgroundConsoleTitle')}</span>
        </div>
        {latestClosedLoopStage ? (
          <span className={styles.backgroundConsoleStage}>
            {formatClosedLoopStageTitle(latestClosedLoopStage.stage)}
          </span>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t('devConsole.hideBackgroundConsole')}
          className={styles.backgroundConsoleClose}
          onPointerDown={(event) => {
            event.stopPropagation()
          }}
          onClick={() => {
            setBackgroundConsoleOpen(false)
          }}
        >
          <XIcon size={14} />
        </Button>
      </header>
      {backgroundConsoleItems.length ? (
        <div className={styles.backgroundConsoleList}>
          {backgroundConsoleItems.map((item) => (
            <div className={styles.backgroundConsoleRow} key={item.id}>
              <span className={styles.backgroundConsoleTime}>{formatTime(item.createdAt)}</span>
              <span
                className={cx(
                  'backgroundConsoleKind',
                  item.tone === 'active' && 'backgroundConsoleKindActive',
                  item.tone === 'success' && 'backgroundConsoleKindSuccess',
                  item.tone === 'warning' && 'backgroundConsoleKindWarning',
                  item.tone === 'error' && 'backgroundConsoleKindError'
                )}
              >
                {item.label}
              </span>
              <span className={styles.backgroundConsoleText}>
                {item.title}
                {item.summary ? <small>{item.summary}</small> : null}
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className={styles.backgroundConsoleEmpty}>
          {t('devConsole.backgroundConsoleEmpty')}
        </div>
      )}
    </section>
  ) : null
  const chatOverlay = <>{backgroundConsoleOverlay}</>

  return (
    <div className={styles.root}>
      {topBarControlsHost ? createPortal(topBarPortalContent, topBarControlsHost) : null}
      <ChatWindow
        mainPane={<div className={styles.devChatShell}>{devChatPane}</div>}
        sidePane={chatWindowSidePane}
        sidePaneClassName={chatWindowSidePaneClassName}
        sidePaneStyle={chatWindowSidePaneStyle}
        overlay={chatOverlay}
      />
      {workspaceLock.error && (
        <div className={cx('floatingNotice', 'noticeWarning')}>
          <WarningCircleIcon size={16} />
          <p>{workspaceLock.error}</p>
        </div>
      )}
    </div>
  )
}
