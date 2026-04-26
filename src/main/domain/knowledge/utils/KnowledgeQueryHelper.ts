import {
  MemoryConfig,
  MemoryMatchTypes,
} from '@shared/constants/storage'
import type {
  KnowledgeRecord,
  KnowledgeSearchResult,
} from '../KnowledgeTypes'

interface TextSnippetSource {
  title: string
  summary: string
  content: string
  path: string
  tags: string
}

export interface RankedKnowledgeCandidate {
  documentId: string
  score: number
  snippet: string
  matchType: KnowledgeSearchResult['matchType']
}

class KnowledgeQueryHelper {
  normalizeSearchLimit(limit: number | undefined): number {
    return (limit ?? MemoryConfig.DEFAULT_SEARCH_LIMIT).clamp(1, MemoryConfig.MAX_SEARCH_LIMIT)
  }

  normalizeVectorScore(score: number): number {
    return (1 - (score / 2)).clamp(0, 1)
  }

  normalizeTextScore(
    rank: number,
    bestRank: number,
    worstRank: number,
    position: number,
    total: number,
  ): number {
    const safeBestRank = Number.isFinite(bestRank) ? bestRank : rank
    const safeWorstRank = Number.isFinite(worstRank) ? worstRank : rank
    const safeRank = Number.isFinite(rank) ? rank : safeWorstRank
    const bm25Score = safeBestRank === safeWorstRank
      ? 1
      : (1 - ((safeRank - safeBestRank) / (safeWorstRank - safeBestRank))).clamp(0, 1)
    const positionScore = total <= 1
      ? 1
      : (1 - (position / (total - 1))).clamp(0, 1)

    return (
      bm25Score * MemoryConfig.TEXT_SCORE_BM25_WEIGHT +
      positionScore * MemoryConfig.TEXT_SCORE_POSITION_WEIGHT
    ).clamp(0, 1)
  }

  calculateFreshnessScore(
    knowledge: Pick<KnowledgeRecord, 'lastAccessedAt' | 'updatedAt'>,
    now: number,
  ): number {
    const accessScore = this.calculateTimeDecayScore(
      knowledge.lastAccessedAt,
      now,
      MemoryConfig.FRESHNESS_ACCESS_HALF_LIFE_DAYS,
    )
    const updateScore = this.calculateTimeDecayScore(
      knowledge.updatedAt,
      now,
      MemoryConfig.FRESHNESS_UPDATE_HALF_LIFE_DAYS,
    )

    return (
      accessScore * MemoryConfig.FRESHNESS_ACCESS_WEIGHT +
      updateScore * MemoryConfig.FRESHNESS_UPDATE_WEIGHT
    ).clamp(0, 1)
  }

  applyFreshnessScore(score: number, freshnessScore: number): number {
    const multiplier =
      MemoryConfig.FRESHNESS_MIN_SCORE_MULTIPLIER +
      (1 - MemoryConfig.FRESHNESS_MIN_SCORE_MULTIPLIER) * freshnessScore.clamp(0, 1)

    return (score * multiplier).clamp(0, 1)
  }

  buildTextMatchSnippet(query: string, source: TextSnippetSource): string {
    const terms = this.extractSearchTerms(query)
    const fields = [
      source.title.trim(),
      source.summary.trim(),
      source.content.trim(),
      source.path.trim(),
      source.tags.trim(),
    ].filter((value) => !value.isBlank)

    const matchedField = fields.find((value) => this.containsAnySearchTerm(value, terms))
    const fallbackField = [
      source.summary.trim(),
      source.content.trim(),
      source.path.trim(),
      source.title.trim(),
      source.tags.trim(),
    ].find((value) => !value.isBlank)

    if (!matchedField && !fallbackField) {
      return source.summary.isBlank ? source.content.truncate(MemoryConfig.TEXT_SNIPPET_LENGTH) : source.summary
    }

    return this.trimSnippetAroundMatch(matchedField ?? fallbackField ?? '', terms)
  }

  buildRecentKnowledgeResult(
    knowledge: KnowledgeRecord,
    now: number = Date.now(),
  ): KnowledgeSearchResult {
    return {
      ...knowledge,
      score: this.calculateFreshnessScore(knowledge, now),
      matchType: MemoryMatchTypes.RECENT,
      snippet: knowledge.summary.isBlank ? knowledge.content.truncate(160) : knowledge.summary,
    }
  }

  private extractSearchTerms(query: string): string[] {
    return query
      .replace(/[^\p{L}\p{N}\s/_-]/gu, ' ')
      .trim()
      .split(/\s+/)
      .map((term) => term.trim().toLowerCase())
      .filter((term) => !term.isBlank)
      .unique()
  }

  private containsAnySearchTerm(value: string, terms: string[]): boolean {
    if (terms.isEmpty) return false

    const normalizedValue = value.toLowerCase()
    return terms.some((term) => normalizedValue.includes(term))
  }

  private trimSnippetAroundMatch(value: string, terms: string[]): string {
    if (value.length <= MemoryConfig.TEXT_SNIPPET_LENGTH) {
      return value
    }

    const normalizedValue = value.toLowerCase()
    const firstMatchIndex = terms
      .map((term) => normalizedValue.indexOf(term))
      .filter((index) => index >= 0)
      .sort((left, right) => left - right)
      .first

    if (typeof firstMatchIndex !== 'number') {
      return value.truncate(MemoryConfig.TEXT_SNIPPET_LENGTH)
    }

    const start = Math.max(0, firstMatchIndex - MemoryConfig.TEXT_SNIPPET_CONTEXT_CHARS)
    const end = Math.min(value.length, start + MemoryConfig.TEXT_SNIPPET_LENGTH)
    const slice = value.slice(start, end).trim()

    return [
      start > 0 ? '…' : '',
      slice,
      end < value.length ? '…' : '',
    ].join('')
  }

  private calculateTimeDecayScore(timestamp: number, now: number, halfLifeDays: number): number {
    if (!Number.isFinite(timestamp) || timestamp <= 0) {
      return 0
    }

    const ageMs = Math.max(0, now - timestamp)
    const halfLifeMs = halfLifeDays * 24 * 60 * 60 * 1000
    if (halfLifeMs <= 0) {
      return 0
    }

    return Math.exp((-Math.LN2 * ageMs) / halfLifeMs).clamp(0, 1)
  }
}

const knowledgeQueryHelper = new KnowledgeQueryHelper()

export { KnowledgeQueryHelper, knowledgeQueryHelper }
