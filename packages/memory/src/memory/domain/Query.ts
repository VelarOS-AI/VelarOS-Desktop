import { MemoryConfig, MemoryMatchTypes } from '@velaros/core/constants/storage'
import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import { GLOBAL_MEMORY_SCOPE } from '@velaros/core/memory/memoryScope'
import type {
  MemoryListOptions,
  MemoryRecord,
  MemorySearchOptions,
  MemorySearchResult,
  SessionLineageContext,
} from '@velaros/core/types'
import { normalizeSessionLineageIdList } from '@velaros/core/utils/sessionLineage'

import {
  type HybridCandidate,
  mergeHybridCandidates,
} from '../../shared'
import { logVectorFailureOnce } from '../../VectorFailureLog'
import type { Embeddings } from '../storage'
import type { MemoryRepo } from '../storage'
import type { MemoryVectors } from '../storage'

import { memoryQueryHelper, type RankedMemoryCandidate } from './QueryHelper'

const log = logRuntime.tag('MemoryQuery')
const MemoryAccessTouchThrottleMs = 60_000

/**
 * 记忆查询服务。
 *
 * 搜索采用混合策略：SQLite FTS 文本召回 + LanceDB 向量召回，再按权重和新鲜度合并排序。
 * 向量搜索失败时会降级为纯文本结果。
 */
export class MemoryQuery {
  private readonly lastTouchedAtByMemoryId = new Map<string, number>()

  constructor(
    private readonly repository: MemoryRepo,
    private readonly embeddingService: Embeddings,
    private readonly memoryVectors: MemoryVectors
  ) {}

  /** 获取记忆并更新时间戳。 */
  public async getMemory(id: string): Promise<MemoryRecord> {
    const memory = this.repository.findMemoryById(id)
    if (!memory) {
      throw new AppError('NOT_FOUND', `未找到记忆：${id}`)
    }

    this.touchMemories([id], Date.now())
    return memory
  }

  /** 列出记忆，limit 在 helper 中统一限制。 */
  public async listMemories(options: MemoryListOptions = {}): Promise<MemoryRecord[]> {
    return this.repository.listMemories({
      ...options,
      limit: memoryQueryHelper.normalizeListLimit(options.limit),
    })
  }

  /**
   * 搜索记忆。
   *
   * 空 query 返回最近/最活跃记忆；非空 query 先做文本召回，再尝试向量召回并合并。
   */
  public async searchMemories(
    query: string,
    options: MemorySearchOptions = {}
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
      limit * MemoryConfig.TEXT_CANDIDATE_MULTIPLIER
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
        textMatches.length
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
        MemoryConfig.VECTOR_FILTER_MEMORY_ID_LIMIT
      )

      if (candidateMemoryIds.isEmpty) return this.buildResults(limit, textScores, vectorScores, now, options)

      // 先用 SQLite 找出当前 embedding runtime 下可搜索的记忆 id，再去 LanceDB 做向量召回。
      const queryVector = await this.embeddingService.embedText(query)
      const candidates = await this.memoryVectors.searchSimilarChunks(queryVector, {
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
      // arch-guard:silent-catch-ok 向量失败由 logVectorFailureOnce 去重记录，并降级文本召回。
      logVectorFailureOnce(log, 'memory-query', 'vector search fallback to text', error)
      vectorScores = new Map()
    }

    return this.buildResults(limit, textScores, vectorScores, now, options)
  }

  /**
   * 合并文本和向量候选。
   *
   * 同一记忆同时命中文本和向量时标记为 HYBRID，并按配置权重融合分数；
   * 最后再乘以新鲜度系数。
   */
  private buildResults(
    limit: number,
    textScores: Map<string, RankedMemoryCandidate>,
    vectorScores: Map<string, RankedMemoryCandidate>,
    now: number,
    options: MemorySearchOptions
  ): MemorySearchResult[] {
    const merged = this.mergeCandidates(textScores, vectorScores)

    const mergedCandidates = [...merged.values()]
    if (mergedCandidates.isEmpty) return []

    const memoryIds = mergedCandidates.map((candidate) => candidate.memoryId)
    const memories = this.repository.findMemoriesByIds(memoryIds)
    const memoryMap = new Map(
      memories
        .filter((memory) => this.isVisibleForSessionLineage(memory, options.sessionLineage))
        .filter((memory) => this.isVisibleForScope(memory, options.scope))
        .filter((memory) => this.isVisibleForFolder(memory, options.sourceSessionIds))
        .map((memory) => [memory.id, memory])
    )
    const rankedCandidates = mergedCandidates
      .map((candidate) => {
        const memory = memoryMap.get(candidate.memoryId)
        if (!memory) return null

        return {
          ...candidate,
          score: memoryQueryHelper.applyFreshnessScore(
            candidate.score,
            memoryQueryHelper.calculateFreshnessScore(memory, now)
          ),
        }
      })
      .compact()
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)

    if (rankedCandidates.isEmpty) return []

    this.touchMemories(
      rankedCandidates.map((candidate) => candidate.memoryId),
      now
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

  private mergeCandidates(
    textScores: Map<string, RankedMemoryCandidate>,
    vectorScores: Map<string, RankedMemoryCandidate>
  ): Map<string, RankedMemoryCandidate> {
    const toHybridCandidate = (
      memoryId: string,
      candidate: RankedMemoryCandidate
    ): HybridCandidate => ({
      id: memoryId,
      score: candidate.score,
      snippet: candidate.snippet,
      matchType: candidate.matchType,
    })
    const merged = mergeHybridCandidates(
      new Map([...textScores].map(([memoryId, candidate]) => [memoryId, toHybridCandidate(memoryId, candidate)])),
      new Map([...vectorScores].map(([memoryId, candidate]) => [memoryId, toHybridCandidate(memoryId, candidate)]))
    )

    return new Map(
      [...merged].map(([memoryId, candidate]) => [
        memoryId,
        {
          memoryId,
          score: candidate.score,
          snippet: candidate.snippet,
          matchType: candidate.matchType as RankedMemoryCandidate['matchType'],
        },
      ])
    )
  }

  private isVisibleForSessionLineage(
    memory: MemoryRecord,
    lineage: LooseOptional<SessionLineageContext>
  ): boolean {
    const activeLineage = toNullable(lineage)
    const sessionId = activeLineage?.sessionId?.trim()
    if (!activeLineage || !sessionId) return true

    const metadata = memory.metadata as Record<string, unknown>
    const sourceSessionId =
      trimmedStringOrEmpty(metadata.sourceSessionId) || trimmedStringOrEmpty(metadata.sessionId)
    if (sourceSessionId !== sessionId) return true

    const memoryLineage = isObject(metadata.sessionLineage)
      ? (metadata.sessionLineage as Record<string, unknown>)
      : null
    if (!memoryLineage) return true

    const visibleBranchIds = new Set(
      normalizeSessionLineageIdList(activeLineage.visibleBranchIds, activeLineage.activeBranchId)
    )
    const memoryBranchId = trimmedStringOrEmpty(memoryLineage.branchId)
    if (memoryBranchId && visibleBranchIds.size > 0 && !visibleBranchIds.has(memoryBranchId)) return false

    const cutoffTimestamp = numberOrNull(activeLineage.cutoffTimestamp)
    if (isPositiveNumber(cutoffTimestamp)) return Math.max(memory.createdAt, memory.updatedAt) <= cutoffTimestamp

    return true
  }

  /**
   * 空间作用域可见性：只召回 scope 匹配当前空间实体 + `global` 的记忆。
   * 未指定 scope（记忆管理页/全局浏览等不经空间派生的入口）时不设限，返回全部。
   */
  private isVisibleForScope(memory: MemoryRecord, scope: LooseOptional<string>): boolean {
    const normalizedScope = scope?.trim()
    if (!normalizedScope) return true

    const memoryScope = trimmedStringOrEmpty(
      (memory.metadata as Record<string, unknown>).scope
    )
    if (memoryScope === GLOBAL_MEMORY_SCOPE) return true
    return memoryScope === normalizedScope
  }

  /**
   * 文件夹作用域可见性：只召回本文件夹成员会话产出的记忆（sourceSessionId ∈ 会话集）+ 全局类型。
   * 未指定会话集时不设限。
   */
  private isVisibleForFolder(
    memory: MemoryRecord,
    sourceSessionIds: LooseOptional<readonly string[]>
  ): boolean {
    if (!sourceSessionIds || sourceSessionIds.length === 0) return true

    const metadata = memory.metadata as Record<string, unknown>
    if (trimmedStringOrEmpty(metadata.scope) === GLOBAL_MEMORY_SCOPE) return true

    const memorySessionId =
      trimmedStringOrEmpty(metadata.sourceSessionId) || trimmedStringOrEmpty(metadata.sessionId)
    return sourceSessionIds.includes(memorySessionId)
  }

  private touchMemories(memoryIds: string[], now: number): void {
    const touchableIds = memoryIds.filter((id) => {
      const lastTouchedAt = this.lastTouchedAtByMemoryId.get(id) ?? 0
      return now - lastTouchedAt >= MemoryAccessTouchThrottleMs
    })
    if (touchableIds.isEmpty) return

    this.repository.touchMemories(touchableIds, now)
    touchableIds.forEach((id) => this.lastTouchedAtByMemoryId.set(id, now))
  }
}
