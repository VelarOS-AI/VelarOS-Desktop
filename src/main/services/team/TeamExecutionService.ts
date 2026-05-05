import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import type {
  AgentConfig,
  ExecutionRecord,
  ExecutionTaskPlanStep,
  IntentEnvelope,
  PlanGraphPatch,
  PlanTaskNode,
  TeamExecutionPhase,
  TeamStrategy,
  ToolExecutionApi,
  ToolExecutionPlanItemStatus,
} from '@shared/types'
import type { ModelMessage } from 'ai'
import { CodingSessionTracker } from '../../agent/CodingSessionTracker'
import { ExecutionService } from '../../domain/execution'
import type { WorkspaceRootService } from '../../domain/workspace'
import { AllToolCategories } from '../../tools/ToolCatalog'
import type { ConfigService } from '../config/ConfigService'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'
import { TeamIntentClassifier } from './TeamIntentClassifier'
import { TeamPlanBuilder } from './TeamPlanBuilder'
import { TeamToolBroker, type TeamWorkerExecutionResult } from './TeamToolBroker'
import { mapTeamWorkerRole } from './TeamWorkerRouting'
import { TeamWriteLeaseCoordinator } from './TeamWriteLeaseCoordinator'
import { TeamBlackboard } from './TeamBlackboard'

interface RunTeamExecutionParams {
  sourceSessionId: string
  messages: ModelMessage[]
  config: AgentConfig
  teamStrategy?: TeamStrategy
  events: ExecutionEventBus
}

interface TeamExecutionContext {
  intent: IntentEnvelope
  taskSummary: string
  execution: ExecutionRecord
  rootTaskId: string | null
  executionApi: ToolExecutionApi
  config: AgentConfig
  teamStrategy: TeamStrategy
  codingSession: CodingSessionTracker
  events: ExecutionEventBus
  results: Map<string, TeamWorkerExecutionResult>
  approvedNodeIds: Set<string>
  blackboard: TeamBlackboard
}

type TeamNodeExecutionMode = 'parallel' | 'sequential'

class TeamExecutionService {
  constructor(
    private readonly executionService: ExecutionService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly intentClassifier: TeamIntentClassifier,
    private readonly planBuilder: TeamPlanBuilder,
    private readonly toolBroker: TeamToolBroker,
    private readonly writeLeaseCoordinator: TeamWriteLeaseCoordinator,
    private readonly configService: ConfigService
  ) {}

  async run(params: RunTeamExecutionParams): Promise<ExecutionRecord> {
    const systemConfig = this.configService.getSystemConfig()
    const teamStrategy = params.teamStrategy ?? systemConfig.teamStrategy
    const hasWorkspaceRoot = !!this.workspaceRootService.getActiveRootPath(params.sourceSessionId)
    const intent = this.intentClassifier.classify(params.messages, { hasWorkspaceRoot })
    const taskSummary = this.intentClassifier.extractLatestUserText(params.messages)

    return this.executionService.runManagedExecution({
      sourceSessionId: params.sourceSessionId,
      messages: params.messages,
      events: params.events,
      run: async ({ execution, abortController, executionApi, events }) => {
        const codingSession = new CodingSessionTracker(AllToolCategories)
        const workerConfig: AgentConfig = {
          ...params.config,
          sessionId: execution.sourceSessionId,
          abortController,
          execution: executionApi,
        }

        try {
          events.emitState(ChatRuntimeEvents.phase('understanding'))
          events.emitState(ChatRuntimeEvents.phase('planning'))

          const plan = this.planBuilder.buildPlan(intent, taskSummary, teamStrategy, {
            activeWorkspaceRoot: this.workspaceRootService.getActiveRootPath(
              execution.sourceSessionId
            ),
            browserSiteContext: this.workspaceRootService.getBrowserSiteContext(
              execution.sourceSessionId
            ),
            workspaceRoots: this.workspaceRootService.listRoots(execution.sourceSessionId),
          })
          const results = new Map<string, TeamWorkerExecutionResult>()
          await this.executePlan({
            plan,
            intent,
            taskSummary,
            execution,
            rootTaskId: execution.currentTaskId ?? execution.tasks[0]?.id ?? null,
            executionApi,
            config: workerConfig,
            teamStrategy,
            codingSession,
            events,
            results,
            approvedNodeIds: new Set<string>(),
            blackboard: new TeamBlackboard(),
          })

          const finalNode = plan.taskNodes.filter((node) => node.kind === 'synthesize').pop()
          const finalResult = finalNode ? results.get(finalNode.id) : null
          const finalText =
            finalResult?.rawText?.trim() || this.buildFallbackResponse(intent, results)

          if (!finalText.isBlank) {
            events.emitTextDelta(finalText)
          }
          events.emitState(ChatRuntimeEvents.phase('completed'))
          events.emitRuntime(ChatRuntimeEvents.done())
        } catch (error) {
          const appError = AppError.from(error)
          events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
          throw error
        }
      },
    })
  }

  private async executePlan(
    args: {
      plan: PlanGraphPatch
    } & TeamExecutionContext
  ): Promise<void> {
    this.syncExecutionPlan(args, args.plan, '团队计划已生成。')

    while (args.results.size < args.plan.taskNodes.length) {
      const readyNodes = this.getReadyNodes(args.plan, args.results)
      if (!readyNodes.length) {
        this.throwBlockedPlanError(args.plan, args.results)
      }

      if (this.resolveNodeExecutionMode(readyNodes, args) === 'parallel') {
        await this.runParallelReadyNodes(readyNodes, args)
        continue
      }

      await this.runSequentialReadyNodes(readyNodes, args)
    }
  }

  private async runParallelReadyNodes(
    nodes: PlanTaskNode[],
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): Promise<void> {
    await this.awaitPlanNodeApprovalsIfNeeded(nodes, args)
    await Promise.all(nodes.map((node) => this.runReadyNode(node, args)))
  }

  private async runSequentialReadyNodes(
    nodes: PlanTaskNode[],
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): Promise<void> {
    for (const node of nodes) {
      await this.runReadyNode(node, args)
    }
  }

  private async runReadyNode(
    node: PlanTaskNode,
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): Promise<void> {
    await this.awaitPlanNodeApprovalIfNeeded(node, args)

    const result = await this.runNodeWithRetry(node, this.resolvePhaseForNode(node), args)
    args.results.set(node.id, result)
    args.blackboard.publishNodeResult({
      node,
      result: result.result,
      isolation: result.isolation,
    })

    if (result.result.verificationStatus === 'failed' && node.retryPolicy.replanOnFailure) {
      args.events.emitState(ChatRuntimeEvents.phase('planning'))
      const repairPlan = this.planBuilder.buildRepairPatch(
        args.intent,
        node,
        result.result,
        args.teamStrategy
      )
      this.mergeRepairPlan(args.plan, node, repairPlan)
      this.syncExecutionPlan(args, args.plan, '验证失败，追加修复计划。')
    }
  }

  private getReadyNodes(
    plan: PlanGraphPatch,
    results: Map<string, TeamWorkerExecutionResult>
  ): PlanTaskNode[] {
    const completedIds = new Set(results.keys())
    return plan.taskNodes.filter(
      (node) =>
        !completedIds.has(node.id) &&
        node.dependsOn.every((dependencyId) => completedIds.has(dependencyId))
    )
  }

  private resolveNodeExecutionMode(
    nodes: PlanTaskNode[],
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): TeamNodeExecutionMode {
    if (nodes.every((node) => node.kind === 'discover' || node.kind === 'prepare')) {
      return 'parallel'
    }

    if (this.canRunMutationsInParallel(nodes, args)) {
      return 'parallel'
    }

    return 'sequential'
  }

  private canRunMutationsInParallel(
    nodes: PlanTaskNode[],
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): boolean {
    if (
      nodes.length < 2 ||
      !nodes.every((node) => node.kind === 'mutate' && node.writeScope === 'workspace')
    ) {
      return false
    }

    const leaseRoots = nodes
      .map((node) => this.resolveNodeLeaseRoot(node, args.execution.workspaceRoot))
      .filter((root): root is string => !!root)

    return leaseRoots.length === nodes.length && new Set(leaseRoots).size === leaseRoots.length
  }

  private resolvePhaseForNode(node: PlanTaskNode): TeamExecutionPhase {
    switch (node.kind) {
      case 'discover':
      case 'prepare':
        return 'researching'
      case 'mutate':
        return 'executing'
      case 'verify':
        return 'verifying'
      case 'synthesize':
        return 'synthesizing'
    }
  }

  private throwBlockedPlanError(
    plan: PlanGraphPatch,
    results: Map<string, TeamWorkerExecutionResult>
  ): never {
    const completedIds = new Set(results.keys())
    const blocked = plan.taskNodes
      .filter((node) => !completedIds.has(node.id))
      .map((node) => ({
        id: node.id,
        dependsOn: node.dependsOn.filter((dependencyId) => !completedIds.has(dependencyId)),
      }))
    throw new AppError('VALIDATION', `团队计划存在无法满足的依赖关系：${JSON.stringify(blocked)}`)
  }

  private async awaitPlanNodeApprovalIfNeeded(
    node: PlanTaskNode,
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): Promise<void> {
    if (!args.plan.approvalPoints.includes(node.id) || args.approvedNodeIds.has(node.id)) {
      return
    }

    args.events.emitState(ChatRuntimeEvents.phase('waiting-confirmation'))
    const decision = await args.executionApi.awaitConfirmationDecision(
      this.buildPlanNodeApprovalMessage(node, args.intent, args.taskSummary),
      args.config.abortController?.signal
    )

    if (!decision.approved) {
      throw new AppError(
        'EXECUTION_DENIED',
        decision.message?.trim()
          ? `用户拒绝执行节点：${decision.message.trim()}`
          : `用户拒绝执行节点：${node.title}`
      )
    }
    args.approvedNodeIds.add(node.id)
  }

  private async awaitPlanNodeApprovalsIfNeeded(
    nodes: PlanTaskNode[],
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): Promise<void> {
    const pendingApprovalNodes = nodes.filter(
      (node) => args.plan.approvalPoints.includes(node.id) && !args.approvedNodeIds.has(node.id)
    )
    if (!pendingApprovalNodes.length) {
      return
    }

    if (pendingApprovalNodes.length === 1) {
      await this.awaitPlanNodeApprovalIfNeeded(pendingApprovalNodes[0]!, args)
      return
    }

    args.events.emitState(ChatRuntimeEvents.phase('waiting-confirmation'))
    const decision = await args.executionApi.awaitConfirmationDecision(
      this.buildPlanNodeApprovalMessage(pendingApprovalNodes, args.intent, args.taskSummary),
      args.config.abortController?.signal
    )

    if (!decision.approved) {
      throw new AppError(
        'EXECUTION_DENIED',
        decision.message?.trim()
          ? `用户拒绝执行节点：${decision.message.trim()}`
          : `用户拒绝执行 ${pendingApprovalNodes.length} 个高风险节点。`
      )
    }

    pendingApprovalNodes.forEach((node) => args.approvedNodeIds.add(node.id))
  }

  private buildPlanNodeApprovalMessage(
    nodes: PlanTaskNode | PlanTaskNode[],
    intent: IntentEnvelope,
    taskSummary: string
  ): string {
    const approvalNodes = Array.isArray(nodes) ? nodes : [nodes]
    const nodeLines = approvalNodes.map((node) =>
      [
        `节点：${node.title}`,
        `目标：${node.objective}`,
        `可写范围：${node.writeScope ?? '无'}`,
        `目标工作区：${this.formatWorkspaceTarget(node)}`,
        `授权工具分类：${node.allowedCapabilities.join(', ') || '无'}`,
      ].join('\n')
    )
    return [
      '团队执行需要确认高风险节点。',
      `任务：${taskSummary}`,
      `工作流类型：${intent.workflowType}`,
      `风险等级：${intent.riskLevel}`,
      ...nodeLines,
      '同意后将继续执行该节点；拒绝时本次团队执行会停止。',
    ].join('\n')
  }

  private async runNode(
    node: PlanTaskNode,
    phase: TeamExecutionPhase,
    args: TeamExecutionContext
  ): Promise<TeamWorkerExecutionResult> {
    const taskInstruction = this.buildNodeInstruction(
      node,
      args.intent,
      args.taskSummary,
      args.results,
      args.teamStrategy,
      args.blackboard
    )
    const executionTask = args.executionApi.createTask({
      title: node.title,
      instruction: taskInstruction,
      roleId: mapTeamWorkerRole(node.workerType),
      workflowType: args.intent.workflowType,
      expectedOutput: node.kind === 'synthesize' ? 'conversation' : 'task-result',
      linkedPlanStepId: node.id,
      parentTaskId: args.rootTaskId,
    })

    if (executionTask) {
      args.executionApi.startTask(executionTask.id)
    }
    args.events.emitState(ChatRuntimeEvents.phase(phase))

    const action = async () => {
      const result = await this.toolBroker.executeNode({
        node,
        instruction: taskInstruction,
        config: args.config,
        teamStrategy: args.teamStrategy,
        intent: args.intent,
        executionApi: args.executionApi,
        events: args.events,
      })
      args.codingSession.mergeSnapshot(result.codingSnapshot)
      if (executionTask) {
        args.executionApi.completeTask(executionTask.id, result.result.summary)
      }
      return result
    }

    try {
      return node.kind === 'mutate'
        ? await this.writeLeaseCoordinator.runWithLease(
            this.resolveNodeLeaseRoot(node, args.execution.workspaceRoot),
            node.writeScope,
            executionTask?.id ?? node.id,
            action
          )
        : await action()
    } catch (error) {
      if (executionTask) {
        args.executionApi.failTask(executionTask.id, AppError.getMessage(error))
      }
      throw error
    }
  }

  private async runNodeWithRetry(
    node: PlanTaskNode,
    phase: TeamExecutionPhase,
    args: TeamExecutionContext
  ): Promise<TeamWorkerExecutionResult> {
    const maxAttempts = Math.max(1, node.retryPolicy.maxAttempts)
    let lastError: unknown = null

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await this.runNode(node, phase, args)
      } catch (error) {
        lastError = error
        if (attempt >= maxAttempts) {
          break
        }
        args.events.emitState(ChatRuntimeEvents.phase(phase))
      }
    }

    throw lastError
  }

  private syncExecutionPlan(
    args: TeamExecutionContext,
    plan: PlanGraphPatch,
    explanation: string
  ): void {
    const currentStatusById = new Map(
      args.executionApi.getCurrentPlan().map((step) => [step.id, step.status])
    )
    args.executionApi.updateCurrentPlan({
      explanation,
      plan: plan.taskNodes.map((node) => ({
        id: node.id,
        step: node.title,
        objective: node.objective,
        status: this.toToolPlanStatus(currentStatusById.get(node.id)),
        roleId: mapTeamWorkerRole(node.workerType),
        kind: this.mapPlanNodeKind(node.kind),
        mode: 'delegated',
        required: node.required,
        dependsOn: node.dependsOn,
      })),
    })
  }

  private resolveNodeLeaseRoot(node: PlanTaskNode, fallbackRoot: string | null): string | null {
    const target = node.workspaceTarget
    if (!target) {
      return fallbackRoot
    }

    if ((target.kind === 'project' || target.kind === 'session') && target.rootPath) {
      return target.rootPath
    }

    if (target.kind === 'browser-site' && target.rootPath) {
      return target.rootPath
    }

    if (target.kind === 'system') {
      return 'system'
    }

    return fallbackRoot
  }

  private mergeRepairPlan(
    plan: PlanGraphPatch,
    failedNode: PlanTaskNode,
    repairPlan: PlanGraphPatch
  ): void {
    const repairNodeIds = new Set(repairPlan.taskNodes.map((node) => node.id))
    const insertIndex = plan.taskNodes.findIndex((node) => node.id === failedNode.id)
    const safeInsertIndex = insertIndex >= 0 ? insertIndex + 1 : plan.taskNodes.length
    const latestRepairNodeId = repairPlan.taskNodes.at(-1)?.id ?? null
    const remainingNodes = plan.taskNodes.slice(safeInsertIndex).map((node) => {
      if (
        !latestRepairNodeId ||
        repairNodeIds.has(node.id) ||
        !node.dependsOn.includes(failedNode.id)
      ) {
        return node
      }

      return {
        ...node,
        dependsOn: [
          ...node.dependsOn.filter((dependencyId) => dependencyId !== failedNode.id),
          latestRepairNodeId,
        ],
      }
    })

    plan.taskNodes = [
      ...plan.taskNodes.slice(0, safeInsertIndex),
      ...repairPlan.taskNodes,
      ...remainingNodes,
    ]
    plan.dependencies = [
      ...plan.dependencies.filter((dependency) => dependency.from !== failedNode.id),
      ...repairPlan.dependencies,
      ...remainingNodes.flatMap((node) =>
        node.dependsOn.map((dependencyId) => ({
          from: dependencyId,
          to: node.id,
        }))
      ),
    ]
  }

  private toToolPlanStatus(
    status: ExecutionTaskPlanStep['status'] | undefined
  ): ToolExecutionPlanItemStatus {
    return status ?? 'pending'
  }

  private mapPlanNodeKind(nodeKind: PlanTaskNode['kind']): ExecutionTaskPlanStep['kind'] {
    switch (nodeKind) {
      case 'discover':
      case 'prepare':
        return 'prepare'
      case 'mutate':
      case 'verify':
        return 'implement'
      case 'synthesize':
        return 'synthesize'
    }
  }

  private buildNodeInstruction(
    node: PlanTaskNode,
    intent: IntentEnvelope,
    taskSummary: string,
    results: Map<string, TeamWorkerExecutionResult>,
    strategy: TeamStrategy,
    blackboard: TeamBlackboard
  ): string {
    const upstreamContext = node.dependsOn
      .map((dependencyId) => results.get(dependencyId))
      .filter((result): result is TeamWorkerExecutionResult => !!result)
      .map((result) => `- ${result.result.summary}`)
      .join('\n')

    return [
      '你正在团队代理的本地调度器中执行一个受约束工作节点。',
      `当前策略：${this.describeStrategy(strategy)}`,
      `工作流类型：${intent.workflowType}`,
      `节点标题：${node.title}`,
      `节点类型：${node.kind}`,
      `目标：${node.objective}`,
      `原始任务：${taskSummary}`,
      upstreamContext ? `已完成节点摘要：\n${upstreamContext}` : null,
      this.buildSharedContextInstruction(node, blackboard),
      `隔离边界：\n${this.buildIsolationInstruction(node)}`,
      `策略要求：\n${this.buildStrategyInstruction(strategy, node.kind)}`,
      `节点重点：\n${this.buildNodeFocusInstruction(node.kind)}`,
      '要求：只在授权能力范围内完成当前节点，不要扩展边界，也不要派生新的子代理。',
      node.kind === 'verify' ? '请优先检查改动并运行必要验证，明确给出验证状态。' : null,
      node.kind === 'synthesize'
        ? '请输出给最终用户看的答复，包含结果、验证状态和剩余风险。'
        : '请输出简洁的节点结果摘要，并说明关键产物或阻塞点。',
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  private buildSharedContextInstruction(
    node: PlanTaskNode,
    blackboard: TeamBlackboard
  ): string | null {
    const sharedContext = blackboard.buildContextForNode(node)
    return sharedContext
      ? [
          '共享线程上下文：',
          sharedContext,
          '如果需要其他 worker 继续补充信息，请在节点结果中写出明确请求、目标节点类型和所需产物。',
        ].join('\n')
      : null
  }

  private buildIsolationInstruction(node: PlanTaskNode): string {
    return [
      `- 授权工具分类：${node.allowedCapabilities.join(', ') || '无'}`,
      `- 可读范围：${node.readScopes.join(', ') || '无'}`,
      `- 可写范围：${node.writeScope ?? '无；本节点不应修改工作区或系统状态'}`,
      `- 目标工作区：${this.formatWorkspaceTarget(node)}`,
      '- 你的运行上下文与其他 worker 隔离；只输出当前节点产物，不依赖未授权的共享临时状态。',
      node.writeScope
        ? '- 如果修改文件或执行会产生副作用的操作，必须保持在上述写入范围内，并在结果中列出改动路径。'
        : '- 如果发现必须写入才能继续，停止并把阻塞点写入节点结果，不要绕过边界。',
    ].join('\n')
  }

  private formatWorkspaceTarget(node: PlanTaskNode): string {
    const target = node.workspaceTarget
    if (!target) {
      return '继承当前节点会话'
    }

    switch (target.kind) {
      case 'project':
        return target.rootPath ? `项目工作区 ${target.rootPath}` : '当前项目工作区'
      case 'session':
        return target.rootPath ? `session 工区 ${target.rootPath}` : 'session 工区'
      case 'browser-site':
        return target.browserUrl ? `浏览器页面 ${target.browserUrl}` : '当前可见浏览器页面'
      case 'system':
        return '系统环境'
    }
  }

  private describeStrategy(strategy: TeamStrategy): string {
    switch (strategy) {
      case 'fast':
        return '快'
      case 'deep':
        return '深入'
      default:
        return '均衡'
    }
  }

  private buildStrategyInstruction(strategy: TeamStrategy, nodeKind: PlanTaskNode['kind']): string {
    switch (strategy) {
      case 'fast':
        return [
          '- 只收集完成当前节点所需的最小上下文，避免横向扩散。',
          '- 默认选择最快的可交付路径；若存在多个可行方案，只保留最直接的一条。',
          '- 遇到局部不确定性时先做合理假设并继续，不要为了次要疑问停住。',
          nodeKind === 'verify'
            ? '- 验证优先跑最高信号、最低成本的检查，先确认主路径是否成立。'
            : '- 输出保持短平快，聚焦当前节点结果，不展开冗长背景。',
        ].join('\n')
      case 'deep':
        return [
          '- 在落定方案前主动扩大上下文，检查上下游约束、隐藏依赖和潜在副作用。',
          '- 对初始判断保持怀疑，必要时比较多个方案并说明为什么取舍。',
          '- 更偏向正确性、鲁棒性和长期可维护性，而不是最小编辑量。',
          nodeKind === 'verify'
            ? '- 验证尽量覆盖主路径、边界条件和高风险回归点，剩余不确定性要明确指出。'
            : '- 输出要保留关键依据、权衡和风险，不要只给结论。',
        ].join('\n')
      default:
        return [
          '- 先补足避免明显误判所需的上下文，但不要做无边界调研。',
          '- 在速度、正确性和改动范围之间做稳妥折中。',
          '- 只有当取舍会影响结果时才展开方案比较，其余情况下直接推进。',
          nodeKind === 'verify'
            ? '- 验证覆盖核心路径和直接受影响模块，并说明仍未覆盖的部分。'
            : '- 输出兼顾结论和必要依据，让下一节点可以直接接续。',
        ].join('\n')
    }
  }

  private buildNodeFocusInstruction(nodeKind: PlanTaskNode['kind']): string {
    switch (nodeKind) {
      case 'discover':
        return [
          '- 先定位最相关的文件、接口、命令或上下文来源。',
          '- 摘要要能直接支撑后续执行节点，不要只罗列观察。',
        ].join('\n')
      case 'prepare':
        return [
          '- 优先准备后续节点真正需要的输入、环境或前置条件。',
          '- 如果发现阻塞，明确指出阻塞点和最小化解法。',
        ].join('\n')
      case 'mutate':
        return [
          '- 改动保持在授权范围内，优先解决根因并控制影响面。',
          '- 如果需要执行命令、编辑文件或生成产物，确保每一步都服务于当前目标。',
        ].join('\n')
      case 'verify':
        return [
          '- 先判断最有价值的检查项，再按信号强度组织验证顺序。',
          '- 结论必须明确区分已验证、未验证和验证失败三类状态。',
        ].join('\n')
      default:
        return [
          '- 整合前序节点结果，给出对最终用户可直接消费的结论。',
          '- 明确结果、验证状态和剩余风险，避免把内部过程原样倾倒给用户。',
        ].join('\n')
    }
  }

  private buildFallbackResponse(
    intent: IntentEnvelope,
    results: Map<string, TeamWorkerExecutionResult>
  ): string {
    if (!results.size) {
      return intent.workflowType === 'chat' ? '已完成请求。' : '任务已完成。'
    }

    return [...results.values()]
      .map((result) => result.result.summary.trim())
      .filter(Boolean)
      .join('\n\n')
      .trim()
  }
}

export { TeamExecutionService }
export type { RunTeamExecutionParams }
