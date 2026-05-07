import { randomUUID } from 'node:crypto'

const SourceCacheMaxItems = 300
const SourceCacheTtlMs = 6 * 60 * 60 * 1000

interface WebSourceCacheResult {
  title: string
  url: string
  content: string
  score: number
}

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

const sourceCache = new Map<string, CachedSource>()

function normalizeUrlForDedup(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl)
    parsed.hash = ''
    parsed.search = ''
    return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`.toLowerCase()
  } catch {
    return rawUrl.trim().toLowerCase()
  }
}

function pruneSourceCache(now = Date.now()): void {
  for (const [key, value] of sourceCache) {
    if (now - value.updatedAt > SourceCacheTtlMs) {
      sourceCache.delete(key)
    }
  }

  if (sourceCache.size <= SourceCacheMaxItems) {
    return
  }

  const entries = [...sourceCache.entries()].sort((a, b) => a[1].updatedAt - b[1].updatedAt)
  const excess = sourceCache.size - SourceCacheMaxItems
  for (let index = 0; index < excess; index += 1) {
    sourceCache.delete(entries[index][0])
  }
}

function getCachedSource(sourceId: string): CachedSource | undefined {
  return sourceCache.get(sourceId)
}

function saveCachedSource(cached: CachedSource): void {
  sourceCache.set(cached.sourceId, cached)
}

function findCachedSourceByUrl(normalizedUrl: string): CachedSource | null {
  for (const cached of sourceCache.values()) {
    if (cached.normalizedUrl === normalizedUrl) {
      return cached
    }
  }
  return null
}

function upsertCachedSource(query: string, result: WebSourceCacheResult): string {
  const normalizedUrl = normalizeUrlForDedup(result.url)
  const now = Date.now()
  const existing = findCachedSourceByUrl(normalizedUrl)

  if (existing) {
    existing.query = query
    existing.title = result.title
    existing.score = result.score
    existing.snippet = result.content
    existing.updatedAt = now
    existing.nextChunkIndex = 0
    saveCachedSource(existing)
    return existing.sourceId
  }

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
  getCachedSource,
  normalizeUrlForDedup,
  pruneSourceCache,
  saveCachedSource,
  upsertCachedSource,
  type CachedSource,
}
