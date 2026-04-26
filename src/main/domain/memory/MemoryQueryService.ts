import {
  MemoryConfig,
  MemoryMatchTypes,
} from '@shared/constants/storage'
import type {
  MemoryListOptions,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import type { EmbeddingService } from '../../storage/memory/EmbeddingService'
import type { MemoryRepository } from '../../storage/memory/MemoryRepository'
import type { MemoryVectorStore } from '../../storage/memory/MemoryVectorStore'
import {
  memoryQueryHelper,
  type RankedMemoryCandidate,
} from './MemoryHelper'

const log = Log.tag('MemoryQueryService')

class MemoryQueryService {
  constructor(
    private readonly repository: MemoryRepository,
    private readonly embeddingService: EmbeddingService,
    private readonly memoryVectorStore: MemoryVectorStore,
  ) {}

  async getMemory(id: string): Promise<MemoryRecord> {
    const memory = this.repository.findMemoryById(id)
    if (!memory) {
      throw new AppError('NOT_FOUND', `未找到记忆：${id}`)
    }

    this.repository.touchMemories([id], Date.now())
    return memory
  }

  async listMemories(options: MemoryListOptions = {}): Promise<MemoryRecord[]> {
    return this.repository.listMemories({
      ...options,
      limit: memoryQueryHelper.normalizeListLimit(options.limit),
    })
  }

  async searchMemories(
    query: string,
    options: MemorySearchOptions = {},
  ): Promise<MemorySearchResult[]> {
    const limit = memoryQueryHelper.normalizeSearchLimit(options.limit)
    const now = Date.now()

    if (query.isBlank) {
      const recent = await this.listMemories({ ...options, limit })
      return recent.map((memory) => memoryQueryHelper.buildRecentMemoryResult(memory, now))
    }

    const textMatches = this.repository.searchText(
      query,
      options,
      limit * MemoryConfig.TEXT_CANDIDATE_MULTIPLIER,
    )
    const textScores = new Map<string, RankedMemoryCandidate>()
    const bestTextRank = textMatches.first?.rank ?? 0
    const worstTextRank = textMatches.last?.rank ?? bestTextRank

    textMatches.forEach((match, index) => {
      const rankScore = memoryQueryHelper.normalizeTextScore(
        match.rank,
        bestTextRank,
        worstTextRank,
        index,
        textMatches.length,
      )
      const existing = textScores.get(match.memory_id)
      if (existing && existing.score >= rankScore) return

      textScores.set(match.memory_id, {
        memoryId: match.memory_id,
        score: rankScore,
        snippet: memoryQueryHelper.buildTextMatchSnippet(query, match),
        matchType: MemoryMatchTypes.TEXT,
      })
    })

    let vectorScores = new Map<string, RankedMemoryCandidate>()

    try {
      const embeddingRuntime = this.embeddingService.getRuntimeSelection()
      const candidateMemoryIds = this.repository.listVectorSearchCandidateIds(
        options,
        embeddingRuntime,
        MemoryConfig.VECTOR_FILTER_MEMORY_ID_LIMIT,
      )

      if (candidateMemoryIds.isEmpty) {
        return this.buildResults(limit, textScores, vectorScores, now)
      }

      const queryVector = await this.embeddingService.embedText(query)
      const candidates = await this.memoryVectorStore.searchSimilarChunks(queryVector, {
        kinds: options.kinds,
        memoryIds: candidateMemoryIds,
        limit: limit * MemoryConfig.VECTOR_CANDIDATE_MULTIPLIER,
      })

      for (const candidate of candidates) {
        const score = memoryQueryHelper.normalizeVectorScore(candidate.distance)
        const existing = vectorScores.get(candidate.memoryId)

        if (existing && existing.score >= score) continue
        vectorScores.set(candidate.memoryId, {
          memoryId: candidate.memoryId,
          score,
          snippet: candidate.content.truncate(180),
          matchType: MemoryMatchTypes.VECTOR,
        })
      }
    } catch (error) {
      log.warn('vector search fallback to text', error)
      vectorScores = new Map()
    }

    return this.buildResults(limit, textScores, vectorScores, now)
  }

  private buildResults(
    limit: number,
    textScores: Map<string, RankedMemoryCandidate>,
    vectorScores: Map<string, RankedMemoryCandidate>,
    now: number,
  ): MemorySearchResult[] {
    const merged = new Map<string, RankedMemoryCandidate>()

    for (const [memoryId, candidate] of textScores) {
      merged.set(memoryId, candidate)
    }

    for (const [memoryId, candidate] of vectorScores) {
      const textCandidate = merged.get(memoryId)
      if (!textCandidate) {
        merged.set(memoryId, candidate)
        continue
      }

      merged.set(memoryId, {
        memoryId,
        score:
          candidate.score * MemoryConfig.VECTOR_WEIGHT +
          textCandidate.score * MemoryConfig.TEXT_WEIGHT,
        snippet: textCandidate.snippet,
        matchType: MemoryMatchTypes.HYBRID,
      })
    }

    const mergedCandidates = [...merged.values()]
    if (mergedCandidates.isEmpty) {
      return []
    }

    const memoryIds = mergedCandidates.map((candidate) => candidate.memoryId)
    const memories = this.repository.findMemoriesByIds(memoryIds)
    const memoryMap = new Map(memories.map((memory) => [memory.id, memory]))
    const rankedCandidates = mergedCandidates
      .map((candidate) => {
        const memory = memoryMap.get(candidate.memoryId)
        if (!memory) return null

        return {
          ...candidate,
          score: memoryQueryHelper.applyFreshnessScore(
            candidate.score,
            memoryQueryHelper.calculateFreshnessScore(memory, now),
          ),
        }
      })
      .compact()
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)

    if (rankedCandidates.isEmpty) {
      return []
    }

    this.repository.touchMemories(
      rankedCandidates.map((candidate) => candidate.memoryId),
      now,
    )

    return rankedCandidates
      .map((candidate) => {
        const memory = memoryMap.get(candidate.memoryId)
        if (!memory) return null

        return {
          ...memory,
          score: candidate.score,
          matchType: candidate.matchType,
          snippet: candidate.snippet,
        }
      })
      .compact()
  }
}
export { MemoryQueryService }
