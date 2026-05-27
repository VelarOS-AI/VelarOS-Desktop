import { z } from 'zod'

import {
  renderParameterDescription as parameterDescription,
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
import { WebSearchAnswerMaxChars, WebSearchDefaultMaxResults, WebSearchMaxResultsHardLimit, WebSearchMinResultsFallback, WebSearchResultContentMaxChars, WebSearchScoreThreshold, WebSearchTotalContentMaxChars, decideSearchResultCount, sanitizeSearchResults } from './WebSearch'
import type { SanitizedSearchMeta, SearchResult, WebReadInput, WebSearchInput } from './WebSearch'

/** 搜索网页并返回带 source_id 的紧凑结果。 */
const webSearch: VelaTool<WebSearchInput> = {
  description: toolDescription({
    categoryId: 'web',
    description: '搜索网页并返回紧凑结果列表。',
    suitable: ['需要来源链接、当前事实或网页检索结果。'],
    forbidden: ['不要用它读取已知本地文件或替代用户给出的文档内容。'],
    usage: ['传 query；需要更多结果时传 max_results。'],
    examples: ['搜索文档：web_search({ query: "VelarOS toolDescription structured descriptions" })。'],
    notes: ['每条结果会返回 source_id，片段不足时用 web_read。'],
  }),
  schema: z.object({
    query: z.string().min(1).max(500).describe(
      parameterDescription({
        description: '搜索查询。',
      })
    ),
    max_results: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe(
        parameterDescription({
          description: '可选结果数量提示。',
          notes: ['工具会自动决定数量并限制输出。'],
        })
      ),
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
        optionalWhenLazy(payload.answer && !payload.answer.isBlank, () =>
          truncateText(normalizeSnippet(payload.answer!), WebSearchAnswerMaxChars)
        )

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
          optionalWhenLazy(!(!related.isEmpty || compactAnswer), () => 'No web results were returned by the search provider.'),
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
    description: '读取 web_search 返回来源的更多内容。',
    suitable: ['搜索片段不足，需要继续读取同一来源正文。'],
    forbidden: ['不要在没有 source_id 时调用；先用 web_search。'],
    usage: ['传 web_search 返回的 source_id。'],
    examples: ['读取来源：web_read({ source_id: "src_abc" })。'],
    notes: ['has_more=true 时可用同一 source_id 继续读取。'],
  }),
  schema: z.object({
    source_id: z.string().min(1).max(80).describe(
      parameterDescription({
        description: 'web_search 返回的 source_id。',
      })
    ),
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
