import type {
  ExecutionTaskPlanStep,
  PlanGraphPatch,
  PlanTaskNode,
  ToolExecutionApi,
  ToolExecutionPlanItemStatus,
} from '@velaros/core/types'

import { mapTeamWorkerRole } from './WorkerRouting'

/** Team 计划和 ExecutionRecord 当前计划之间的同步/合并辅助。 */
class PlanSync {
  /** 把 PlanGraphPatch 同步到当前执行计划，保留已有步骤状态。 */
  public syncExecutionPlan(
    executionApi: ToolExecutionApi,
    plan: PlanGraphPatch,
    explanation: string
  ): void {
    // 已有状态按 id 复用，避免修复计划同步时把 running/completed 变回 pending。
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

  /** 把修复计划插入失败节点后面，并重写后续依赖到修复链尾。 */
  public mergeRepairPlan(
    plan: PlanGraphPatch,
    failedNode: PlanTaskNode,
    repairPlan: PlanGraphPatch
  ): void {
    const repairNodeIds = new Set(repairPlan.taskNodes.map((node) => node.id))
    const insertIndex = plan.taskNodes.findIndex((node) => node.id === failedNode.id)
    const safeInsertIndex = insertIndex >= 0 ? insertIndex + 1 : plan.taskNodes.length
    const latestRepairNodeId = (<T,>(value: T) => (isPresent(value) ? value : null))(repairPlan.taskNodes.at(-1)?.id)
    // 原本依赖 failedNode 的后续节点，改为依赖修复计划最后一个节点。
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

  /** 执行计划状态为空时回到 pending。 */
  private toToolPlanStatus(
    status: ExecutionTaskPlanStep['status'] | undefined
  ): ToolExecutionPlanItemStatus {
    return status ?? 'pending'
  }

  /** Team 节点类型映射到工具计划展示类型。 */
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

export { PlanSync }
export { PlanSync as TeamExecutionPlanSyncHelper }
