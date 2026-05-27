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

export const WebSearchMaxResultsHardLimit = 8
export const WebSearchScoreThreshold = 0.12
export const WebSearchMinResultsFallback = 3
export const WebSearchResultContentMaxChars = 700
export const WebSearchTotalContentMaxChars = 4500
export const WebSearchAnswerMaxChars = 1200
export const WebSearchDefaultMaxResults = 5

/** web_search 工具入参。 */
export type WebSearchInput = {
  query: string
  max_results?: number
}

/** web_read 工具入参。 */
export type WebReadInput = {
  source_id: string
}

/** 统一后的搜索结果。 */
export interface SearchResult {
  title: string
  url: string
  content: string
  score: number
  source_id?: string
}

/** 搜索结果清洗过程的统计信息。 */
export interface SanitizedSearchMeta {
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
export function decideSearchResultCount(query: string): number {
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
export function sanitizeSearchResults(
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
