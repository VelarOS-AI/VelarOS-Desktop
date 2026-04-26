import { MemoryConfig, MemoryMatchTypes } from '@shared/constants/storage'
import { AppError } from '@shared/error'
import type {
  EmbeddingService,
} from '../../storage/memory/EmbeddingService'
import type { KnowledgeRepository } from '../../storage/knowledge/KnowledgeRepository'
import type { KnowledgeVectorStore } from '../../storage/knowledge/KnowledgeVectorStore'
import type {
  KnowledgeRecord,
  KnowledgeSearchOptions,
  KnowledgeSearchResult,
} from './KnowledgeTypes'
import {
  knowledgeQueryHelper,
  type RankedKnowledgeCandidate,
} from './utils/KnowledgeQueryHelper'

const log = Log.tag('KnowledgeQueryService')

class KnowledgeQueryService {
  constructor(
    private readonly repository: KnowledgeRepository,
    private readonly embeddingService: EmbeddingService,
    private readonly vectorStore: KnowledgeVectorStore,
  ) {}

  async searchKnowledge(
    query: string,
    options: KnowledgeSearchOptions,
  ): Promise<KnowledgeSearchResult[]> {
    if (options.workspaceRoot.isBlank) {
      throw new AppError('VALIDATION', '搜索知识文档时必须提供 workspaceRoot')
    }

    const limit = knowledgeQueryHelper.normalizeSearchLimit(options.limit)
    const now = Date.now()

    if (query.isBlank) {
      return this.repository
        .listKnowledgeByWorkspaceRoot(options.workspaceRoot, options.sourceKinds)
        .filter((knowledge) =>
          !options.documentIds?.length || options.documentIds.includes(knowledge.id)
        )
        .slice(0, limit)
        .map((knowledge) => knowledgeQueryHelper.buildRecentKnowledgeResult(knowledge, now))
    }

    const textMatches = this.repository.searchText(
      query,
      options,
      limit * MemoryConfig.TEXT_CANDIDATE_MULTIPLIER,
    )
    const textScores = new Map<string, RankedKnowledgeCandidate>()
    const bestTextRank = textMatches.first?.rank ?? 0
    const worstTextRank = textMatches.last?.rank ?? bestTextRank

    textMatches.forEach((match, index) => {
      const score = knowledgeQueryHelper.normalizeTextScore(
        match.rank,
        bestTextRank,
        worstTextRank,
        index,
        textMatches.length,
      )
      const existing = textScores.get(match.document_id)
      if (existing && existing.score >= score) return

      textScores.set(match.document_id, {
        documentId: match.document_id,
        score,
        snippet: knowledgeQueryHelper.buildTextMatchSnippet(query, {
          title: match.title,
          summary: match.summary,
          content: match.content,
          path: match.path,
          tags: match.tags,
        }),
        matchType: MemoryMatchTypes.TEXT,
      })
    })

    let vectorScores = new Map<string, RankedKnowledgeCandidate>()

    try {
      const embeddingRuntime = this.embeddingService.getRuntimeSelection()
      const candidateIds = this.repository.listVectorSearchCandidateIds(
        options.workspaceRoot,
        embeddingRuntime,
        options,
        MemoryConfig.VECTOR_FILTER_MEMORY_ID_LIMIT,
      )

      if (!candidateIds.isEmpty) {
        const queryVector = await this.embeddingService.embedText(query)
        const candidates = await this.vectorStore.searchSimilarChunks(queryVector, {
          workspaceRoot: options.workspaceRoot,
          documentIds: candidateIds,
          limit: limit * MemoryConfig.VECTOR_CANDIDATE_MULTIPLIER,
        })

        for (const candidate of candidates) {
          const score = knowledgeQueryHelper.normalizeVectorScore(candidate.distance)
          const existing = vectorScores.get(candidate.documentId)

          if (existing && existing.score >= score) continue
          vectorScores.set(candidate.documentId, {
            documentId: candidate.documentId,
            score,
            snippet: candidate.content.truncate(180),
            matchType: MemoryMatchTypes.VECTOR,
          })
        }
      }
    } catch (error) {
      log.warn('knowledge vector search fallback to text', error)
      vectorScores = new Map()
    }

    return this.buildResults(limit, options, textScores, vectorScores, now)
  }

  private buildResults(
    limit: number,
    options: KnowledgeSearchOptions,
    textScores: Map<string, RankedKnowledgeCandidate>,
    vectorScores: Map<string, RankedKnowledgeCandidate>,
    now: number,
  ): KnowledgeSearchResult[] {
    const merged = new Map<string, RankedKnowledgeCandidate>()

    for (const [documentId, candidate] of textScores) {
      merged.set(documentId, candidate)
    }

    for (const [documentId, candidate] of vectorScores) {
      const textCandidate = merged.get(documentId)
      if (!textCandidate) {
        merged.set(documentId, candidate)
        continue
      }

      merged.set(documentId, {
        documentId,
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

    const knowledgeIds = mergedCandidates.map((candidate) => candidate.documentId)
    const documents = this.repository.findKnowledgeByIds(knowledgeIds)
    const documentMap = new Map(documents.map((document) => [document.id, document]))
    const rankedCandidates = mergedCandidates
      .map((candidate) => {
        const document = documentMap.get(candidate.documentId)
        if (!document) return null

        return {
          ...candidate,
          score: this.applyPathHintBoost(
            this.applySymbolHintBoost(
              this.applySourceKindBoost(
                knowledgeQueryHelper.applyFreshnessScore(
                  candidate.score,
                  knowledgeQueryHelper.calculateFreshnessScore(document, now),
                ),
                document,
                options.sourceKinds ?? [],
              ),
              document,
              options.symbolHints ?? [],
            ),
            document,
            options.pathHints ?? [],
          ),
        }
      })
      .compact()
      .sort((left, right) => right.score - left.score)
      .slice(0, limit)

    if (rankedCandidates.isEmpty) {
      return []
    }

    this.repository.touchKnowledge(
      rankedCandidates.map((candidate) => candidate.documentId),
      now,
    )

    return rankedCandidates
      .map((candidate) => {
        const document = documentMap.get(candidate.documentId)
        if (!document) return null

        return {
          ...document,
          score: candidate.score,
          matchType: candidate.matchType,
          snippet: candidate.snippet,
        }
      })
      .compact()
  }

  private applyPathHintBoost(
    score: number,
    knowledge: KnowledgeRecord,
    pathHints: string[],
  ): number {
    if (pathHints.isEmpty) {
      return score
    }

    const normalizedPath = knowledge.path.toLowerCase()
    let boost = 0

    for (const hint of pathHints) {
      const normalizedHint = hint.trim().toLowerCase().replace(/^\.?\//, '')
      if (normalizedHint.isBlank) continue

      if (normalizedPath === normalizedHint) {
        boost = Math.max(boost, 0.18)
        continue
      }

      if (normalizedPath.includes(normalizedHint) || normalizedPath.includes(normalizedHint.split('/').last ?? normalizedHint)) {
        boost = Math.max(boost, 0.08)
      }
    }

    return (score + boost).clamp(0, 1)
  }

  private applySymbolHintBoost(
    score: number,
    knowledge: KnowledgeRecord,
    symbolHints: string[],
  ): number {
    if (knowledge.sourceKind !== 'code' || symbolHints.isEmpty) {
      return score
    }

    const normalizedTags = knowledge.tags.map((tag) => tag.toLowerCase())
    let boost = 0

    for (const hint of symbolHints) {
      const normalizedHint = hint.trim().toLowerCase()
      if (normalizedHint.isBlank) continue

      if (normalizedTags.some((tag) => tag === normalizedHint || tag.endsWith(`:${normalizedHint}`))) {
        boost = Math.max(boost, 0.18)
        continue
      }

      if (normalizedTags.some((tag) => tag.includes(normalizedHint))) {
        boost = Math.max(boost, 0.08)
      }
    }

    return (score + boost).clamp(0, 1)
  }

  private applySourceKindBoost(
    score: number,
    knowledge: KnowledgeRecord,
    requestedSourceKinds: KnowledgeSearchOptions['sourceKinds'],
  ): number {
    if (!requestedSourceKinds?.length) {
      return score
    }

    return requestedSourceKinds.includes(knowledge.sourceKind)
      ? (score + 0.02).clamp(0, 1)
      : score
  }
}

export { KnowledgeQueryService }
