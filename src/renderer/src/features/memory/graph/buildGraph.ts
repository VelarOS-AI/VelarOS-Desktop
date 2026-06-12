import type { MemoryRecord } from '@velaros/core/types'

import { getMemoryWorkspaceRoot, shortWorkspaceFolderLabel } from '@utils/memory/memoryWorkspaceBinding'

import { resolveMemoryGraphCategory } from './memoryGraphCategory'
import {
  formatSimilarityPercent,
  type MemorySimilarityLink,
} from './memoryGraphSimilarity'
import type { GraphEdge, GraphNode, RelType } from './types'

const MAX_FRAMES = 6
const MIN_NODE_SCORE = 0.12

function monthKey(ms: number): string {
  const date = new Date(ms)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
}

function buildTimeline(memories: MemoryRecord[]): {
  frames: string[]
  birthOf: Map<string, number>
} {
  const times = memories
    .map((memory) => memory.createdAt)
    .filter((value): value is number => typeof value === 'number' && value > 0)

  if (times.isEmpty) return { frames: [monthKey(Date.now())], birthOf: new Map() }

  const min = Math.min(...times)
  const max = Math.max(...times)
  const months: string[] = []
  const cursor = new Date(min)
  cursor.setDate(1)
  const end = new Date(max)

  while (cursor.getFullYear() < end.getFullYear() || cursor.getMonth() <= end.getMonth()) {
    months.push(monthKey(cursor.getTime()))
    cursor.setMonth(cursor.getMonth() + 1)
    if (cursor.getFullYear() > end.getFullYear() + 1) break
  }

  const frames = months.length <= MAX_FRAMES ? months : months.slice(months.length - MAX_FRAMES)
  const frameIndex = new Map(frames.map((month, index) => [month, index]))
  const birthOf = new Map<string, number>()

  for (const memory of memories) {
    birthOf.set(memory.id, frameIndex.get(monthKey(memory.createdAt)) ?? 0)
  }

  return { frames, birthOf }
}

function edgeKey(sourceId: string, targetId: string): string {
  return [sourceId, targetId].sort().join('__')
}

function similarityRelType(link: MemorySimilarityLink): RelType {
  if (link.source === 'vector') return 'communicates'
  return 'associates'
}

function similarityRelationText(link: MemorySimilarityLink): string {
  const pct = formatSimilarityPercent(link.score)
  if (link.source === 'vector') {
    const via = link.matchType === 'vector' ? '向量' : link.matchType === 'hybrid' ? '混合' : '语义'
    return `${via}相似 ${pct}%`
  }
  return `文本相似 ${pct}%`
}

function assignSubClusters(nodes: GraphNode[], edges: GraphEdge[]): void {
  const byId = new Map(nodes.map((node) => [node.id, node]))
  const byCat = new Map<string, GraphNode[]>()

  nodes.forEach((node) => {
    if (!byCat.has(node.cat)) byCat.set(node.cat, [])
    byCat.get(node.cat)!.push(node)
  })

  const adjSameCat = new Map<string, Set<string>>()
  nodes.forEach((node) => adjSameCat.set(node.id, new Set()))

  edges.forEach((edge) => {
    const source = byId.get(edge.sourceId)
    const target = byId.get(edge.targetId)
    if (source && target && source.cat === target.cat) {
      adjSameCat.get(edge.sourceId)?.add(edge.targetId)
      adjSameCat.get(edge.targetId)?.add(edge.sourceId)
    }
  })

  for (const [, group] of byCat) {
    const visited = new Set<string>()
    let component = 0

    for (const start of group) {
      if (visited.has(start.id)) continue

      const stack = [start.id]
      visited.add(start.id)
      const key = `${start.cat}#${component}`

      while (stack.length) {
        const current = stack.pop()!
        const node = byId.get(current)
        if (node) node.sub = key

        adjSameCat.get(current)?.forEach((neighbor) => {
          if (!visited.has(neighbor)) {
            visited.add(neighbor)
            stack.push(neighbor)
          }
        })
      }

      component += 1
    }
  }
}

export function nodeRadius(node: GraphNode): number {
  return Math.max(6, Math.min(34, 5 + Math.sqrt(Math.max(0, node.curRecall)) * 2.2))
}

export function buildMemoryGraph(memories: MemoryRecord[], similarityLinks: MemorySimilarityLink[]) {
  const { frames, birthOf } = buildTimeline(memories)

  const edges: GraphEdge[] = similarityLinks
    .filter((link) => link.score >= MIN_NODE_SCORE)
    .map((link) => ({
      id: edgeKey(link.sourceId, link.targetId),
      sourceId: link.sourceId,
      targetId: link.targetId,
      relType: similarityRelType(link),
      relationText: similarityRelationText(link),
      weight: link.score,
      source: link.source === 'vector' ? 'semantic' : 'structural',
      from: 0,
    }))

  const linkedIds = new Set(edges.flatMap((edge) => [edge.sourceId, edge.targetId]))
  const keepSet = new Set([
    ...linkedIds,
    ...memories
      .filter((memory) => memory.chunkCount >= 2 || resolveMemoryGraphCategory(memory) === 'about')
      .map((memory) => memory.id),
    ...memories.slice(0, 28).map((memory) => memory.id),
  ])

  const nodes: GraphNode[] = memories
    .filter((memory) => keepSet.has(memory.id))
    .map((memory) => {
      const category = resolveMemoryGraphCategory(memory)
      const workspaceRoot = getMemoryWorkspaceRoot(memory)
      const semanticWeight = Math.max(1, memory.chunkCount)

      return {
        id: memory.id,
        name: memory.title.trim() || memory.summary.trim() || memory.id,
        cat: category,
        recall: semanticWeight,
        degree: 0,
        importance: 0,
        birth: birthOf.get(memory.id) ?? 0,
        sub: category,
        topApp: workspaceRoot ? shortWorkspaceFolderLabel(workspaceRoot) : memory.source,
        alive: true,
        shown: true,
        labelShown: false,
        curRecall: semanticWeight,
      }
    })

  const birth = new Map(nodes.map((node) => [node.id, node.birth]))
  const degree = new Map<string, number>()

  edges.forEach((edge) => {
    edge.from = Math.max(birth.get(edge.sourceId) ?? 0, birth.get(edge.targetId) ?? 0)
    degree.set(edge.sourceId, (degree.get(edge.sourceId) ?? 0) + 1)
    degree.set(edge.targetId, (degree.get(edge.targetId) ?? 0) + 1)
  })

  nodes.forEach((node) => {
    node.degree = degree.get(node.id) ?? 0
    node.importance = node.recall + node.degree * 5
  })

  assignSubClusters(nodes, edges)

  return { nodes, edges, frames }
}

export function memoryGraphFingerprint(
  memories: MemoryRecord[],
  similarityLinks: MemorySimilarityLink[]
): string {
  const memorySig = memories
    .map((memory) => `${memory.id}:${memory.updatedAt}:${memory.chunkCount}`)
    .join('|')
  const linkSig = similarityLinks
    .map((link) => `${link.sourceId}-${link.targetId}:${link.score.toFixed(3)}:${link.source}`)
    .join('|')
  return `${memorySig}@${linkSig}`
}
