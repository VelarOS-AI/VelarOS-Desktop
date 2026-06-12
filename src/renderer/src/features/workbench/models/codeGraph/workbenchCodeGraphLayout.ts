import type { WorkbenchCodeGraphEdge, WorkbenchCodeGraphNode } from '@velaros/core/types'

export interface WorkbenchCodeGraphPosition {
  x: number
  y: number
  vx: number
  vy: number
}

export interface WorkbenchCodeGraphSimNode extends WorkbenchCodeGraphPosition {
  id: string
  degree: number
}

export interface WorkbenchCodeGraphLayoutInput {
  nodes: WorkbenchCodeGraphNode[]
  edges: WorkbenchCodeGraphEdge[]
  centerId: Nullable<string>
  previousPositions: ReadonlyMap<string, WorkbenchCodeGraphPosition>
}

export interface WorkbenchCodeGraphLayoutResult {
  nodes: Map<string, WorkbenchCodeGraphSimNode>
  restoredCount: number
}

function getDegreeById(edges: WorkbenchCodeGraphEdge[]): Map<string, number> {
  const degreeById = new Map<string, number>()
  for (const edge of edges) {
    degreeById.set(edge.from, (degreeById.get(edge.from) ?? 0) + 1)
    degreeById.set(edge.to, (degreeById.get(edge.to) ?? 0) + 1)
  }
  return degreeById
}

function createFallbackPosition(index: number, count: number): WorkbenchCodeGraphPosition {
  const angle = (index / Math.max(1, count)) * Math.PI * 2
  const ring = 40 + (index % 12) * 26
  return {
    x: Math.cos(angle) * ring,
    y: Math.sin(angle) * ring,
    vx: 0,
    vy: 0,
  }
}

export function buildWorkbenchCodeGraphSimNodes(
  input: WorkbenchCodeGraphLayoutInput
): WorkbenchCodeGraphLayoutResult {
  const degreeById = getDegreeById(input.edges)
  const sim = new Map<string, WorkbenchCodeGraphSimNode>()
  let restoredCount = 0

  input.nodes.forEach((node, index) => {
    const cached = input.previousPositions.get(node.id)
    const isCenter = input.centerId === node.id
    const position =
      cached && !isCenter ? cached : createFallbackPosition(index, input.nodes.length)
    if (cached && !isCenter) {
      restoredCount += 1
    }

    sim.set(node.id, {
      id: node.id,
      x: isCenter ? 0 : position.x,
      y: isCenter ? 0 : position.y,
      vx: isCenter ? 0 : position.vx,
      vy: isCenter ? 0 : position.vy,
      degree: degreeById.get(node.id) ?? 0,
    })
  })

  return { nodes: sim, restoredCount }
}
