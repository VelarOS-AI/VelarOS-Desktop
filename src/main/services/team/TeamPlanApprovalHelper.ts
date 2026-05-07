import { AppError } from '@shared/error'
import { ChatRuntimeEvents } from '@shared/types'
import type {
  AgentConfig,
  IntentEnvelope,
  PlanGraphPatch,
  PlanTaskNode,
  ToolExecutionApi,
} from '@shared/types'
import type { ExecutionEventBus } from '../../events/ExecutionEventBus'
import type { TeamNodeInstructionBuilder } from './TeamNodeInstructionBuilder'

interface TeamPlanApprovalContext {
  plan: PlanGraphPatch
  intent: IntentEnvelope
  taskSummary: string
  executionApi: ToolExecutionApi
  config: AgentConfig
  events: ExecutionEventBus
  approvedNodeIds: Set<string>
}

class TeamPlanApprovalHelper {
  constructor(private readonly instructionBuilder: TeamNodeInstructionBuilder) {}

  async awaitNodeApprovalIfNeeded(
    node: PlanTaskNode,
    context: TeamPlanApprovalContext
  ): Promise<void> {
    if (!context.plan.approvalPoints.includes(node.id) || context.approvedNodeIds.has(node.id)) {
      return
    }

    context.events.emitState(ChatRuntimeEvents.phase('waiting-confirmation'))
    const decision = await context.executionApi.awaitConfirmationDecision(
      this.instructionBuilder.buildPlanNodeApprovalMessage(
        node,
        context.intent,
        context.taskSummary,
      ),
      context.config.abortController?.signal
    )

    if (!decision.approved) {
      throw new AppError(
        'EXECUTION_DENIED',
        decision.message?.trim()
          ? `用户拒绝执行节点：${decision.message.trim()}`
          : `用户拒绝执行节点：${node.title}`
      )
    }
    context.approvedNodeIds.add(node.id)
  }

  async awaitNodeApprovalsIfNeeded(
    nodes: PlanTaskNode[],
    context: TeamPlanApprovalContext
  ): Promise<void> {
    const pendingApprovalNodes = nodes.filter(
      (node) => context.plan.approvalPoints.includes(node.id) &&
        !context.approvedNodeIds.has(node.id)
    )
    if (!pendingApprovalNodes.length) {
      return
    }

    if (pendingApprovalNodes.length === 1) {
      await this.awaitNodeApprovalIfNeeded(pendingApprovalNodes[0]!, context)
      return
    }

    context.events.emitState(ChatRuntimeEvents.phase('waiting-confirmation'))
    const decision = await context.executionApi.awaitConfirmationDecision(
      this.instructionBuilder.buildPlanNodeApprovalMessage(
        pendingApprovalNodes,
        context.intent,
        context.taskSummary,
      ),
      context.config.abortController?.signal
    )

    if (!decision.approved) {
      throw new AppError(
        'EXECUTION_DENIED',
        decision.message?.trim()
          ? `用户拒绝执行节点：${decision.message.trim()}`
          : `用户拒绝执行 ${pendingApprovalNodes.length} 个高风险节点。`
      )
    }

    pendingApprovalNodes.forEach((node) => context.approvedNodeIds.add(node.id))
  }
}

export { TeamPlanApprovalHelper }
export type { TeamPlanApprovalContext }
