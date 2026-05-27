import { z } from 'zod'

import {
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { VelaTool } from '../../ToolTypes'

import { normalizeSnippet, truncateText } from './Helpers'
import {
  getCachedSource,
  normalizeUrlForDedup,
  pruneSourceCache,
  saveCachedSource,
  upsertCachedSource,
} from './WebCache'
import { loadFullSourceContent } from './WebRead'
import { tavilySearch } from './WebTavily'

const WebSearchMaxResultsHardLimit = 8
const WebSearchScoreThreshold = 0.12
const WebSearchMinResultsFallback = 3
const WebSearchResultContentMaxChars = 700
const WebSearchTotalContentMaxChars = 4500
const WebSearchAnswerMaxChars = 1200
const WebSearchDefaultMaxResults = 5

/** web_search 工具入参。 */
type WebSearchInput = {
  query: string
  max_results?: number
}

/** web_read 工具入参。 */
type WebReadInput = {
  source_id: string
}

/** 统一后的搜索结果。 */
interface SearchResult {
  title: string
  url: string
  content: string
  score: number
  source_id?: string
}

/** 搜索结果清洗过程的统计信息。 */
interface SanitizedSearchMeta {
  rawCount: number
  dedupedCount: number
  keptCount: number
  droppedByScore: number
  droppedByBudget: number
  truncatedItems: number
  requestedMaxResults: number
  outputContentChars: number
}

/** 根据 query 宽泛程度决定默认返回数量。 */
function decideSearchResultCount(query: string): number {
  const q = query.toLowerCase()
  const broadHints = [
    'compare',
    'comparison',
    'trend',
    'trends',
    'overview',
    'landscape',
    'best',
    'vs',
    'pros and cons',
    '对比',
    '比较',
    '趋势',
    '综述',
    '最佳',
  ]
  const isBroad = broadHints.some((hint) => q.includes(hint)) || query.length > 90
  return isBroad ? WebSearchMaxResultsHardLimit : WebSearchDefaultMaxResults
}

/** 对 raw 搜索结果排序、去重、按分数过滤，并按总字符预算裁剪。 */
function sanitizeSearchResults(
  rawResults: SearchResult[],
  requestedMaxResults: number
): { results: SearchResult[]; meta: SanitizedSearchMeta } {
  const sorted = [...rawResults].sort((a, b) => b.score - a.score)
  const deduped: SearchResult[] = []
  const seen = new Set<string>()

  // 先按归一化 URL 去重，避免同一链接重复占预算。
  for (const item of sorted) {
    const key = normalizeUrlForDedup(item.url)
    if (!key || seen.has(key)) continue
    seen.add(key)
    deduped.push(item)
  }

  const scoreFiltered = deduped.filter((item) => item.score >= WebSearchScoreThreshold)
  // 如果分数过滤后太少，保留至少 baselineCount 条结果作为兜底。
  const baselineCount = Math.min(
    deduped.length,
    Math.max(1, Math.min(requestedMaxResults, WebSearchMinResultsFallback))
  )
  const pool =
    scoreFiltered.length >= baselineCount ? scoreFiltered : deduped.slice(0, baselineCount)
  const selected = pool.slice(0, requestedMaxResults)

  const budgetedResults: SearchResult[] = []
  let remainingBudget = WebSearchTotalContentMaxChars
  let truncatedItems = 0
  let droppedByBudget = 0
  let outputContentChars = 0

  // 总预算优先保证前面的高分结果。
  for (const item of selected) {
    if (remainingBudget <= 0) {
      droppedByBudget += 1
      continue
    }

    const normalizedContent = normalizeSnippet(item.content)
    const perItemLimited = truncateText(normalizedContent, WebSearchResultContentMaxChars)
    if (perItemLimited.length < normalizedContent.length) truncatedItems += 1

    const finalContent = truncateText(perItemLimited, remainingBudget)
    if (finalContent.length < perItemLimited.length) truncatedItems += 1
    if (!finalContent) {
      droppedByBudget += 1
      continue
    }

    remainingBudget -= finalContent.length
    outputContentChars += finalContent.length
    // 返回前同时裁剪标题，减少模型上下文占用。
    budgetedResults.push({
      title: truncateText(normalizeSnippet(item.title), 180),
      url: item.url,
      content: finalContent,
      score: item.score,
    })
  }

  return {
    results: budgetedResults,
    meta: {
      rawCount: rawResults.length,
      dedupedCount: deduped.length,
      keptCount: budgetedResults.length,
      droppedByScore: Math.max(0, deduped.length - scoreFiltered.length),
      droppedByBudget,
      truncatedItems,
      requestedMaxResults,
      outputContentChars,
    },
  }
}

/** 搜索网页并返回带 source_id 的紧凑结果。 */
const webSearch: VelaTool<WebSearchInput> = {
  description: toolDescription({
    categoryId: 'web',
    description:
      'Search the web through the configured AirJelly or Tavily provider and return a compact result list for sources, links, and current facts. ' +
      'Returns source_id for each result; call web_read(source_id) when a snippet is not enough.',
  }),
  schema: z.object({
    query: z.string().min(1).max(500).describe('Search query.'),
    max_results: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe('Optional result-count hint. The tool auto-decides result count and caps output.'),
  }),
  permissions: ['network'],
  isConcurrencySafe: () => true,
  execute: async ({ query, max_results }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // 每次搜索前顺手清理过期 source，避免内存缓存长期增长。
    pruneSourceCache()

    const autoCount = decideSearchResultCount(query)
    const hintedCount = isNumber(max_results) ? Math.max(1, Math.floor(max_results)) : autoCount
    const limit = Math.min(WebSearchMaxResultsHardLimit, Math.max(1, hintedCount))

    try {
      // Tavily basic 成本低；如果没有结果，再升级到 advanced。
      let payload = await tavilySearch(query, 'basic', limit, ctx.abortSignal)
      if (payload.results.isEmpty) {
        payload = await tavilySearch(query, 'advanced', limit, ctx.abortSignal)
      }

      const sanitized = sanitizeSearchResults(payload.results, limit)
      // 每条结果写入 cache，并把 source_id 返回给模型，后续 web_read 用它继续读取。
      const related = sanitized.results.map((item) => ({
        ...item,
        source_id: upsertCachedSource(payload.query, item),
      }))

      const compactAnswer =
        payload.answer && !payload.answer.isBlank
          ? truncateText(normalizeSnippet(payload.answer), WebSearchAnswerMaxChars)
          : undefined

      return {
        query: payload.query,
        answer: compactAnswer,
        source: payload.source,
        results: related,
        count: related.length,
        meta: sanitized.meta,
        read_hint:
          'If you need fuller details from a source, call web_read with that result source_id.',
        message:
          !related.isEmpty || compactAnswer
            ? undefined
            : 'No web results were returned by the search provider.',
      }
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        return {
          error: true,
          message: 'Search was cancelled.',
        }
      }

      return {
        error: true,
        message: `Search failed: ${error instanceof Error ? error.message : String(error)}`,
      }
    }
  },
}

/** 读取 web_search 缓存 source 的下一段正文。 */
const webRead: VelaTool<WebReadInput> = {
  description: toolDescription({
    categoryId: 'web',
    description:
      'Read fuller content for a source previously returned by web_search. ' +
      'Call repeatedly with the same source_id while has_more is true.',
  }),
  schema: z.object({
    source_id: z.string().min(1).max(80).describe('source_id returned by web_search.'),
  }),
  permissions: ['network'],
  isConcurrencySafe: () => false,
  execute: async ({ source_id }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    // web_read 也清理缓存，避免只读场景保持过期 source。
    pruneSourceCache()

    const cached = getCachedSource(source_id)
    if (!cached) {
      return {
        error: true,
        message:
          'Unknown source_id. Use web_search first, then pass one of the returned source_id values to web_read.',
      }
    }

    // 第一次读取时会尝试抓取完整正文，并生成 chunks。
    await loadFullSourceContent(cached, ctx.abortSignal)
    const chunks = cached.chunks ?? []
    if (chunks.length === 0) {
      return {
        source_id,
        title: cached.title,
        url: cached.url,
        content: cached.snippet,
        has_more: false,
      }
    }

    const index = Math.max(0, Math.min(cached.nextChunkIndex, chunks.length - 1))
    const content = chunks[index]
    // 更新读取游标，下次同 source_id 读取下一 chunk。
    cached.nextChunkIndex = Math.min(index + 1, chunks.length)
    cached.updatedAt = Date.now()
    saveCachedSource(cached)

    return {
      source_id,
      title: cached.title,
      url: cached.url,
      content,
      chunk_index: index + 1,
      total_chunks: chunks.length,
      has_more: cached.nextChunkIndex < chunks.length,
    }
  },
}

/** web 搜索/读取工具出口。 */
const webTools = {
  web_search: webSearch,
  web_read: webRead,
}

export { webTools }
