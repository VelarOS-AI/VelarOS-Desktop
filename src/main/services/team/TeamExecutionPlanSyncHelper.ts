import type {
  ExecutionTaskPlanStep,
  PlanGraphPatch,
  PlanTaskNode,
  ToolExecutionApi,
  ToolExecutionPlanItemStatus,
} from '@shared/types'
import { mapTeamWorkerRole } from './TeamWorkerRouting'

class TeamExecutionPlanSyncHelper {
  syncExecutionPlan(
    executionApi: ToolExecutionApi,
    plan: PlanGraphPatch,
    explanation: string
  ): void {
    const currentStatusById = new Map(
      executionApi.getCurrentPlan().map((step) => [step.id, step.status])
    )
    executionApi.updateCurrentPlan({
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

  mergeRepairPlan(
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
}

export { TeamExecutionPlanSyncHelper }
