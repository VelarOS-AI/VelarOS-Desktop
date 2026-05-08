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
  /** 本次团队任务意图。 */
  intent: IntentEnvelope
  /** 最新用户任务摘要。 */
  taskSummary: string
  /** 当前执行记录。 */
  execution: ExecutionRecord
  /** 根任务 id，worker task 会挂在它下面。 */
  rootTaskId: string | null
  /** 执行 API，用于创建/开始/完成 task。 */
  executionApi: ToolExecutionApi
  /** worker 共享 Agent 配置。 */
  config: AgentConfig
  /** 当前 team 策略。 */
  teamStrategy: TeamStrategy
  /** 父级 coding session，worker 完成后会 merge snapshot。 */
  codingSession: CodingSessionTracker
  /** 事件总线。 */
  events: ExecutionEventBus
  /** 已完成节点结果。 */
  results: Map<string, TeamWorkerExecutionResult>
  /** 节点间共享摘要黑板。 */
  blackboard: TeamBlackboard
}

/** 负责运行单个计划节点，并处理 retry、执行任务记录和写锁。 */
class TeamWorkerNodeRunner {
  constructor(
    /** 把节点真正交给 Agent/工具执行。 */
    private readonly toolBroker: TeamToolBroker,
    /** workspace/system 写操作租约协调器。 */
    private readonly writeLeaseCoordinator: TeamWriteLeaseCoordinator,
    /** 节点指令构建器。 */
    private readonly instructionBuilder: TeamNodeInstructionBuilder,
    /** 调度辅助，解析 phase 和 lease root。 */
    private readonly schedulingHelper: TeamExecutionSchedulingHelper
  ) {}

  /** 按节点 retryPolicy 执行节点。 */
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
        // retry 前重新发送 phase，UI 可看到节点仍处于对应阶段。
        context.events.emitState(ChatRuntimeEvents.phase(phase))
      }
    }

    throw lastError
  }

  /** 执行单个节点的一次尝试。 */
  private async runNode(
    node: PlanTaskNode,
    phase: TeamExecutionPhase,
    context: TeamWorkerNodeRunContext
  ): Promise<TeamWorkerExecutionResult> {
    // 指令里会包含上游节点摘要、任务目标、策略和黑板信息。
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
      // TeamToolBroker 会创建 worker 独立 ToolContext 和模型路由。
      const result = await this.toolBroker.executeNode({
        node,
        instruction: taskInstruction,
        config: context.config,
        teamStrategy: context.teamStrategy,
        intent: context.intent,
        executionApi: context.executionApi,
        events: context.events,
      })
      // worker 对代码会话的修改/验证状态需要回并到父级 session。
      context.codingSession.mergeSnapshot(result.codingSnapshot)
      if (executionTask) {
        context.executionApi.completeTask(executionTask.id, result.result.summary)
      }
      return result
    }

    try {
      // mutate 节点涉及写操作，需要按 workspaceRoot/scope 串行化。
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
