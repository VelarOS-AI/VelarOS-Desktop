import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowClockwiseIcon,
  BrowserIcon,
  CameraIcon,
  CodeIcon,
  GitBranchIcon,
  PlayIcon,
  ShieldCheckIcon,
  StopCircleIcon,
  TerminalWindowIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type { TeamStrategy } from '@shared/types'
import type {
  SelfIterationRunRecord,
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
  SystemWindowScreenshotResult,
} from '@shared/types'
import { ChatComposer, ChatConversationPane, ChatLandingPane } from '@/components/chat'
import { ChatDebugPanel } from '@/components/debug'
import {
  Badge,
  Button,
  Inline,
  NumberInput,
  Panel,
  ScrollArea,
  Stack,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@/components/ui'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import { useChat, useChatConfig, useChatPreflight } from '@/hooks/chat'
import { useScrollToBottom } from '@/hooks/ui/useScrollToBottom'
import { buildComposerMessage } from '@/utils/chatComposer.utils'
import { getLiveTraceSummary } from '@/utils/chatTrace.utils'
import { StyleUtils } from '@/utils/style.utils'
import styles from '@/styles/DevConsolePage.module.css'
import { collectDomOutline, formatDomOutline } from './devConsoleInspection'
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

interface RunClosedLoopPassOptions {
  objective?: string
  run?: SelfIterationRunRecord
  supervisorLoop?: {
    round: number
    maxRounds: number
    reason?: string
  }
  clearComposer?: boolean
  armAutoRepair?: boolean
}

const cx = StyleUtils.bindCx(styles)
const CLOSED_LOOP_TARGET_READY_TIMEOUT_MS = 22_000

function formatTime(timestamp: number | null | undefined): string {
  if (!timestamp) {
    return '-'
  }

  return new Date(timestamp).toLocaleTimeString()
}

function toStatusLabel(status: string): string {
  return status.replace(/-/g, ' ')
}

export function DevConsolePage(): React.ReactElement {
  const { t, locale } = useI18n()
  const message = useGlobalMessage()
  const { agentExperienceMode } = useSystemConfig()
  const { config, modelOptions, isSaving: isModelSaving } = useChatConfig()
  const {
    currentSession,
    messages,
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
  const workspaceLock = useDevelopmentWorkspaceLock(
    currentSession.id,
    currentSession.workspaceVersion
  )
  const consoleEntries = useRuntimeConsoleBuffer()
  const [activeTab, setActiveTab] = useState<DevConsoleTab>('self-lab')
  const [draft, setDraft] = useState({
    input: '',
    files: [] as File[],
  })
  const [targetCommand, setTargetCommand] = useState('')
  const [isSendingSelfCommand, setIsSendingSelfCommand] = useState(false)
  const [isPreparingClosedLoop, setIsPreparingClosedLoop] = useState(false)
  const [isRestartingSelf, setIsRestartingSelf] = useState(false)
  const [isSupervisorLoopDispatching, setIsSupervisorLoopDispatching] = useState(false)
  const [loopMaxRounds, setLoopMaxRounds] = useState(4)
  const [supervisorLoopTick, setSupervisorLoopTick] = useState(0)
  const [supervisorLoopPlan, setSupervisorLoopPlan] =
    useState<SelfIterationSupervisorLoopPlan | null>(() => readSelfIterationSupervisorLoopPlan())
  const [closedLoopPreparation, setClosedLoopPreparation] = useState<string | null>(null)
  const [screenshot, setScreenshot] = useState<SystemWindowScreenshotResult | null>(null)
  const [domOutline, setDomOutline] = useState('')
  const [inspectorError, setInspectorError] = useState<string | null>(null)
  const recordedVerificationTraceIdsRef = useRef<Set<string>>(new Set())
  const consumedRestartResumeRef = useRef<string | null>(null)
  const handledSupervisorLoopDecisionRef = useRef<string | null>(null)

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
  const streamingAssistantMessage =
    isStreaming && messages.last?.role === 'assistant' ? messages.last : undefined
  const hasStreamingThinkingBlock =
    streamingAssistantMessage?.blocks.some((block) => block.type === 'thinking') ?? false
  const recentTrace = useMemo(() => [...trace].slice(-8).reverse(), [trace])
  const canSubmitSelfCommand =
    (draft.input.trim().length > 0 || draft.files.length > 0) &&
    !isSendingSelfCommand &&
    !isPreparingClosedLoop &&
    !isSupervisorLoopDispatching &&
    !isStreaming &&
    !selfIteration.isMutating
  const teamStrategyOptions = [
    { value: 'fast' as const, label: t('settings.teamStrategyFast') },
    { value: 'balanced' as const, label: t('settings.teamStrategyBalanced') },
    { value: 'deep' as const, label: t('settings.teamStrategyDeep') },
  ] satisfies Array<{ value: TeamStrategy; label: string }>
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
    resumeBrief: selfIteration.snapshot?.resumeBrief ?? null,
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

  async function handleSendSelfCommand(): Promise<void> {
    const command = draft.input.trim()
    if (!command && draft.files.length === 0) {
      return
    }
    if (!canSubmitSelfCommand) {
      return
    }

    const objective = command || draft.files.map((file) => file.name).join(', ')

    const buildPrompt = (runIdValue: string, resumeBrief: string | null): string =>
      [
        '[Self Lab / development-only self-iteration command]',
        `Run ledger: ${runIdValue}`,
        `Locked workspace: ${lockedWorkspaceRoot ?? 'unavailable'}`,
        'Operate only inside the locked workspace. Inspect before editing, keep changes focused, run the strongest relevant verification, and stop for confirmation before destructive actions.',
        'Parallel-work guardrail: do not touch model routing files or OpenRouter/model selection code unless this command explicitly asks for it.',
        resumeBrief ? `\nResume brief:\n${resumeBrief}` : '',
        '',
        command,
      ].join('\n')

    try {
      await dispatchSelfIterationPrompt({
        objective,
        eventTitle: 'Chat execution dispatched',
        displayText: command,
        files: draft.files,
        buildPrompt: (run) =>
          buildPrompt(run.id, selfIteration.snapshot?.resumeBrief ?? run.continuationBrief),
      })
    } catch (error) {
      const appError = AppError.from(error)
      message.open({
        title: t('devConsole.selfCommandFailedTitle'),
        description: appError.message,
        tone: 'error',
        showClose: true,
      })
    }
  }

  function buildClosedLoopPrompt(
    objective: string,
    run: SelfIterationRunRecord,
    diagnostic: SelfIterationTargetDiagnostic | null,
    runtimeSnapshot: SelfIterationTargetRuntimeSnapshot | null,
    supervisorLoop?: RunClosedLoopPassOptions['supervisorLoop']
  ): string {
    return [
      '[Self Lab / supervised closed-loop pass]',
      `Run ledger: ${run.id}`,
      `Locked workspace: ${lockedWorkspaceRoot ?? 'unavailable'}`,
      `Objective: ${objective}`,
      supervisorLoop
        ? `Supervisor loop round: ${supervisorLoop.round}/${supervisorLoop.maxRounds}`
        : null,
      supervisorLoop?.reason ? `Supervisor loop reason: ${supervisorLoop.reason}` : null,
      '',
      'Supervisor contract:',
      '1. Inspect the current git diff and relevant files before editing.',
      '2. Do not touch model routing files or OpenRouter/model selection code; another process is working there.',
      '3. Make one focused change set, keeping edits inside the locked workspace.',
      '4. Run bun run check after edits. If it fails, preserve the failure evidence; the supervisor may dispatch one bounded repair pass.',
      '5. Use the runtime target diagnostic below as runtime evidence. If fresh-start behavior matters, request or perform a target restart before concluding.',
      '6. Stop for confirmation before destructive commands or irreversible git operations.',
      '',
      selfIteration.snapshot?.resumeBrief
        ? `Ledger resume brief:\n${selfIteration.snapshot.resumeBrief}`
        : 'Ledger resume brief: unavailable',
      '',
      diagnostic
        ? `Runtime target diagnostic:\n${diagnostic.resumePrompt}`
        : 'Runtime target diagnostic: unavailable',
      '',
      formatTargetRuntimeSnapshotForPrompt(runtimeSnapshot),
    ]
      .filter((line): line is string => line !== null)
      .join('\n')
  }

  async function runClosedLoopPass(options: RunClosedLoopPassOptions = {}): Promise<boolean> {
    const objective = options.objective?.trim() || draft.input.trim() || t('devConsole.closedLoopDefaultObjective')

    try {
      setIsPreparingClosedLoop(true)
      setClosedLoopPreparation(t('devConsole.closedLoopPreparingLedger'))
      const run = options.run ?? (await selfIteration.ensureRun(objective))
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

      setClosedLoopPreparation(t('devConsole.closedLoopPreparingTarget'))
      let diagnostic = await selfTarget.refresh()
      const targetStatus = diagnostic?.target.status ?? selfTarget.target?.status
      const targetIsActive =
        targetStatus === 'starting' || targetStatus === 'running' || targetStatus === 'stopping'

      if (!targetIsActive) {
        await selfTarget.start(targetCommand.trim() || undefined)
        diagnostic = await selfTarget.refresh()
      }

      setClosedLoopPreparation(t('devConsole.closedLoopPreparingEvidence'))
      const runtimeSnapshot =
        (await targetInspection.waitForReady({
          includeConsole: true,
          includeDom: true,
          includeScreenshot: true,
          timeoutMs: CLOSED_LOOP_TARGET_READY_TIMEOUT_MS,
        })) ?? targetRuntimeSnapshot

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
        .updateSelfIterationRun({
          runId: run.id,
          status: 'running',
          phase: 'plan',
          currentStep: runtimeSnapshot?.error
            ? 'runtime evidence capture reported an issue'
            : 'runtime evidence captured for closed-loop pass',
          continuationBrief: [
            selfIteration.snapshot?.resumeBrief ?? run.continuationBrief,
            '',
            formatTargetRuntimeSnapshotForPrompt(runtimeSnapshot),
          ]
            .filter(Boolean)
            .join('\n'),
      })
        .catch(() => null)

      setClosedLoopPreparation(t('devConsole.closedLoopDispatching'))
      const dispatched = await dispatchSelfIterationPrompt({
        objective,
        eventTitle: options.supervisorLoop
          ? 'Supervisor loop round dispatched'
          : 'Closed-loop pass dispatched',
        displayText: objective,
        clearComposer: options.clearComposer,
        buildPrompt: (run) =>
          options.supervisorLoop
            ? buildSelfIterationSupervisorContinuationPrompt({
                run,
                objective,
                workspaceRoot: lockedWorkspaceRoot,
                nextRound: options.supervisorLoop.round,
                maxRounds: options.supervisorLoop.maxRounds,
                resumeBrief: selfIteration.snapshot?.resumeBrief ?? run.continuationBrief,
                latestVerification,
                latestVerificationFailed,
                targetDiagnostic: diagnostic,
                targetRuntimeSnapshot: runtimeSnapshot,
              })
            : buildClosedLoopPrompt(objective, run, diagnostic, runtimeSnapshot),
        run,
      })
      if (!dispatched) {
        setClosedLoopPreparation(null)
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
      setClosedLoopPreparation(null)
      return true
    } catch (error) {
      message.open({
        title: t('devConsole.closedLoopFailedTitle'),
        description: AppError.from(error).message,
        tone: 'error',
        showClose: true,
      })
      setClosedLoopPreparation(null)
      return false
    } finally {
      setIsPreparingClosedLoop(false)
      await selfIteration.refresh().catch(() => null)
    }
  }

  async function handleRunClosedLoopPass(): Promise<void> {
    await runClosedLoopPass()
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
    const objective = draft.input.trim() || t('devConsole.closedLoopDefaultObjective')
    const now = Date.now()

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

  async function handleStopSupervisorLoop(): Promise<void> {
    if (!currentSupervisorLoopPlan) {
      clearSelfIterationSupervisorLoopPlan()
      setSupervisorLoopPlan(null)
      return
    }

    stopStreaming()
    await finishSupervisorLoop(
      currentSupervisorLoopPlan,
      'stopped',
      'User stopped the supervised self-iteration loop.'
    )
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
      const target = await selfTarget.start(targetCommand.trim() || undefined)
      if (target) {
        await selfIteration
          .appendEvent({
            kind: 'note',
            title: 'Runtime target started',
            summary: target.command,
            payload: {
              pid: target.pid,
              logPath: target.logPath,
              remoteDebuggingPort: target.remoteDebuggingPort,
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
      await selfTarget.stop(true)
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 800)
      })
      const target = await selfTarget.start(targetCommand.trim() || undefined)
      if (target) {
        await selfIteration
          .appendEvent({
            kind: 'note',
            title: 'Runtime target restarted',
            summary: target.command,
            payload: {
              pid: target.pid,
              logPath: target.logPath,
              remoteDebuggingPort: target.remoteDebuggingPort,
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

  async function handleRestartSelfAndResume(): Promise<void> {
    try {
      setIsRestartingSelf(true)
      const objective =
        draft.input.trim() || activeSelfRun?.objective || t('devConsole.closedLoopDefaultObjective')
      const run = activeSelfRun ?? (await selfIteration.ensureRun(objective))
      const prompt = buildSelfIterationRestartResumePrompt({
        run,
        workspaceRoot: lockedWorkspaceRoot,
        resumeBrief: selfIteration.snapshot?.resumeBrief ?? run.continuationBrief,
        latestVerification,
        targetDiagnostic,
        targetRuntimeSnapshot,
      })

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
          summary: objective,
          payload: {
            sessionId: currentSession.id,
            autoDispatch: true,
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
      void dispatchSupervisorLoopRound(currentSupervisorLoopPlan, decision.nextRound, decision.reason)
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
            lastVerificationTraceId: latestVerification?.traceId ?? activeLoopPlan.lastVerificationTraceId,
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

  const composer = (
    <ChatComposer
      control={{
        input: {
          value: draft.input,
          files: draft.files,
          placeholder: t('devConsole.selfCommandPlaceholder'),
          disabled: isAwaitingConfirmation,
          isStreaming,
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
          onSend: handleSendSelfCommand,
          onStop: stopStreaming,
        },
        selector: composerSelector,
        bottomSlot: confirmationActions,
      }}
    />
  )
  const devChatPane =
    messages.length === 0 && !isStreaming ? (
      <ChatLandingPane
        sessionId={currentSession.id}
        workspaceVersion={currentSession.workspaceVersion}
        composer={composer}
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
      />
    )

  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <div className={styles.headerCopy}>
          <h1 className={styles.title}>{t('devConsole.title')}</h1>
          <p className={styles.subtitle}>{t('devConsole.subtitle')}</p>
        </div>
        <Inline className={styles.headerActions} gap="sm">
          <Badge variant={workspaceLock.status === 'locked' ? 'secondary' : 'outline'}>
            {t(`devConsole.lockStatus.${workspaceLock.status}`)}
          </Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              void workspaceLock.refresh()
            }}
          >
            <ArrowClockwiseIcon size={14} />
            {t('common.refresh')}
          </Button>
        </Inline>
      </header>

      <section className={styles.summaryGrid}>
        <Panel className={styles.summaryCard} variant="muted">
          <ShieldCheckIcon size={18} />
          <div className={styles.summaryCopy}>
            <p className={styles.summaryLabel}>{t('devConsole.workspaceLock')}</p>
            <p className={styles.summaryValue}>{activeRoot ?? t('devConsole.unavailable')}</p>
          </div>
        </Panel>
        <Panel className={styles.summaryCard} variant="muted">
          <GitBranchIcon size={18} />
          <div className={styles.summaryCopy}>
            <p className={styles.summaryLabel}>{t('devConsole.runtimeStatus')}</p>
            <p className={styles.summaryValue}>{toStatusLabel(runtime.status)}</p>
          </div>
        </Panel>
        <Panel className={styles.summaryCard} variant="muted">
          <TerminalWindowIcon size={18} />
          <div className={styles.summaryCopy}>
            <p className={styles.summaryLabel}>{t('devConsole.executionStats')}</p>
            <p className={styles.summaryValue}>
              {t('devConsole.executionStatsValue', { tasks: taskCount, events: eventCount })}
            </p>
          </div>
        </Panel>
      </section>

      {workspaceLock.error && (
        <Panel className={cx('notice', 'noticeWarning')} variant="muted">
          <WarningCircleIcon size={16} />
          <p>{workspaceLock.error}</p>
        </Panel>
      )}

      <Tabs
        value={activeTab}
        className={styles.tabsRoot}
        onValueChange={(value) => setActiveTab(value as DevConsoleTab)}
      >
        <TabsList className={styles.tabsList}>
          <TabsTrigger value="observer">{t('devConsole.tabs.observer')}</TabsTrigger>
          <TabsTrigger value="self-lab">{t('devConsole.tabs.selfLab')}</TabsTrigger>
          <TabsTrigger value="inspector">{t('devConsole.tabs.inspector')}</TabsTrigger>
        </TabsList>

        <TabsContent value="observer" className={styles.tabContent}>
          <div className={styles.observerGrid}>
            <Panel className={styles.debugPanelShell} variant="strong">
              <ChatDebugPanel
                open
                showCloseButton={false}
                trace={trace}
                turnContexts={turnContexts}
                executionGraph={executionGraph}
              />
            </Panel>
            <Panel className={styles.sidePanel} variant="muted">
              <Stack gap="md">
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.currentRun')}</p>
                  <div className={styles.metaList}>
                    <span>{t('devConsole.sessionId')}</span>
                    <strong>{currentSession.id}</strong>
                    <span>{t('devConsole.activeTurn')}</span>
                    <strong>{runtime.activeTurn ?? '-'}</strong>
                    <span>{t('devConsole.lastEvent')}</span>
                    <strong>{latestTrace?.summary ?? latestTrace?.kind ?? '-'}</strong>
                    <span>{t('devConsole.startedAt')}</span>
                    <strong>{formatTime(runtime.lastRunStartedAt)}</strong>
                  </div>
                </section>
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.recentEvents')}</p>
                  <div className={styles.eventList}>
                    {recentTrace.length ? (
                      recentTrace.map((event) => (
                        <div key={event.id} className={styles.eventRow}>
                          <span className={styles.eventKind}>{event.kind}</span>
                          <p>{event.summary ?? event.toolName ?? t('debug.noData')}</p>
                        </div>
                      ))
                    ) : (
                      <p className={styles.empty}>{t('debug.noEvents')}</p>
                    )}
                  </div>
                </section>
              </Stack>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="self-lab" className={styles.tabContent}>
          <div className={styles.selfLabGrid}>
            <Panel className={cx('selfLabPanel', 'devChatPanel')} variant="strong">
              <div className={styles.devChatShell}>{devChatPane}</div>
            </Panel>

            <Panel className={styles.sidePanel} variant="muted">
              <Stack gap="md">
                <section className={styles.section}>
                  <div className={styles.panelHeader}>
                    <div>
                      <p className={styles.panelTitle}>{t('devConsole.selfLabTitle')}</p>
                      <p className={styles.panelDescription}>
                        {t('devConsole.selfLabDescription')}
                      </p>
                    </div>
                    <Badge variant={isStreaming ? 'default' : 'outline'}>
                      {isStreaming ? t('status.running') : t('status.idle')}
                    </Badge>
                  </div>
                  <Inline className={styles.commandActions} gap="sm">
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={
                        isSendingSelfCommand ||
                        isPreparingClosedLoop ||
                        isStreaming ||
                        selfIteration.isMutating ||
                        selfTarget.isMutating ||
                        targetInspection.isInspecting
                      }
                      onClick={() => {
                        void handleRunClosedLoopPass()
                      }}
                    >
                      <PlayIcon size={14} />
                      {isPreparingClosedLoop
                        ? t('devConsole.preparingClosedLoop')
                        : t('devConsole.runClosedLoopPass')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={
                        !latestVerificationFailed ||
                        isSendingSelfCommand ||
                        isPreparingClosedLoop ||
                        isStreaming ||
                        selfIteration.isMutating
                      }
                      onClick={() => {
                        void handleRepairFailedVerification()
                      }}
                    >
                      {t('devConsole.repairFailedVerification')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!isStreaming}
                      onClick={() => {
                        void handleAbortSelfRun()
                      }}
                    >
                      <StopCircleIcon size={14} />
                      {t('devConsole.abortRun')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={
                        isRestartingSelf ||
                        isSendingSelfCommand ||
                        isPreparingClosedLoop ||
                        isStreaming ||
                        selfIteration.isMutating
                      }
                      onClick={() => {
                        void handleRestartSelfAndResume()
                      }}
                    >
                      <ArrowClockwiseIcon size={14} />
                      {isRestartingSelf
                        ? t('devConsole.restartingSelf')
                        : t('devConsole.restartSelfAndResume')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!selfIteration.snapshot?.resumeBrief || isStreaming}
                      onClick={handleResumeFromBrief}
                    >
                      {t('devConsole.resumeFromLedger')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={
                        isStreaming ||
                        (!selfIteration.snapshot?.resumeBrief &&
                          !targetDiagnostic &&
                          !targetRuntimeSnapshot)
                      }
                      onClick={handleUseFullSelfIterationContext}
                    >
                      {t('devConsole.useFullContext')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={isStreaming}
                      onClick={handlePrepareVerificationCommand}
                    >
                      {t('devConsole.prepareCheckCommand')}
                    </Button>
                  </Inline>
                </section>
                <Panel className={styles.supervisorLoopStatus} variant="muted">
                  <div className={styles.panelHeader}>
                    <div>
                      <p className={styles.sectionTitle}>{t('devConsole.supervisorLoopTitle')}</p>
                      <p className={styles.note}>{t('devConsole.supervisorLoopHint')}</p>
                    </div>
                    <Badge
                      variant={
                        currentSupervisorLoopPlan?.status === 'failed'
                          ? 'destructive'
                          : supervisorLoopIsActive
                            ? 'default'
                            : 'outline'
                      }
                    >
                      {currentSupervisorLoopPlan
                        ? t(`devConsole.supervisorLoopStatus.${currentSupervisorLoopPlan.status}`)
                        : t('devConsole.supervisorLoopStatus.idle')}
                    </Badge>
                  </div>
                  <Inline className={styles.loopControls} gap="sm">
                    <label className={styles.loopBudgetLabel}>
                      <span>{t('devConsole.supervisorLoopBudget')}</span>
                      <NumberInput
                        value={loopMaxRounds}
                        min={1}
                        max={8}
                        size="sm"
                        disabled={supervisorLoopIsActive || isStreaming}
                        onChange={(value) => {
                          setLoopMaxRounds(normalizeSelfIterationLoopMaxRounds(value))
                        }}
                      />
                    </label>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={
                        supervisorLoopIsActive ||
                        isSendingSelfCommand ||
                        isPreparingClosedLoop ||
                        isSupervisorLoopDispatching ||
                        isStreaming ||
                        selfIteration.isMutating ||
                        selfTarget.isMutating ||
                        targetInspection.isInspecting
                      }
                      onClick={() => {
                        void handleStartSupervisorLoop()
                      }}
                    >
                      <PlayIcon size={14} />
                      {isSupervisorLoopDispatching
                        ? t('devConsole.supervisorLoopDispatching')
                        : t('devConsole.startSupervisorLoop')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!supervisorLoopIsActive}
                      onClick={() => {
                        void handleStopSupervisorLoop()
                      }}
                    >
                      <StopCircleIcon size={14} />
                      {t('devConsole.stopSupervisorLoop')}
                    </Button>
                  </Inline>
                  {currentSupervisorLoopPlan && (
                    <div className={styles.metaList}>
                      <span>{t('devConsole.supervisorLoopRounds')}</span>
                      <strong>
                        {currentSupervisorLoopPlan.dispatchedRounds}/{currentSupervisorLoopPlan.maxRounds}
                      </strong>
                      <span>{t('devConsole.updatedAt')}</span>
                      <strong>{formatTime(currentSupervisorLoopPlan.updatedAt)}</strong>
                      <span>{t('devConsole.supervisorLoopReason')}</span>
                      <strong>
                        {currentSupervisorLoopPlan.stopReason ?? t('devConsole.supervisorLoopRunning')}
                      </strong>
                    </div>
                  )}
                </Panel>
                {closedLoopPreparation && (
                  <Panel className={styles.closedLoopPreparation} variant="muted">
                    <ArrowClockwiseIcon size={14} />
                    <p>{closedLoopPreparation}</p>
                  </Panel>
                )}
                {autoRepair.plan && (
                  <Panel className={styles.autoRepairStatus} variant="muted">
                    <div className={styles.panelHeader}>
                      <div>
                        <p className={styles.sectionTitle}>{t('devConsole.autoRepairTitle')}</p>
                        <p className={styles.note}>{autoRepair.plan.objective}</p>
                      </div>
                      <Badge
                        variant={autoRepair.plan.status === 'failed' ? 'destructive' : 'outline'}
                      >
                        {t(`devConsole.autoRepairStatus.${autoRepair.plan.status}`)}
                      </Badge>
                    </div>
                    <p className={styles.note}>{t('devConsole.autoRepairHint')}</p>
                  </Panel>
                )}
                <Panel className={styles.verificationSummary} variant="muted">
                  <div className={styles.panelHeader}>
                    <div>
                      <p className={styles.sectionTitle}>{t('devConsole.latestVerification')}</p>
                      <p className={styles.note}>
                        {summarizeVerificationEvidence(latestVerification)}
                      </p>
                    </div>
                    <Badge variant={latestVerificationFailed ? 'destructive' : 'outline'}>
                      {latestVerification
                        ? latestVerification.success
                          ? t('devConsole.verificationPassed')
                          : t('devConsole.verificationFailed')
                        : t('devConsole.verificationMissing')}
                    </Badge>
                  </div>
                  {latestVerification?.issues.length ? (
                    <ul className={styles.guardrailList}>
                      {latestVerification.issues.map((issue) => (
                        <li key={issue}>{issue}</li>
                      ))}
                    </ul>
                  ) : null}
                </Panel>
                <Panel className={styles.ledgerSummary} variant="muted">
                  <div className={styles.panelHeader}>
                    <div>
                      <p className={styles.sectionTitle}>{t('devConsole.ledgerTitle')}</p>
                      <p className={styles.note}>
                        {activeSelfRun
                          ? activeSelfRun.objective
                          : t('devConsole.noSelfIterationRun')}
                      </p>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void selfIteration.refresh()
                      }}
                    >
                      <ArrowClockwiseIcon size={14} />
                      {t('common.refresh')}
                    </Button>
                  </div>
                  {activeSelfRun && (
                    <div className={styles.metaList}>
                      <span>{t('devConsole.runId')}</span>
                      <strong>{activeSelfRun.id}</strong>
                      <span>{t('devConsole.runStatus')}</span>
                      <strong>{activeSelfRun.status}</strong>
                      <span>{t('devConsole.runPhase')}</span>
                      <strong>{activeSelfRun.phase}</strong>
                      <span>{t('devConsole.updatedAt')}</span>
                      <strong>{formatTime(activeSelfRun.updatedAt)}</strong>
                    </div>
                  )}
                  {selfIteration.error && <p className={styles.errorText}>{selfIteration.error}</p>}
                </Panel>
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.resumeBrief')}</p>
                  <ScrollArea className={styles.resumeBriefScroll}>
                    <pre className={styles.codeBlock}>
                      {selfIteration.snapshot?.resumeBrief ?? t('devConsole.noResumeBrief')}
                    </pre>
                  </ScrollArea>
                </section>
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.ledgerEvents')}</p>
                  <div className={styles.eventList}>
                    {selfIteration.events.length ? (
                      selfIteration.events.slice(0, 10).map((event) => (
                        <div key={event.id} className={styles.eventRow}>
                          <span className={styles.eventKind}>
                            {event.kind} - {formatTime(event.createdAt)}
                          </span>
                          <p>{event.title}</p>
                          {event.summary && <p className={styles.note}>{event.summary}</p>}
                        </div>
                      ))
                    ) : (
                      <p className={styles.empty}>{t('devConsole.noLedgerEvents')}</p>
                    )}
                  </div>
                </section>
                <section className={styles.section}>
                  <div className={styles.panelHeader}>
                    <div>
                      <p className={styles.sectionTitle}>{t('devConsole.runtimeTarget')}</p>
                      <p className={styles.note}>{t('devConsole.runtimeTargetHint')}</p>
                    </div>
                    <Badge variant={targetIsLive ? 'default' : 'outline'}>
                      {targetState?.status ?? t('status.idle')}
                    </Badge>
                  </div>
                  <Textarea
                    className={styles.targetCommandInput}
                    value={targetCommand}
                    placeholder={t('devConsole.targetCommandPlaceholder')}
                    disabled={targetIsLive || selfTarget.isMutating}
                    onChange={(event) => setTargetCommand(event.target.value)}
                  />
                  <Inline className={styles.commandActions} gap="sm">
                    <Button
                      type="button"
                      variant="outline"
                      disabled={targetIsLive || selfTarget.isMutating}
                      onClick={() => {
                        void handleStartTarget()
                      }}
                    >
                      <PlayIcon size={14} />
                      {t('devConsole.startTarget')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!targetIsLive || selfTarget.isMutating}
                      onClick={() => {
                        void handleStopTarget(false)
                      }}
                    >
                      <StopCircleIcon size={14} />
                      {t('devConsole.stopTarget')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={!targetIsLive || selfTarget.isMutating}
                      onClick={() => {
                        void handleStopTarget(true)
                      }}
                    >
                      {t('devConsole.forceStopTarget')}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={selfTarget.isMutating}
                      onClick={() => {
                        void handleRestartTarget()
                      }}
                    >
                      <ArrowClockwiseIcon size={14} />
                      {t('devConsole.restartTarget')}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        void selfTarget.refresh()
                      }}
                    >
                      <ArrowClockwiseIcon size={14} />
                      {t('common.refresh')}
                    </Button>
                  </Inline>
                  {targetState && (
                    <div className={styles.metaList}>
                      <span>{t('devConsole.pid')}</span>
                      <strong>{targetState.pid ?? '-'}</strong>
                      <span>{t('devConsole.debugPort')}</span>
                      <strong>{targetState.remoteDebuggingPort ?? '-'}</strong>
                      <span>{t('devConsole.logPath')}</span>
                      <strong>{targetState.logPath ?? '-'}</strong>
                      <span>{t('devConsole.exitCode')}</span>
                      <strong>{targetState.exitCode ?? targetState.signal ?? '-'}</strong>
                    </div>
                  )}
                  {selfTarget.error && <p className={styles.errorText}>{selfTarget.error}</p>}
                  {targetDiagnostic && (
                    <Panel className={styles.targetDiagnostic} variant="inset">
                      <div className={styles.panelHeader}>
                        <div>
                          <p className={styles.sectionTitle}>{t('devConsole.targetDiagnostic')}</p>
                          <p className={styles.note}>{targetDiagnostic.headline}</p>
                        </div>
                        <Badge
                          variant={targetDiagnostic.health === 'failed' ? 'destructive' : 'outline'}
                        >
                          {targetDiagnostic.health}
                        </Badge>
                      </div>
                      {targetDiagnostic.risks.length ? (
                        <ul className={styles.guardrailList}>
                          {targetDiagnostic.risks.map((risk) => (
                            <li key={risk}>{risk}</li>
                          ))}
                        </ul>
                      ) : (
                        <p className={styles.note}>{t('devConsole.noTargetRisks')}</p>
                      )}
                      <p className={styles.note}>
                        {t('devConsole.targetNextStep')}: {targetDiagnostic.suggestedNextStep}
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={handleUseTargetDiagnostic}
                      >
                        {t('devConsole.useTargetDiagnostic')}
                      </Button>
                    </Panel>
                  )}
                  <ScrollArea className={styles.targetLogScroll}>
                    <pre className={styles.codeBlock}>
                      {targetState?.recentOutput || t('devConsole.noTargetLogs')}
                    </pre>
                  </ScrollArea>
                </section>
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.guardrails')}</p>
                  <ul className={styles.guardrailList}>
                    <li>{t('devConsole.guardrailWorkspace')}</li>
                    <li>{t('devConsole.guardrailInspect')}</li>
                    <li>{t('devConsole.guardrailVerify')}</li>
                    <li>{t('devConsole.guardrailDestructive')}</li>
                  </ul>
                </section>
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.nextRuntimeWork')}</p>
                  <p className={styles.note}>{t('devConsole.nextRuntimeWorkHint')}</p>
                </section>
              </Stack>
            </Panel>
          </div>
        </TabsContent>

        <TabsContent value="inspector" className={styles.tabContent}>
          <div className={styles.inspectorGrid}>
            <Panel className={styles.inspectorPanel} variant="strong">
              <div className={styles.panelHeader}>
                <div>
                  <p className={styles.panelTitle}>{t('devConsole.inspectorTitle')}</p>
                  <p className={styles.panelDescription}>{t('devConsole.inspectorDescription')}</p>
                </div>
                <BrowserIcon size={20} />
              </div>

              <Inline className={styles.commandActions} gap="sm">
                <Button
                  type="button"
                  variant="outline"
                  disabled={targetInspection.isInspecting || !targetState?.remoteDebuggingPort}
                  onClick={() => {
                    void handleInspectTargetRuntime()
                  }}
                >
                  <BrowserIcon size={14} />
                  {t('devConsole.inspectTarget')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={!targetRuntimeSnapshot}
                  onClick={handleUseTargetRuntimeSnapshot}
                >
                  {t('devConsole.useTargetSnapshot')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    void handleCaptureWindow()
                  }}
                >
                  <CameraIcon size={14} />
                  {t('devConsole.captureWindow')}
                </Button>
                <Button type="button" variant="outline" onClick={handleCaptureDomOutline}>
                  <CodeIcon size={14} />
                  {t('devConsole.captureDom')}
                </Button>
              </Inline>

              {(inspectorError || targetInspection.error) && (
                <Panel className={cx('notice', 'noticeWarning')} variant="muted">
                  <WarningCircleIcon size={16} />
                  <p>{inspectorError ?? targetInspection.error}</p>
                </Panel>
              )}

              {targetRuntimeSnapshot && (
                <Panel className={styles.targetSnapshotSummary} variant="muted">
                  <div className={styles.panelHeader}>
                    <div>
                      <p className={styles.sectionTitle}>{t('devConsole.targetSnapshot')}</p>
                      <p className={styles.note}>
                        {targetRuntimeSnapshot.title ?? targetRuntimeSnapshot.url ?? '-'}
                      </p>
                    </div>
                    <Badge variant={targetRuntimeSnapshot.error ? 'destructive' : 'outline'}>
                      {targetRuntimeSnapshot.readyState ?? t('common.unknown')}
                    </Badge>
                  </div>
                  <div className={styles.metaList}>
                    <span>{t('devConsole.url')}</span>
                    <strong>{targetRuntimeSnapshot.url ?? '-'}</strong>
                    <span>{t('devConsole.debugPort')}</span>
                    <strong>{targetRuntimeSnapshot.debugPort ?? '-'}</strong>
                    <span>{t('devConsole.pageCount')}</span>
                    <strong>{targetRuntimeSnapshot.pages.length}</strong>
                    <span>{t('devConsole.generatedAt')}</span>
                    <strong>{formatTime(targetRuntimeSnapshot.generatedAt)}</strong>
                  </div>
                </Panel>
              )}

              <div className={styles.inspectorOutputGrid}>
                <Panel className={styles.outputPanel} variant="muted">
                  <p className={styles.sectionTitle}>{t('devConsole.targetScreenshot')}</p>
                  {targetRuntimeSnapshot?.screenshot ? (
                    <div className={styles.screenshotFrame}>
                      <img
                        src={targetRuntimeSnapshot.screenshot.dataUrl}
                        alt={t('devConsole.targetScreenshotAlt')}
                        className={styles.screenshot}
                      />
                      <p className={styles.note}>
                        {targetRuntimeSnapshot.screenshot.width}x
                        {targetRuntimeSnapshot.screenshot.height} ·{' '}
                        {formatTime(targetRuntimeSnapshot.screenshot.capturedAt)}
                      </p>
                    </div>
                  ) : (
                    <p className={styles.empty}>{t('devConsole.noTargetScreenshot')}</p>
                  )}
                </Panel>

                <Panel className={styles.outputPanel} variant="muted">
                  <p className={styles.sectionTitle}>{t('devConsole.targetDomOutline')}</p>
                  <ScrollArea className={styles.codeScroll}>
                    <pre className={styles.codeBlock}>
                      {formatTargetDomOutline(targetRuntimeSnapshot) ||
                        t('devConsole.noTargetDomOutline')}
                    </pre>
                  </ScrollArea>
                </Panel>

                <Panel className={styles.outputPanel} variant="muted">
                  <p className={styles.sectionTitle}>{t('devConsole.controlScreenshot')}</p>
                  {screenshot ? (
                    <div className={styles.screenshotFrame}>
                      <img
                        src={screenshot.dataUrl}
                        alt={t('devConsole.screenshotAlt')}
                        className={styles.screenshot}
                      />
                      <p className={styles.note}>
                        {screenshot.width}x{screenshot.height} · {formatTime(screenshot.capturedAt)}
                      </p>
                    </div>
                  ) : (
                    <p className={styles.empty}>{t('devConsole.noScreenshot')}</p>
                  )}
                </Panel>

                <Panel className={styles.outputPanel} variant="muted">
                  <p className={styles.sectionTitle}>{t('devConsole.controlDomOutline')}</p>
                  <ScrollArea className={styles.codeScroll}>
                    <pre className={styles.codeBlock}>
                      {domOutline || t('devConsole.noDomOutline')}
                    </pre>
                  </ScrollArea>
                </Panel>
              </div>
            </Panel>

            <Panel className={styles.sidePanel} variant="muted">
              <Stack gap="md">
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.targetConsoleLogs')}</p>
                  <ScrollArea className={styles.consoleScrollCompact}>
                    {targetRuntimeSnapshot?.consoleEntries.length ? (
                      targetRuntimeSnapshot.consoleEntries
                        .slice()
                        .reverse()
                        .map((entry) => (
                          <div key={entry.id} className={cx('consoleRow', entry.level)}>
                            <span>{entry.level}</span>
                            <p>{entry.message}</p>
                          </div>
                        ))
                    ) : (
                      <p className={styles.empty}>{t('devConsole.noTargetConsoleLogs')}</p>
                    )}
                  </ScrollArea>
                </section>
                <section className={styles.section}>
                  <p className={styles.sectionTitle}>{t('devConsole.consoleLogs')}</p>
                  <ScrollArea className={styles.consoleScrollCompact}>
                    {consoleEntries.length ? (
                      consoleEntries
                        .slice()
                        .reverse()
                        .map((entry) => (
                          <div key={entry.id} className={cx('consoleRow', entry.level)}>
                            <span>{entry.level}</span>
                            <p>{entry.message}</p>
                          </div>
                        ))
                    ) : (
                      <p className={styles.empty}>{t('devConsole.noConsoleLogs')}</p>
                    )}
                  </ScrollArea>
                </section>
              </Stack>
            </Panel>
          </div>
        </TabsContent>
      </Tabs>
    </div>
  )
}
