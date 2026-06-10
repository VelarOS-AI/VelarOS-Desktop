import { useEffect, useMemo, useRef, useState } from 'react'

import type { MemoryRecord } from '@velaros/core/types'
import { useMonotonicAsyncRequest } from '@hooks/generic'
import { rendererIpc } from '@/ipc'

import { resolveMemoryGraphCategory } from './memoryGraphCategory'
import {
  buildTextSimilarityLinks,
  MAX_VECTOR_LINKS,
  mergeSimilarityLinks,
  MIN_VECTOR_SCORE,
  pruneSimilarityLinks,
  type MemorySimilarityLink,
} from './memoryGraphSimilarity'

interface UseMemoryGraphLinksResult {
  links: MemorySimilarityLink[]
  vectorPending: boolean
}

async function fetchVectorSimilarityLinks(
  memories: MemoryRecord[]
): Promise<MemorySimilarityLink[]> {
  const capped = memories.slice(0, 20)
  const edgeMap = new Map<string, MemorySimilarityLink>()

  await Promise.all(
    capped.map(async (memory) => {
      const query = [memory.title, memory.summary].filter(Boolean).join('\n').trim()
      if (query.isBlank) return

      const result = await rendererIpc.settings.searchMemories(query, { limit: 8 })
      if (!result.ok) return

      for (const hit of result.data) {
        if (hit.id === memory.id) continue
        if (!capped.some((item) => item.id === hit.id)) continue
        if (hit.score < MIN_VECTOR_SCORE) continue

        const key = [memory.id, hit.id].sort().join('__')
        const existing = edgeMap.get(key)
        if (!existing || hit.score > existing.score) {
          edgeMap.set(key, {
            sourceId: memory.id,
            targetId: hit.id,
            score: hit.score,
            source: 'vector',
            matchType: hit.matchType,
          })
        }
      }
    })
  )

  return [...edgeMap.values()]
    .sort((left, right) => right.score - left.score)
    .slice(0, MAX_VECTOR_LINKS)
}

export function useMemoryGraphLinks(memories: MemoryRecord[]): UseMemoryGraphLinksResult {
  const { start, isActive, completeIfActive } = useMonotonicAsyncRequest()
  const memoriesRef = useRef(memories)
  memoriesRef.current = memories

  const textLinks = useMemo(() => buildTextSimilarityLinks(memories), [memories])
  const [vectorLinks, setVectorLinks] = useState<MemorySimilarityLink[]>([])
  const [vectorPending, setVectorPending] = useState(false)

  const memoryKey = useMemo(
    () => memories.map((memory) => `${memory.id}:${memory.updatedAt}`).join('|'),
    [memories]
  )

  const categoryById = useMemo(
    () => new Map(memories.map((memory) => [memory.id, resolveMemoryGraphCategory(memory)])),
    [memories]
  )

  useEffect(() => {
    const generation = start()
    setVectorPending(true)

    void fetchVectorSimilarityLinks(memoriesRef.current)
      .then((links) => {
        if (!isActive(generation)) return
        setVectorLinks(links)
      })
      .finally(() => {
        completeIfActive(generation, () => setVectorPending(false))
      })
  }, [memoryKey, start, isActive, completeIfActive])

  const links = useMemo(() => {
    const merged = mergeSimilarityLinks(textLinks, vectorLinks)
    return pruneSimilarityLinks(merged, (sourceId, targetId) => {
      return categoryById.get(sourceId) === categoryById.get(targetId)
    })
  }, [categoryById, textLinks, vectorLinks])

  return { links, vectorPending }
}
