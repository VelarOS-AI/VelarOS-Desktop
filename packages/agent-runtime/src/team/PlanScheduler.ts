import { AppError } from '@velaros/core/error'
import type { PlanGraphPatch, PlanTaskNode, TeamExecutionPhase } from '@velaros/core/types'

type TeamNodeExecutionMode = 'parallel' | 'sequential'

/** Team 调度辅助：判断 ready 节点、执行阶段、并行策略和写锁 root。 */
class PlanScheduler {
  /** 找出依赖已完成且尚未执行的节点。 */
  public getReadyNodes(plan: PlanGraphPatch, results: ReadonlyMap<string, unknown>): PlanTaskNode[] {
    const completedIds = new Set(results.keys())
    return plan.taskNodes.filter(
      (node) =>
        !completedIds.has(node.id) &&
        node.dependsOn.every((dependencyId) => completedIds.has(dependencyId))
    )
  }

  /** 判断当前 ready 节点批次是并行还是串行执行。 */
  public resolveNodeExecutionMode(
    nodes: PlanTaskNode[],
    workspaceRoot: Nullable<string>
  ): TeamNodeExecutionMode {
    if (nodes.every((node) => node.kind === 'discover' || node.kind === 'prepare')) {
      // 纯读取/准备节点可以并行。
      return 'parallel'
    }

    if (this.canRunWorkspaceMutationsInParallel(nodes, workspaceRoot)) {
      // workspace mutate 由内核按文件锁排队；不同文件可并行，同文件会在 apply 阶段串行。
      return 'parallel'
    }

    return 'sequential'
  }

  /** 节点类型到 UI phase 的映射。 */
  public resolvePhaseForNode(node: PlanTaskNode): TeamExecutionPhase {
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

  /** 没有 ready 节点但还有未完成节点，说明计划依赖图有问题。 */
  public throwBlockedPlanError(plan: PlanGraphPatch, results: ReadonlyMap<string, unknown>): never {
    const completedIds = new Set(results.keys())
    const blocked = plan.taskNodes
      .filter((node) => !completedIds.has(node.id))
      .map((node) => ({
        id: node.id,
        dependsOn: node.dependsOn.filter((dependencyId) => !completedIds.has(dependencyId)),
      }))
    throw new AppError('VALIDATION', `团队计划存在无法满足的依赖关系：${JSON.stringify(blocked)}`)
  }

  /** 解析节点写租约根。 */
  public resolveNodeLeaseRoot(node: PlanTaskNode, fallbackRoot: Nullable<string>): Nullable<string> {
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

  /** 判断多个 workspace mutate 节点是否可交给内核文件锁处理并行/排队。 */
  private canRunWorkspaceMutationsInParallel(
    nodes: PlanTaskNode[],
    workspaceRoot: Nullable<string>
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

    return leaseRoots.length === nodes.length
  }
}

export { PlanScheduler }
export { PlanScheduler as TeamExecutionSchedulingHelper }
export type { TeamNodeExecutionMode }
