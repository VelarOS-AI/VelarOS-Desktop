import { useMemo } from 'react'

import type { MemoryRecord } from '@velaros/core/types'

import { buildMemoryGraphPrompt, formatSubjectContextMarkdown } from './prompt'

interface UseMemoryGraphSubjectOptions {
  selectedMemory: MemoryRecord | null
  neighborMemories: MemoryRecord[]
  allMemories: MemoryRecord[]
  note: string
}

export function useMemoryGraphSubject({
  selectedMemory,
  neighborMemories,
  allMemories,
  note,
}: UseMemoryGraphSubjectOptions) {
  const relatedMemories = useMemo(() => {
    if (!selectedMemory) return [] as MemoryRecord[]

    const tagSet = new Set(selectedMemory.tags)
    const neighborIds = new Set(neighborMemories.map((memory) => memory.id))

    return allMemories
      .filter((memory) => memory.id !== selectedMemory.id && !neighborIds.has(memory.id))
      .filter(
        (memory) =>
          memory.kind === selectedMemory.kind ||
          memory.tags.some((tag) => tagSet.has(tag)) ||
          (selectedMemory.title.length >= 4 &&
            memory.title.toLowerCase().includes(selectedMemory.title.slice(0, 8).toLowerCase()))
      )
      .slice(0, 12)
  }, [allMemories, neighborMemories, selectedMemory])

  const subjectContextMarkdown = useMemo(
    () =>
      formatSubjectContextMarkdown({
        selectedMemory,
        neighborMemories,
        relatedMemories,
      }),
    [neighborMemories, relatedMemories, selectedMemory]
  )

  const prompt = useMemo(
    () =>
      buildMemoryGraphPrompt({
        note,
        selectedMemory,
        neighborMemories,
        relatedMemories,
      }),
    [neighborMemories, note, relatedMemories, selectedMemory]
  )

  return {
    relatedMemories,
    subjectContextMarkdown,
    prompt,
  }
}
