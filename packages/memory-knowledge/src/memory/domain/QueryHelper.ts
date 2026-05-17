import { MemoryConfig, MemoryMatchTypes } from '@velaros/core/constants/storage'
import type { MemoryRecord, MemorySearchResult } from '@velaros/core/types'

/** 用于构建文本命中摘要的原始字段集合。 */
interface TextSnippetSource {
  title: string
  summary: string
  content: string
  tags: string
}

/** 文本或向量搜索阶段产生的统一候选。 */
export interface RankedMemoryCandidate {
  memoryId: string
  score: number
  snippet: string
  matchType: MemorySearchResult['matchType']
}

/**
 * 记忆查询辅助方法。
 *
 * 负责搜索限制归一化、文本/向量分数归一化、时间新鲜度加权和搜索摘要生成。
 */
class MemoryQuery {
  /** 搜索接口的 limit 归一化。 */
  public normalizeSearchLimit(limit: number | undefined): number {
    return (limit ?? MemoryConfig.DEFAULT_SEARCH_LIMIT).clamp(1, MemoryConfig.MAX_SEARCH_LIMIT)
  }

  /** 列表接口的 limit 归一化。 */
  public normalizeListLimit(limit: number | undefined): number {
    return (limit ?? MemoryConfig.DEFAULT_LIST_LIMIT).clamp(1, MemoryConfig.MAX_LIST_LIMIT)
  }

  /** LanceDB cosine distance 转为越大越好的相似度分数。 */
  public normalizeVectorScore(score: number): number {
    return (1 - score / 2).clamp(0, 1)
  }

  /** 根据最近访问时间和更新时间计算新鲜度。 */
  public calculateFreshnessScore(
    memory: Pick<MemoryRecord, 'lastAccessedAt' | 'updatedAt'>,
    now: number
  ): number {
    const accessScore = this.calculateTimeDecayScore(
      memory.lastAccessedAt,
      now,
      MemoryConfig.FRESHNESS_ACCESS_HALF_LIFE_DAYS
    )
    const updateScore = this.calculateTimeDecayScore(
      memory.updatedAt,
      now,
      MemoryConfig.FRESHNESS_UPDATE_HALF_LIFE_DAYS
    )

    // 访问时间代表“最近被用到”，更新时间代表“内容较新”，两者按配置权重合成。
    return (
      accessScore * MemoryConfig.FRESHNESS_ACCESS_WEIGHT +
      updateScore * MemoryConfig.FRESHNESS_UPDATE_WEIGHT
    ).clamp(0, 1)
  }

  /** 用新鲜度轻微调节相关性分数，避免老记忆完全压过近期上下文。 */
  public applyFreshnessScore(score: number, freshnessScore: number): number {
    const multiplier =
      MemoryConfig.FRESHNESS_MIN_SCORE_MULTIPLIER +
      (1 - MemoryConfig.FRESHNESS_MIN_SCORE_MULTIPLIER) * freshnessScore.clamp(0, 1)

    return (score * multiplier).clamp(0, 1)
  }

  /** 将 SQLite bm25 rank 和结果位置合成 0-1 文本分数。 */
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
    // bm25 rank 越小越相关，所以这里反向归一化。
    const bm25Score =
      safeBestRank === safeWorstRank
        ? 1
        : (1 - (safeRank - safeBestRank) / (safeWorstRank - safeBestRank)).clamp(0, 1)
    // 同分或近似同分时，FTS 返回顺序也能提供一点排序信号。
    const positionScore = total <= 1 ? 1 : (1 - position / (total - 1)).clamp(0, 1)

    return (
      bm25Score * MemoryConfig.TEXT_SCORE_BM25_WEIGHT +
      positionScore * MemoryConfig.TEXT_SCORE_POSITION_WEIGHT
    ).clamp(0, 1)
  }

  /** 构造文本搜索摘要，优先截取包含搜索词的字段。 */
  public buildTextMatchSnippet(query: string, source: TextSnippetSource): string {
    const terms = this.extractSearchTerms(query)
    const fields = [
      source.title.trim(),
      source.summary.trim(),
      source.content.trim(),
      source.tags.trim(),
    ].filter((value) => !value.isBlank)

    const matchedField = fields.find((value) => this.containsAnySearchTerm(value, terms))
    const fallbackField = [
      source.summary.trim(),
      source.content.trim(),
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

  /** 计算两个向量的 cosine similarity，作为 rerank 或调试用通用方法。 */
  public cosineSimilarity(left: number[], right: number[]): number {
    if (left.isEmpty || right.isEmpty || left.length !== right.length) return 0

    let dot = 0
    let leftNorm = 0
    let rightNorm = 0

    for (let index = 0; index < left.length; index++) {
      // 同一次循环累积点积和两个向量范数，减少额外遍历。
      dot += left[index] * right[index]
      leftNorm += left[index] * left[index]
      rightNorm += right[index] * right[index]
    }

    const denominator = Math.sqrt(leftNorm * rightNorm)
    return denominator === 0 ? 0 : dot / denominator
  }

  /** 将最近记忆包装成搜索结果，用于空 query 或 recent 模式。 */
  public buildRecentMemoryResult(memory: MemoryRecord, now: number = Date.now()): MemorySearchResult {
    return {
      ...memory,
      score: this.calculateFreshnessScore(memory, now),
      matchType: MemoryMatchTypes.RECENT,
      snippet: memory.summary.isBlank ? memory.content.truncate(160) : memory.summary,
    }
  }

  /** 从用户查询中抽取去重后的搜索词。 */
  private extractSearchTerms(query: string): string[] {
    return query
      .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
      .trim()
      .split(/\s+/)
      .map((term) => term.trim().toLowerCase())
      .filter((term) => !term.isBlank)
      .unique()
  }

  /** 判断字段是否包含任一搜索词。 */
  private containsAnySearchTerm(value: string, terms: string[]): boolean {
    if (terms.isEmpty) return false

    const normalizedValue = value.toLowerCase()
    return terms.some((term) => normalizedValue.includes(term))
  }

  /** 围绕第一个命中词截取摘要，必要时加省略号。 */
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

    // 命中词前保留一小段上下文，读搜索结果时更容易判断为什么命中。
    const start = Math.max(0, firstMatchIndex - MemoryConfig.TEXT_SNIPPET_CONTEXT_CHARS)
    const end = Math.min(value.length, start + MemoryConfig.TEXT_SNIPPET_LENGTH)
    const slice = value.slice(start, end).trim()

    return [start > 0 ? '…' : '', slice, end < value.length ? '…' : ''].join('')
  }

  /** 半衰期时间衰减：越近期越接近 1，越久远指数下降。 */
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

const memoryQueryHelper = new MemoryQuery()

export { MemoryQuery, memoryQueryHelper }
export { MemoryQuery as MemoryQueryHelper }
