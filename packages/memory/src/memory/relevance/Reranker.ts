import { AppError } from '@velaros/core/error'
import { logRuntime } from '@velaros/core/logger'
import type { MemorySearchResult } from '@velaros/core/types'

const log = logRuntime.tag('MemoryRerank')

const DefaultMaxSelected = 8
const DefaultMinCandidatesToRerank = 2
const DefaultManifestSummaryMaxChars = 200

/** 注入给 reranker 的相关性选择输入。 */
export interface MemoryRelevanceSelectInput {
  /** 已 trim 的用户查询。 */
  query: string
  /** 候选清单文本，每行 `<id> | <title> — <summary>`，供模型按相关性挑选。 */
  manifest: string
  /** 候选记忆 id 全集，用于调用方校验模型返回。 */
  candidateIds: readonly string[]
  /** 最近使用过的工具名，用于过滤“正在用的工具的用法文档”这类噪声。 */
  recentTools: readonly string[]
  /** 透传的中止信号。 */
  signal: AbortSignal
}

/**
 * 相关性选择器：返回模型选中的记忆 id（按相关性排序）。
 *
 * 设计成注入式，使本包不直接依赖 model-runtime；具体的模型调用由宿主在
 * `src/main/memory` 用 `ModelRequestService` 实现并注入，纯逻辑可独立单测。
 */
export type MemorySelectFn = (input: MemoryRelevanceSelectInput) => Promise<string[]>

export interface MemoryRelevanceRerankOptions {
  recentTools?: readonly string[]
  signal?: AbortSignal
  /** 最终返回上限；默认不截断（返回全部候选）。 */
  limit?: number
}

interface MemoryRelevanceRerankerConfig {
  /** 模型最多前置多少条选中项。 */
  maxSelected?: number
  /** 候选少于该数量时跳过 LLM 重排，直接返回原序。 */
  minCandidatesToRerank?: number
  /** manifest 中单条摘要的最大字符数。 */
  manifestSummaryMaxChars?: number
}

/**
 * 记忆相关性重排器。
 *
 * 在向量 / 文本混合召回结果之上叠加一层轻量 LLM 相关性选择（借鉴真实 Claude Code
 * 的 findRelevantMemories）：把模型判定相关的记忆按相关性顺序前置，未选中的保持
 * 原序后置，再截断到 limit。任何失败、中止或空选择都安全降级为原始召回顺序，
 * 因此对调用方而言只会“更准”，不会“更差”。
 */
export class MemoryRelevanceReranker {
  private readonly maxSelected: number
  private readonly minCandidatesToRerank: number
  private readonly manifestSummaryMaxChars: number

  constructor(
    private readonly select: MemorySelectFn,
    config: MemoryRelevanceRerankerConfig = {}
  ) {
    this.maxSelected = config.maxSelected ?? DefaultMaxSelected
    this.minCandidatesToRerank = config.minCandidatesToRerank ?? DefaultMinCandidatesToRerank
    this.manifestSummaryMaxChars =
      config.manifestSummaryMaxChars ?? DefaultManifestSummaryMaxChars
  }

  public async rerank(
    query: string,
    candidates: readonly MemorySearchResult[],
    options: MemoryRelevanceRerankOptions = {}
  ): Promise<MemorySearchResult[]> {
    const limit = isPositiveNumber(options.limit) ? options.limit : candidates.length
    const trimmedQuery = query.trim()

    if (trimmedQuery.isBlank || candidates.length < this.minCandidatesToRerank) return candidates.slice(0, limit)

    const signal = options.signal ?? new AbortController().signal

    try {
      const selectedIds = await this.select({
        query: trimmedQuery,
        manifest: this.buildManifest(candidates),
        candidateIds: candidates.map((candidate) => candidate.id),
        recentTools: options.recentTools ?? [],
        signal,
      })
      const reranked = this.applySelection(candidates, selectedIds, limit)
      // 召回形态遥测：观测候选量、模型选中量与最终返回量，便于评估召回质量与调参。
      log.debug('memory relevance rerank applied', {
        candidateCount: candidates.length,
        selectedCount: selectedIds.length,
        returnedCount: reranked.length,
      })
      return reranked
    } catch (error) {
      // 相关性重排是“锦上添花”，失败必须降级而不是让记忆召回整体失败。
      log.debug('memory relevance rerank failed; falling back to original order', {
        error: AppError.getMessage(error),
      })
      return candidates.slice(0, limit)
    }
  }

  private buildManifest(candidates: readonly MemorySearchResult[]): string {
    return candidates
      .map((candidate) => {
        const summary = (candidate.summary || candidate.snippet || candidate.content || '')
          .replace(/\s+/g, ' ')
          .trim()
        const truncated =
          summary.length > this.manifestSummaryMaxChars
            ? `${summary.slice(0, this.manifestSummaryMaxChars - 1)}…`
            : summary
        return `${candidate.id} | ${candidate.title}${truncated ? ` — ${truncated}` : ''}`
      })
      .join('\n')
  }

  private applySelection(
    candidates: readonly MemorySearchResult[],
    selectedIds: readonly string[],
    limit: number
  ): MemorySearchResult[] {
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]))
    const seen = new Set<string>()
    const selected: MemorySearchResult[] = []

    for (const id of selectedIds) {
      if (selected.length >= this.maxSelected) break
      const memory = byId.get(id)
      if (memory && !seen.has(id)) {
        seen.add(id)
        selected.push(memory)
      }
    }

    if (selected.isEmpty) return candidates.slice(0, limit)

    const remaining = candidates.filter((candidate) => !seen.has(candidate.id))
    return [...selected, ...remaining].slice(0, limit)
  }
}
