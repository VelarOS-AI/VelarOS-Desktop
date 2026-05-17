import { MemoryConfig, MemoryMatchTypes } from '@velaros/core/constants/storage'
import type { KnowledgeRecord, KnowledgeSearchResult } from '@velaros/core/types'

/** 构建文本命中摘要需要的字段集合。 */
interface TextSnippetSource {
  title: string
  summary: string
  content: string
  path: string
  tags: string
}

/** 搜索召回阶段产生的统一候选。 */
export interface RankedKnowledgeCandidate {
  documentId: string
  score: number
  snippet: string
  matchType: KnowledgeSearchResult['matchType']
}

/**
 * 知识查询辅助方法。
 *
 * 负责分数归一化、新鲜度加权、摘要截取和最近文档结果构造。
 */
class KnowledgeQuery {
  /** 规范化搜索 limit，避免调用方传入过大或非法数量。 */
  public normalizeSearchLimit(limit: number | undefined): number {
    return (limit ?? MemoryConfig.DEFAULT_SEARCH_LIMIT).clamp(1, MemoryConfig.MAX_SEARCH_LIMIT)
  }

  /** LanceDB cosine distance 转成越大越相关的 0-1 分数。 */
  public normalizeVectorScore(score: number): number {
    return (1 - score / 2).clamp(0, 1)
  }

  /** 将 SQLite bm25 rank 和列表位置合成文本相关性分数。 */
  public normalizeTextScore(
    rank: number,
    bestRank: number,
    worstRank: number,
    position: number,
    total: number
  ): number {
    const safeBestRank = Number.isFinite(bestRank) ? bestRank : rank
    const safeWorstRank = Number.isFinite(worstRank) ? worstRank : rank
    const safeRank = Number.isFinite(rank) ? rank : safeWorstRank
    // FTS bm25 rank 越小代表越相关，这里反向归一化。
    const bm25Score =
      safeBestRank === safeWorstRank
        ? 1
        : (1 - (safeRank - safeBestRank) / (safeWorstRank - safeBestRank)).clamp(0, 1)
    const positionScore = total <= 1 ? 1 : (1 - position / (total - 1)).clamp(0, 1)

    return (
      bm25Score * MemoryConfig.TEXT_SCORE_BM25_WEIGHT +
      positionScore * MemoryConfig.TEXT_SCORE_POSITION_WEIGHT
    ).clamp(0, 1)
  }

  /** 根据访问时间和更新时间计算新鲜度。 */
  public calculateFreshnessScore(
    knowledge: Pick<KnowledgeRecord, 'lastAccessedAt' | 'updatedAt'>,
    now: number
  ): number {
    const accessScore = this.calculateTimeDecayScore(
      knowledge.lastAccessedAt,
      now,
      MemoryConfig.FRESHNESS_ACCESS_HALF_LIFE_DAYS
    )
    const updateScore = this.calculateTimeDecayScore(
      knowledge.updatedAt,
      now,
      MemoryConfig.FRESHNESS_UPDATE_HALF_LIFE_DAYS
    )

    // “被用过”和“被更新过”都说明文档可能更贴近当前任务。
    return (
      accessScore * MemoryConfig.FRESHNESS_ACCESS_WEIGHT +
      updateScore * MemoryConfig.FRESHNESS_UPDATE_WEIGHT
    ).clamp(0, 1)
  }

  /** 用新鲜度对相关性做温和折扣，避免久远知识长期霸榜。 */
  public applyFreshnessScore(score: number, freshnessScore: number): number {
    const multiplier =
      MemoryConfig.FRESHNESS_MIN_SCORE_MULTIPLIER +
      (1 - MemoryConfig.FRESHNESS_MIN_SCORE_MULTIPLIER) * freshnessScore.clamp(0, 1)

    return (score * multiplier).clamp(0, 1)
  }

  /** 生成文本命中的摘要，优先围绕命中词截取。 */
  public buildTextMatchSnippet(query: string, source: TextSnippetSource): string {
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
      return source.summary.isBlank
        ? source.content.truncate(MemoryConfig.TEXT_SNIPPET_LENGTH)
        : source.summary
    }

    return this.trimSnippetAroundMatch(matchedField ?? fallbackField ?? '', terms)
  }

  /** 构造最近文档搜索结果。 */
  public buildRecentKnowledgeResult(
    knowledge: KnowledgeRecord,
    now: number = Date.now()
  ): KnowledgeSearchResult {
    return {
      ...knowledge,
      score: this.calculateFreshnessScore(knowledge, now),
      matchType: MemoryMatchTypes.RECENT,
      snippet: knowledge.summary.isBlank ? knowledge.content.truncate(160) : knowledge.summary,
    }
  }

  /** 抽取查询词；知识搜索保留 /，方便路径片段参与匹配。 */
  private extractSearchTerms(query: string): string[] {
    return query
      .replace(/[^\p{L}\p{N}\s/_-]/gu, ' ')
      .trim()
      .split(/\s+/)
      .map((term) => term.trim().toLowerCase())
      .filter((term) => !term.isBlank)
      .unique()
  }

  /** 判断字段是否包含任一查询词。 */
  private containsAnySearchTerm(value: string, terms: string[]): boolean {
    if (terms.isEmpty) return false

    const normalizedValue = value.toLowerCase()
    return terms.some((term) => normalizedValue.includes(term))
  }

  /** 围绕第一处命中截取摘要，保留少量上下文。 */
  private trimSnippetAroundMatch(value: string, terms: string[]): string {
    if (value.length <= MemoryConfig.TEXT_SNIPPET_LENGTH) {
      return value
    }

    const normalizedValue = value.toLowerCase()
    const firstMatchIndex = terms
      .map((term) => normalizedValue.indexOf(term))
      .filter((index) => index >= 0)
      .sort((left, right) => left - right).first

    if (typeof firstMatchIndex !== 'number') {
      return value.truncate(MemoryConfig.TEXT_SNIPPET_LENGTH)
    }

    // 起点向前挪一点，结果里能看到命中词前后的语义。
    const start = Math.max(0, firstMatchIndex - MemoryConfig.TEXT_SNIPPET_CONTEXT_CHARS)
    const end = Math.min(value.length, start + MemoryConfig.TEXT_SNIPPET_LENGTH)
    const slice = value.slice(start, end).trim()

    return [start > 0 ? '…' : '', slice, end < value.length ? '…' : ''].join('')
  }

  /** 半衰期时间衰减函数。 */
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

const knowledgeQueryHelper = new KnowledgeQuery()

export { KnowledgeQuery, knowledgeQueryHelper }
export { KnowledgeQuery as KnowledgeQueryHelper }
