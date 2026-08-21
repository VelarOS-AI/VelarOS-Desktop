import { assertSafeHttpFetchUrl } from '@velaros-ai/agent'
import { AppError, isBlank, isEmpty, isNumber, isPresent, optionalWhenLazy } from '@velaros-ai/core'
import { z } from 'zod'

import { renderParameterDescription as parameterDescription } from '../../../../main/tools/ToolDescription'
import { defineVelaTool } from '../../../../main/tools/ToolTypes'
import { readWebSearchRuntimeConfig, requireWebSearchProviderScriptRegistry } from '../runtime'

import {
  getCachedSource,
  pruneSourceCache,
  registerDirectUrlSource,
  saveCachedSource,
  upsertCachedSource,
} from './WebCache'
import { loadFullSourceContent } from './WebRead'
import type { WebReadInput, WebSearchInput } from './WebSearch'
import {
  decideSearchResultCount,
  sanitizeSearchResults,
  WebSearchAnswerMaxChars,
  WebSearchMaxResultsHardLimit,
} from './WebSearch'
import { tavilySearch } from './WebTavily'
import { normalizeSnippet, truncateText } from './WebText'

function createWebTools() {
  /** 搜索网页并返回带 source_id 的紧凑结果。 */
  const webSearch = defineVelaTool<WebSearchInput>({
    name: 'web:search',
    role: 'inspect',
    category: 'web',
    summary: '搜索网页并返回紧凑结果列表。',
    suitable: ['需要来源链接、当前事实或网页检索结果。'],
    forbidden: ['不要用它读取已知本地文件或替代用户给出的文档内容。'],
    usage: ['传 query；需要更多结果时传 max_results。'],
    examples: [{ query: 'VelarOS toolDescription structured descriptions' }],
    notes: ['每条结果会返回 source_id，片段不足时用 web:read。'],
    schema: z.object({
      query: z
        .string()
        .min(1)
        .max(500)
        .describe(
          parameterDescription({
            description: '搜索查询。',
          })
        ),
      max_results: z
        .number()
        .transform((value) => Math.min(20, Math.max(1, Math.round(value))))
        .optional()
        .describe(
          parameterDescription({
            description: '可选结果数量提示。',
            notes: ['工具会自动决定数量并限制输出。', '上限 20，超出自动钳制。'],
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
      const config = readWebSearchRuntimeConfig()
      const providerScriptRegistry = requireWebSearchProviderScriptRegistry()
      const hintedCount = isNumber(max_results)
        ? Math.max(1, Math.floor(max_results))
        : Math.min(autoCount, config.maxResults)
      const limit = Math.min(WebSearchMaxResultsHardLimit, Math.max(1, hintedCount))

      try {
        const firstDepth = config.searchDepth === 'advanced' ? 'advanced' : 'basic'
        let payload = await tavilySearch(
          providerScriptRegistry,
          config,
          query,
          firstDepth,
          limit,
          ctx.abortSignal
        )
        if (config.searchDepth === 'auto' && isEmpty(payload.results)) {
          payload = await tavilySearch(
            providerScriptRegistry,
            config,
            query,
            'advanced',
            limit,
            ctx.abortSignal
          )
        }

        const sanitized = sanitizeSearchResults(payload.results, limit)
        // 每条结果写入 cache，并把 source_id 返回给模型，后续 web:read 用它继续读取。
        const related = sanitized.results.map((item) => ({
          ...item,
          source_id: upsertCachedSource(payload.query, item),
        }))

        const compactAnswer = optionalWhenLazy(payload.answer && !isBlank(payload.answer), () =>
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
            'If you need fuller details from a source, call web:read with that result source_id.',
          message: optionalWhenLazy(
            !(!isEmpty(related) || compactAnswer),
            () => 'No web results were returned by the search provider.'
          ),
        }
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError')
          return {
            error: true,
            message: 'Search was cancelled.',
          }

        return {
          error: true,
          message: `Search failed: ${AppError.getMessage(error)}`,
        }
      }
    },
  })

  /** 读取 web:search 缓存 source 或直传 URL 的下一段正文。 */
  const webRead = defineVelaTool<WebReadInput>({
    name: 'web:read',
    role: 'inspect',
    category: 'web',
    summary: '读取 web:search 来源或直接抓取指定 URL 的网页正文。',
    suitable: [
      '搜索片段不足，需要继续读取同一来源正文。',
      '已知具体网页地址，需要抓取其正文内容（传 url，无需先搜索）。',
    ],
    forbidden: ['不要同时传 source_id 和 url；两者恰好二选一。'],
    usage: [
      '读 web:search 来源：传返回的 source_id。',
      '直读已知网页：传 url（http/https），返回的 source_id 可用于 has_more 续读。',
    ],
    examples: [{ source_id: 'src_abc' }, { url: 'https://example.com/docs/guide' }],
    notes: [
      'has_more=true 时可用同一 source_id 继续读取。',
      // 回环地址（127.0.0.1 / localhost / ::1）是**刻意放行**的（FetchSafety 的判决），
      // 「打开我刚起的本地服务看看」是常规任务。这里从前写着「内网/本机地址会被安全检查拒绝」——
      // 与实现相反的一句劝退，把项目空间唯一的取网口也堵死了。其余私网段仍被拒绝。
      '本机回环地址（localhost / 127.0.0.1）可直接读取；其余内网地址会被安全检查拒绝。',
      '只回正文文本：需要截图、点击或验证渲染效果时改用 browser 工具（项目空间可按需换入）。',
    ],
    schema: z
      .object({
        source_id: z
          .string()
          .min(1)
          .max(80)
          .optional()
          .describe(
            parameterDescription({
              description: 'web:search 返回的 source_id。',
              notes: ['和 url 传其一即可;都给时优先 source_id。'],
            })
          ),
        url: z
          .string()
          .min(1)
          .max(2000)
          .optional()
          .describe(
            parameterDescription({
              description: '要直接抓取正文的网页 URL（http/https）。',
              notes: ['和 source_id 传其一即可;返回的 source_id 可继续续读。'],
            })
          ),
      })
      .refine((value) => Boolean(value.source_id) || Boolean(value.url), {
        message: 'web:read 需要传 source_id 或 url(至少其一)。',
      }),
    permissions: ['network'],
    isConcurrencySafe: () => false,
    execute: async ({ source_id, url }, ctx) => {
      ctx.abortSignal.throwIfAborted()
      const config = readWebSearchRuntimeConfig()
      const providerScriptRegistry = requireWebSearchProviderScriptRegistry()
      // web:read 也清理缓存，避免只读场景保持过期 source。
      pruneSourceCache()

      let cached = optionalWhenLazy(isPresent(source_id), () => getCachedSource(source_id!))
      const directUrlMode = !source_id
      if (directUrlMode) {
        // 直传 URL:先过 SSRF 安全检查(safeFetch 内部逐跳还会再查),再注册/复用 source 走统一管线。
        try {
          await assertSafeHttpFetchUrl(url!)
        } catch (error) {
          return {
            error: true,
            message: `URL rejected by safety check: ${AppError.getMessage(error)}`,
          }
        }
        cached = registerDirectUrlSource(url!)
      }
      if (!cached)
        return {
          error: true,
          message:
            'Unknown source_id. Use web:search first, then pass one of the returned source_id values to web:read; or pass url to read a page directly.',
        }

      // 第一次读取时会尝试抓取完整正文，并生成 chunks。
      await loadFullSourceContent(providerScriptRegistry, config, cached, ctx.abortSignal)
      const chunks = cached.chunks ?? []
      if (chunks.length === 0) {
        // 直传 URL 抓取失败没有搜索 snippet 可兜底,必须显式报错而非静默返回空内容。
        if (directUrlMode && isBlank(cached.snippet ?? ''))
          return {
            error: true,
            source_id: cached.sourceId,
            url: cached.url,
            message:
              'Failed to fetch readable content from the URL (extract and direct fetch both yielded nothing).',
          }
        return {
          source_id: cached.sourceId,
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
        source_id: cached.sourceId,
        title: cached.title,
        url: cached.url,
        content,
        chunk_index: index + 1,
        total_chunks: chunks.length,
        has_more: cached.nextChunkIndex < chunks.length,
      }
    },
  })

  /** web 搜索/读取工具出口。 */
  return {
    'web:search': webSearch,
    'web:read': webRead,
  }
}

export { createWebTools }
