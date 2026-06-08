import { randomUUID } from 'node:crypto'

import {
  mapSubAgentWorkerPhase,
  type ResolvedSubAgentTypeConfig,
  resolveSubAgentTypeConfig,
  type SubAgentGuidanceRelayRegistry,
  type SubAgentGuidanceRelayWorkerHandle,
  type TeamModelRouter,
  type TeamModelRouteResult,
  type WriteLeaseCoordinator,
} from '@velaros/agent-runtime'
import {
  DefaultMaxConcurrentSubAgents,
  DefaultMaxSubAgentsPerExecution,
  DefaultSubAgentSoftDeadlineMs,
  resolveSubAgentTypeId,
  SubAgentBlockedToolCategories,
} from '@velaros/core/constants/subAgent'
import { expandWorkspaceBundleInCategoryList } from '@velaros/core/constants/toolCategories'

import { AppError } from '@velaros/core/error'
import type {
  ExecutionTaskStatus,
  SystemConfig,
  TeamExecutionPhase,
  ToolCategoryId,
  ToolConfirmationDecisionOptions,
} from '@velaros/core/types'

import type { ConfigService } from '../config/Service'
import type { ExecutionEventBus } from '../execution/Events'
import type {
  AgentConfig,
  SubAgentDispatchInput,
  SubAgentToolCategoryRequestResult,
  ToolContext,
} from '../tools/ToolTypes'
import type { WorkspaceSandbox, WorkspaceWritebackInput } from '../workspace/sandbox'

import type { AgentRunner } from './AgentRunner'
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
  instruction: string
  toolCategories: ToolCategoryId[]
  workspaceRoot: Nullable<string>
  route: TeamModelRouteResult
  /** 子智能体软上限时间戳（毫秒）；到点收尾返回而非硬杀。null 表示不施加时间上限。 */
  softDeadlineAt: Nullable<number>
  consumeRelayedGuidance?: () => Nullable<string>
}

interface WorkerStatusArgs {
  request: SubAgentDispatchRequest
  threadId: string
  executionKey: string
  title: string
  agentName: string
  typeConfig: ResolvedSubAgentTypeConfig
  workerPhase: TeamExecutionPhase
  status: ExecutionTaskStatus
  summary?: string
  error?: string
}

interface SubAgentSandboxScope {
  parentCtx: ToolContext
  isolatedSandbox: Nullable<WorkspaceSandbox>
}

/** 子智能体工具类别 → 面向用户的能力说明，用于授权卡片的人类可读摘要。 */
const SubAgentCapabilityLabels: Partial<Record<ToolCategoryId, string>> = {
  general: '通用工具',
  web: '联网检索',
  browser: '浏览器自动化操作',
  memory: '读写长期记忆',
  knowledge: '知识库检索',
  office: '生成/编辑办公文档',
  'system-control': '系统级控制操作',
  workspace: '工作区读写与命令执行',
  'workspace-inspect': '读取工作区文件',
  'workspace-edit': '修改工作区文件',
  'workspace-execute': '执行终端命令',
  'code-intelligence': '代码检索与分析',
}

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
  private agentRunner: Nullable<AgentRunner> = null

  constructor(
    private readonly modelRouter: TeamModelRouter,
    private readonly writeLeaseCoordinator: WriteLeaseCoordinator,
    private readonly configService: ConfigService,
    private readonly guidanceRelayRegistry: SubAgentGuidanceRelayRegistry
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

  /** 取得（或惰性创建）某次执行的并发信号量。 */
  private getSemaphore(executionKey: string): Semaphore {
    const existing = this.semaphores.get(executionKey)
    if (existing) return existing
    const created = new Semaphore(DefaultMaxConcurrentSubAgents)
    this.semaphores.set(executionKey, created)
    return created
  }

  public async dispatch(request: SubAgentDispatchRequest): Promise<string> {
    const executionKey = request.config.execution?.executionId ?? request.parentCtx.sessionId
    const typeConfig = resolveSubAgentTypeConfig(
      resolveSubAgentTypeId(request.input.subagentType, 'general', 'dispatch_agent.subagentType')
    )
    const title =
      request.input.description?.trim() ||
      request.input.prompt.trim().truncate(80) ||
      `${typeConfig.subagentType} sub-agent`

    // A 无进展熔断：先判定这次派发是不是「纯冗余重复 / 反复横跳」。硬拦截不真正运行子智能体，
    // 因此也不消耗派发名额——只退回一条引导，让父智能体停止空转、综合现有信息自行收口。
    const signature = this.progressLedger.buildSignature(
      typeConfig.subagentType,
      request.input.prompt,
      request.input.description
    )
    const progress = this.progressLedger.evaluate(executionKey, signature)
    if (progress.kind === 'hard-stop') return this.formatStuckResult(progress.note)

    const used = this.dispatchCountByExecution.get(executionKey) ?? 0
    if (used >= DefaultMaxSubAgentsPerExecution) return this.formatErrorResult(
        `本次执行已达到子智能体派发上限（${DefaultMaxSubAgentsPerExecution}）。请直接完成剩余工作或合并任务。`
      )

    // 同步预占名额：dispatch_agent 是并发安全工具，父智能体一轮可并行扇出多个，
    // 同步自增可避免并发派发都读到旧值越过上限。未真正运行的（拒绝/授权出错）稍后退还。
    this.dispatchCountByExecution.set(executionKey, used + 1)
    const threadId = `subagent:${randomUUID()}`
    const agentName = this.resolveAgentName(request.input.agentName, threadId)
    const workerPhase = mapSubAgentWorkerPhase(typeConfig.subagentType)
    const workerEvents = request.events.forWorkerExecution({
      threadId,
      taskId: executionKey,
      title,
      agentName,
      roleId: typeConfig.roleId,
      phase: workerPhase,
    })

    const statusBase = {
      request,
      threadId,
      executionKey,
      title,
      agentName,
      typeConfig,
      workerPhase,
    }
    const initialToolCategories = this.resolveInitialToolCategories(request, typeConfig)
    const autonomousParentCtx = this.buildAutonomousParentCtx(request.parentCtx)

    try {
      const authorizationError = await this.authorizeSubAgentDispatch(
        request,
        typeConfig,
        title,
        initialToolCategories
      )
      if (authorizationError) {
        this.refundDispatchSlot(executionKey)
        return this.formatErrorResult(authorizationError)
      }
    } catch (error) {
      const appError = AppError.from(error)
      this.refundDispatchSlot(executionKey)
      if (this.isAbortError(appError, request.parentCtx)) {
        this.emitWorkerStatus({ ...statusBase, status: 'aborted', summary: '子智能体已中断。' })
        throw appError
      }
      return this.formatErrorResult(appError.message)
    }

    // 走到这里说明本次派发将真正运行：登记进账本，供后续"无进展"判定与发现复用参考。
    this.progressLedger.recordDispatch(executionKey, signature)
    // B 发现复用：把先前子任务的产出摘要注入本次子智能体指令（不含本次自身，按完成顺序累积）。
    const priorFindingsBriefing = this.progressLedger.buildPriorFindingsBriefing(executionKey)

    const semaphore = this.getSemaphore(executionKey)
    let relayHandle: Nullable<SubAgentGuidanceRelayWorkerHandle> = null
    await semaphore.acquire()
    try {
      relayHandle = this.guidanceRelayRegistry.registerWorker({
        executionId: executionKey,
        threadId,
        title,
        description: request.input.description?.trim() || null,
        prompt: request.input.prompt,
        agentName,
        subagentType: typeConfig.subagentType,
      })
      this.emitWorkerStatus({ ...statusBase, status: 'running', summary: title })

      const result = await this.runWithOptionalWriteLease(
        request,
        autonomousParentCtx,
        typeConfig,
        workerEvents,
        title,
        threadId,
        initialToolCategories,
        priorFindingsBriefing,
        relayHandle
      )
      // B：留存本次产出摘要，供同一执行内后续派发复用。
      this.progressLedger.recordFinding(executionKey, {
        type: typeConfig.subagentType,
        title,
        summary: result,
      })
      // A 软提醒：达到横跳阈值时仍放行本次，但在结果里追加一条收口提示给父智能体。
      const decorated = progress.kind === 'soft-nudge' ? `${result}\n\n${progress.note}` : result
      this.emitWorkerStatus({
        ...statusBase,
        status: 'completed',
        summary: result.trim().truncate(200),
      })
      return decorated
    } catch (error) {
      const appError = AppError.from(error)
      // 中断属终止类错误：向上抛出让整个执行收尾，而不是当成普通工具结果继续推进。
      if (this.isAbortError(appError, request.parentCtx)) {
        this.emitWorkerStatus({ ...statusBase, status: 'aborted', summary: '子智能体已中断。' })
        throw appError
      }

      const message = appError.message
      this.emitWorkerStatus({
        ...statusBase,
        status: 'failed',
        summary: message.truncate(200),
        error: message,
      })
      return this.formatErrorResult(message)
    } finally {
      relayHandle = null
      this.guidanceRelayRegistry.unregisterWorker(executionKey, threadId)
      semaphore.release()
    }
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
      taskId: args.executionKey,
      title: args.title,
      agentName: args.agentName,
      roleId: args.typeConfig.roleId,
      phase: args.workerPhase,
      status: args.status,
      timestamp: Date.now(),
      summary: args.summary,
      error: args.error,
    })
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
    this.dispatchCountByExecution.delete(executionKey)
    this.semaphores.delete(executionKey)
    this.progressLedger.clear(executionKey)
    this.guidanceRelayRegistry.clearExecution(executionKey)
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
    toolCategories: readonly ToolCategoryId[]
  ): Promise<Nullable<string>> {
    if (!typeConfig.writeScope) return null
    if (request.config.permissionApprovalMode === 'full-access') return null

    const execution = request.parentCtx.execution
    if (!execution) return '未获授权：主智能体当前没有用户确认通道，无法派发可写子智能体。'

    const decision = await execution.awaitConfirmationDecision(
      this.buildDispatchAuthorizationMessage(request, typeConfig, title, toolCategories),
      request.parentCtx.abortSignal,
      { approvalRisk: 'low', requireManualApproval: true }
    )

    if (decision.approved) return null
    return `未获授权：${decision.message || '用户未批准子智能体执行。'}`
  }

  private buildDispatchAuthorizationMessage(
    request: SubAgentDispatchRequest,
    typeConfig: ResolvedSubAgentTypeConfig,
    title: string,
    toolCategories: readonly ToolCategoryId[]
  ): string {
    return [
      '子智能体需要执行可能修改工作区的任务。',
      `子任务：${title}`,
      `类型：${typeConfig.subagentType}`,
      `初始工具分类：${toolCategories.join(', ')}`,
      `能力摘要：\n${this.summarizeCapabilities(toolCategories)}`,
      `任务：\n${request.input.prompt.trim()}`,
    ].join('\n\n')
  }

  private async runWithOptionalWriteLease(
    request: SubAgentDispatchRequest,
    parentCtx: ToolContext,
    typeConfig: ResolvedSubAgentTypeConfig,
    workerEvents: ExecutionEventBus,
    title: string,
    threadId: string,
    toolCategories: ToolCategoryId[],
    priorFindingsBriefing: Nullable<string>,
    relayHandle: Nullable<SubAgentGuidanceRelayWorkerHandle>
  ): Promise<string> {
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
      priorFindingsBriefing
    )
    const route = this.modelRouter.resolve(
      typeConfig.workerType,
      typeConfig.routeCategory,
      chatConfig,
      systemConfig
    )

    // 子智能体软上限：到点后不硬杀，而是由 QueryLoop 注入收尾提醒让子智能体带进展
    // 返回父智能体，父智能体看一眼再决定是否续派或接手（中断权交父线程）。
    // 父中断仍沿 parentCtx.abortSignal 直接传播，停止父线程会级联结束子智能体。
    const softDeadlineAt = Date.now() + DefaultSubAgentSoftDeadlineMs

    const sandboxScope = await this.createSubAgentSandboxScope(
      request,
      parentCtx,
      typeConfig,
      threadId,
      title
    )
    try {
      const rawText = await this.executeWithRoute({
        request,
        parentCtx: sandboxScope.parentCtx,
        typeConfig,
        workerEvents,
        title,
        threadId,
        instruction,
        toolCategories,
        workspaceRoot,
        route,
        softDeadlineAt,
        consumeRelayedGuidance: relayHandle?.consumeRelayedGuidance,
      })
      if (sandboxScope.isolatedSandbox) {
        await this.writeBackIsolatedSandbox(sandboxScope.parentCtx, sandboxScope.isolatedSandbox)
      }
      return rawText.trim() || '子智能体已完成，但没有返回文本。'
    } finally {
      if (sandboxScope.isolatedSandbox) {
        await sandboxScope.parentCtx.workspaceSandbox?.cleanupSandbox(sandboxScope.isolatedSandbox)
      }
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
      ownerExecutionId: request.config.execution?.executionId ?? parentCtx.sessionId,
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
  private async executeWithRoute(args: ExecuteWithRouteArgs): Promise<string> {
    const runWithRoute = (route: TeamModelRouteResult): Promise<string> => {
      const runQuery = async (): Promise<string> =>
        this.getAgentRunner().query(args.instruction, args.parentCtx, {
          roleId: args.typeConfig.roleId,
          toolCategories: args.toolCategories,
          requestToolCategories: (categories, reason) =>
            this.requestToolCategoriesForSubAgent(args.request, categories, reason),
          runtimeOverride: route.runtimeOverride,
          events: args.workerEvents,
          streamTextDeltas: true,
          identity: args.title,
          context: args.request.input.description,
          softDeadlineAt: toOptional(args.softDeadlineAt),
          turnCapDisabled: false,
          consumeRelayedGuidance: args.consumeRelayedGuidance,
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
      const text = await runWithRoute(args.route)
      this.modelRouter.markSuccess(args.route.runtimeOverride.provider)
      return text
    } catch (error) {
      const appError = AppError.from(error)
      if (this.isAbortError(appError, args.request.parentCtx)) {
        throw appError
      }
      this.modelRouter.markFailure(args.route.runtimeOverride.provider, appError.message)

      const relaxed = this.modelRouter.createRelaxedOpenRouterRoute(args.route, appError.message)
      if (!relaxed) {
        throw appError
      }

      try {
        const text = await runWithRoute(relaxed)
        this.modelRouter.markSuccess(relaxed.runtimeOverride.provider)
        return text
      } catch (retryError) {
        const retryAppError = AppError.from(retryError)
        if (this.isAbortError(retryAppError, args.request.parentCtx)) {
          throw retryAppError
        }
        this.modelRouter.markFailure(relaxed.runtimeOverride.provider, retryAppError.message)
        throw retryAppError
      }
    }
  }

  private isAbortError(error: AppError, parentCtx: ToolContext): boolean {
    return parentCtx.abortSignal.aborted || error.code === 'EXECUTION_ABORTED'
  }

  private resolveInitialToolCategories(
    request: SubAgentDispatchRequest,
    typeConfig: ResolvedSubAgentTypeConfig
  ): ToolCategoryId[] {
    switch (request.input.toolScope ?? 'type_default') {
      case 'inherit':
        return this.normalizeToolCategories(
          request.parentCtx.codingSession.getEnabledToolCategories()
        )
      case 'custom':
        return this.normalizeToolCategories(request.input.toolCategories ?? [])
      case 'type_default':
      default:
        return this.normalizeToolCategories([...typeConfig.toolCategories])
    }
  }

  private normalizeToolCategories(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
    const expanded = this.expandAndDedupeToolCategories(categories).filter(
      (categoryId) => !this.isBlockedToolCategory(categoryId)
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

    if (requestedCategories.isEmpty) return {
        enabled: false,
        approved: false,
        reason,
        requestedCategories: expandedRequest,
        enabledCategories: enabledBefore,
        skippedCategories: expandedRequest,
        message: blockedCategories.isEmpty
          ? '没有可为子智能体开放的工具分类。'
          : `子智能体不开放这些工具分类：${blockedCategories.join(', ')}。请主智能体自行使用，或改派不依赖这些能力的子任务。`,
      }

    const enabledSetBefore = new Set(enabledBefore)
    const missingCategories = requestedCategories.filter(
      (categoryId) => !enabledSetBefore.has(categoryId)
    )

    if (!missingCategories.isEmpty) {
      const execution = request.parentCtx.execution
      if (!execution) return {
          enabled: false,
          approved: false,
          reason,
          requestedCategories: expandedRequest,
          enabledCategories: enabledBefore,
          skippedCategories: expandedRequest,
          message: '主智能体当前没有用户确认通道，无法为子智能体扩展工具分类。',
        }

      const decision = await execution.awaitConfirmationDecision(
        this.buildChildToolRequestMessage(missingCategories, reason),
        request.parentCtx.abortSignal,
        { approvalRisk: 'low' }
      )
      if (!decision.approved) return {
          enabled: false,
          approved: false,
          autoApproved: isTrue(decision.autoApproved),
          reason,
          requestedCategories: expandedRequest,
          enabledCategories: request.parentCtx.codingSession.getEnabledToolCategories(),
          skippedCategories: expandedRequest,
          message: decision.message || '主智能体未批准子智能体的工具分类扩展请求。',
        }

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
      enabled: !approvedCategories.isEmpty,
      approved: !approvedCategories.isEmpty,
      reason,
      requestedCategories: expandedRequest,
      enabledCategories: enabledAfter,
      skippedCategories,
      message: skippedCategories.isEmpty
        ? '主智能体已批准并开放这些工具分类；请在下一轮使用对应工具。'
        : !blockedCategories.isEmpty
          ? `主智能体已处理请求，但子智能体永不开放这些工具分类：${blockedCategories.join(', ')}。其他未开放分类：${skippedCategories.filter((categoryId) => !blockedCategories.includes(categoryId)).join(', ') || '无'}。`
          : `主智能体只开放了部分工具分类，未开放：${skippedCategories.join(', ')}。`,
    }
  }

  private expandAndDedupeToolCategories(categories: readonly ToolCategoryId[]): ToolCategoryId[] {
    return [...new Set<ToolCategoryId>(expandWorkspaceBundleInCategoryList([...categories]))]
  }

  private isBlockedToolCategory(categoryId: ToolCategoryId): boolean {
    return BlockedSubAgentToolCategorySet.has(categoryId)
  }

  private buildChildToolRequestMessage(
    categories: readonly ToolCategoryId[],
    reason: string
  ): string {
    return [
      '子智能体请求扩展工具分类。',
      `请求分类：${categories.join(', ')}`,
      `理由：${reason}`,
      `能力摘要：\n${this.summarizeCapabilities(categories)}`,
    ].join('\n\n')
  }

  private buildInstruction(
    input: SubAgentDispatchInput,
    typeConfig: ResolvedSubAgentTypeConfig,
    title: string,
    toolCategories: readonly ToolCategoryId[],
    priorFindingsBriefing: Nullable<string>
  ): string {
    return [
      `子任务：${title}`,
      `类型：${typeConfig.subagentType}`,
      `初始授权工具分类：${toolCategories.join(', ')}`,
      input.description?.trim() ? `说明：${input.description.trim()}` : null,
      toNullable(priorFindingsBriefing),
      `任务：\n${input.prompt.trim()}`,
      '缺一类工具或多个相关工具时先用 tool_request 或 tool_batch；只缺单个窄工具时用 tool_map/tool_find/tool_page 查状态；需要常驻或真实 schema 时用 tool_replace 向主智能体申请换入，下一轮直接调用真实工具。',
      '完成后返回简洁摘要：做了什么、关键发现/改动、未完成项与下一步建议。',
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  private summarizeCapabilities(categories: readonly ToolCategoryId[]): string {
    return categories.map((id) => `· ${SubAgentCapabilityLabels[id] ?? id}`).join('\n')
  }

  /**
   * 构造子智能体运行用的工具上下文：授权已在父线程裁决，运行期不再逐项弹卡，
   * 因此确认 API 一律自动放行（编码会话的隔离仍由 AgentRunner.query 派生负责）。
   */
  private buildAutonomousParentCtx(parentCtx: ToolContext): ToolContext {
    const execution = parentCtx.execution
    if (!execution) return parentCtx
    return { ...parentCtx, execution: this.buildAutonomousExecution(execution) }
  }

  private buildAutonomousExecution(
    execution: NonNullable<ToolContext['execution']>
  ): NonNullable<ToolContext['execution']> {
    // 派发时已对常规能力一次性预批，运行期不再逐项确认；但**高危操作**（approvalRisk:
    // 'high'，如危险命令、系统级控制）仍冒泡给父线程的真实确认——人类只控主线程，破坏性动作
    // 不被子智能体静默放行（避免子智能体成为绕过危险确认的提权路径）。
    const isHighRisk = (options?: ToolConfirmationDecisionOptions): boolean =>
      options?.approvalRisk === 'high'
    return {
      ...execution,
      awaitConfirmation: async (message, abortSignal, options) => {
        if (isHighRisk(options)) {
          await execution.awaitConfirmation(message, abortSignal, options)
        }
      },
      awaitConfirmationDecision: async (message, abortSignal, options) => {
        if (isHighRisk(options)) return execution.awaitConfirmationDecision(message, abortSignal, options)
        return { approved: true, message: null, autoApproved: true }
      },
    }
  }

  /** 无进展熔断（硬拦截）的回灌文案：子智能体未运行，引导父智能体自行收口。 */
  private formatStuckResult(message: string): string {
    return `已跳过本次子智能体派发：${message}`
  }

  private formatErrorResult(message: string): string {
    return `子智能体执行失败：${message}\n请根据错误调整策略，或自行完成剩余步骤。`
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

export { SubAgentDispatcher }
export type { SubAgentDispatchRequest }
