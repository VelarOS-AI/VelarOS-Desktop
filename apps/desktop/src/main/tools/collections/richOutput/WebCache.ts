import { randomUUID } from 'node:crypto'

import { Log } from '@velaros-ai/core'

const SourceCacheMaxItems = 300
const SourceCacheTtlMs = 6 * 60 * 60 * 1000
const log = Log.tag('WebSourceCache')

/** 搜索结果写入 source cache 前的最小形态。 */
interface WebSourceCacheResult {
  title: string
  url: string
  content: string
  score: number
}

/** web_search 返回 source_id 后，在内存中保存的可继续读取 source。 */
export interface CachedSource {
  sourceId: string
  query: string
  title: string
  url: string
  normalizedUrl: string
  score: number
  snippet: string
  createdAt: number
  updatedAt: number
  fullContent?: string
  chunks?: string[]
  nextChunkIndex: number
}

/** 进程内 source cache；source_id 只在当前主进程生命周期内有效。 */
const sourceCache = new Map<string, CachedSource>()

/** 归一化 URL 用于去重：去掉 hash/search 和尾部斜杠。 */
export function normalizeUrlForDedup(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    parsed.hash = ''
    parsed.search = ''
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`.toLowerCase()
  } catch (error) {
    log.debug('规范化网页来源 URL 以去重失败', { rawUrl, error })
    return rawUrl.trim().toLowerCase()
  }
}

/** 按 TTL 和最大数量裁剪 source cache。 */
export function pruneSourceCache(now = Date.now()): void {
  // 先移除过期条目。
  for (const [key, value] of sourceCache) {
    if (now - value.updatedAt > SourceCacheTtlMs) {
      sourceCache.delete(key)
    }
  }

  if (sourceCache.size <= SourceCacheMaxItems) return

  // 超量时移除最久未更新的条目。
  const entries = [...sourceCache.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)
  const excess = sourceCache.size - SourceCacheMaxItems
  for (let index = 0; index < excess; index += 1) {
    sourceCache.delete(entries[index][0])
  }
}

/** 按 source_id 读取缓存。 */
export function getCachedSource(sourceId: string): CachedSource | undefined {
  return sourceCache.get(sourceId)
}

/** 保存或覆盖缓存项。 */
export function saveCachedSource(cached: CachedSource): void {
  sourceCache.set(cached.sourceId, cached)
}

/** 按归一化 URL 查找已有 source，避免同一链接产生多个 source_id。 */
function findCachedSourceByUrl(normalizedUrl: string): Nullable<CachedSource> {
  for (const cached of sourceCache.values()) {
    if (cached.normalizedUrl === normalizedUrl) return cached
  }
  return null
}

/**
 * 为直传 URL 注册(或复用)一个 source,供 web_read 直读网页正文。
 * 与 upsertCachedSource 不同:命中已有条目时原样返回——不覆盖 title/snippet、
 * 不重置读取进度(直读同一 URL 应延续 has_more 续读语义,而非清进度重来)。
 */
export function registerDirectUrlSource(rawUrl: string): CachedSource {
  const normalizedUrl = normalizeUrlForDedup(rawUrl)
  const existing = findCachedSourceByUrl(normalizedUrl)
  if (existing) return existing

  const now = Date.now()
  const created: CachedSource = {
    sourceId: `src_${randomUUID().slice(0, 8)}`,
    query: '',
    title: '',
    url: rawUrl,
    normalizedUrl,
    score: 0,
    snippet: '',
    createdAt: now,
    updatedAt: now,
    nextChunkIndex: 0,
  }
  saveCachedSource(created)
  return created
}

/** 插入或更新搜索结果缓存，并返回 source_id。 */
export function upsertCachedSource(query: string, result: WebSourceCacheResult): string {
  const normalizedUrl = normalizeUrlForDedup(result.url)
  const now = Date.now()
  const existing = findCachedSourceByUrl(normalizedUrl)

  if (existing) {
    // 同一 URL 被新查询命中时刷新元信息，并重置 chunk 读取进度。
    existing.query = query
    existing.title = result.title
    existing.score = result.score
    existing.snippet = result.content
    existing.updatedAt = now
    existing.nextChunkIndex = 0
    saveCachedSource(existing)
    return existing.sourceId
  }

  // 新 source 使用短 UUID，便于模型在后续 web_read 中引用。
  const sourceId = `src_${randomUUID().slice(0, 8)}`
  saveCachedSource({
    sourceId,
    query,
    title: result.title,
    url: result.url,
    normalizedUrl,
    score: result.score,
    snippet: result.content,
    createdAt: now,
    updatedAt: now,
    nextChunkIndex: 0,
  })
  return sourceId
}

