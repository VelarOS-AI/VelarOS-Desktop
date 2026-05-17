import { randomUUID } from 'node:crypto'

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
interface CachedSource {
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
function normalizeUrlForDedup(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    parsed.hash = ''
    parsed.search = ''
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`.toLowerCase()
  } catch (error) {
    log.debug('failed to normalize web source URL for deduplication', { rawUrl, error })
    return rawUrl.trim().toLowerCase()
  }
}

/** 按 TTL 和最大数量裁剪 source cache。 */
function pruneSourceCache(now = Date.now()): void {
  // 先移除过期条目。
  for (const [key, value] of sourceCache) {
    if (now - value.updatedAt > SourceCacheTtlMs) {
      sourceCache.delete(key)
    }
  }

  if (sourceCache.size <= SourceCacheMaxItems) {
    return
  }

  // 超量时移除最久未更新的条目。
  const entries = [...sourceCache.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)
  const excess = sourceCache.size - SourceCacheMaxItems
  for (let index = 0; index < excess; index += 1) {
    sourceCache.delete(entries[index][0])
  }
}

/** 按 source_id 读取缓存。 */
function getCachedSource(sourceId: string): CachedSource | undefined {
  return sourceCache.get(sourceId)
}

/** 保存或覆盖缓存项。 */
function saveCachedSource(cached: CachedSource): void {
  sourceCache.set(cached.sourceId, cached)
}

/** 按归一化 URL 查找已有 source，避免同一链接产生多个 source_id。 */
function findCachedSourceByUrl(normalizedUrl: string): CachedSource | null {
  for (const cached of sourceCache.values()) {
    if (cached.normalizedUrl === normalizedUrl) {
      return cached
    }
  }
  return null
}

/** 插入或更新搜索结果缓存，并返回 source_id。 */
function upsertCachedSource(query: string, result: WebSourceCacheResult): string {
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

export {
  type CachedSource,
  getCachedSource,
  normalizeUrlForDedup,
  pruneSourceCache,
  saveCachedSource,
  upsertCachedSource,
}
