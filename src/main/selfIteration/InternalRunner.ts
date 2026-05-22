import type { ModelMessage } from 'ai'

import { AgentPermissionPolicy } from '@velaros/agent-runtime'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import { AppError } from '@shared/error'
import { logRuntime } from '@shared/logger'
import type {
  ExecutionRecord,
  ExecutionStatus,
  SelfIterationAppendEventRequest,
  SelfIterationEventRecord,
  SelfIterationTaskRunnerDispatch,
  SelfIterationTaskRunnerExecution,
  SelfIterationUpdateRunRequest,
  SessionPermissionApprovalMode,
} from '@shared/types'

import { ChatStreamBroadcastBridge } from '../chat/StreamBroadcastBridge'
import type { ConfigService } from '../config/Service'
import type { ExecutionService } from '../execution/domain/ExecutionService'
import { ExecutionEventBus } from '../execution/Events'
import type { SoloExecutionService } from '../execution/Solo'
import type { TeamExecutionService } from '../execution/team/Service'
import { embeddingChatProviderContext } from '../memory/EmbeddingChatProviderContext'
import { resolveExecutionChatConfig } from '../model/ExecutionChatConfig'
import type { WorkspaceRootService } from '../workspace/domain'

import { resolvePluginPromptFeatures } from './PluginProfileConfig'
import { resolveTeamProfileConfig } from './TeamProfileConfig'

const DefaultRunnerTimeoutMs = 30 * 60 * 1000
const MaxTextPreviewChars = 6_000

interface SelfIterationRunnerLedgerPort {
  appendEvent(request: SelfIterationAppendEventRequest): SelfIterationEventRecord
  updateRun(request: SelfIterationUpdateRunRequest): unknown
}

interface ExecuteSelfIterationTaskDispatchOptions {
  timeoutMs?: number
}

interface SelfIterationTaskRunnerPort {
  execute(
    dispatch: SelfIterationTaskRunnerDispatch,
    ledger: SelfIterationRunnerLedgerPort,
    options?: ExecuteSelfIterationTaskDispatchOptions
  ): Promise<SelfIterationTaskRunnerExecution>
}

interface RunnerEventBusState {
  eventCounts: Record<string, number>
  textFragments: string[]
  getExecutionId: () => Nullable<string>
  setExecutionId: (value: Nullable<string>) => void
  setRuntimeError: (value: Nullable<string>) => void
}

function nowIso(): string {
  return new Date().toISOString()
}

function incrementCount(counts: Record<string, number>, key: string): void {
  counts[key] = (counts[key] ?? 0) + 1
}

function trimTextPreview(text: string): Nullable<string> {
  const normalized = text.trim()
  if (!normalized) {
    return null
  }

  return normalized.length > MaxTextPreviewChars
    ? `${normalized.slice(0, MaxTextPreviewChars)}\n...[truncated]`
    : normalized
}

function mapExecutionStatus(status: ExecutionStatus): SelfIterationTaskRunnerExecution['status'] {
  switch (status) {
    case 'completed':
      return 'completed'
    case 'failed':
      return 'failed'
    case 'aborted':
      return 'aborted'
    case 'awaiting_input':
      return 'awaiting-input'
    case 'awaiting_confirmation':
      return 'awaiting-confirmation'
    case 'pending':
    case 'running':
      return 'running'
  }
}

function resolvePermissionApprovalMode(
  dispatch: SelfIterationTaskRunnerDispatch
): SessionPermissionApprovalMode {
  return dispatch.permissionProfile?.approvalMode === 'full-access' ? 'full-access' : 'low-risk'
}

function resolveOrchestratorMode(dispatch: SelfIterationTaskRunnerDispatch): 'off' | 'on' {
  const profile = dispatch.executionProfile
  return profile?.agentMode === 'team' || profile?.orchestratorMode === 'on' ? 'on' : 'off'
}

function buildSkippedRunnerExecution(
  dispatch: SelfIterationTaskRunnerDispatch,
  status: Extract<SelfIterationTaskRunnerExecution['status'], 'not-required' | 'blocked'>,
  nextActions: string[]
): SelfIterationTaskRunnerExecution {
  const generatedAt = nowIso()
  return {
    schemaVersion: 1,
    kind: 'velaros.selfIterationTaskRunnerExecution',
    generatedAt,
    taskId: dispatch.taskId,
    runId: dispatch.runId,
    sessionId: dispatch.sessionId,
    status,
    dispatchStatus: dispatch.status,
    executionId: null,
    startedAt: null,
    completedAt: generatedAt,
    textPreview: null,
    eventCounts: {},
    error:
      status === 'blocked' ? (dispatch.blockingReasons[0] ?? 'Runner dispatch is blocked.') : null,
    nextActions,
  }
}

class SelfIterationHeadlessRunnerAdapter implements SelfIterationTaskRunnerPort {
  private readonly permissionPolicy = new AgentPermissionPolicy()
  private readonly log = logRuntime.tag('SelfIterationHeadlessRunnerAdapter')

  constructor(
    private readonly soloExecutionService: SoloExecutionService,
    private readonly executionService: ExecutionService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly configService: ConfigService,
    private readonly teamExecutionService?: TeamExecutionService
  ) {}

  public async execute(
    dispatch: SelfIterationTaskRunnerDispatch,
    ledger: SelfIterationRunnerLedgerPort,
    options: ExecuteSelfIterationTaskDispatchOptions = {}
  ): Promise<SelfIterationTaskRunnerExecution> {
    if (dispatch.status === 'not-required') {
      return buildSkippedRunnerExecution(dispatch, 'not-required', dispatch.nextActions)
    }

    if (dispatch.status !== 'prepared' || !dispatch.prompt) {
      return buildSkippedRunnerExecution(dispatch, 'blocked', dispatch.nextActions)
    }

    const startedAt = nowIso()
    const eventCounts: Record<string, number> = {}
    const textFragments: string[] = []
    let execution: Nullable<ExecutionRecord> = null
    let executionId: Nullable<string> = null
    let runtimeError: Nullable<string> = null
    const timeoutMs =
      options.timeoutMs ?? dispatch.executionProfile?.timeoutMs ?? DefaultRunnerTimeoutMs
    this.log.info('internal ai runner start', {
      taskId: dispatch.taskId,
      sessionId: dispatch.sessionId,
      mode: resolveOrchestratorMode(dispatch),
    })

    if (dispatch.runId) {
      ledger.updateRun({
        runId: dispatch.runId,
        status: 'running',
        phase: 'mutate',
        currentStep: 'Internal AI runner is executing the gateway dispatch.',
      })
      ledger.appendEvent({
        runId: dispatch.runId,
        kind: 'chat-dispatched',
        title: 'Internal AI runner dispatched',
        summary: dispatch.objective,
        payload: {
          taskId: dispatch.taskId,
          sessionId: dispatch.sessionId,
          developerContext: dispatch.developerContext,
          qualityCommand: dispatch.qualityCommand,
          executionProfile: toNullable(dispatch.executionProfile),
          pluginProfile: toNullable(dispatch.pluginProfile),
          permissionProfile: toNullable(dispatch.permissionProfile),
          supervisorProfile: toNullable(dispatch.supervisorProfile),
        },
      })
    }

    const timers = new TimerScope({ name: 'SelfIterationHeadlessRunnerAdapter.execute' })

    try {
      this.workspaceRootService.addRoot(dispatch.sessionId, dispatch.workspaceRoot)
      execution = await timers.withTimeout(
        timeoutMs,
        async (signal) => {
          const abortRunner = (): void => {
            runtimeError = `Internal AI runner exceeded timeout (${timeoutMs}ms).`
            this.executionService.abortSourceSession(dispatch.sessionId)
          }
          signal.addEventListener('abort', abortRunner, { once: true })
          try {
            const agentConfig = this.buildAgentConfig(dispatch)
            return await embeddingChatProviderContext.runWithProvider(agentConfig.provider, () =>
              this.runInternalAgent({
                sourceSessionId: dispatch.sessionId,
                messages: this.buildMessages(dispatch),
                config: agentConfig,
                // The app-local task gateway has no originating renderer window.
                // Broadcast the same stream protocol used by normal chats so a
                // Dev Session opened from the gateway can display tool activity.
                events: this.createRunnerEventBus({
                  sessionId: dispatch.sessionId,
                  eventCounts,
                  textFragments,
                  getExecutionId: () => executionId,
                  setExecutionId: (value) => {
                    executionId = value
                  },
                  setRuntimeError: (value) => {
                    runtimeError = value
                  },
                }),
              })
            )
          } finally {
            signal.removeEventListener('abort', abortRunner)
          }
        },
        {
          timeoutMessage: `Internal AI runner exceeded timeout (${timeoutMs}ms).`,
          unref: true,
        }
      )
      executionId = execution.id

      const runnerExecution = this.finish(dispatch, ledger, {
        execution,
        executionId,
        status: mapExecutionStatus(execution.status),
        startedAt,
        eventCounts,
        textPreview: trimTextPreview(textFragments.join('')),
        error: execution.error ?? runtimeError,
      })
      this.log.info('internal ai runner end', {
        taskId: dispatch.taskId,
        status: runnerExecution.status,
        executionId: runnerExecution.executionId,
      })
      return runnerExecution
    } catch (error) {
      const appError = AppError.from(error)
      runtimeError = runtimeError ?? appError.message
      const runnerExecution = this.finish(dispatch, ledger, {
        execution,
        executionId,
        status: runtimeError.includes('timeout') ? 'aborted' : 'failed',
        startedAt,
        eventCounts,
        textPreview: trimTextPreview(textFragments.join('')),
        error: runtimeError,
      })
      this.log.warn('internal ai runner end', {
        taskId: dispatch.taskId,
        status: runnerExecution.status,
        executionId: runnerExecution.executionId,
        code: appError.code,
      })
      return runnerExecution
    } finally {
      timers.dispose()
    }
  }

  private buildMessages(dispatch: SelfIterationTaskRunnerDispatch): ModelMessage[] {
    return [
      {
        role: 'user',
        content: dispatch.prompt ?? dispatch.objective,
      },
    ]
  }

  private runInternalAgent(input: Parameters<SoloExecutionService['run']>[0]) {
    if (input.config.orchestratorMode === 'on' && this.teamExecutionService) {
      return this.teamExecutionService.run(input)
    }

    return this.soloExecutionService.run(input)
  }

  private buildAgentConfig(dispatch: SelfIterationTaskRunnerDispatch) {
    const chatConfig = this.configService.chatConfig
    const systemConfig = this.configService.systemConfig
    const executionProfile = dispatch.executionProfile
    const effectiveChatConfig = resolveExecutionChatConfig(chatConfig, systemConfig, {
      provider: executionProfile?.providerId,
      model: executionProfile?.modelId,
    })
    const teamProfileConfig = resolveTeamProfileConfig(dispatch)

    return {
      maxSteps: executionProfile?.maxSteps ?? systemConfig.maxSteps,
      ...teamProfileConfig,
      provider: effectiveChatConfig.provider,
      model: effectiveChatConfig.model,
      apiKey: effectiveChatConfig.apiKey,
      baseURL: effectiveChatConfig.baseURL,
      locale: 'zh-CN' as const,
      sessionId: dispatch.sessionId,
      windowId: 0,
      promptFeatures: resolvePluginPromptFeatures(dispatch),
      orchestratorMode: resolveOrchestratorMode(dispatch),
      thinkingDepth: executionProfile?.thinkingDepth ?? systemConfig.thinkingDepth,
      permissionApprovalMode: resolvePermissionApprovalMode(dispatch),
      selectedSkillIds: [],
      developerContext: dispatch.developerContext,
      grantedPermissions: this.permissionPolicy.resolveGrantedPermissions(),
    }
  }

  private createRunnerEventBus(
    state: RunnerEventBusState & { sessionId: string }
  ): ExecutionEventBus {
    const streamBridge = new ChatStreamBroadcastBridge({ sourceSessionId: state.sessionId })

    return new ExecutionEventBus({
      agent: (event) => {
        streamBridge.handleEvent(event)
        incrementCount(state.eventCounts, event.type)
        if (event.type === 'text-delta') {
          state.textFragments.push(event.text)
        }
        if (event.type === 'runtime') {
          incrementCount(state.eventCounts, `runtime:${event.payload.kind}`)
          if (event.payload.kind === 'error' || event.payload.kind === 'aborted') {
            state.setRuntimeError(event.payload.message)
          }
          if (
            event.payload.kind === 'awaiting-confirmation' ||
            event.payload.kind === 'awaiting-input' ||
            event.payload.kind === 'aborted'
          ) {
            state.setExecutionId(event.payload.executionId ?? state.getExecutionId())
          }
        }
      },
      state: (payload) => {
        streamBridge.handleExecutionState(payload)
        incrementCount(state.eventCounts, `state:${payload.kind}`)
        if (
          payload.kind === 'awaiting-confirmation' ||
          payload.kind === 'awaiting-input' ||
          payload.kind === 'aborted'
        ) {
          state.setExecutionId(payload.executionId ?? state.getExecutionId())
        }
      },
      debug: (payload) => {
        streamBridge.handleExecutionDebug(payload)
        incrementCount(state.eventCounts, 'debug')
      },
    })
  }

  private finish(
    dispatch: SelfIterationTaskRunnerDispatch,
    ledger: SelfIterationRunnerLedgerPort,
    result: {
      execution: Nullable<ExecutionRecord>
      executionId: Nullable<string>
      status: SelfIterationTaskRunnerExecution['status']
      startedAt: string
      eventCounts: Record<string, number>
      textPreview: Nullable<string>
      error: Nullable<string>
    }
  ): SelfIterationTaskRunnerExecution {
    const completedAt = nowIso()
    const runnerExecution: SelfIterationTaskRunnerExecution = {
      schemaVersion: 1,
      kind: 'velaros.selfIterationTaskRunnerExecution',
      generatedAt: completedAt,
      taskId: dispatch.taskId,
      runId: dispatch.runId,
      sessionId: dispatch.sessionId,
      status: result.status,
      dispatchStatus: dispatch.status,
      executionId: result.execution?.id ?? result.executionId,
      startedAt: result.startedAt,
      completedAt,
      textPreview: result.textPreview,
      eventCounts: result.eventCounts,
      error: result.error,
      nextActions: this.nextActionsForStatus(result.status, dispatch),
    }

    if (dispatch.runId) {
      const completed = result.status === 'completed'
      const awaiting =
        result.status === 'awaiting-confirmation' || result.status === 'awaiting-input'
      ledger.updateRun({
        runId: dispatch.runId,
        status: completed ? 'paused' : awaiting ? 'running' : 'failed',
        phase: completed ? 'verify' : awaiting ? 'mutate' : 'repair',
        currentStep: completed
          ? 'Internal AI runner completed; quality evidence should be reviewed next.'
          : awaiting
            ? 'Internal AI runner is waiting for user input or confirmation.'
            : 'Internal AI runner failed; inspect runner execution evidence.',
      })
      ledger.appendEvent({
        runId: dispatch.runId,
        kind: completed || awaiting ? 'note' : 'error',
        title: completed ? 'Internal AI runner completed' : 'Internal AI runner stopped',
        summary: result.error ?? result.textPreview ?? dispatch.objective,
        payload: {
          runnerExecution,
        },
      })
    }

    return runnerExecution
  }

  private nextActionsForStatus(
    status: SelfIterationTaskRunnerExecution['status'],
    dispatch: SelfIterationTaskRunnerDispatch
  ): string[] {
    if (status === 'completed') {
      return [
        `Run quality gate: ${dispatch.qualityCommand}.`,
        'Attach quality report evidence to the self-iteration ledger.',
      ]
    }

    if (status === 'awaiting-confirmation' || status === 'awaiting-input') {
      return ['Resolve the pending execution interaction, then resume or abort the run.']
    }

    return status === 'aborted'
      ? ['Inspect execution events and retry the dispatch with a smaller objective if needed.']
      : ['Inspect runner execution evidence and repair the failed dispatch path.']
  }
}

export { buildSkippedRunnerExecution, SelfIterationHeadlessRunnerAdapter }
export type {
  ExecuteSelfIterationTaskDispatchOptions,
  SelfIterationRunnerLedgerPort,
  SelfIterationTaskRunnerPort,
}
