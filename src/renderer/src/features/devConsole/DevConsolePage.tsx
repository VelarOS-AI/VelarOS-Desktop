import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react'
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
  SystemWindowScreenshotResult,
} from '@shared/types'
import type { ChatMessage } from '@shared/types'
import {
  ChatComposer,
  ChatConversationPane,
  ChatInput,
  ChatLandingPane,
  ChatWindow,
} from '@/components/chat'
import type { ChatRuntimeState } from '@/hooks/chat/runtime/chatTypes'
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
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import { useChat, useChatConfig, useChatPreflight } from '@/hooks/chat'
import { useDraggableOverlay } from '@/hooks/ui/useDraggableOverlay'
import { useScrollToBottom } from '@/hooks/ui/useScrollToBottom'
import { buildComposerMessage } from '@/utils/chatComposer.utils'
import { getLatestTraceTurnActivitySummary, getLiveTraceSummary } from '@/utils/chatTrace.utils'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/DevConsolePage.module.css'
import { collectDomOutline, formatDomOutline } from './devConsoleInspection'
import { DEV_CONSOLE_TOPBAR_CONTROLS_ID } from './devConsoleTopBar'
import {
  getLatestVerificationEvidence,
  isFailedVerificationEvidence,
  summarizeVerificationEvidence,
} from './selfIterationVerification'
import {
  buildTargetSnapshotLedgerPayload,
  buildTargetSnapshotSummary,
  formatTargetDomOutline,
  formatTargetRuntimeSnapshotForPrompt,
} from './selfIterationRuntimeSnapshot'
import {
  extractSelfIterationPromotionIntent,
  SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION,
} from './selfIterationPromotionIntent'
import {
  buildSelfIterationRestartResumePrompt,
  clearPendingSelfIterationRestartResume,
  readPendingSelfIterationRestartResume,
  savePendingSelfIterationRestartResume,
} from './selfIterationRestartResume'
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
} from './selfIterationSupervisorLoop'
import { useDevelopmentWorkspaceLock } from './useDevelopmentWorkspaceLock'
import { useRuntimeConsoleBuffer } from './useRuntimeConsoleBuffer'
import { useSelfIterationAutoRepair } from './useSelfIterationAutoRepair'
import { useSelfIterationLedger } from './useSelfIterationLedger'
import { useSelfIterationTarget } from './useSelfIterationTarget'
import { useSelfIterationTargetInspection } from './useSelfIterationTargetInspection'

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

function buildTargetChatProbeMessage(objective: string): string {
  return [
    '[Self-iteration target probe]',
    'You are the isolated runtime target app. Answer as the target instance, not as the control host.',
    `Control objective: ${objective}`,
    '',
    'Please do a short internal stability check:',
    '1. Confirm whether the chat runtime can receive this message.',
    '2. Mention any immediate UI/runtime/tool limitation visible to you.',
    '3. Do not start self-iteration, spawn child processes, or create another target instance.',
  ].join('\n')
}

function formatTargetChatResultForPrompt(result: SelfIterationTargetChatResult | null): string {
  if (!result) {
    return 'Target chat probe: unavailable.'
  }

  const status = result.status
  return [
    '[Target Chat Probe]',
    `Sent: ${result.sent ? 'yes' : 'no'}`,
    `Error: ${result.error ?? '-'}`,
    `Runtime status: ${status?.runtimeStatus ?? '-'}`,
    `Streaming: ${status?.isStreaming ? 'yes' : 'no'}`,
    `Session: ${status?.sessionId ?? '-'} (${status?.sessionKind ?? '-'})`,
    `Messages: ${status?.messageCount ?? 0}`,
    status?.lastAssistantText ? `Last assistant reply:\n${status.lastAssistantText}` : null,
    status?.lastTraceSummary ? `Last trace: ${status.lastTraceSummary}` : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n')
}

function createTargetChatEntryId(prefix: string): string {
  return `target-chat-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

export function DevConsolePage(): ReactElement {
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
  const [topBarControlsHost, setTopBarControlsHost] = useState<HTMLElement | null>(null)
  const [isSupervisorLoopDispatching, setIsSupervisorLoopDispatching] = useState(false)
  const [loopMaxRounds, setLoopMaxRounds] = useState(4)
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
  const handledPromotionIntentRef = useRef<string | null>(null)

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
    if (targetState?.workspace?.mode === 'worktree' && targetWorkspaceRoot) {
      setIterationWorkspaceRoot(targetWorkspaceRoot)
    }
  }, [targetState?.workspace?.mode, targetWorkspaceRoot])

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

  useEffect(() => {
    if (
      !activeSelfRun ||
      !latestPromotionIntent ||
      !hasSelfIterationRuntimeSettled(runtime.status) ||
      isStreaming ||
      isSendingSelfCommand ||
      isPreparingClosedLoop ||
      isSupervisorLoopDispatching ||
      isRestartingSelf ||
      selfIteration.isMutating ||
      selfTarget.isMutating ||
      targetInspection.isInspecting ||
      !latestVerification ||
      latestVerificationFailed ||
      targetState?.workspace?.mode !== 'worktree'
    ) {
      return
    }

    const intentKey = `${activeSelfRun.id}:${latestPromotionIntent.messageId}`
    if (handledPromotionIntentRef.current === intentKey) {
      return
    }
    handledPromotionIntentRef.current = intentKey

    void (async () => {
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

      await handleRestartSelfAndResume(latestPromotionIntent.intent.reason)
    })()
  }, [
    activeSelfRun,
    currentSupervisorLoopPlan,
    isPreparingClosedLoop,
    isRestartingSelf,
    isSendingSelfCommand,
    isStreaming,
    isSupervisorLoopDispatching,
    latestPromotionIntent,
    latestVerification,
    latestVerificationFailed,
    runtime.status,
    selfIteration,
    selfTarget.isMutating,
    supervisorLoopIsActive,
    targetInspection.isInspecting,
    targetState?.workspace?.mode,
  ])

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
        serialized: {
          ...visibleSubmission.serialized,
          textBlocks: [modelTextBlocks],
        },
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
      if (options.clearComposer ?? true) {
        setDraft({
          input: '',
          files: [],
        })
      }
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
      '[Self Lab / supervised closed-loop pass]',
      `Run ledger: ${run.id}`,
      `Source workspace: ${lockedWorkspaceRoot ?? 'unavailable'}`,
      `Active target workspace: ${diagnostic?.target.workspace?.targetRoot ?? 'unavailable'}`,
      `Target branch: ${diagnostic?.target.workspace?.branchName ?? 'unavailable'}`,
      latestClosedLoopStage
        ? `Latest durable closed-loop stage: ${latestClosedLoopStage.stage} at ${new Date(
            latestClosedLoopStage.createdAt
          ).toISOString()}`
        : 'Latest durable closed-loop stage: unavailable',
      `Latest user instruction (highest priority): ${objective}`,
      `Objective: ${objective}`,
      run.objective !== objective ? `Original run objective: ${run.objective}` : null,
      supervisorLoop
        ? `Supervisor loop round: ${supervisorLoop.round}/${supervisorLoop.maxRounds}`
        : null,
      supervisorLoop?.reason ? `Supervisor loop reason: ${supervisorLoop.reason}` : null,
      '',
      'Supervisor contract:',
      '1. Inspect the current git diff and relevant files before editing.',
      '2. Do not touch model routing files or OpenRouter/model selection code; another process is working there.',
      '3. The initial runtime target may be the source workspace. Do not create a branch/worktree just to inspect; decide the right branching moment from evidence.',
      '4. When an edit is needed, create or switch to a focused self-iteration branch/worktree before changing source code.',
      '5. Run bun run check after edits. If it fails, preserve the failure evidence; the supervisor may dispatch one bounded repair pass.',
      '6. Restart the runtime target after code changes when fresh-start behavior matters, then inspect screenshot, DOM, console, and logs before concluding.',
      '7. Treat the configured round count as a maximum, not a target. If the objective is complete before the budget is exhausted, request completion with the promotion intent line after verification.',
      '8. Write non-project scratch files, temporary reports, and generated documents to the session workspace when using tools that support cwd.',
      '9. Stop for confirmation before destructive commands or irreversible git operations.',
      '10. Use the promotion intent line only when branch changes should be promoted and the control app should restart.',
      SELF_ITERATION_PROMOTION_INTENT_INSTRUCTION,
      '',
      resumeBrief ? `Ledger resume brief:\n${resumeBrief}` : 'Ledger resume brief: unavailable',
      '',
      diagnostic
        ? `Runtime target diagnostic:\n${diagnostic.resumePrompt}`
        : 'Runtime target diagnostic: unavailable',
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
          title: 'Closed-loop stage',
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
          title: options.supervisorLoop
            ? 'Supervisor loop round preparation started'
            : 'Closed-loop preparation started',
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

      let preparedTarget = selfTarget.target
      if (targetIsActive && targetShouldRestart) {
        await window.api
          .appendSelfIterationEvent({
            runId: run.id,
            kind: 'note',
            title: 'Runtime target watchdog restart',
            summary: targetBelongsToDifferentRun
              ? 'Target worktree belongs to a different run.'
              : (diagnostic?.watchdog.headline ?? 'Target watchdog requested restart.'),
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
          useWorktree: false,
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
      setClosedLoopPreparationKey('devConsole.closedLoopPreparingTargetChat')
      await recordClosedLoopStage(run, 'target-chat', {
        runtimeSnapshotError: runtimeSnapshot?.error ?? null,
        pageUrl: runtimeSnapshot?.url ?? null,
      })
      setTargetChatOpen(true)
      setIsTargetChatSending(true)
      const targetChatResult = Result.unwrap(
        await window.api.chatWithSelfIterationTarget({
          workspaceRoot: lockedWorkspaceRoot ?? run.workspaceRoot,
          message: buildTargetChatProbeMessage(objective),
          waitForCompletion: true,
          timeoutMs: CLOSED_LOOP_TARGET_CHAT_TIMEOUT_MS,
        })
      )
      setIsTargetChatSending(false)
      setTargetChatResult(targetChatResult)
      appendTargetChatExchange(
        t('devConsole.targetChatAutoProbeCommand', { objective }),
        targetChatResult,
        {
          source: 'probe',
        }
      )

      await window.api
        .appendSelfIterationEvent({
          runId: run.id,
          kind: runtimeSnapshot?.error ? 'error' : 'note',
          title: runtimeSnapshot?.error
            ? 'Runtime target evidence capture failed'
            : 'Runtime target evidence captured',
          summary: buildTargetSnapshotSummary(runtimeSnapshot),
          payload: buildTargetSnapshotLedgerPayload(runtimeSnapshot),
        })
        .catch(() => null)
      await window.api
        .appendSelfIterationEvent({
          runId: run.id,
          kind: targetChatResult.error ? 'error' : 'note',
          title: targetChatResult.error
            ? 'Target chat probe failed'
            : 'Target chat probe completed',
          summary:
            targetChatResult.error ??
            targetChatResult.status?.lastAssistantText?.truncate(240) ??
            'Target chat bridge responded.',
          payload: {
            sent: targetChatResult.sent,
            error: targetChatResult.error,
            status: targetChatResult.status,
            debugPort: targetChatResult.debugPort,
            pageId: targetChatResult.pageId,
          },
        })
        .catch(() => null)

      await window.api
        .updateSelfIterationRun({
          runId: run.id,
          status: 'running',
          phase: 'plan',
          currentStep: runtimeSnapshot?.error
            ? 'runtime evidence capture reported an issue'
            : 'runtime evidence captured for closed-loop pass',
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
        targetChatSent: targetChatResult.sent,
        targetChatError: targetChatResult.error ?? null,
      })
      const dispatched = await dispatchSelfIterationPrompt({
        objective,
        eventTitle: options.supervisorLoop
          ? 'Supervisor loop round dispatched'
          : 'Closed-loop pass dispatched',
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
          title: options.supervisorLoop
            ? 'Supervisor loop round requested'
            : 'Closed-loop pass requested',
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
            ? 'Supervisor loop completed'
            : status === 'stopped'
              ? 'Supervisor loop stopped'
              : 'Supervisor loop failed',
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
          `Supervisor loop status: ${status}`,
          `Reason: ${reason}`,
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
    runOverride?: SelfIterationRunRecord
  ): Promise<void> {
    const run = runOverride ?? activeSelfRun
    if (!run || run.id !== plan.runId) {
      await finishSupervisorLoop(plan, 'failed', 'Active self-iteration run is unavailable.')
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
        clearComposer: false,
        armAutoRepair: true,
      })

      if (!dispatched) {
        await finishSupervisorLoop(plan, 'failed', 'Supervisor loop round could not be dispatched.')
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
          title: 'Supervisor loop round dispatched',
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
          title: 'Supervisor loop started',
          summary: objective,
          payload: {
            maxRounds: plan.maxRounds,
            sessionId: currentSession.id,
          },
        })
        .catch(() => null)

      await dispatchSupervisorLoopRound(plan, 1, 'Initial supervised loop round.', run)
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
    const submission = await buildComposerMessage(answer, [], locale)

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
          title: 'Runtime target stopped after interruption',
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
          title: 'Runtime target interruption cleanup failed',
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
        '[Self Lab / development-only self-iteration command]',
        'Resume this self-iteration run from the persisted ledger below. Inspect the current diff first, then continue the smallest useful next step and verify it.',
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
            title: 'Runtime target started',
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
            title: force ? 'Runtime target force stopped' : 'Runtime target stop requested',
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
            title: 'Runtime target restarted',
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

  async function handleRestartSelfAndResume(promotionReason?: string): Promise<void> {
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
          promotion.mergeOutput ? `Merge output:\n${promotion.mergeOutput}` : null,
        ]
          .filter((line): line is string => line !== null)
          .join('\n'),
      ]
        .filter((line): line is string => line !== null)
        .join('\n')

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

      await window.api
        .appendSelfIterationEvent({
          runId: run.id,
          kind: 'resume',
          title: 'Control app restart requested',
          summary: promotionReason ?? objective,
          payload: {
            sessionId: currentSession.id,
            autoDispatch: true,
            promotion,
            promotionReason: promotionReason ?? null,
          },
        })
        .catch(() => null)
      await window.api
        .updateSelfIterationRun({
          runId: run.id,
          status: 'paused',
          phase: 'paused',
          currentStep: 'control app restarting; resume intent persisted',
          continuationBrief: prompt,
        })
        .catch(() => null)

      Result.unwrap(
        await window.api.relaunchApp({
          reason: `Self-iteration resume for ${run.id}`,
        })
      )
    } catch (error) {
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
        '[Self Lab / runtime target diagnostic]',
        'Use this runtime target diagnostic as the current debugging context. Inspect relevant code and diff before editing, then run the smallest useful verification.',
        '',
        targetDiagnostic.resumePrompt,
      ].join('\n'),
    }))
  }

  function handleUseFullSelfIterationContext(): void {
    const sections = [
      '[Self Lab / full recovery context]',
      'Use this persisted self-iteration ledger and runtime target diagnostic to continue the closed-loop debugging pass. Inspect the current diff first, keep changes focused, and run relevant verification before concluding.',
      '',
      selfIteration.snapshot?.resumeBrief
        ? `Ledger resume brief:\n${selfIteration.snapshot.resumeBrief}`
        : 'Ledger resume brief: unavailable',
      '',
      targetDiagnostic
        ? `Runtime target diagnostic:\n${targetDiagnostic.resumePrompt}`
        : 'Runtime target diagnostic: unavailable',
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
            title: snapshot.error ? 'Runtime target inspection failed' : 'Runtime target inspected',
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

      if (result.sent && !result.error) {
        setTargetChatDraft('')
      }
    } catch (error) {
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
        '[Self Lab / target runtime snapshot]',
        'Use this inspected target runtime snapshot as the active UI debugging context. Correlate the screenshot/DOM/console evidence with the current code, keep edits focused, then run relevant verification.',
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
    if (latestPromotionIntent && latestVerification && !latestVerificationFailed) {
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
            'loopRoundsAction',
            supervisorLoopIsActive && 'loopRoundsActionStop',
            !supervisorLoopIsActive &&
              hasDraftObjective &&
              !devControlBusy &&
              'loopRoundsActionReady'
          )}
          aria-label={
            supervisorLoopIsActive
              ? t('devConsole.stopSupervisorLoop')
              : t('devConsole.startSupervisorLoop')
          }
          disabled={!supervisorLoopIsActive && (!hasDraftObjective || devControlBusy)}
          onClick={() => {
            if (supervisorLoopIsActive) {
              void handleStopSupervisorLoop()
              return
            }
            void handleStartSupervisorLoop()
          }}
        >
          {supervisorLoopIsActive ? <StopCircleIcon size={14} /> : <PlayIcon size={14} />}
        </Button>
        <input
          aria-label={t('devConsole.supervisorLoopBudget')}
          type="number"
          min={1}
          max={8}
          step={1}
          value={loopMaxRounds}
          disabled={supervisorLoopIsActive || devControlBusy}
          onChange={(event) => {
            setLoopMaxRounds(normalizeSelfIterationLoopMaxRounds(event.currentTarget.value))
          }}
        />
      </div>
    </Inline>
  )
  const topBarTargetChatButton = (
    <Button
      type="button"
      variant={targetChatOpen ? 'secondary' : 'outline'}
      size="icon-sm"
      aria-label={t('devConsole.targetChatToggle')}
      onClick={toggleTargetChat}
    >
      <ChatCircleTextIcon size={14} />
    </Button>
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
          onSend: handleStartSupervisorLoop,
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
        <ChatConversationPane
          variant="side"
          conversation={{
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
          }}
          composer={targetChatComposer}
          scrollRef={targetChatScrollRef}
        />
      </div>
    </div>
  ) : undefined

  const targetRuntimeLocation =
    targetState?.workspace?.targetRoot ?? targetState?.cwd ?? t('devConsole.unavailable')
  const targetRuntimeStatusLabel = formatTargetProcessStatus(targetState?.status)
  const targetRuntimeStatusTone =
    targetState?.status === 'failed' || targetDiagnostic?.watchdog.status === 'stale'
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
      <ChatConversationPane
        conversation={{
          sessionId: currentSession.id,
          messages,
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
        streamSlot={targetRuntimeFlowCard}
        onResolveConfirmation={(approved, rejectionMessage) => {
          void resolveConfirmation(approved, rejectionMessage)
        }}
        onSubmitInput={handleAwaitingInputSubmit}
      />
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
      {topBarControlsHost ? createPortal(topBarTargetChatButton, topBarControlsHost) : null}
      <ChatWindow
        mainPane={<div className={styles.devChatShell}>{devChatPane}</div>}
        sidePane={targetChatPane}
        sidePaneClassName={cx(
          'targetChatSidePane',
          targetChatFullscreen && 'targetChatSidePaneFullscreen'
        )}
        sidePaneStyle={{
          display: 'flex',
          flexBasis: targetChatFullscreen ? '100%' : '45%',
          height: '100%',
          width: targetChatFullscreen ? '100%' : '45%',
          maxWidth: targetChatFullscreen ? 'none' : '50%',
        }}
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
