import type { MemoryRecord } from '@velaros/core/types'

import type { GraphNode } from './types'

export function nodeMatchesSearchQuery(
  node: GraphNode,
  memory: MemoryRecord | undefined,
  query: string
): boolean {
  const q = query.trim().toLowerCase()
  if (q.isEmpty) return false
  if (node.name.toLowerCase().includes(q)) return true
  if (!memory) return false
  if (memory.title.toLowerCase().includes(q)) return true
  if (memory.summary.toLowerCase().includes(q)) return true
  if (memory.content.toLowerCase().includes(q)) return true
  return memory.tags.some((tag) => tag.toLowerCase().includes(q))
}

export function rankSearchNodes(a: GraphNode, b: GraphNode): number {
  if (a.shown !== b.shown) return a.shown ? -1 : 1
  return b.importance - a.importance
}
