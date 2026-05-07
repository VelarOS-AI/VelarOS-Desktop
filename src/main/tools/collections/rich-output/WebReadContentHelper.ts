import { normalizeSnippet, truncateText } from './RichOutputToolHelpers'
import { saveCachedSource, type CachedSource } from './WebSourceCache'

const WebReadMaxSourceChars = 80_000
const WebReadChunkChars = 1800
const WebReadChunkOverlap = 180
const WebReadFetchTimeoutMs = 12_000

function stripHtmlToText(html: string): string {
  return normalizeSnippet(
    html
      .replaceAll(/<script[\s\S]*?<\/script>/gi, ' ')
      .replaceAll(/<style[\s\S]*?<\/style>/gi, ' ')
      .replaceAll(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
      .replaceAll(/<[^>]+>/g, ' ')
      .replaceAll(/&nbsp;/gi, ' ')
      .replaceAll(/&amp;/gi, '&')
      .replaceAll(/&lt;/gi, '<')
      .replaceAll(/&gt;/gi, '>')
      .replaceAll(/&quot;/gi, '"')
      .replaceAll(/&#39;/gi, "'")
  )
}

function splitIntoChunks(text: string, chunkChars = WebReadChunkChars): string[] {
  const normalized = normalizeSnippet(text)
  if (!normalized) return []
  if (normalized.length <= chunkChars) return [normalized]

  const chunks: string[] = []
  const step = Math.max(200, chunkChars - WebReadChunkOverlap)
  let cursor = 0

  while (cursor < normalized.length) {
    const end = Math.min(normalized.length, cursor + chunkChars)
    chunks.push(normalized.slice(cursor, end))
    if (end >= normalized.length) break
    cursor += step
  }

  return chunks
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const onAbort = (): void => controller.abort()

  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    return await fetch(url, { ...init, signal: controller.signal })
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

async function fetchUrlPlainText(url: string, signal?: AbortSignal): Promise<string> {
  const response = await fetchWithTimeout(
    url,
    {
      method: 'GET',
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/json,text/plain;q=0.9,*/*;q=0.8',
      },
      redirect: 'follow',
    },
    WebReadFetchTimeoutMs,
    signal
  )

  if (!response.ok) {
    throw new Error(`Fetch URL failed (${response.status})`)
  }

  const contentType = response.headers.get('content-type') || ''
  const body = await response.text()
  if (!body) return ''

  if (contentType.includes('text/html')) {
    return stripHtmlToText(body)
  }
  return normalizeSnippet(body)
}

async function loadFullSourceContent(cached: CachedSource, signal?: AbortSignal): Promise<void> {
  if (cached.fullContent && cached.chunks && cached.chunks.length > 0) {
    return
  }

  let fullText = ''
  try {
    fullText = await fetchUrlPlainText(cached.url, signal)
  } catch {
    fullText = cached.snippet
  }

  const bounded = truncateText(fullText || cached.snippet, WebReadMaxSourceChars)
  cached.fullContent = bounded
  cached.chunks = splitIntoChunks(bounded)
  cached.updatedAt = Date.now()
  saveCachedSource(cached)
}

export { loadFullSourceContent }
