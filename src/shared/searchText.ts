import { isEmpty } from '@velaros-ai/velaros/core'
import { clampToCodePointBoundary } from '@velaros-ai/velaros/core/utils/string'

/** 统一产品搜索与本地列表过滤的空白、大小写。 */
export function normalizeSearchText(value: string): string {
  return value.trim().replace(/\s+/gu, ' ').toLocaleLowerCase()
}

/** 提取用于相关性打分和高亮的查询词项。 */
export function extractSearchTerms(query: string, maxTerms = 12): string[] {
  return query
    .toLocaleLowerCase()
    .split(/\s+/u)
    .map((term) => term.trim())
    .filter((term) => term.length >= 2)
    .slice(0, maxTerms)
}

/** 围绕最早命中词截取摘要，首尾均保持完整 Unicode 码点。 */
export function createSearchSnippet(
  text: string,
  terms: readonly string[],
  maxChars: number
): string {
  const trimmed = text.trim()
  if (!trimmed || maxChars <= 0) return ''
  const lower = trimmed.toLowerCase()
  const matches = terms.map((term) => lower.indexOf(term)).filter((index) => index >= 0)
  const first = !isEmpty(matches) ? Math.min(...matches) : 0
  const start = clampToCodePointBoundary(
    trimmed,
    Math.max(0, first - Math.floor(maxChars / 3)),
    'forward'
  )
  const end = clampToCodePointBoundary(trimmed, start + maxChars)
  return trimmed.slice(start, end).trim()
}
