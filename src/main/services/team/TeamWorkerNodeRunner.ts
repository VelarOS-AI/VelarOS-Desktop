import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import type {
  AgentConfig,
  ExecutionRecord,
  IntentEnvelope,
  PlanTaskNode,
  TeamExecutionPhase,
  TeamStrategy,
  ToolExecutionApi,
} from '@shared/types'
import type { CodingSessionTracker } from '../../agent/CodingSessionTracker'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'
import type { TeamBlackboard } from './TeamBlackboard'
import type { TeamExecutionSchedulingHelper } from './TeamExecutionSchedulingHelper'
import type { TeamNodeInstructionBuilder } from './TeamNodeInstructionBuilder'
import { TeamToolBroker, type TeamWorkerExecutionResult } from './TeamToolBroker'
import { mapTeamWorkerRole } from './TeamWorkerRouting'
import { TeamWriteLeaseCoordinator } from './TeamWriteLeaseCoordinator'

interface TeamWorkerNodeRunContext {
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
  blackboard: TeamBlackboard
}

class TeamWorkerNodeRunner {
  constructor(
    private readonly toolBroker: TeamToolBroker,
    private readonly writeLeaseCoordinator: TeamWriteLeaseCoordinator,
    private readonly instructionBuilder: TeamNodeInstructionBuilder,
    private readonly schedulingHelper: TeamExecutionSchedulingHelper
  ) {}

  async runNodeWithRetry(
    node: PlanTaskNode,
    context: TeamWorkerNodeRunContext
  ): Promise<TeamWorkerExecutionResult> {
    const phase = this.schedulingHelper.resolvePhaseForNode(node)
    const maxAttempts = Math.max(1, node.retryPolicy.maxAttempts)
    let lastError: unknown = null

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        return await this.runNode(node, phase, context)
      } catch (error) {
        lastError = error
        if (attempt >= maxAttempts) {
          break
        }
        context.events.emitState(ChatRuntimeEvents.phase(phase))
      }
    }

    throw lastError
  }

  private async runNode(
    node: PlanTaskNode,
    phase: TeamExecutionPhase,
    context: TeamWorkerNodeRunContext
  ): Promise<TeamWorkerExecutionResult> {
    const taskInstruction = this.instructionBuilder.buildNodeInstruction(
      node,
      context.intent,
      context.taskSummary,
      context.results,
      context.teamStrategy,
      context.blackboard
    )
    const executionTask = context.executionApi.createTask({
      title: node.title,
      instruction: taskInstruction,
      roleId: mapTeamWorkerRole(node.workerType),
      workflowType: context.intent.workflowType,
      expectedOutput: node.kind === 'synthesize' ? 'conversation' : 'task-result',
      linkedPlanStepId: node.id,
      parentTaskId: context.rootTaskId,
    })

    if (executionTask) {
      context.executionApi.startTask(executionTask.id)
    }
    context.events.emitState(ChatRuntimeEvents.phase(phase))

    const action = async () => {
      const result = await this.toolBroker.executeNode({
        node,
        instruction: taskInstruction,
        config: context.config,
        teamStrategy: context.teamStrategy,
        intent: context.intent,
        executionApi: context.executionApi,
        events: context.events,
      })
      context.codingSession.mergeSnapshot(result.codingSnapshot)
      if (executionTask) {
        context.executionApi.completeTask(executionTask.id, result.result.summary)
      }
      return result
    }

    try {
      return node.kind === 'mutate'
        ? await this.writeLeaseCoordinator.runWithLease(
            this.schedulingHelper.resolveNodeLeaseRoot(node, context.execution.workspaceRoot),
            node.writeScope,
            executionTask?.id ?? node.id,
            action
          )
        : await action()
    } catch (error) {
      if (executionTask) {
        context.executionApi.failTask(executionTask.id, AppError.getMessage(error))
      }
      throw error
    }
  }
}

export { TeamWorkerNodeRunner }
export type { TeamWorkerNodeRunContext }
