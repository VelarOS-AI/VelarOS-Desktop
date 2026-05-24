import type { ModelMessage } from 'ai'

import {
  type IntentClassifier,
  PlanApproval,
  PlanScheduler,
  PlanSync,
  TeamBlackboard,
  type TeamPlanBuilder,
  WorkerInstructions,
  type WriteLeaseCoordinator,
} from '@velaros/agent-runtime'
import { AllToolCategories } from '@velaros/core/constants/toolCategories'

import { AppError } from '@shared/error'
import type {
  AgentConfig,
  ExecutionRecord,
  PlanGraphPatch,
  PlanTaskNode,
  UserActionCard,
} from '@shared/types'
import { ChatRuntimeEvents } from '@shared/types'

import { CodingSessionTracker } from '../../agent/CodingSessionTracker'
import { resolveRuntimePromptFeatures } from '../../agent/RuntimePromptFeatures'
import type { ConfigService } from '../../config/Service'
import type { WorkspaceRootService } from '../../workspace/domain'
import { type ExecutionService } from '../domain/ExecutionService'
import type { ExecutionEventBus } from '../Events'

import { resolveTeamRuntimeSystemConfig } from './TeamRuntimeConfig'
import { type TeamStepBudget, type TeamWorkerExecutionResult, type ToolBroker } from './ToolBroker'
import { type TeamWorkerNodeRunContext, WorkerNodeRunner } from './WorkerNodeRunner'

interface RunTeamExecutionParams {
  /** renderer 会话 id，也是工作区和执行互斥锁的 key。 */
  sourceSessionId: string
  /** 模型消息历史，来自 ChatMessageHelper 转换。 */
  messages: ModelMessage[]
  /** 所有 worker 共享的基础 Agent 配置。 */
  config: AgentConfig
  /** 输出 team 计划、worker 状态和最终文本的事件总线。 */
  events: ExecutionEventBus
}

interface TeamExecutionContext extends TeamWorkerNodeRunContext {
  /** 每个计划节点的执行结果；调度器用它判断依赖是否满足。 */
  results: Map<string, TeamWorkerExecutionResult>
  /** 已经通过用户确认的节点，避免 retry/replan 时重复弹确认。 */
  approvedNodeIds: Set<string>
}

class SharedTeamStepBudget implements TeamStepBudget {
  private usedSteps = 0

  constructor(public readonly maxSteps: number) {}

  public getRemainingSteps(): number {
    return Math.max(this.maxSteps - this.usedSteps, 0)
  }

  public consumeStep(): void {
    if (this.usedSteps >= this.maxSteps) {
      throw new AppError('MAX_STEPS', `Team 模式达到总步数预算（${this.maxSteps}），未能完成任务。`)
    }

    this.usedSteps += 1
  }
}

function buildBrowserPluginActionCard(locale: AgentConfig['locale']): UserActionCard {
  const createdAt = Date.now()
  const isEnglish = locale === 'en-US'
  const enableAction = {
    kind: 'enable_prompt_features' as const,
    label: isEnglish ? 'Enable plugin' : '开启插件',
    completedLabel: isEnglish ? 'Enabled' : '已开启',
    icon: 'plugin' as const,
    promptFeatures: ['browser'],
    completedDescription: isEnglish
      ? 'Browser Use has been enabled for this execution.'
      : 'Browser Use 已在本次执行中开启。',
    disableAfterClick: false,
  }

  return {
    id: `user-action-card:browser:${createdAt}`,
    title: isEnglish ? 'Enable Browser Use' : '开启 Browser Use',
    description: isEnglish
      ? 'This task needs the browser plugin. Click to enable it and continue this execution.'
      : '当前任务需要浏览器插件。点击后会开启插件并继续本次执行。',
    tone: 'warning',
    icon: 'plugin',
    blocking: true,
    actions: [
      enableAction,
      {
        kind: 'reject',
        label: isEnglish ? 'Decline' : '拒绝',
        completedLabel: isEnglish ? 'Declined' : '已拒绝',
        icon: 'reject',
        input: {
          placeholder: isEnglish
            ? 'Optional note for the model'
            : '可以补充原因或替代路径',
          required: false,
          maxLength: 500,
        },
        completedDescription: isEnglish
          ? 'The model will continue from your decision.'
          : '模型会根据你的选择继续判断。',
        disableAfterClick: true,
      },
    ],
    createdAt,
  }
}

/**
 * Team 模式执行服务。
 *
 * 执行过程：
 * 1. 根据消息和工作区上下文识别意图。
 * 2. 用 TeamPlanBuilder 生成任务图。
 * 3. 按依赖关系选择可运行节点，必要时并行执行。
 * 4. worker 结果写入 blackboard，失败且允许 replan 时追加修复计划。
 * 5. 最后取 synthesize 节点结果作为最终回复。
 */
class TeamExecutionService {
  /** 把计划节点转换成 worker 可读的任务指令。 */
  private readonly instructionBuilder = new WorkerInstructions()
  /** 负责把计划图同步进 ExecutionRecord，供 UI 展示。 */
  private readonly planSyncHelper = new PlanSync()
  /** 判断节点依赖、并行/串行模式和阻塞错误。 */
  private readonly schedulingHelper = new PlanScheduler()
  /** 高风险节点执行前的用户确认逻辑。 */
  private readonly approvalHelper = new PlanApproval(this.instructionBuilder)
  /** 单个 worker 节点的运行与 retry 封装。 */
  private readonly workerNodeRunner: WorkerNodeRunner

  constructor(
    /** 管理整体执行生命周期。 */
    private readonly executionService: ExecutionService,
    /** 提供 session 当前活动工作区、浏览器上下文等信息。 */
    private readonly workspaceRootService: WorkspaceRootService,
    /** 从用户消息里识别任务类型、风险和工具需求。 */
    private readonly intentClassifier: IntentClassifier,
    /** 根据意图生成初始计划和修复计划。 */
    private readonly planBuilder: TeamPlanBuilder,
    /** 真正把一个计划节点分派给对应 worker/模型/工具。 */
    toolBroker: ToolBroker,
    /** 写操作租约协调器，避免多个 worker 同时写同一资源。 */
    writeLeaseCoordinator: WriteLeaseCoordinator,
    /** 读取最新系统 team 配置。 */
    private readonly configService: ConfigService
  ) {
    this.workerNodeRunner = new WorkerNodeRunner(
      toolBroker,
      writeLeaseCoordinator,
      this.instructionBuilder,
      this.schedulingHelper
    )
  }

  public async run(params: RunTeamExecutionParams): Promise<ExecutionRecord> {
    // 思考深度和意图分类在创建 ExecutionRecord 之前完成，便于后续 run 回调只关注执行。
    const systemConfig = resolveTeamRuntimeSystemConfig(
      this.configService.systemConfig,
      params.config
    )
    const thinkingDepth = params.config.thinkingDepth ?? systemConfig.thinkingDepth
    const teamMaxSteps = params.config.maxSteps ?? systemConfig.teamMaxSteps
    const browserModeActive = this.workspaceRootService.isBrowserModeActive(params.sourceSessionId)
    const hasWorkspaceRoot =
      this.workspaceRootService.hasActiveProjectRoot(params.sourceSessionId) && !browserModeActive
    let initialPromptFeatures = resolveRuntimePromptFeatures({
      promptFeatures: params.config.promptFeatures,
      browserModeActive,
    })
    let browserPluginEnabled = initialPromptFeatures.includes('browser')
    const rawIntent = this.intentClassifier.classify(params.messages, { hasWorkspaceRoot })
    let intent = browserPluginEnabled ? rawIntent : { ...rawIntent, needsBrowser: false }
    const taskSummary = this.intentClassifier.extractLatestUserText(params.messages)

    return this.executionService.runManagedExecution({
      sourceSessionId: params.sourceSessionId,
      messages: params.messages,
      events: params.events,
      run: async ({ execution, abortController, executionApi, events }) => {
        // 每次 team 执行都有独立的 coding session，用来记录工具类别和上下文信号。
        const codingSession = new CodingSessionTracker(
          AllToolCategories,
          initialPromptFeatures,
          [],
          [],
          { thinkingDepth, toolSurfaceProfile: params.config.toolSurfaceProfile }
        )
        const workerConfig: AgentConfig = {
          ...params.config,
          thinkingDepth,
          sessionId: execution.sourceSessionId,
          promptFeatures: initialPromptFeatures,
          abortController,
          execution: executionApi,
        }

        try {
          // UI 先看到 preparing/planning，再看到同步后的计划图。
          events.emitState(ChatRuntimeEvents.phase('preparing'))
          events.emitState(ChatRuntimeEvents.phase('planning'))
          if (rawIntent.needsBrowser && !browserPluginEnabled) {
            const card = buildBrowserPluginActionCard(params.config.locale)
            const decision = await executionApi.awaitConfirmationDecision(
              `${card.title}\n\n${card.description}`,
              abortController.signal,
              {
                requireManualApproval: true,
                userActionCards: [card],
              }
            )
            if (!decision.approved) {
              return
            }

            initialPromptFeatures = resolveRuntimePromptFeatures({
              promptFeatures: [...initialPromptFeatures, 'browser'],
              browserModeActive: true,
            })
            browserPluginEnabled = true
            intent = rawIntent
            codingSession.enableToolCategories(['browser'], '用户确认开启浏览器插件')
            codingSession.enablePromptFeatures(['browser'], '用户确认开启浏览器插件')
            Object.assign(workerConfig, {
              promptFeatures: initialPromptFeatures,
            })
          }

          // 初始计划会把 active workspace、browser site 和多 root 信息一起纳入决策。
          const plan = this.planBuilder.buildPlan(intent, taskSummary, thinkingDepth, {
            activeWorkspaceRoot: this.workspaceRootService.getActiveRootPath(
              execution.sourceSessionId
            ),
            browserSiteContext: this.workspaceRootService.getBrowserSiteContext(
              execution.sourceSessionId
            ),
            workspaceRoots: this.workspaceRootService.listRoots(execution.sourceSessionId),
          })
          const results = new Map<string, TeamWorkerExecutionResult>()
          const teamStepBudget = new SharedTeamStepBudget(teamMaxSteps)
          // executePlan 会持续消费 ready nodes，直到每个计划节点都有结果。
          await this.executePlan({
            plan,
            intent,
            taskSummary,
            execution,
            rootTaskId: toNullable(execution.currentTaskId ?? execution.tasks[0]?.id),
            executionApi,
            config: workerConfig,
            codingSession,
            events,
            results,
            approvedNodeIds: new Set<string>(),
            blackboard: new TeamBlackboard(),
            teamStepBudget,
          })

          // synthesize 节点负责最终汇总；没有结果时使用 fallback，把各节点结果拼成答复。
          const finalNode = plan.taskNodes.findLast((node) => node.kind === 'synthesize')
          const finalResult = finalNode ? results.get(finalNode.id) : null
          const finalText =
            finalResult?.rawText?.trim() ||
            this.instructionBuilder.buildFallbackResponse(intent, results)

          if (!finalText.isBlank) {
            events.emitTextDelta(finalText)
          }
          events.emitState(ChatRuntimeEvents.phase('completed'))
          events.emitRuntime(ChatRuntimeEvents.done())
        } catch (error) {
          const appError = AppError.from(error)
          if (appError.code === 'MAX_STEPS') {
            events.emitRuntime(ChatRuntimeEvents.maxSteps(teamMaxSteps, appError.message))
            events.emitRuntime(ChatRuntimeEvents.done())
            return
          }
          events.emitRuntime(ChatRuntimeEvents.error(appError.message, appError.code))
          throw error
        }
      },
    })
  }

  /** 按计划图依赖调度节点，直到所有节点完成或发现计划阻塞。 */
  private async executePlan(
    args: {
      plan: PlanGraphPatch
    } & TeamExecutionContext
  ): Promise<void> {
    // 先把完整计划写入执行记录，renderer 可立即展示 team 任务图。
    this.planSyncHelper.syncExecutionPlan(args.executionApi, args.plan, '团队计划已生成。')

    while (args.results.size < args.plan.taskNodes.length) {
      // 每轮只取依赖已满足、且尚未执行的节点。
      const readyNodes = this.schedulingHelper.getReadyNodes(args.plan, args.results)
      if (readyNodes.isEmpty) {
        this.schedulingHelper.throwBlockedPlanError(args.plan, args.results)
      }

      if (
        this.schedulingHelper.resolveNodeExecutionMode(readyNodes, args.execution.workspaceRoot) ===
        'parallel'
      ) {
        // 读多写少或互不冲突的节点可以并行，提高 team 响应速度。
        await this.runParallelReadyNodes(readyNodes, args)
        continue
      }

      // 有工作区写风险或策略要求时按顺序执行，保证结果可预测。
      await this.runSequentialReadyNodes(readyNodes, args)
    }
  }

  /** 并行执行一批 ready 节点；批量确认后再一起启动。 */
  private async runParallelReadyNodes(
    nodes: PlanTaskNode[],
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): Promise<void> {
    await this.approvalHelper.awaitNodeApprovalsIfNeeded(nodes, args)
    await Promise.all(nodes.map((node) => this.runReadyNode(node, args)))
  }

  /** 串行执行一批 ready 节点，常用于写操作或需要稳定顺序的计划。 */
  private async runSequentialReadyNodes(
    nodes: PlanTaskNode[],
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): Promise<void> {
    for (const node of nodes) {
      await this.runReadyNode(node, args)
    }
  }

  /** 执行单个节点并把结果写入 results/blackboard，必要时追加修复计划。 */
  private async runReadyNode(
    node: PlanTaskNode,
    args: { plan: PlanGraphPatch } & TeamExecutionContext
  ): Promise<void> {
    await this.approvalHelper.awaitNodeApprovalIfNeeded(node, args)

    // workerNodeRunner 内部包含 retry 策略，返回的是最终一次尝试的结果。
    const result = await this.workerNodeRunner.runNodeWithRetry(node, args)
    args.results.set(node.id, result)
    // Blackboard 给后续 worker 提供上游节点摘要和隔离信息。
    args.blackboard.publishNodeResult({
      node,
      result: result.result,
      isolation: result.isolation,
    })

    if (result.result.verificationStatus === 'failed' && node.retryPolicy.replanOnFailure) {
      // 验证失败时不直接终止，而是把修复 patch 合并进现有计划继续执行。
      args.events.emitState(ChatRuntimeEvents.phase('planning'))
      const repairPlan = this.planBuilder.buildRepairPatch(
        args.intent,
        node,
        result.result,
        args.config.thinkingDepth ?? 'balanced'
      )
      this.planSyncHelper.mergeRepairPlan(args.plan, node, repairPlan)
      this.planSyncHelper.syncExecutionPlan(
        args.executionApi,
        args.plan,
        '验证失败，追加修复计划。'
      )
    }
  }
}

export { TeamExecutionService }
export type { RunTeamExecutionParams }
