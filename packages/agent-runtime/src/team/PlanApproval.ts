import { AppError } from '@velaros/core/error'
import type {
  AgentConfig,
  IntentEnvelope,
  PlanGraphPatch,
  PlanTaskNode,
  StreamStatePayload,
  ToolExecutionApi,
} from '@velaros/core/types'
import { ChatRuntimeEvents } from '@velaros/core/types'

import type { WorkerInstructions } from './WorkerInstructions'

interface TeamPlanApprovalEvents {
  emitState: (payload: StreamStatePayload) => void
}

interface TeamPlanApprovalContext {
  plan: PlanGraphPatch
  intent: IntentEnvelope
  taskSummary: string
  executionApi: ToolExecutionApi
  config: AgentConfig
  events: TeamPlanApprovalEvents
  approvedNodeIds: Set<string>
}

class PlanApproval {
  constructor(private readonly instructionBuilder: WorkerInstructions) {}

  public async awaitNodeApprovalIfNeeded(
    node: PlanTaskNode,
    context: TeamPlanApprovalContext
  ): Promise<void> {
    if (!context.plan.approvalPoints.includes(node.id) || context.approvedNodeIds.has(node.id)) {
      return
    }

    if (context.config.permissionApprovalMode === 'full-access') {
      context.approvedNodeIds.add(node.id)
      return
    }

    context.events.emitState(ChatRuntimeEvents.phase('waiting-confirmation'))
    const decision = await context.executionApi.awaitConfirmationDecision(
      this.instructionBuilder.buildPlanNodeApprovalMessage(
        node,
        context.intent,
        context.taskSummary,
      ),
      context.config.abortController?.signal,
      { approvalRisk: 'high' }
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

  public async awaitNodeApprovalsIfNeeded(
    nodes: PlanTaskNode[],
    context: TeamPlanApprovalContext
  ): Promise<void> {
    const pendingApprovalNodes = nodes.filter(
      (node) => context.plan.approvalPoints.includes(node.id) &&
        !context.approvedNodeIds.has(node.id)
    )
    if (pendingApprovalNodes.isEmpty) {
      return
    }

    if (context.config.permissionApprovalMode === 'full-access') {
      pendingApprovalNodes.forEach((node) => context.approvedNodeIds.add(node.id))
      return
    }

    if (pendingApprovalNodes.length === 1) {
      await this.awaitNodeApprovalIfNeeded(pendingApprovalNodes[0], context)
      return
    }

    context.events.emitState(ChatRuntimeEvents.phase('waiting-confirmation'))
    const decision = await context.executionApi.awaitConfirmationDecision(
      this.instructionBuilder.buildPlanNodeApprovalMessage(
        pendingApprovalNodes,
        context.intent,
        context.taskSummary,
      ),
      context.config.abortController?.signal,
      { approvalRisk: 'high' }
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

export { PlanApproval }
export type { TeamPlanApprovalContext, TeamPlanApprovalEvents }
export { PlanApproval as TeamPlanApprovalHelper }
