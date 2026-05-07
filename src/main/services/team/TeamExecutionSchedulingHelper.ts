import { AppError } from '@shared/error'
import type {
  PlanGraphPatch,
  PlanTaskNode,
  TeamExecutionPhase,
} from '@shared/types'

type TeamNodeExecutionMode = 'parallel' | 'sequential'

class TeamExecutionSchedulingHelper {
  getReadyNodes(
    plan: PlanGraphPatch,
    results: ReadonlyMap<string, unknown>
  ): PlanTaskNode[] {
    const completedIds = new Set(results.keys())
    return plan.taskNodes.filter(
      (node) =>
        !completedIds.has(node.id) &&
        node.dependsOn.every((dependencyId) => completedIds.has(dependencyId))
    )
  }

  resolveNodeExecutionMode(
    nodes: PlanTaskNode[],
    workspaceRoot: string | null
  ): TeamNodeExecutionMode {
    if (nodes.every((node) => node.kind === 'discover' || node.kind === 'prepare')) {
      return 'parallel'
    }

    if (this.canRunMutationsInParallel(nodes, workspaceRoot)) {
      return 'parallel'
    }

    return 'sequential'
  }

  resolvePhaseForNode(node: PlanTaskNode): TeamExecutionPhase {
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

  throwBlockedPlanError(
    plan: PlanGraphPatch,
    results: ReadonlyMap<string, unknown>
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

  resolveNodeLeaseRoot(node: PlanTaskNode, fallbackRoot: string | null): string | null {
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

  private canRunMutationsInParallel(
    nodes: PlanTaskNode[],
    workspaceRoot: string | null
  ): boolean {
    if (
      nodes.length < 2 ||
      !nodes.every((node) => node.kind === 'mutate' && node.writeScope === 'workspace')
    ) {
      return false
    }

    const leaseRoots = nodes
      .map((node) => this.resolveNodeLeaseRoot(node, workspaceRoot))
      .filter((root): root is string => !!root)

    return leaseRoots.length === nodes.length && new Set(leaseRoots).size === leaseRoots.length
  }
}

export { TeamExecutionSchedulingHelper }
