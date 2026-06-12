import type { GraphNode } from './types'

const DENSE_NODE_COUNT = 80
const DENSE_EDGE_COUNT = 48
const DENSE_PRIMITIVE_BUDGET = 380

export interface MemoryGraphPosition {
  x: number
  y: number
  vx?: number
  vy?: number
}

interface MemoryGraphDensityInput {
  nodeCount: number
  edgeCount: number
  categoryCount: number
}

interface RestoreMemoryGraphNodePositionsInput {
  nodes: GraphNode[]
  centerOf: (node: GraphNode) => { x: number; y: number }
  previousPositions: ReadonlyMap<string, MemoryGraphPosition>
  random?: () => number
}

export function resolveMemoryGraphDensityMode({
  nodeCount,
  edgeCount,
  categoryCount,
}: MemoryGraphDensityInput): boolean {
  const primitiveCount = nodeCount * 4 + edgeCount + categoryCount * 2
  return (
    nodeCount >= DENSE_NODE_COUNT ||
    edgeCount >= DENSE_EDGE_COUNT ||
    primitiveCount >= DENSE_PRIMITIVE_BUDGET
  )
}

export function snapshotMemoryGraphNodePositions(
  nodes: readonly GraphNode[]
): Map<string, MemoryGraphPosition> {
  const positions = new Map<string, MemoryGraphPosition>()

  for (const node of nodes) {
    if (typeof node.x !== 'number' || typeof node.y !== 'number') continue
    positions.set(node.id, {
      x: node.x,
      y: node.y,
      vx: node.vx,
      vy: node.vy,
    })
  }

  return positions
}

export function restoreMemoryGraphNodePositions({
  nodes,
  centerOf,
  previousPositions,
  random = Math.random,
}: RestoreMemoryGraphNodePositionsInput): number {
  let restoredCount = 0

  for (const node of nodes) {
    const cached = previousPositions.get(node.id)
    if (cached) {
      node.x = cached.x
      node.y = cached.y
      node.vx = cached.vx ?? 0
      node.vy = cached.vy ?? 0
      restoredCount += 1
      continue
    }

    const center = centerOf(node)
    node.x = center.x + (random() - 0.5) * 40
    node.y = center.y + (random() - 0.5) * 40
    node.vx = 0
    node.vy = 0
  }

  return restoredCount
}
