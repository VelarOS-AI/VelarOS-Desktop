import { randomUUID } from 'node:crypto'

import {
  mapSubAgentWorkerPhase,
  type ResolvedSubAgentTypeConfig,
  resolveSubAgentTypeConfig,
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

import { AppError } from '@shared/error'
import type {
  ExecutionTaskStatus,
  SystemConfig,
  TeamExecutionPhase,
  ToolCategoryId,
  ToolConfirmationDecisionOptions,
} from '@shared/types'

import type { ConfigService } from '../config/Service'
import type { ExecutionEventBus } from '../execution/Events'
import type {
  AgentConfig,
  SubAgentDispatchInput,
  SubAgentToolCategoryRequestResult,
  ToolContext,
} from '../tools/ToolTypes'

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

  public release(): void {
    this.active = Math.max(this.active - 1, 0)
    const next = this.queue.shift()
    next?.()
  }
}

interface ExecuteWithRouteArgs {
  request: SubAgentDispatchRequest
  /** 已通过父线程授权、运行期自动放行确认的 ToolContext。 */
  parentCtx: ToolContext
  typeConfig: ResolvedSubAgentTypeConfig
  workerEvents: ExecutionEventBus
  title: string
  threadId: string
  instruction: string
  toolCategories: ToolCategoryId[]
  workspaceRoot: Nullable<string>
  route: TeamModelRouteResult
  /** 子 Agent 软上限时间戳（epoch ms）；到点收尾返回而非硬杀。 */
  softDeadlineAt: number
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

/** 子 Agent 工具类别 → 面向用户的能力说明，用于授权卡片的人类可读摘要。 */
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
 * 按需子 Agent 派发器。
 *
 * 主 Agent 通过 dispatch_agent 工具触发；负责并发上界（按执行隔离）、类型路由、
 * 模型路由健康度反馈、写租约、worker 事件投影，以及失败/中断的回灌处理。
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
    private readonly configService: ConfigService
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
    if (existing) {
      return existing
    }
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

    // A 无进展熔断：先判定这次派发是不是"纯冗余重复 / 反复横跳"。硬拦截不真正运行子 Agent，
    // 因此也不消耗派发名额——只退回一条引导，让父 Agent 停止空转、综合现有信息自行收口。
    const signature = this.progressLedger.buildSignature(
      typeConfig.subagentType,
      request.input.prompt,
      request.input.description
    )
    const progress = this.progressLedger.evaluate(executionKey, signature)
    if (progress.kind === 'hard-stop') {
      return this.formatStuckResult(progress.note)
    }

    const used = this.dispatchCountByExecution.get(executionKey) ?? 0
    if (used >= DefaultMaxSubAgentsPerExecution) {
      return this.formatErrorResult(
        `本次执行已达到子 Agent 派发上限（${DefaultMaxSubAgentsPerExecution}）。请直接完成剩余工作或合并任务。`
      )
    }

    // 同步预占名额：dispatch_agent 是并发安全工具，父 Agent 一轮可并行扇出多个，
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

    // 走到这里说明本次派发将真正运行：登记进账本，供后续"无进展"判定与发现复用参考。
    this.progressLedger.recordDispatch(executionKey, signature)
    // B 发现复用：把先前子任务的产出摘要注入本次子 Agent 指令（不含本次自身，按完成顺序累积）。
    const priorFindingsBriefing = this.progressLedger.buildPriorFindingsBriefing(executionKey)

    const semaphore = this.getSemaphore(executionKey)
    await semaphore.acquire()
    try {
      this.emitWorkerStatus({ ...statusBase, status: 'running', summary: title })

      const result = await this.runWithOptionalWriteLease(
        request,
        autonomousParentCtx,
        typeConfig,
        workerEvents,
        title,
        threadId,
        initialToolCategories,
        priorFindingsBriefing
      )
      // B：留存本次产出摘要，供同一执行内后续派发复用。
      this.progressLedger.recordFinding(executionKey, {
        type: typeConfig.subagentType,
        title,
        summary: result,
      })
      // A 软提醒：达到横跳阈值时仍放行本次，但在结果里追加一条收口提示给父 Agent。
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
        this.emitWorkerStatus({ ...statusBase, status: 'aborted', summary: '子 Agent 已中断。' })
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
      semaphore.release()
    }
  }

  /**
   * 统一发送 worker-thread 状态事件。
   *
   * 状态事件必须走父总线（request.events）：worker 子总线只透传
   * text-delta/reconnecting/tool-done，worker-thread 状态会被其 agent handler 丢弃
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
    if (normalized && /^[A-Za-z][A-Za-z -]*$/.test(normalized)) {
      return normalized
    }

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
  }

  private async runWithOptionalWriteLease(
    request: SubAgentDispatchRequest,
    parentCtx: ToolContext,
    typeConfig: ResolvedSubAgentTypeConfig,
    workerEvents: ExecutionEventBus,
    title: string,
    threadId: string,
    toolCategories: ToolCategoryId[],
    priorFindingsBriefing: Nullable<string>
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

    // 子 Agent 软上限：到点后不硬杀，而是由 QueryLoop 注入收尾提醒让子 Agent 带进展
    // 返回父 Agent，父 Agent 看一眼再决定是否续派或接手（中断权交父线程）。
    // 父中断仍沿 parentCtx.abortSignal 直接传播，停止父线程会级联结束子 Agent。
    const softDeadlineAt = Date.now() + DefaultSubAgentSoftDeadlineMs

    const rawText = await this.executeWithRoute({
      request,
      parentCtx,
      typeConfig,
      workerEvents,
      title,
      threadId,
      instruction,
      toolCategories,
      workspaceRoot,
      route,
      softDeadlineAt,
    })
    return rawText.trim() || '子 Agent 已完成，但没有返回文本。'
  }

  /**
   * 用指定 route 执行一次子 Agent；成功/失败时更新 provider 健康度。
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
          softDeadlineAt: args.softDeadlineAt,
        })

      if (!args.typeConfig.writeScope) {
        return runQuery()
      }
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

    if (requestedCategories.isEmpty) {
      return {
        enabled: false,
        approved: false,
        reason,
        requestedCategories: expandedRequest,
        enabledCategories: enabledBefore,
        skippedCategories: expandedRequest,
        message: blockedCategories.isEmpty
          ? '没有可为子 Agent 开放的工具分类。'
          : `子 Agent 不开放这些工具分类：${blockedCategories.join(', ')}。请父 Agent 自行使用，或改派不依赖这些能力的子任务。`,
      }
    }

    const enabledSetBefore = new Set(enabledBefore)
    const missingCategories = requestedCategories.filter(
      (categoryId) => !enabledSetBefore.has(categoryId)
    )

    if (!missingCategories.isEmpty) {
      const execution = request.parentCtx.execution
      if (!execution) {
        return {
          enabled: false,
          approved: false,
          reason,
          requestedCategories: expandedRequest,
          enabledCategories: enabledBefore,
          skippedCategories: expandedRequest,
          message: '父 Agent 当前没有用户确认通道，无法为子 Agent 扩展工具分类。',
        }
      }

      const decision = await execution.awaitConfirmationDecision(
        this.buildChildToolRequestMessage(missingCategories, reason),
        request.parentCtx.abortSignal,
        { approvalRisk: 'low' }
      )
      if (!decision.approved) {
        return {
          enabled: false,
          approved: false,
          autoApproved: isTrue(decision.autoApproved),
          reason,
          requestedCategories: expandedRequest,
          enabledCategories: request.parentCtx.codingSession.getEnabledToolCategories(),
          skippedCategories: expandedRequest,
          message: decision.message || '父 Agent 未批准子 Agent 的工具分类扩展请求。',
        }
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
        ? '父 Agent 已批准并开放这些工具分类；请在下一轮使用对应工具。'
        : blockedCategories.length > 0
          ? `父 Agent 已处理请求，但子 Agent 永不开放这些工具分类：${blockedCategories.join(', ')}。其他未开放分类：${skippedCategories.filter((categoryId) => !blockedCategories.includes(categoryId)).join(', ') || '无'}。`
          : `父 Agent 只开放了部分工具分类，未开放：${skippedCategories.join(', ')}。`,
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
      '子 Agent 请求扩展工具分类。',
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
      '缺工具时按操作系统页表流程：系统按 run profile 预驻留外层启动盘；tool_map/tool_find/tool_page 查状态和 read 指针，复杂说明与参数 schema 用 tool_read 读取；需要常驻时用 tool_replace 向父 Agent 申请换入。',
      '完成后返回简洁摘要：做了什么、关键发现/改动、未完成项与下一步建议。',
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  private summarizeCapabilities(categories: readonly ToolCategoryId[]): string {
    return categories.map((id) => `· ${SubAgentCapabilityLabels[id] ?? id}`).join('\n')
  }

  /**
   * 构造子 Agent 运行用的 ToolContext：授权已在父线程裁决，运行期不再逐项弹卡，
   * 因此确认 API 一律自动放行（codingSession 的隔离仍由 AgentRunner.query fork 负责）。
   */
  private buildAutonomousParentCtx(parentCtx: ToolContext): ToolContext {
    const execution = parentCtx.execution
    if (!execution) {
      return parentCtx
    }
    return { ...parentCtx, execution: this.buildAutonomousExecution(execution) }
  }

  private buildAutonomousExecution(
    execution: NonNullable<ToolContext['execution']>
  ): NonNullable<ToolContext['execution']> {
    // 派发时已对常规能力一次性预批，运行期不再逐项确认；但**高危操作**（approvalRisk:
    // 'high'，如危险命令、系统级控制）仍冒泡给父线程的真实确认——人类只控父，破坏性动作
    // 不被子 Agent 静默放行（避免子 Agent 成为绕过危险确认的提权路径）。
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
        if (isHighRisk(options)) {
          return execution.awaitConfirmationDecision(message, abortSignal, options)
        }
        return { approved: true, message: null, autoApproved: true }
      },
    }
  }

  /** 无进展熔断（硬拦截）的回灌文案：子 Agent 未运行，引导父 Agent 自行收口。 */
  private formatStuckResult(message: string): string {
    return `已跳过本次子 Agent 派发：${message}`
  }

  private formatErrorResult(message: string): string {
    return `子 Agent 执行失败：${message}\n请根据错误调整策略，或自行完成剩余步骤。`
  }

  private resolveTeamRuntimeSystemConfig(
    systemConfig: SystemConfig,
    override: Pick<AgentConfig, 'teamModelMatrix'>
  ): SystemConfig {
    const teamModelMatrix = override.teamModelMatrix ?? systemConfig.teamModelMatrix

    if (teamModelMatrix === systemConfig.teamModelMatrix) {
      return systemConfig
    }

    return {
      ...systemConfig,
      teamModelMatrix,
    }
  }
}

export { SubAgentDispatcher }
export type { SubAgentDispatchRequest }
