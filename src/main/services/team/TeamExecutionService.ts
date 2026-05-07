import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import type {
  AgentConfig,
  ExecutionRecord,
  PlanGraphPatch,
  PlanTaskNode,
  TeamStrategy,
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
import { TeamWriteLeaseCoordinator } from './TeamWriteLeaseCoordinator'
import { TeamBlackboard } from './TeamBlackboard'
import { TeamNodeInstructionBuilder } from './TeamNodeInstructionBuilder'
import { TeamExecutionPlanSyncHelper } from './TeamExecutionPlanSyncHelper'
import { TeamExecutionSchedulingHelper } from './TeamExecutionSchedulingHelper'
import { TeamPlanApprovalHelper } from './TeamPlanApprovalHelper'
import {
  TeamWorkerNodeRunner,
  type TeamWorkerNodeRunContext,
} from './TeamWorkerNodeRunner'

interface RunTeamExecutionParams {
  sourceSessionId: string
  messages: ModelMessage[]
  config: AgentConfig
  teamStrategy?: TeamStrategy
  events: ExecutionEventBus
}

interface TeamExecutionContext extends TeamWorkerNodeRunContext {
  results: Map<string, TeamWorkerExecutionResult>
  approvedNodeIds: Set<string>
}

class TeamExecutionService {
  private readonly instructionBuilder = new TeamNodeInstructionBuilder()
  private readonly planSyncHelper = new TeamExecutionPlanSyncHelper()
  private readonly schedulingHelper = new TeamExecutionSchedulingHelper()
  private readonly approvalHelper = new TeamPlanApprovalHelper(this.instructionBuilder)
  private readonly workerNodeRunner: TeamWorkerNodeRunner

  constructor(
    private readonly executionService: ExecutionService,
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly intentClassifier: TeamIntentClassifier,
    private readonly planBuilder: TeamPlanBuilder,
    toolBroker: TeamToolBroker,
    writeLeaseCoordinator: TeamWriteLeaseCoordinator,
    private readonly configService: ConfigService
  ) {
    this.workerNodeRunner = new TeamWorkerNodeRunner(
      toolBroker,
      writeLeaseCoordinator,
      this.instructionBuilder,
      this.schedulingHelper
    )
  }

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
            finalResult?.rawText?.trim() ||
            this.instructionBuilder.buildFallbackResponse(intent, results)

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
    this.planSyncHelper.syncExecutionPlan(args.executionApi, args.plan, '团队计划已生成。')

    while (args.results.size < args.plan.taskNodes.length) {
      const readyNodes = this.schedulingHelper.getReadyNodes(args.plan, args.results)
      if (!readyNodes.length) {
        this.schedulingHelper.throwBlockedPlanError(args.plan, args.results)
      }

      if (
        this.schedulingHelper.resolveNodeExecutionMode(
          readyNodes,
          args.execution.workspaceRoot,
        ) === 'parallel'
      ) {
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
    await this.approvalHelper.awaitNodeApprovalsIfNeeded(nodes, args)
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
    await this.approvalHelper.awaitNodeApprovalIfNeeded(node, args)

    const result = await this.workerNodeRunner.runNodeWithRetry(node, args)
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
      this.planSyncHelper.mergeRepairPlan(args.plan, node, repairPlan)
      this.planSyncHelper.syncExecutionPlan(args.executionApi, args.plan, '验证失败，追加修复计划。')
    }
  }

}

export { TeamExecutionService }
export type { RunTeamExecutionParams }
