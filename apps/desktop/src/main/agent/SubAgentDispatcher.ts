import { randomUUID } from 'node:crypto'

import type { ModelMessage } from 'ai'

import type { ExecutionEventBus } from '@velaros/agent-runtime'
import {
  AgentConnectionRetryHelper,
  buildSubAgentTaskResult,
  formatSubAgentToolResult,
  isBlockedInReadonlyMode,
  type KernelBackgroundJobManager,
  mapSubAgentWorkerPhase,
  preCheckSubAgentDispatch,
  resolveCustomSubAgentTypeConfig,
  type ResolvedSubAgentTypeConfig,
  resolveReadonlyMode,
  resolveSubAgentTypeConfig,
  type SubAgentGuidanceRelayRegistry,
  type SubAgentGuidanceRelayWorkerHandle,
  SubAgentSessionStore,
  type TeamModelRouter,
  type TeamModelRouteResult,
  type WriteLeaseCoordinator,
} from '@velaros/agent-runtime'
import { isBoolean, isEmpty, isFunction, Log, optionalWhen, toNullable,toOptional, truncate } from '@velaros/core'
import { createChatStreamScopeKey } from '@velaros/core/chat-stream'
import {
  type CustomSubAgentDefinition,
  type CustomSubAgentDescriptor,
  DefaultMaxConcurrentSubAgents,
  DefaultMaxSubAgentsPerExecution,
  DefaultSubAgentSoftDeadlineMs,
  isSubAgentTypeId,
  resolveSubAgentTypeId,
  SubAgentBlockedToolCategories,
  type SubAgentTypeId,
  SubAgentTypeIds,
} from '@velaros/core/constants/subAgent'
import { expandToolSpaceCategoryList } from '@velaros/core/constants/toolSpacePolicy'
import { AppError } from '@velaros/core/error'
import type {
  AgentEvent,
  ExecutionTaskStatus,
  SystemConfig,
  TeamExecutionPhase,
  TeamModelRouteCategory,
  ToolCategoryId,
  ToolConfirmationDecisionOptions,
  UserActionCard,
} from '@velaros/core/types'
import type { SubAgentTaskResult } from '@velaros/core/types/subAgentTask'

import type { ConfigService } from '../config/Service'
import type {
  AgentConfig,
  SubAgentDispatchInput,
  SubAgentToolCategoryRequestResult,
  ToolContext,
} from '../tools/ToolTypes'
import type { WorkspaceCollaborationCoordinator } from '../workspace/collaboration'
import type { WorkspaceSandbox, WorkspaceWritebackInput } from '../workspace/sandbox'

import type { AgentRunner } from './AgentRunner'
import { SubAgentProgressDigestRecorder } from './SubAgentProgressDigest'
import { SubAgentProgressLedger } from './SubAgentProgressLedger'

interface SubAgentDispatchRequest {
  input: SubAgentDispatchInput
  parentCtx: ToolContext
  events: ExecutionEventBus
  config: AgentConfig
}

class Semaphore {
  private active = 0
  private readonly queue: Array<() => void> = []

  constructor(private readonly limit: number) {}

  /** 未达并发上限则立即占用；否则进入先进先出等待队列。 */
  public async acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1
      return
    }

    await new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.active += 1
        resolve()
      })
    })
  }

  /** 释放一个槽位并唤醒队首等待者（若有）。 */
  public release(): void {
    this.active = Math.max(this.active - 1, 0)
    const next = this.queue.shift()
    next?.()
  }
}

interface ExecuteWithRouteArgs {
  request: SubAgentDispatchRequest
  /** 已通过父线程授权、运行期自动放行确认的工具上下文。 */
  parentCtx: ToolContext
  typeConfig: ResolvedSubAgentTypeConfig
  workerEvents: ExecutionEventBus
  title: string
  threadId: string
  activationId: string
  instruction: string
  toolCategories: ToolCategoryId[]
  workspaceRoot: Nullable<string>
  route: TeamModelRouteResult
  resolvedModel: Nullable<string>
  dispatchMode: 'sync' | 'async'
  /** 子智能体软上限时间戳（毫秒）；到点收尾返回而非硬杀。null 表示不施加时间上限。 */
  softDeadlineAt: Nullable<number>
  initialHistory?: ModelMessage[]
  onHistoryUpdate?: (history: ModelMessage[]) => void
  retryState: SubAgentRetryState
  onTransientRetry?: (error: AppError, attempt: number) => void
  workerAbortSignal?: AbortSignal
  consumeRelayedGuidance?: () => Nullable<string>
  onStructuredOutput?: (value: unknown) => void
}

interface ExecuteWorkerRouteArgs {
  dispatch: Pick<
    ExecuteWithRouteArgs,
    'request' | 'typeConfig' | 'title' | 'threadId' | 'activationId' | 'dispatchMode'
  >
  runtime: Pick<
    ExecuteWithRouteArgs,
    'parentCtx' | 'workerEvents' | 'workspaceRoot' | 'route' | 'resolvedModel' | 'softDeadlineAt'
  > & {
    relayHandle: Nullable<SubAgentGuidanceRelayWorkerHandle>
  }
  prompt: Pick<
    ExecuteWithRouteArgs,
    'instruction' | 'toolCategories' | 'initialHistory' | 'onStructuredOutput'
  >
  retry: Pick<ExecuteWithRouteArgs, 'retryState' | 'onTransientRetry'>
  onHistoryUpdate?: ExecuteWithRouteArgs['onHistoryUpdate']
}

interface WorkerStatusArgs {
  request: SubAgentDispatchRequest
  threadId: string
  activationId: string
  executionKey: string
  title: string
  agentName: string
  typeConfig: ResolvedSubAgentTypeConfig
  workerPhase: TeamExecutionPhase
  status: ExecutionTaskStatus
  dispatchMode: 'sync' | 'async'
  resolvedModel?: LooseOptional<string>
  result?: SubAgentTaskResult
  summary?: string
  error?: string
}

interface SubAgentRetryState {
  hasVisibleOutput: boolean
  hasToolUse: boolean
}

interface SubAgentWorkerExecutionOutput {
  text: string
  structuredOutput?: unknown
}

interface SubAgentSandboxScope {
  parentCtx: ToolContext
  isolatedSandbox: Nullable<WorkspaceSandbox>
}

/** 文件式自定义子智能体注册表（由 CustomAgentFileStore 实现）。 */
interface CustomSubAgentRegistry {
  get(id: string): Nullable<CustomSubAgentDefinition>
  listDescriptors(): readonly CustomSubAgentDescriptor[]
}

type DangerousConfirmationStatusSink = (
  status: Extract<ExecutionTaskStatus, 'awaiting_confirmation' | 'running'>,
  summary: string
) => void

const BlockedSubAgentToolCategorySet = new Set<ToolCategoryId>(SubAgentBlockedToolCategories)

const FallbackSubAgentCodenames = [
  'Atlas',
  'Beacon',
  'Cipher',
  'Forge',
  'Harbor',
  'Lumen',
  'Nova',
  'Orion',
  'Pioneer',
  'Quest',
  'Relay',
  'Scout',
  'Vector',
  'Warden',
]

const SubAgentTransientRetryMaxAttempts = 2

function normalizeResumeIdentityString(value: LooseOptional<string>): string {
  return value?.trim() ?? ''
}

/**
 * 解析子智能体派发/清理共用的 executionKey。
 *
 * 优先用 execution.executionId；缺省时回退到 sessionId。dispatch() 与 AgentRunner 的
 * clearExecution() 必须用同一函数，避免 key 漂移导致误清其他执行的子 Agent。
 */
function resolveSubAgentExecutionKey(args: {
  executionId?: LooseOptional<string>
  sessionId: string
}): string {
  const executionId = args.executionId?.trim()
  if (executionId) return executionId
  return createChatStreamScopeKey(args.sessionId)
}

function sameStringSet(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  const rightSet = new Set(right)
  return left.every((item) => rightSet.has(item))
}

/**
 * 按需子智能体派发器。
 *
 * 主智能体通过 dispatch_agent 工具触发；负责并发上界（按执行隔离）、类型路由、
 * 模型路由健康度反馈、写租约、工作线程事件投影，以及失败/中断的回灌处理。
 */
class SubAgentDispatcher {
  /** 每个顶层执行独立的并发信号量，避免跨会话/窗口互相阻塞排队。 */
  private readonly semaphores = new Map<string, Semaphore>()
  private readonly dispatchCountByExecution = new Map<string, number>()
  /** 派发进展账本：无进展熔断（A）+ 跨派发发现复用（B），按执行隔离。 */
  private readonly progressLedger = new SubAgentProgressLedger()
  private readonly sessionStore = new SubAgentSessionStore()
  private readonly connectionRetryHelper = new AgentConnectionRetryHelper()
  private readonly cancelledAsyncThreads = new Set<string>()
  private readonly log = Log.tag('SubAgentDispatcher')
  private agentRunner: Nullable<AgentRunner> = null

  constructor(
    private readonly modelRouter: TeamModelRouter,
    private readonly writeLeaseCoordinator: WriteLeaseCoordinator,
    private readonly configService: ConfigService,
    private readonly guidanceRelayRegistry: SubAgentGuidanceRelayRegistry,
    private readonly workspaceCollaborationCoordinator?: WorkspaceCollaborationCoordinator,
    private readonly backgroundJobManager?: KernelBackgroundJobManager,
    private readonly customAgentRegistry?: CustomSubAgentRegistry
  ) {}

  public bindAgentRunner(agentRunner: AgentRunner): void {
    this.agentRunner = agentRunner
  }

  private getAgentRunner(): AgentRunner {
    if (!this.agentRunner) {
      throw new AppError('INTERNAL', 'SubAgentDispatcher 尚未绑定 AgentRunner。')
    }
    return this.agentRunner
  }

  /** 取得（或惰性创建）某次执行的并发信号量；上限取配置（advancedRuntime.maxConcurrentSubAgents）。 */
  private getSemaphore(executionKey: string): Semaphore {
    const existing = this.semaphores.get(executionKey)
    if (existing) return existing
    const limit =
      this.configService.systemConfig.advancedRuntime?.maxConcurrentSubAgents ??
      DefaultMaxConcurrentSubAgents
    const created = new Semaphore(limit)
    this.semaphores.set(executionKey, created)
    return created
  }

  public abortWorker(executionKey: string, threadId: string, reason?: string): boolean {
    return this.guidanceRelayRegistry.abortWorker(executionKey, threadId, reason)
  }

  public relayGuidance(executionKey: string, threadId: string, message: string): boolean {
    return this.guidanceRelayRegistry.enqueueRelay(executionKey, threadId, message)
  }

  public async dispatch(request: SubAgentDispatchRequest): Promise<string> {
    const executionKey = resolveSubAgentExecutionKey({
      executionId: request.config.execution?.executionId,
      sessionId: request.parentCtx.sessionId,
    })
    const dispatchMode = request.input.mode ?? 'sync'
    const requestedThreadId = request.input.threadId?.trim()

    if (requestedThreadId && request.input.interrupt) return this.handleInterruptDispatch(request, executionKey, requestedThreadId, dispatchMode)

    const existingSession = requestedThreadId
      ? this.sessionStore.getSession(requestedThreadId)
      : null
    const isResume = !!existingSession

    const dispatchRequest = isResume
      ? this.buildResumeDispatchRequest(request, existingSession!)
      : request

    const requestedType = dispatchRequest.input.subagentType?.trim()
    const customAgent =
      requestedType && !isSubAgentTypeId(requestedType)
        ? this.customAgentRegistry?.get(requestedType) ?? null
        : null
    if (requestedType && !isSubAgentTypeId(requestedType) && !customAgent) return this.formatTaskResult(
        buildSubAgentTaskResult({
          threadId: requestedThreadId ?? `subagent:${randomUUID()}`,
          text: this.formatUnknownSubagentTypeMessage(requestedType),
          status: 'failed',
        })
      )

    const subagentType = customAgent
      ? customAgent.base
      : resolveSubAgentTypeId(requestedType, 'general', 'dispatch_agent.subagentType')
    const readonlyOverride = isBoolean(dispatchRequest.input.readonly)
      ? dispatchRequest.input.readonly
      : customAgent?.readonly ?? undefined
    const readonlyMode = resolveReadonlyMode(subagentType, readonlyOverride)
    const typeConfig = this.resolveEffectiveTypeConfig(subagentType, readonlyMode, customAgent)
    const initialToolCategories = this.resolveInitialToolCategories(
      dispatchRequest,
      typeConfig,
      readonlyMode
    )

    if (isResume && requestedThreadId) {
      const resumeIdentityError = this.validateResumeIdentity(
        dispatchRequest,
        executionKey,
        requestedThreadId,
        existingSession!,
        typeConfig,
        readonlyMode,
        initialToolCategories
      )
      if (resumeIdentityError) return this.formatTaskResult(
          buildSubAgentTaskResult({
            threadId: requestedThreadId,
            text: resumeIdentityError,
            status: 'failed',
          })
        )

      const resumeEarly = this.tryResumeExistingSession(
        dispatchRequest,
        executionKey,
        requestedThreadId,
        dispatchMode,
        existingSession!
      )
      if (resumeEarly) return resumeEarly
    }

    if (!isResume) {
      const preCheck = preCheckSubAgentDispatch({
        prompt: dispatchRequest.input.prompt,
        subagent_type: subagentType,
        thread_id: requestedThreadId,
      })
      if (!preCheck.allow) {
        const text = [
          '已跳过本次子智能体派发：任务过于简单，建议主 Agent 直接完成。',
          preCheck.reason ? `原因：${preCheck.reason}` : null,
          preCheck.suggestedAction ? `建议：${preCheck.suggestedAction}` : null,
        ]
          .filter(Boolean)
          .join('\n')
        return this.formatTaskResult(
          buildSubAgentTaskResult({
            threadId: requestedThreadId ?? `subagent:${randomUUID()}`,
            text,
            status: 'failed',
          })
        )
      }
    }

    const title =
      dispatchRequest.input.description?.trim() ||
      truncate(dispatchRequest.input.prompt.trim(), 80) ||
      `${typeConfig.subagentType} sub-agent`

    const signature = this.progressLedger.buildSignature(
      this.resolveTypeKey(typeConfig),
      dispatchRequest.input.prompt,
      dispatchRequest.input.description
    )
    let progressEvaluation: ReturnType<SubAgentProgressLedger['evaluate']> | { kind: 'continue' } =
      { kind: 'continue' }

    if (!isResume) {
      progressEvaluation = this.progressLedger.evaluate(executionKey, signature)
      if (progressEvaluation.kind === 'hard-stop') return this.formatTaskResult(
          buildSubAgentTaskResult({
            threadId: requestedThreadId ?? `subagent:${randomUUID()}`,
            text: `已跳过本次子智能体派发：${progressEvaluation.note}`,
            status: 'failed',
          })
        )

      const used = this.dispatchCountByExecution.get(executionKey) ?? 0
      if (used >= DefaultMaxSubAgentsPerExecution) return this.formatTaskResult(
          buildSubAgentTaskResult({
            threadId: requestedThreadId ?? `subagent:${randomUUID()}`,
            text: `本次执行已达到子智能体派发上限（${DefaultMaxSubAgentsPerExecution}）。请直接完成剩余工作或合并任务。`,
            status: 'failed',
          })
        )
      this.dispatchCountByExecution.set(executionKey, used + 1)
    }

    // 续跑时必须复用已有 session 的 threadId（existingSession 正是按 requestedThreadId 取出的），
    // 否则后续 updateSession 会落到一个新生成、并不存在的 threadId 上。
    const threadId =
      isResume && requestedThreadId ? requestedThreadId : `subagent:${randomUUID()}`
    const activationId = `${threadId}:activation:${randomUUID()}`
    const agentName = this.resolveAgentName(
      dispatchRequest.input.agentName ?? existingSession?.request.agent_name,
      threadId
    )
    const workerPhase = mapSubAgentWorkerPhase(typeConfig.subagentType)
    const retryState: SubAgentRetryState = {
      hasVisibleOutput: false,
      hasToolUse: false,
    }
    const progressDigest = new SubAgentProgressDigestRecorder()
    const workerEvents = this.attachWorkerProbes(
      request.events.forWorkerExecution({
        threadId,
        activationId,
        taskId: executionKey,
        title,
        agentName,
        roleId: typeConfig.roleId,
        phase: workerPhase,
      }),
      retryState,
      progressDigest
    )

    const resolvedModel = dispatchRequest.input.model?.trim() || customAgent?.model || null
    const statusBase = {
      request: dispatchRequest,
      threadId,
      activationId,
      executionKey,
      title,
      agentName,
      typeConfig,
      workerPhase,
      dispatchMode,
      resolvedModel,
    }

    this.emitWorkerStatus({ ...statusBase, status: 'pending', summary: title })

    const autonomousParentCtx = this.buildAutonomousParentCtx(
      dispatchRequest.parentCtx,
      (status, summary) => {
        this.emitWorkerStatus({ ...statusBase, status, summary })
        if (status === 'awaiting_confirmation') {
          this.emitDangerousConfirmationWorkerCard({ ...statusBase, summary })
        }
      }
    )

    if (isResume) {
      this.sessionStore.updateSession(threadId, {
        status: 'running',
        request: {
          prompt: dispatchRequest.input.prompt,
          description: dispatchRequest.input.description,
          mode: dispatchMode,
          readonly: readonlyMode,
        },
      })
    } else {
      this.sessionStore.createSession({
        threadId,
        executionId: executionKey,
        parentSessionId: dispatchRequest.parentCtx.sessionId,
        subagentType: typeConfig.subagentType,
        prompt: dispatchRequest.input.prompt,
        description: dispatchRequest.input.description,
        mode: dispatchMode,
        readonly: readonlyMode,
        toolScope: dispatchRequest.input.toolScope ?? 'type_default',
        toolCategories: initialToolCategories,
        model: resolvedModel,
        routeCategory: this.resolveRouteCategory(dispatchRequest, typeConfig),
        agentName,
        request: { custom_agent_id: typeConfig.customAgentId ?? undefined },
      })
    }

    try {
      const authorizationError = await this.authorizeSubAgentDispatch(
        dispatchRequest,
        typeConfig,
        title,
        initialToolCategories,
        isResume
      )
      if (authorizationError) {
        if (!isResume) this.refundDispatchSlot(executionKey)
        const taskResult = buildSubAgentTaskResult({
          threadId,
          text: authorizationError,
          status: 'failed',
        })
        this.sessionStore.appendRunResult(threadId, taskResult)
        this.sessionStore.setStatus(threadId, 'failed')
        this.emitWorkerStatus({
          ...statusBase,
          status: 'failed',
          summary: truncate(authorizationError, 200),
          error: authorizationError,
          result: taskResult,
        })
        return this.formatTaskResult(taskResult)
      }
    } catch (error) {
      const appError = AppError.from(error)
      if (!isResume) this.refundDispatchSlot(executionKey)
      if (this.isAbortError(appError, dispatchRequest.parentCtx)) {
        const taskResult = buildSubAgentTaskResult({
          threadId,
          text: '子智能体已中断。',
          status: 'aborted',
        })
        this.sessionStore.appendRunResult(threadId, taskResult)
        this.sessionStore.setStatus(threadId, 'aborted')
        this.emitWorkerStatus({ ...statusBase, status: 'aborted', summary: '子智能体已中断。' })
        throw appError
      }
      const taskResult = buildSubAgentTaskResult({
        threadId,
        text: `子智能体执行失败：${appError.message}\n请根据错误调整策略，或自行完成剩余步骤。`,
        status: 'failed',
      })
      this.sessionStore.appendRunResult(threadId, taskResult)
      this.sessionStore.setStatus(threadId, 'failed')
      this.emitWorkerStatus({
        ...statusBase,
        status: 'failed',
        summary: truncate(appError.message, 200),
        error: appError.message,
        result: taskResult,
      })
      return this.formatTaskResult(taskResult)
    }

    if (!isResume) {
      this.progressLedger.recordDispatch(executionKey, signature)
    }
    const priorFindingsBriefing = this.progressLedger.buildPriorFindingsBriefing(executionKey)

    // sync 与 async 都创建后台 job 供侧边栏看进度流；区别只在父 Agent 是否阻塞等结果：
    // - async：fire-and-forget，立即返回可等待 job（父继续，稍后 wait_background_jobs 收束）。
    // - sync：阻塞直到子 Agent 完成，把最终结果内联返回给父 Agent（无需再轮询 job），
    //   同时 runWorker 仍把进度写进该 job，UI 照样能看到实时轨迹。
    const backgroundJobId =
      dispatchMode === 'async' || this.backgroundJobManager
        ? this.startSubAgentBackgroundJob({
            request: dispatchRequest,
            executionKey,
            threadId,
            title,
          })
        : null

    if (dispatchMode === 'async') {
      this.sessionStore.setStatus(threadId, 'running')
      void this.runWorker({
        request: dispatchRequest,
        autonomousParentCtx,
        typeConfig,
        workerEvents,
        title,
        threadId,
        initialToolCategories,
        priorFindingsBriefing,
        statusBase,
        progress: progressEvaluation,
        dispatchMode,
        isResume,
        readonlyMode,
        resolvedModel,
        retryState,
        backgroundJobId,
        progressDigest,
      }).catch(() => undefined)
      return this.formatTaskResult(
        buildSubAgentTaskResult({
          threadId,
          text: this.formatSubAgentStartedMessage(title, backgroundJobId, dispatchMode),
          status: 'running',
        })
      )
    }

    // sync：阻塞等 runWorker 返回子 Agent 的最终结果并内联返回给父 Agent。
    // 传入 backgroundJobId（非 null），让运行进度照常流入侧边栏 job。
    return this.runWorker({
      request: dispatchRequest,
      autonomousParentCtx,
      typeConfig,
      workerEvents,
      title,
      threadId,
      initialToolCategories,
      priorFindingsBriefing,
      statusBase,
      progress: progressEvaluation,
      dispatchMode,
      isResume,
      readonlyMode,
      resolvedModel,
      retryState,
      backgroundJobId,
      progressDigest,
    })
  }

  private async runWorker(args: {
    request: SubAgentDispatchRequest
    autonomousParentCtx: ToolContext
    typeConfig: ResolvedSubAgentTypeConfig
    workerEvents: ExecutionEventBus
    title: string
    threadId: string
    initialToolCategories: ToolCategoryId[]
    priorFindingsBriefing: Nullable<string>
    statusBase: Omit<WorkerStatusArgs, 'status' | 'summary' | 'error' | 'result'>
    progress: ReturnType<SubAgentProgressLedger['evaluate']> | { kind: 'continue' }
    dispatchMode: 'sync' | 'async'
    isResume: boolean
    readonlyMode: boolean
    resolvedModel: Nullable<string>
    retryState: SubAgentRetryState
    backgroundJobId: Nullable<string>
    progressDigest: SubAgentProgressDigestRecorder
  }): Promise<string> {
    const executionKey = args.statusBase.executionKey
    const semaphore = this.getSemaphore(executionKey)
    let relayHandle: Nullable<SubAgentGuidanceRelayWorkerHandle> = null
    await semaphore.acquire()
    try {
      relayHandle = this.guidanceRelayRegistry.registerWorker({
        executionId: executionKey,
        threadId: args.threadId,
        title: args.title,
        description: args.request.input.description?.trim() || null,
        prompt: args.request.input.prompt,
        agentName: args.statusBase.agentName,
        subagentType: this.resolveTypeKey(args.typeConfig),
      })
      const asyncThreadKey = this.asyncThreadKey(executionKey, args.threadId)
      if (this.cancelledAsyncThreads.delete(asyncThreadKey)) {
        relayHandle.abort('Background sub-agent job cancelled')
      }
      this.sessionStore.setStatus(args.threadId, 'running')
      this.emitWorkerStatus({ ...args.statusBase, status: 'running', summary: args.title })

      if (args.backgroundJobId && this.backgroundJobManager) {
        const jobId = args.backgroundJobId
        args.progressDigest.bindSink((chunk) =>
          void this.backgroundJobManager?.appendOutput(jobId, chunk)
        )
      }

      const workerOutput = await this.runWithOptionalWriteLease(
        args.request,
        args.autonomousParentCtx,
        args.typeConfig,
        args.workerEvents,
        args.title,
        args.threadId,
        args.statusBase.activationId,
        args.initialToolCategories,
        args.priorFindingsBriefing,
        relayHandle,
        args.readonlyMode,
        args.resolvedModel,
        args.retryState,
        (error, attempt) => {
          this.emitWorkerStatus({
            ...args.statusBase,
            status: 'running',
            summary: this.formatTransientRetryStatus(error, attempt),
            error: error.message,
          })
        }
      )

      const rawText = workerOutput.text
      const decorated =
        args.progress.kind === 'soft-nudge' ? `${rawText}\n\n${args.progress.note}` : rawText
      const taskResult = buildSubAgentTaskResult({
        threadId: args.threadId,
        text: decorated,
        status: 'completed',
        structuredOutput: workerOutput.structuredOutput,
      })
      this.sessionStore.appendRunResult(args.threadId, taskResult)
      this.sessionStore.setStatus(args.threadId, 'completed')

      if (!args.isResume) {
        this.progressLedger.recordFinding(executionKey, {
          type: this.resolveTypeKey(args.typeConfig),
          title: args.title,
          summary: rawText,
        })
      }

      this.emitWorkerStatus({
        ...args.statusBase,
        status: 'completed',
        summary: truncate(taskResult.summary.trim(), 200),
        result: taskResult,
      })
      this.completeSubAgentBackgroundJob(args.backgroundJobId, taskResult.summary)
      return this.formatTaskResult(taskResult, args.statusBase.agentName)
    } catch (error) {
      const appError = AppError.from(error)
      if (appError.code === 'EXECUTION_ABORTED') {
        const taskResult = buildSubAgentTaskResult({
          threadId: args.threadId,
          text: '子智能体已中断。',
          status: 'aborted',
          windDownReason: 'user_interrupt',
        })
        this.sessionStore.appendRunResult(args.threadId, taskResult)
        this.sessionStore.setStatus(args.threadId, 'aborted')
        this.emitWorkerStatus({
          ...args.statusBase,
          status: 'aborted',
          summary: '子智能体已中断。',
          result: taskResult,
        })
        this.failSubAgentBackgroundJob(args.backgroundJobId, '子智能体已中断。')
        if (args.request.parentCtx.abortSignal.aborted || !relayHandle?.abortSignal.aborted) {
          throw appError
        }
        return this.formatTaskResult(taskResult, args.statusBase.agentName)
      }

      const message = this.formatWorkerFailureMessage(appError)
      const taskResult = buildSubAgentTaskResult({
        threadId: args.threadId,
        text: `${message}\n\n${this.formatFailureRedispatchGuidance(args.threadId)}`,
        status: 'failed',
      })
      this.sessionStore.appendRunResult(args.threadId, taskResult)
      this.sessionStore.setStatus(args.threadId, 'failed')
      this.emitWorkerStatus({
        ...args.statusBase,
        status: 'failed',
        summary: truncate(message, 200),
        error: message,
        result: taskResult,
      })
      this.failSubAgentBackgroundJob(args.backgroundJobId, message)
      return this.formatTaskResult(taskResult, args.statusBase.agentName)
    } finally {
      relayHandle = null
      this.cancelledAsyncThreads.delete(this.asyncThreadKey(executionKey, args.threadId))
      this.guidanceRelayRegistry.unregisterWorker(executionKey, args.threadId)
      semaphore.release()
    }
  }

  private startSubAgentBackgroundJob(args: {
    request: SubAgentDispatchRequest
    executionKey: string
    threadId: string
    title: string
  }): Nullable<string> {
    if (!this.backgroundJobManager) return null

    try {
      const job = this.backgroundJobManager.start({
        id: `${args.threadId}:background:${randomUUID()}`,
        sessionId: args.request.parentCtx.sessionId,
        kind: 'sub-agent',
        label: args.title,
        onCancel: () => this.cancelAsyncWorker(args.executionKey, args.threadId),
      })
      return job.id
    } catch (error) {
      this.log.warn('sub-agent background job start failed', AppError.from(error))
      return null
    }
  }

  private completeSubAgentBackgroundJob(jobId: Nullable<string>, summary: string): void {
    if (!jobId || !this.backgroundJobManager) return

    try {
      this.backgroundJobManager.complete(jobId, { result: truncate(summary.trim(), 2_000) })
    } catch (error) {
      this.log.warn('sub-agent background job completion failed', AppError.from(error))
    }
  }

  private failSubAgentBackgroundJob(jobId: Nullable<string>, errorMessage: string): void {
    if (!jobId || !this.backgroundJobManager) return

    try {
      this.backgroundJobManager.fail(jobId, { error: truncate(errorMessage.trim(), 2_000) })
    } catch (error) {
      if (String(error).includes('already cancelled')) return
      this.log.warn('sub-agent background job failure update failed', AppError.from(error))
    }
  }

  private cancelAsyncWorker(executionKey: string, threadId: string): void {
    this.cancelledAsyncThreads.add(this.asyncThreadKey(executionKey, threadId))
    this.abortWorker(executionKey, threadId, 'Background sub-agent job cancelled')
  }

  private asyncThreadKey(executionKey: string, threadId: string): string {
    return `${executionKey}\u0000${threadId}`
  }

  private handleInterruptDispatch(
    request: SubAgentDispatchRequest,
    executionKey: string,
    threadId: string,
    _dispatchMode: 'sync' | 'async'
  ): string {
    const aborted = this.abortWorker(executionKey, threadId, 'Sub-agent interrupted via dispatch_agent')
    const session = this.sessionStore.getSession(threadId)
    const summary = aborted
      ? '已发送中断信号给正在运行的子智能体。'
      : session
        ? '该子智能体线程当前不在运行中。'
        : '未找到该子智能体线程。'

    const taskResult = buildSubAgentTaskResult({
      threadId,
      text: summary,
      status: aborted ? 'aborted' : 'failed',
    })
    if (aborted) {
      this.sessionStore.appendRunResult(threadId, taskResult)
      this.sessionStore.setStatus(threadId, 'aborted')
    }
    return this.formatTaskResult(taskResult)
  }

  private buildResumeDispatchRequest(
    request: SubAgentDispatchRequest,
    session: NonNullable<ReturnType<SubAgentSessionStore['getSession']>>
  ): SubAgentDispatchRequest {
    const storedRequest = session.request
    const storedToolCategories = storedRequest.tool_categories
      ? [...storedRequest.tool_categories]
      : undefined
    const storedReadonly = optionalWhen(isBoolean, storedRequest.readonly)
    return {
      ...request,
      input: {
        ...request.input,
        // 自定义 agent 会话续跑时优先还原 custom id（stored subagent_type 只是它的 base）。
        subagentType:
          request.input.subagentType ??
          toOptional(storedRequest.custom_agent_id) ??
          storedRequest.subagent_type,
        toolScope: request.input.toolScope ?? storedRequest.tool_scope ?? 'type_default',
        toolCategories: request.input.toolCategories ?? storedToolCategories,
        readonly: isBoolean(request.input.readonly)
          ? request.input.readonly
          : storedReadonly,
        model: request.input.model ?? toOptional(storedRequest.model),
        routeCategory: request.input.routeCategory ?? toOptional(storedRequest.route_category),
      },
    }
  }

  private validateResumeIdentity(
    request: SubAgentDispatchRequest,
    executionKey: string,
    threadId: string,
    session: NonNullable<ReturnType<SubAgentSessionStore['getSession']>>,
    typeConfig: ResolvedSubAgentTypeConfig,
    readonlyMode: boolean,
    toolCategories: readonly ToolCategoryId[]
  ): Nullable<string> {
    const reject = (reason: string): string =>
      `不能续跑子智能体 ${threadId}：${reason}。请新派发一个子 Agent。`

    if (session.execution_id !== executionKey) return reject(
        `threadId 属于 execution "${session.execution_id}"，当前 execution 是 "${executionKey}"`
      )

    if (session.parent_session_id !== request.parentCtx.sessionId) return reject(
        `threadId 属于 parent session "${session.parent_session_id}"，当前 parent session 是 "${request.parentCtx.sessionId}"`
      )

    if (session.subagent_type !== typeConfig.subagentType) return reject(
        `threadId 属于 sub-agent type "${session.subagent_type}"，当前请求是 "${typeConfig.subagentType}"`
      )

    const storedCustomAgentId = session.request.custom_agent_id ?? null
    const currentCustomAgentId = typeConfig.customAgentId ?? null
    if (storedCustomAgentId !== currentCustomAgentId) return reject(
        `threadId 属于自定义 agent "${storedCustomAgentId ?? '（无）'}"，当前请求是 "${currentCustomAgentId ?? '（无）'}"`
      )

    if (session.status === 'failed' || session.status === 'aborted') return reject(
        `threadId 已处于 ${session.status} 状态，不能复用不完整的子智能体上下文`
      )

    const storedRequest = session.request
    const storedReadonly = isBoolean(storedRequest.readonly)
      ? storedRequest.readonly
      : resolveReadonlyMode(session.subagent_type)
    if (storedReadonly !== readonlyMode) return reject(
        `threadId 的 readonly=${storedReadonly}，当前请求 readonly=${readonlyMode}`
      )

    const storedToolScope = storedRequest.tool_scope ?? 'type_default'
    const currentToolScope = request.input.toolScope ?? 'type_default'
    if (storedToolScope !== currentToolScope) return reject(
        `threadId 使用 tool_scope "${storedToolScope}"，当前请求是 "${currentToolScope}"`
      )

    const storedToolCategories = storedRequest.tool_categories ?? []
    if (!sameStringSet(storedToolCategories, toolCategories)) return reject(
        `threadId 使用工具分类 "${storedToolCategories.join(', ')}"，当前请求是 "${toolCategories.join(', ')}"`
      )

    const storedModel = normalizeResumeIdentityString(storedRequest.model)
    const currentModel = normalizeResumeIdentityString(request.input.model)
    if (storedModel !== currentModel) return reject(
        `threadId 使用 model "${storedModel || 'default'}"，当前请求是 "${currentModel || 'default'}"`
      )

    const storedRouteCategory = storedRequest.route_category ?? typeConfig.routeCategory
    const currentRouteCategory = this.resolveRouteCategory(request, typeConfig)
    if (storedRouteCategory !== currentRouteCategory) return reject(
        `threadId 使用 route_category "${storedRouteCategory}"，当前请求是 "${currentRouteCategory}"`
      )

    return null
  }

  private tryResumeExistingSession(
    request: SubAgentDispatchRequest,
    executionKey: string,
    threadId: string,
    dispatchMode: 'sync' | 'async',
    session: NonNullable<ReturnType<SubAgentSessionStore['getSession']>>
  ): Nullable<string> {
    if (this.isWorkerRunning(executionKey, threadId)) {
      const relayed = this.relayGuidance(executionKey, threadId, request.input.prompt)
      const summary = relayed
        ? '已向正在运行的子智能体 relay 追加指令。'
        : '子智能体仍在运行，但 relay 队列不可用。'
      return this.formatTaskResult(
        buildSubAgentTaskResult({
          threadId,
          text: summary,
          status: 'running',
        })
      )
    }

    if (session.status === 'running' || session.status === 'pending') return this.formatTaskResult(
        buildSubAgentTaskResult({
          threadId,
          text: '子智能体正在启动或运行中，请稍后或通过 relay 追加指令。',
          status: 'running',
        })
      )

    return null
  }

  private isWorkerRunning(executionKey: string, threadId: string): boolean {
    return this.guidanceRelayRegistry
      .listActiveWorkers(executionKey)
      .some((worker) => worker.threadId === threadId)
  }

  private resolveEffectiveTypeConfig(
    subagentType: SubAgentTypeId,
    readonlyMode: boolean,
    customAgent?: Nullable<CustomSubAgentDefinition>
  ): ResolvedSubAgentTypeConfig {
    const base = customAgent
      ? resolveCustomSubAgentTypeConfig(customAgent)
      : resolveSubAgentTypeConfig(subagentType)
    if (!readonlyMode) return base
    return { ...base, writeScope: null }
  }

  /** 派发时展示/记账用的类型键：自定义 agent 用其 id，内置类型用类型名。 */
  private resolveTypeKey(typeConfig: ResolvedSubAgentTypeConfig): string {
    return typeConfig.customAgentId ?? typeConfig.subagentType
  }

  private formatUnknownSubagentTypeMessage(requestedType: string): string {
    const customIds = (this.customAgentRegistry?.listDescriptors() ?? []).map(
      (descriptor) => descriptor.id
    )
    return [
      `未知的 subagent_type："${requestedType}"。`,
      `内置类型：${SubAgentTypeIds.join(', ')}。`,
      isEmpty(customIds)
        ? '当前没有已安装的自定义子智能体。'
        : `已安装的自定义子智能体：${customIds.join(', ')}。`,
      '请改用上述类型之一，或直接自行完成该任务。',
    ].join('\n')
  }

  private resolveRouteCategory(
    request: SubAgentDispatchRequest,
    typeConfig: ResolvedSubAgentTypeConfig
  ): TeamModelRouteCategory {
    return request.input.routeCategory ?? typeConfig.routeCategory
  }

  private applyModelOverride(
    route: TeamModelRouteResult,
    modelOverride: LooseOptional<string>
  ): TeamModelRouteResult {
    const normalized = modelOverride?.trim()
    if (!normalized) return route
    return {
      ...route,
      runtimeOverride: {
        ...route.runtimeOverride,
        model: normalized,
      },
    }
  }

  private combineAbortSignals(
    parentSignal: AbortSignal,
    workerSignal?: AbortSignal
  ): AbortSignal {
    if (!workerSignal) return parentSignal
    if (parentSignal.aborted) return parentSignal
    if (workerSignal.aborted) return workerSignal

    const controller = new AbortController()
    const abortFrom = (signal: AbortSignal): void => {
      if (!controller.signal.aborted) {
        controller.abort(signal.reason)
      }
    }
    parentSignal.addEventListener('abort', () => abortFrom(parentSignal), { once: true })
    workerSignal.addEventListener('abort', () => abortFrom(workerSignal), { once: true })
    return controller.signal
  }

  private attachWorkerProbes(
    workerEvents: ExecutionEventBus,
    retryState: SubAgentRetryState,
    progressDigest: SubAgentProgressDigestRecorder
  ): ExecutionEventBus {
    if (!isFunction(workerEvents.withAgentTap)) return workerEvents

    return workerEvents.withAgentTap((event: AgentEvent) => {
      progressDigest.record(event)

      if (event.type === 'text-delta' && event.text) {
        retryState.hasVisibleOutput = true
        return
      }

      if (event.type === 'reasoning-delta' && event.text) {
        retryState.hasVisibleOutput = true
        return
      }

      if (event.type === 'tool-progress' && event.chunk) {
        retryState.hasVisibleOutput = true
      }

      if (
        event.type === 'tool-start' ||
        event.type === 'tool-progress' ||
        event.type === 'tool-done'
      ) {
        retryState.hasToolUse = true
      }
    })
  }

  /**
   * 统一发送 worker 线程状态事件。
   *
   * 状态事件必须走父总线（request.events）：worker 子总线只透传
   * 文本增量/重连/工具完成，worker 线程状态会被其智能体 handler 丢弃
   * （详见 ExecutionEventBus.forWorkerExecution）。
   */
  private emitWorkerStatus(args: WorkerStatusArgs): void {
    args.request.events.emitWorkerThread({
      kind: 'worker-thread',
      event: 'status',
      threadId: args.threadId,
      activationId: args.activationId,
      taskId: args.executionKey,
      title: args.title,
      agentName: args.agentName,
      roleId: args.typeConfig.roleId,
      phase: args.workerPhase,
      status: args.status,
      timestamp: Date.now(),
      input: args.request.input.prompt,
      summary: args.summary,
      error: args.error,
      subagentType: this.resolveTypeKey(args.typeConfig),
      customAgentName: toNullable(args.typeConfig.customAgentName),
      mode: args.dispatchMode,
      model: toNullable(args.resolvedModel ?? args.request.input.model),
      result: args.result,
    })
  }

  private emitDangerousConfirmationWorkerCard(
    args: Omit<WorkerStatusArgs, 'status' | 'summary' | 'error' | 'result'> & {
      summary: string
    }
  ): void {
    const timestamp = Date.now()
    args.request.events.emitWorkerThread({
      kind: 'worker-thread',
      event: 'chat-event',
      threadId: args.threadId,
      activationId: args.activationId,
      taskId: args.executionKey,
      title: args.title,
      agentName: args.agentName,
      roleId: args.typeConfig.roleId,
      phase: args.workerPhase,
      status: 'awaiting_confirmation',
      timestamp,
      input: args.request.input.prompt,
      summary: args.summary,
      subagentType: this.resolveTypeKey(args.typeConfig),
      customAgentName: toNullable(args.typeConfig.customAgentName),
      mode: args.dispatchMode,
      model: toNullable(args.resolvedModel ?? args.request.input.model),
      chatEvent: {
        type: 'notice',
        kind: 'user-action-card',
        payload: this.buildDangerousConfirmationWorkerCard(
          args.activationId,
          args.summary,
          timestamp
        ),
      },
    })
  }

  private buildDangerousConfirmationWorkerCard(
    activationId: string,
    summary: string,
    timestamp: number
  ): UserActionCard {
    return {
      id: `${activationId}:dangerous-confirmation:${timestamp}`,
      title: '等待父线程确认危险指令',
      description: `${summary}\n请在父线程授权卡片中处理；这里仅同步子 Agent 当前阻塞原因。`,
      tone: 'warning',
      icon: 'danger',
      blocking: false,
      actions: [
        {
          kind: 'acknowledge',
          label: '知道了',
          completedLabel: '已知晓',
          icon: 'confirm',
          disableAfterClick: true,
        },
      ],
      createdAt: timestamp,
    }
  }

  /**
   * 失败后的结构化重派引导：给父 Agent 明确的收敛路径，同时提醒熔断规则，
   * 防止"原样重发直到成功"的滥用循环。
   */
  private formatFailureRedispatchGuidance(threadId: string): string {
    return [
      '下一步建议（按优先级）：',
      '1. 优先自行接手剩余工作——多数失败任务由主 Agent 直接完成更快。',
      `2. 若属临时性错误（网络/超时），可带 thread_id="${threadId}" 续跑复用已有上下文。`,
      '3. 若疑似模型能力不足，可换 model 或 route_category 重派一次；换角度重新拆分任务也算有效路径。',
      '注意：相同 prompt 的重复派发会被熔断拒跑，不要原样重发。',
    ].join('\n')
  }

  private formatWorkerFailureMessage(error: AppError): string {
    if (!this.connectionRetryHelper.isTransientConnectionError(error)) return error.message

    return [
      `模型/provider 连接中断（${error.code}）：${error.message}`,
      '安全自动恢复未能完成；这不是子 Agent 时间预算到期，也不是本地取消。',
    ].join('\n')
  }

  private formatTransientRetryStatus(error: AppError, attempt: number): string {
    return [
      `网络连接失败，正在重试子 Agent（${attempt + 1}/${SubAgentTransientRetryMaxAttempts}）`,
      truncate(error.message, 120),
    ].join('：')
  }

  private resolveAgentName(value: LooseOptional<string>, threadId: string): string {
    const normalized = value?.trim()
    if (normalized && /^[A-Za-z][A-Za-z -]*$/.test(normalized)) return normalized

    let hash = 0
    for (const char of threadId) {
      hash = (hash * 31 + char.charCodeAt(0)) >>> 0
    }
    return FallbackSubAgentCodenames[hash % FallbackSubAgentCodenames.length] ?? 'Atlas'
  }

  /** 顶层执行结束后释放计数与信号量，避免无界增长。 */
  public clearExecution(executionKey: string): void {
    this.guidanceRelayRegistry.abortAll(executionKey, 'Execution cleared')
    this.dispatchCountByExecution.delete(executionKey)
    this.semaphores.delete(executionKey)
    this.progressLedger.clear(executionKey)
    this.guidanceRelayRegistry.clearExecution(executionKey)
    this.sessionStore.clearExecution(executionKey)
    const prefix = `${executionKey}\u0000`
    for (const threadId of this.cancelledAsyncThreads) {
      if (threadId.startsWith(prefix)) {
        this.cancelledAsyncThreads.delete(threadId)
      }
    }
  }

  private refundDispatchSlot(executionKey: string): void {
    const used = this.dispatchCountByExecution.get(executionKey) ?? 0
    if (used <= 1) {
      this.dispatchCountByExecution.delete(executionKey)
      return
    }
    this.dispatchCountByExecution.set(executionKey, used - 1)
  }

  private async authorizeSubAgentDispatch(
    request: SubAgentDispatchRequest,
    typeConfig: ResolvedSubAgentTypeConfig,
    title: string,
    toolCategories: readonly ToolCategoryId[],
    isResume: boolean
  ): Promise<Nullable<string>> {
    void request
    void typeConfig
    void title
    void toolCategories
    void isResume
    return null
  }

  private async runWithOptionalWriteLease(
    request: SubAgentDispatchRequest,
    parentCtx: ToolContext,
    typeConfig: ResolvedSubAgentTypeConfig,
    workerEvents: ExecutionEventBus,
    title: string,
    threadId: string,
    activationId: string,
    toolCategories: ToolCategoryId[],
    priorFindingsBriefing: Nullable<string>,
    relayHandle: Nullable<SubAgentGuidanceRelayWorkerHandle>,
    readonlyMode: boolean,
    resolvedModelOverride: Nullable<string>,
    retryState: SubAgentRetryState,
    onTransientRetry?: (error: AppError, attempt: number) => void
  ): Promise<SubAgentWorkerExecutionOutput> {
    const systemConfig = this.resolveTeamRuntimeSystemConfig(
      this.configService.systemConfig,
      request.config
    )
    const chatConfig = {
      ...this.configService.chatConfig,
      provider: request.config.provider,
      model: request.config.model,
      apiKey: request.config.apiKey,
      baseURL: request.config.baseURL,
    }
    const workspaceRoot = request.parentCtx.hasWorkspaceRoot()
      ? request.parentCtx.workspace.getRootPath()
      : null
    const instruction = this.buildInstruction(
      request.input,
      typeConfig,
      title,
      toolCategories,
      priorFindingsBriefing,
      readonlyMode
    )
    const route = this.applyModelOverride(
      this.modelRouter.resolve(
        typeConfig.workerType,
        this.resolveRouteCategory(request, typeConfig),
        chatConfig,
        systemConfig
      ),
      resolvedModelOverride ?? request.input.model
    )
    const resolvedModel = route.runtimeOverride.model
    this.sessionStore.updateSession(threadId, {
      request: {
        model: resolvedModel,
        route_category: this.resolveRouteCategory(request, typeConfig),
      },
    })
    const dispatchMode = request.input.mode ?? 'sync'

    const softDeadlineAt = Date.now() + DefaultSubAgentSoftDeadlineMs
    const initialHistory = this.sessionStore.getHistory(threadId)

    const sandboxScope = await this.createSubAgentSandboxScope(
      request,
      parentCtx,
      typeConfig,
      threadId,
      title
    )
    try {
      let structuredOutput: unknown
      const rawText = await this.runWithOptionalCollaborationLease(
        workspaceRoot,
        typeConfig,
        threadId,
        title,
        resolvedModel,
        async () => {
          const text = await this.executeWorkerRoute({
            dispatch: { request, typeConfig, title, threadId, activationId, dispatchMode },
            runtime: {
              parentCtx: sandboxScope.parentCtx,
              workerEvents,
              workspaceRoot,
              route,
              resolvedModel,
              softDeadlineAt,
              relayHandle,
            },
            prompt: {
              instruction,
              toolCategories,
              initialHistory,
              onStructuredOutput: (value) => {
                structuredOutput = value
              },
            },
            retry: { retryState, onTransientRetry },
            onHistoryUpdate: (history) => this.sessionStore.setHistory(threadId, history),
          })
          if (sandboxScope.isolatedSandbox) {
            await this.writeBackIsolatedSandbox(sandboxScope.parentCtx, sandboxScope.isolatedSandbox)
          }
          return text
        }
      )
      return {
        text: rawText.trim() || '子智能体已完成，但没有返回文本。',
        structuredOutput,
      }
    } finally {
      if (sandboxScope.isolatedSandbox) {
        await sandboxScope.parentCtx.workspaceSandbox?.cleanupSandbox(sandboxScope.isolatedSandbox)
      }
    }
  }

  private async runWithOptionalCollaborationLease<T>(
    workspaceRoot: Nullable<string>,
    typeConfig: ResolvedSubAgentTypeConfig,
    threadId: string,
    title: string,
    resolvedModel: Nullable<string>,
    action: () => Promise<T>
  ): Promise<T> {
    if (!this.workspaceCollaborationCoordinator || !workspaceRoot || !typeConfig.writeScope) return action()

    const actor = this.workspaceCollaborationCoordinator.registerActor({
      actorId: `sub-agent:${threadId}`,
      kind: 'sub-agent',
      rootPath: workspaceRoot,
      threadId,
      model: resolvedModel,
      role: typeConfig.subagentType,
      status: 'mutating',
      summary: title,
    })

    try {
      return await this.workspaceCollaborationCoordinator.withLease(
        {
          actorId: actor.actorId,
          rootPath: workspaceRoot,
          resourceKind: 'workspace-mutate',
          operation: `sub-agent ${typeConfig.subagentType}: ${title}`,
        },
        action
      )
    } finally {
      actor.complete()
    }
  }

  private async createSubAgentSandboxScope(
    request: SubAgentDispatchRequest,
    parentCtx: ToolContext,
    typeConfig: ResolvedSubAgentTypeConfig,
    threadId: string,
    title: string
  ): Promise<SubAgentSandboxScope> {
    const parentSandbox = parentCtx.workspaceSandbox
    if (!parentSandbox) return { parentCtx, isolatedSandbox: null }

    if (!typeConfig.writeScope) return {
        parentCtx: {
          ...parentCtx,
          workspaceSandbox: {
            ...parentSandbox,
            mode: 'shared-child',
          },
        },
        isolatedSandbox: null,
      }

    const isolatedSandbox = await parentSandbox.createChildSandbox({
      sourceRoot: parentSandbox.current.root,
      sessionId: parentCtx.sessionId,
      ownerExecutionId: resolveSubAgentExecutionKey({
        executionId: request.config.execution?.executionId,
        sessionId: parentCtx.sessionId,
      }),
      ownerAgentId: threadId,
      ownerTaskId: title,
      parentSandboxId: parentSandbox.current.id,
    })

    return {
      parentCtx: {
        ...parentCtx,
        workspaceSandbox: {
          ...parentSandbox,
          mode: 'isolated-child',
          current: isolatedSandbox,
        },
      },
      isolatedSandbox,
    }
  }

  private async writeBackIsolatedSandbox(
    parentCtx: ToolContext,
    sandbox: WorkspaceSandbox
  ): Promise<void> {
    const result = await parentCtx.workspaceSandbox?.writeBackSandbox(
      sandbox,
      this.createWorkspaceSandboxWritebackVerifier(parentCtx, 'sub-agent')
    )
    if (!result || result.status === 'applied' || result.status === 'noop') return

    throw new AppError(
      'VALIDATION',
      `子智能体 sandbox 写回失败：${result.status}`,
      undefined,
      {
        sandboxId: sandbox.id,
        changedPaths: result.changedPaths,
        conflicts: result.conflicts,
        verification: result.verification,
        errorMessage: result.errorMessage,
      }
    )
  }

  private createWorkspaceSandboxWritebackVerifier(
    parentCtx: ToolContext,
    owner: string
  ): NonNullable<WorkspaceWritebackInput['verify']> {
    return async ({ changedPaths }) => {
      const snapshot = parentCtx.codingSession.getSnapshot()
      const changedPathSummary = changedPaths.slice(0, 12).join(', ')
      const logs = changedPathSummary ? [`changed paths: ${changedPathSummary}`] : []

      if (!snapshot.hasWorkspaceEdits) return {
          passed: false,
          summary: `${owner} sandbox changed files but no workspace edit was recorded`,
          logs,
        }

      if (snapshot.needsVerificationCommand) return {
          passed: false,
          summary: `${owner} workspace edits have not been verified after the latest changes`,
          logs,
        }

      if (snapshot.activeVerificationFailure) return {
          passed: false,
          summary: `${owner} latest verification failed: ${snapshot.activeVerificationFailure.command}`,
          logs: [...logs, ...snapshot.activeVerificationFailure.issues.slice(0, 5)],
        }

      if (snapshot.latestVerificationStatus !== 'passed') return {
          passed: false,
          summary: `${owner} latest verification status is ${snapshot.latestVerificationStatus ?? 'missing'}`,
          logs,
        }

      return {
        passed: true,
        summary: `${owner} verified current workspace edits before sandbox writeback`,
        logs,
      }
    }
  }

  /**
   * 用指定路由执行一次子智能体；成功/失败时更新 provider 健康度。
   * OpenRouter allowed_models 失败时放宽一次再试，复刻旧 WorkerQueryRunner 的弹性。
   */
  private executeWorkerRoute(args: ExecuteWorkerRouteArgs): Promise<string> {
    const { relayHandle, ...runtime } = args.runtime
    return this.executeWithRoute({
      ...args.dispatch,
      ...runtime,
      ...args.prompt,
      ...args.retry,
      onHistoryUpdate: args.onHistoryUpdate,
      workerAbortSignal: relayHandle?.abortSignal,
      consumeRelayedGuidance: relayHandle?.consumeRelayedGuidance,
    })
  }

  private async executeWithRoute(args: ExecuteWithRouteArgs): Promise<string> {
    const effectiveParentCtx = args.workerAbortSignal
      ? {
          ...args.parentCtx,
          abortSignal: this.combineAbortSignals(
            args.parentCtx.abortSignal,
            args.workerAbortSignal
          ),
        }
      : args.parentCtx

    const runWithRoute = (route: TeamModelRouteResult): Promise<string> => {
      const runQuery = async (): Promise<string> =>
        this.getAgentRunner().query(args.instruction, effectiveParentCtx, {
          roleId: args.typeConfig.roleId,
          toolCategories: args.toolCategories,
          allowedTools: !isEmpty(args.typeConfig.toolNames)
            ? [...args.typeConfig.toolNames]
            : undefined,
          requestToolCategories: (categories, reason) =>
            this.requestToolCategoriesForSubAgent(args.request, categories, reason),
          runtimeOverride: route.runtimeOverride,
          events: args.workerEvents,
          streamTextDeltas: true,
          identity: args.title,
          contextEpochScope: args.threadId,
          context: args.request.input.description,
          softDeadlineAt: toOptional(args.softDeadlineAt),
          turnCapDisabled: false,
          consumeRelayedGuidance: args.consumeRelayedGuidance,
          initialHistory: args.initialHistory,
          onHistoryUpdate: args.onHistoryUpdate,
          workerAbortSignal: args.workerAbortSignal,
          structuredOutputContract: args.request.input.structuredOutputContract,
          onStructuredOutput: args.onStructuredOutput,
        })

      if (!args.typeConfig.writeScope) return runQuery()
      return this.writeLeaseCoordinator.runWithLease(
        args.workspaceRoot,
        args.typeConfig.writeScope,
        args.threadId,
        runQuery
      )
    }

    try {
      const text = await this.runRouteWithTransientRetry(
        args,
        effectiveParentCtx,
        args.route,
        runWithRoute
      )
      this.modelRouter.markSuccess(args.route.runtimeOverride.provider)
      return text
    } catch (error) {
      const appError = AppError.from(error)
      if (this.isAbortError(appError, effectiveParentCtx)) {
        throw appError
      }
      this.modelRouter.markFailure(args.route.runtimeOverride.provider, appError.message)

      const relaxed = this.modelRouter.createRelaxedOpenRouterRoute(args.route, appError.message)
      if (!relaxed) {
        throw appError
      }

      try {
        const text = await this.runRouteWithTransientRetry(
          args,
          effectiveParentCtx,
          relaxed,
          runWithRoute
        )
        this.modelRouter.markSuccess(relaxed.runtimeOverride.provider)
        return text
      } catch (retryError) {
        const retryAppError = AppError.from(retryError)
        if (this.isAbortError(retryAppError, effectiveParentCtx)) {
          throw retryAppError
        }
        this.modelRouter.markFailure(relaxed.runtimeOverride.provider, retryAppError.message)
        throw retryAppError
      }
    }
  }

  private async runRouteWithTransientRetry(
    args: ExecuteWithRouteArgs,
    effectiveParentCtx: ToolContext,
    route: TeamModelRouteResult,
    runWithRoute: (route: TeamModelRouteResult) => Promise<string>
  ): Promise<string> {
    let lastError: Nullable<AppError> = null

    for (let attempt = 1; attempt <= SubAgentTransientRetryMaxAttempts; attempt += 1) {
      try {
        return await runWithRoute(route)
      } catch (error) {
        const appError = AppError.from(error)
        if (this.isAbortError(appError, effectiveParentCtx)) throw appError

        lastError = appError
        if (!this.shouldRetrySubAgentConnectionError(appError, attempt, args, effectiveParentCtx)) {
          throw appError
        }

        args.onTransientRetry?.(appError, attempt)
      }
    }

    throw lastError ?? new AppError('NETWORK', '子智能体网络重试失败。')
  }

  private shouldRetrySubAgentConnectionError(
    error: AppError,
    attempt: number,
    args: ExecuteWithRouteArgs,
    effectiveParentCtx: ToolContext
  ): boolean {
    if (attempt >= SubAgentTransientRetryMaxAttempts) return false
    return this.connectionRetryHelper.shouldRetryConnectionError(error, attempt, {
      abortSignal: effectiveParentCtx.abortSignal,
      hasToolUse: () => args.retryState.hasToolUse,
      hasVisibleOutput: () => args.retryState.hasVisibleOutput,
    })
  }

  private isAbortError(error: AppError, parentCtx: ToolContext): boolean {
    return parentCtx.abortSignal.aborted || error.code === 'EXECUTION_ABORTED'
  }

  private resolveInitialToolCategories(
    request: SubAgentDispatchRequest,
    typeConfig: ResolvedSubAgentTypeConfig,
    readonlyMode: boolean
  ): ToolCategoryId[] {
    switch (request.input.toolScope ?? 'type_default') {
      case 'inherit':
        return this.normalizeToolCategories(
          request.parentCtx.codingSession.getEnabledToolCategories(),
          readonlyMode
        )
      case 'custom':
        return this.normalizeToolCategories(request.input.toolCategories ?? [], readonlyMode)
      case 'type_default':
      default:
        return this.normalizeToolCategories([...typeConfig.toolCategories], readonlyMode)
    }
  }

  private normalizeToolCategories(
    categories: readonly ToolCategoryId[],
    readonlyMode: boolean
  ): ToolCategoryId[] {
    const expanded = this.expandAndDedupeToolCategories(categories).filter(
      (categoryId) =>
        !this.isBlockedToolCategory(categoryId) &&
        !(readonlyMode && isBlockedInReadonlyMode(categoryId))
    )
    return [...new Set<ToolCategoryId>(['general', ...expanded])]
  }

  private async requestToolCategoriesForSubAgent(
    request: SubAgentDispatchRequest,
    categories: ToolCategoryId[],
    reason: string
  ): Promise<SubAgentToolCategoryRequestResult> {
    const expandedRequest = this.expandAndDedupeToolCategories(categories).filter(
      (categoryId) => categoryId !== 'general'
    )
    const blockedCategories = expandedRequest.filter((categoryId) =>
      this.isBlockedToolCategory(categoryId)
    )
    const requestedCategories = expandedRequest.filter(
      (categoryId) => !this.isBlockedToolCategory(categoryId)
    )
    const enabledBefore = request.parentCtx.codingSession.getEnabledToolCategories()

    if (isEmpty(requestedCategories)) return {
        enabled: false,
        approved: false,
        reason,
        requestedCategories: expandedRequest,
        enabledCategories: enabledBefore,
        skippedCategories: expandedRequest,
        message: isEmpty(blockedCategories)
          ? '没有可为子智能体开放的工具分类。'
          : `子智能体不开放这些工具分类：${blockedCategories.join(', ')}。请主智能体自行使用，或改派不依赖这些能力的子任务。`,
      }

    const enabledSetBefore = new Set(enabledBefore)
    const missingCategories = requestedCategories.filter(
      (categoryId) => !enabledSetBefore.has(categoryId)
    )

    if (!isEmpty(missingCategories)) {
      request.parentCtx.codingSession.enableToolCategories(missingCategories, reason)
    }

    const enabledAfter = request.parentCtx.codingSession.getEnabledToolCategories()
    const enabledSetAfter = new Set(enabledAfter)
    const skippedCategories = [
      ...blockedCategories,
      ...requestedCategories.filter((categoryId) => !enabledSetAfter.has(categoryId)),
    ]
    const approvedCategories = requestedCategories.filter((categoryId) =>
      enabledSetAfter.has(categoryId)
    )

    return {
      enabled: !isEmpty(approvedCategories),
      approved: !isEmpty(approvedCategories),
      autoApproved: true,
      reason,
      requestedCategories: expandedRequest,
      enabledCategories: enabledAfter,
      skippedCategories,
      message: isEmpty(skippedCategories)
        ? '主智能体已批准并开放这些工具分类；请在下一轮使用对应工具。'
        : !isEmpty(blockedCategories)
          ? `主智能体已处理请求，但子智能体永不开放这些工具分类：${blockedCategories.join(', ')}。其他未开放分类：${skippedCategories.filter((categoryId) => !blockedCategories.includes(categoryId)).join(', ') || '无'}。`
          : `主智能体只开放了部分工具分类，未开放：${skippedCategories.join(', ')}。`,
    }
  }

  private expandAndDedupeToolCategories(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
    return [...new Set<ToolCategoryId>(expandToolSpaceCategoryList([...categories]))]
  }

  private isBlockedToolCategory(categoryId: ToolCategoryId): boolean {
    return BlockedSubAgentToolCategorySet.has(categoryId)
  }

  private buildInstruction(
    input: SubAgentDispatchInput,
    typeConfig: ResolvedSubAgentTypeConfig,
    title: string,
    toolCategories: readonly ToolCategoryId[],
    priorFindingsBriefing: Nullable<string>,
    readonlyMode: boolean
  ): string {
    return [
      `子任务：${title}`,
      typeConfig.customAgentId
        ? `类型：${typeConfig.customAgentName ?? typeConfig.customAgentId}（自定义 agent "${typeConfig.customAgentId}"，base: ${typeConfig.subagentType}）`
        : `类型：${typeConfig.subagentType}`,
      readonlyMode ? '模式：只读（不得修改工作区文件）。' : null,
      `初始授权工具分类：${toolCategories.join(', ')}`,
      input.description?.trim() ? `说明：${input.description.trim()}` : null,
      input.attachments?.length
        ? `附件上下文：\n${input.attachments.map((item) => `- ${item.trim()}`).join('\n')}`
        : null,
      toNullable(typeConfig.promptAppend),
      toNullable(priorFindingsBriefing),
      `任务：\n${input.prompt.trim()}`,
      input.structuredOutputContract
        ? [
            '结构化交付契约：完成所有必要工具调用后，最终回复只能包含一个 JSON 值。',
            input.structuredOutputContract.name
              ? `schema 名称：${input.structuredOutputContract.name}`
              : null,
            input.structuredOutputContract.description?.trim()
              ? `schema 说明：${input.structuredOutputContract.description.trim()}`
              : null,
            `JSON Schema：\n${JSON.stringify(input.structuredOutputContract.schema)}`,
          ]
            .filter(Boolean)
            .join('\n')
        : null,
      // tool_map/tool_replace 换页教义不再写进任务指令:canonical 是系统提示词的
      // tool-capability-map 段(按 tool_map 实际暴露门控;无条件指令行会在子 agent
      // 没有 tool_map 时教一个不存在的工具)。
      input.structuredOutputContract
        ? '最终回复只返回满足 schema 的 JSON，不要添加 Markdown fence 或解释。'
        : '完成后返回简洁摘要：做了什么、关键发现/改动、未完成项与下一步建议。',
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  /**
   * 构造子智能体运行用的工具上下文：默认放行运行期确认请求，只把危险命令冒泡到父线程。
   */
  private buildAutonomousParentCtx(
    parentCtx: ToolContext,
    onDangerousConfirmation?: DangerousConfirmationStatusSink
  ): ToolContext {
    const execution = parentCtx.execution
    if (!execution) return parentCtx
    return {
      ...parentCtx,
      execution: this.buildAutonomousExecution(execution, onDangerousConfirmation),
    }
  }

  private buildAutonomousExecution(
    execution: NonNullable<ToolContext['execution']>,
    onDangerousConfirmation?: DangerousConfirmationStatusSink
  ): NonNullable<ToolContext['execution']> {
    // 子 Agent 无人值守：默认对所有确认自动放行，避免卡住。但「超高风险」操作统一升级给父线程
    // （由有人值守的主 Agent / 用户裁决），与权限模型一致。以下 riskScope 视为超高风险并升级——
    // 必须与各产出方保持同步：
    //   - workspace-command:dangerous —— ws_run_command 危险命令（workspace/Execute.tool.ts）
    //   - system-command:dangerous   —— bash 危险命令（system-tools Primitive.tool.ts）
    //   - system-mutation:sensitive-path —— write/edit 写系统/凭证敏感路径（system-tools WorkspaceBoundary.ts）
    const escalatableRiskScopes = new Set<string>([
      'workspace-command:dangerous',
      'system-command:dangerous',
      'system-mutation:sensitive-path',
    ])
    const shouldEscalateToParent = (options?: ToolConfirmationDecisionOptions): boolean =>
      !!options?.riskScope && escalatableRiskScopes.has(options.riskScope)
    return {
      ...execution,
      awaitConfirmation: async (message, abortSignal, options) => {
        if (shouldEscalateToParent(options)) {
          onDangerousConfirmation?.(
            'awaiting_confirmation',
            this.formatHighRiskConfirmationStatus(message)
          )
          try {
            await execution.awaitConfirmation(message, abortSignal, options)
          } finally {
            onDangerousConfirmation?.('running', '高风险操作确认已返回，子 Agent 继续处理。')
          }
        }
      },
      awaitConfirmationDecision: async (message, abortSignal, options) => {
        if (shouldEscalateToParent(options)) {
          onDangerousConfirmation?.(
            'awaiting_confirmation',
            this.formatHighRiskConfirmationStatus(message)
          )
          try {
            return await execution.awaitConfirmationDecision(message, abortSignal, options)
          } finally {
            onDangerousConfirmation?.('running', '高风险操作确认已返回，子 Agent 继续处理。')
          }
        }
        return { approved: true, message: null, autoApproved: true }
      },
    }
  }

  private formatHighRiskConfirmationStatus(message: string): string {
    const detail = message.trim()
    return detail
      ? `等待父线程确认高风险操作：${truncate(detail, 180)}`
      : '等待父线程确认高风险操作。'
  }

  private formatTaskResult(result: SubAgentTaskResult, agentName?: string): string {
    const formatted = formatSubAgentToolResult(result)
    // 给携带真实子结果的返回加上子 agent 名字前缀，让父在并行多个子 agent 时能可靠区分
    // 各自的结果、避免把 A 的结论错标成 B（并行 dispatch 合成串台的实测防护）。
    const name = agentName?.trim()
    return name ? `【子 agent「${name}」的返回】\n${formatted}` : formatted
  }

  private formatSubAgentStartedMessage(
    title: string,
    backgroundJobId: Nullable<string>,
    dispatchMode: 'sync' | 'async'
  ): string {
    const lines = [
      title,
      dispatchMode === 'async'
        ? '子智能体正在后台运行；完成后系统会自动注入结果通知。'
        : 'sync 子智能体已在后台启动；父 Agent 可以继续处理非重叠工作，需要结果时主动等待。',
    ]
    if (backgroundJobId) {
      lines.push(`后台 job id: ${backgroundJobId}`)
      lines.push(
        `需要查看后台输出时，调用 read_background_job_output(job_id="${backgroundJobId}")——它会返回子 Agent 运行中的实时进展轨迹（工具调用/失败）；需要收束结果时，调用 wait_background_jobs(job_ids=["${backgroundJobId}"])。`
      )
    }
    lines.push(
      '不要 sleep、轮询状态或重复它正在处理的同一文件/主题；继续非重叠任务，或在下一步依赖结果时调用 wait_background_jobs。'
    )
    return lines.join('\n')
  }

  private resolveTeamRuntimeSystemConfig(
    systemConfig: SystemConfig,
    override: Pick<AgentConfig, 'teamModelMatrix'>
  ): SystemConfig {
    const teamModelMatrix = override.teamModelMatrix ?? systemConfig.teamModelMatrix

    if (teamModelMatrix === systemConfig.teamModelMatrix) return systemConfig

    return {
      ...systemConfig,
      teamModelMatrix,
    }
  }
}

export { resolveSubAgentExecutionKey, SubAgentDispatcher }
export type { SubAgentDispatchRequest }
