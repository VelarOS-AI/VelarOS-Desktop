import type { MemorySearchResult, MemoryRecord } from '@velaros/core/types'

export interface MemorySimilarityLink {
  sourceId: string
  targetId: string
  score: number
  source: 'vector' | 'text'
  matchType?: MemorySearchResult['matchType']
}

const MAX_TEXT_LINKS = 80
const MAX_VECTOR_LINKS = 48
const MAX_LINKS_PER_NODE = 4
const MAX_TOTAL_LINKS = 56
const MIN_TEXT_SCORE = 0.22
const MIN_VECTOR_SCORE = 0.42
const MIN_CROSS_CATEGORY_SCORE = 0.36

function edgeKey(sourceId: string, targetId: string): string {
  return [sourceId, targetId].sort().join('__')
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[\s,./:;|()[\]{}<>+\n"'`~!@#$%^&*=\\-]+/)
    .filter((token) => token.length >= 2)
}

function termFrequency(tokens: string[]): Map<string, number> {
  const counts = new Map<string, number>()
  for (const token of tokens) {
    counts.set(token, (counts.get(token) ?? 0) + 1)
  }
  return counts
}

function cosineFromMaps(left: Map<string, number>, right: Map<string, number>): number {
  let dot = 0
  let leftNorm = 0
  let rightNorm = 0

  for (const value of left.values()) {
    leftNorm += value * value
  }
  for (const value of right.values()) {
    rightNorm += value * value
  }

  for (const [token, leftValue] of left) {
    const rightValue = right.get(token)
    if (rightValue) dot += leftValue * rightValue
  }

  if (leftNorm === 0 || rightNorm === 0) return 0
  return dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm))
}

function memoryDocument(memory: MemoryRecord): string {
  return [memory.title, memory.summary, memory.content.slice(0, 360), memory.tags.join(' ')]
    .join('\n')
    .trim()
}

export function buildTextSimilarityLinks(memories: MemoryRecord[]): MemorySimilarityLink[] {
  const vectors = memories.map((memory) => ({
    id: memory.id,
    terms: termFrequency(tokenize(memoryDocument(memory))),
  }))

  const links: MemorySimilarityLink[] = []

  for (let index = 0; index < vectors.length; index += 1) {
    for (let inner = index + 1; inner < vectors.length; inner += 1) {
      const score = cosineFromMaps(vectors[index].terms, vectors[inner].terms)
      if (score < MIN_TEXT_SCORE) continue

      links.push({
        sourceId: vectors[index].id,
        targetId: vectors[inner].id,
        score,
        source: 'text',
      })
    }
  }

  return links.sort((left, right) => right.score - left.score).slice(0, MAX_TEXT_LINKS)
}

export function mergeSimilarityLinks(
  textLinks: MemorySimilarityLink[],
  vectorLinks: MemorySimilarityLink[]
): MemorySimilarityLink[] {
  const merged = new Map<string, MemorySimilarityLink>()

  for (const link of textLinks) {
    merged.set(edgeKey(link.sourceId, link.targetId), link)
  }

  for (const link of vectorLinks) {
    const key = edgeKey(link.sourceId, link.targetId)
    const existing = merged.get(key)
    if (!existing || link.score > existing.score) {
      merged.set(key, link)
    } else if (existing.source === 'text' && link.source === 'vector') {
      merged.set(key, {
        ...existing,
        score: Math.max(existing.score, link.score * 0.92),
        source: 'vector',
        matchType: link.matchType,
      })
    }
  }

  return [...merged.values()].sort((left, right) => right.score - left.score)
}

/** 限制每节点度数与跨域弱边，避免力导向图过度连边而持续振荡。 */
export function pruneSimilarityLinks(
  links: MemorySimilarityLink[],
  sameCategory: (sourceId: string, targetId: string) => boolean
): MemorySimilarityLink[] {
  const degree = new Map<string, number>()
  const kept: MemorySimilarityLink[] = []

  for (const link of links) {
    if (kept.length >= MAX_TOTAL_LINKS) break

    const sameCat = sameCategory(link.sourceId, link.targetId)
    if (!sameCat && link.score < MIN_CROSS_CATEGORY_SCORE) continue

    const sourceDegree = degree.get(link.sourceId) ?? 0
    const targetDegree = degree.get(link.targetId) ?? 0
    if (sourceDegree >= MAX_LINKS_PER_NODE || targetDegree >= MAX_LINKS_PER_NODE) continue

    kept.push(link)
    degree.set(link.sourceId, sourceDegree + 1)
    degree.set(link.targetId, targetDegree + 1)
  }

  return kept
}

export function formatSimilarityPercent(score: number): number {
  return Math.round(score.clamp(0, 1) * 100)
}

export { MAX_LINKS_PER_NODE, MAX_TOTAL_LINKS, MAX_VECTOR_LINKS, MIN_VECTOR_SCORE }
