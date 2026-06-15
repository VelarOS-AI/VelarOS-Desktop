import type { MemoryRecord, MemorySearchResult, RichMemoryRecord } from './schema'

function compactRelatedMemory(candidate: MemorySearchResult) {
  return {
    id: candidate.id,
    kind: candidate.kind,
    title: candidate.title,
    summary: candidate.summary,
    score: candidate.score,
    matchType: candidate.matchType,
  }
}

function compactMemory(memory: MemoryRecord | MemorySearchResult): RichMemoryRecord {
  const search = memory as MemorySearchResult
  return {
    id: memory.id,
    kind: memory.kind,
    title: memory.title,
    summary: memory.summary,
    content: memory.content,
    source: memory.source,
    tags: memory.tags,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    score: toOptional(numberOrNull(search.score)),
    snippet: optionalWhen(isString, search.snippet),
  }
}

export { compactMemory, compactRelatedMemory }
