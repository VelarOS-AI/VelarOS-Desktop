import { AppError } from '@velaros/core/error'
import type { PlanTaskNode } from '@velaros/core/types'

function buildExecutionWaves(
  nodes: PlanTaskNode[],
  completedIds: Iterable<string> = [],
): PlanTaskNode[][] {
  const remaining = new Map(nodes.map((node) => [node.id, node] as const))
  const satisfiedDependencies = new Set(completedIds)
  const waves: PlanTaskNode[][] = []

  while (remaining.size) {
    const readyNodes = [...remaining.values()].filter((node) =>
      node.dependsOn.every((dependencyId) => satisfiedDependencies.has(dependencyId))
    )

    if (readyNodes.isEmpty) {
      const blocked = [...remaining.values()].map((node) => ({
        id: node.id,
        dependsOn: node.dependsOn,
      }))
      throw new AppError(
        'VALIDATION',
        `团队计划存在无法满足的依赖关系：${JSON.stringify(blocked)}`
      )
    }

    waves.push(readyNodes)
    readyNodes.forEach((node) => {
      remaining.delete(node.id)
      satisfiedDependencies.add(node.id)
    })
  }

  return waves
}

export { buildExecutionWaves }
