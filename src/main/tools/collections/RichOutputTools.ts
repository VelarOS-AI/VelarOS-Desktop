import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { access, copyFile, mkdir, stat, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, normalize } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'
import { AppError } from '@shared/error'
import { MemoryKinds } from '@shared/constants/storage'
import type { MemoryKind, MemoryRecord, MemorySearchResult } from '@shared/types'
import type { ToolContext, VelaTool } from '../ToolTypes'

const execFileAsync = promisify(execFile)

const memoryKindSchema = z.enum([
  MemoryKinds.SESSION,
  MemoryKinds.USER,
  MemoryKinds.PROJECT,
  MemoryKinds.TASK,
])

const artifactTypeSchema = z.enum([
  'html',
  'svg',
  'markdown',
  'json',
  'csv',
  'text',
  'image',
  'pdf',
  'other',
])

const artifactExtensionByType: Record<string, string> = {
  html: '.html',
  svg: '.svg',
  markdown: '.md',
  json: '.json',
  csv: '.csv',
  text: '.txt',
  image: '.png',
  pdf: '.pdf',
  other: '.txt',
}

const WebSearchMaxResultsHardLimit = 8
const WebSearchScoreThreshold = 0.12
const WebSearchMinResultsFallback = 3
const WebSearchResultContentMaxChars = 700
const WebSearchTotalContentMaxChars = 4500
const WebSearchAnswerMaxChars = 1200
const WebSearchDefaultMaxResults = 5
const WebReadMaxSourceChars = 80_000
const WebReadChunkChars = 1800
const WebReadChunkOverlap = 180
const WebReadFetchTimeoutMs = 12_000
const SourceCacheMaxItems = 300
const SourceCacheTtlMs = 6 * 60 * 60 * 1000

type WebSearchInput = {
  query: string
  max_results?: number
}

type WebReadInput = {
  source_id: string
}

type ProduceArtifactInput = {
  type?: z.infer<typeof artifactTypeSchema>
  filename?: string
  title?: string
  content?: string
  source_path?: string
  encoding?: 'utf-8' | 'base64'
}

type MemoryRecallInput = {
  query: string
  kinds?: MemoryKind[]
  limit?: number
}

type BrowseMemoryInput = {
  kind?: MemoryKind
  limit?: number
  includeArchived?: boolean
}

type LookupEntityInput = {
  name: string
  entity_type?: string
  limit?: number
}

type GitCommitsInput = {
  limit?: number
  author?: string
  since?: string
  path?: string
}

interface DuckDuckGoRelatedTopic {
  FirstURL?: string
  Text?: string
  Name?: string
  Topics?: DuckDuckGoRelatedTopic[]
}

interface DuckDuckGoInstantAnswer {
  AbstractText?: string
  AbstractURL?: string
  Heading?: string
  Answer?: string
  RelatedTopics?: DuckDuckGoRelatedTopic[]
}

interface SearchResult {
  title: string
  url: string
  content: string
  score: number
  source_id?: string
}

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

interface RichMemoryRecord {
  id: string
  kind: MemoryKind
  title: string
  summary: string
  content: string
  source: string
  tags: string[]
  createdAt: number
  updatedAt: number
  score?: number
  snippet?: string
}

const sourceCache = new Map<string, CachedSource>()

function toolRequiresWorkspace(ctx: ToolContext): boolean {
  return ctx.hasWorkspaceRoot()
}

function truncateText(input: string, maxChars: number): string {
  if (maxChars <= 0) return ''
  if (input.length <= maxChars) return input
  if (maxChars <= 1) return '…'
  return `${input.slice(0, maxChars - 1)}…`
}

function normalizeSnippet(input: string): string {
  return input.replaceAll(/\s+/g, ' ').trim()
}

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

function findCachedSourceByUrl(normalizedUrl: string): CachedSource | null {
  for (const cached of sourceCache.values()) {
    if (cached.normalizedUrl === normalizedUrl) {
      return cached
    }
  }
  return null
}

function upsertCachedSource(query: string, result: SearchResult): string {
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
    sourceCache.set(existing.sourceId, existing)
    return existing.sourceId
  }

  const sourceId = `src_${randomUUID().slice(0, 8)}`
  sourceCache.set(sourceId, {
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
  sourceCache.set(cached.sourceId, cached)
}

function sanitizeSearchResults(
  rawResults: SearchResult[],
  requestedMaxResults: number
): { results: SearchResult[]; meta: SanitizedSearchMeta } {
  const sorted = [...rawResults].sort((a, b) => b.score - a.score)
  const deduped: SearchResult[] = []
  const seen = new Set<string>()

  for (const item of sorted) {
    const key = normalizeUrlForDedup(item.url)
    if (!key || seen.has(key)) continue
    seen.add(key)
    deduped.push(item)
  }

  const scoreFiltered = deduped.filter((item) => item.score >= WebSearchScoreThreshold)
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

function sanitizeFilename(input: string, fallback: string): string {
  const cleaned = basename(input)
    .replaceAll(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replaceAll(/\s+/g, ' ')
    .trim()

  return cleaned.isBlank ? fallback : cleaned.slice(0, 120)
}

function normalizeArtifactType(
  input?: string,
  filename?: string
): z.infer<typeof artifactTypeSchema> {
  if (input && artifactTypeSchema.safeParse(input).success) {
    return input as z.infer<typeof artifactTypeSchema>
  }

  const ext = filename ? extname(filename).toLowerCase() : ''
  if (ext === '.html' || ext === '.htm') return 'html'
  if (ext === '.svg') return 'svg'
  if (ext === '.md' || ext === '.markdown') return 'markdown'
  if (ext === '.json') return 'json'
  if (ext === '.csv') return 'csv'
  if (ext === '.txt') return 'text'
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif'].includes(ext)) return 'image'
  if (ext === '.pdf') return 'pdf'
  return 'other'
}

function resolveArtifactPath(rootPath: string, type: string, filename?: string): string {
  const timestamp = new Date().toISOString().replaceAll(/[:.]/g, '-')
  const fallbackName = `artifact-${timestamp}${artifactExtensionByType[type] ?? '.txt'}`
  const safeFilename = sanitizeFilename(filename ?? fallbackName, fallbackName)
  const extension = extname(safeFilename)
  const finalFilename = extension
    ? safeFilename
    : `${safeFilename}${artifactExtensionByType[type] ?? '.txt'}`

  return join(rootPath, '.velaros', 'artifacts', type, finalFilename)
}

function resolveSourcePath(rootPath: string, sourcePath: string): string {
  return normalize(isAbsolute(sourcePath) ? sourcePath : join(rootPath, sourcePath))
}

function flattenDuckDuckGoTopics(topics: DuckDuckGoRelatedTopic[] = []): DuckDuckGoRelatedTopic[] {
  const output: DuckDuckGoRelatedTopic[] = []

  for (const topic of topics) {
    if (topic.FirstURL && topic.Text) {
      output.push(topic)
    }

    if (Array.isArray(topic.Topics)) {
      output.push(...flattenDuckDuckGoTopics(topic.Topics))
    }
  }

  return output
}

function toSearchTitle(text: string): string {
  const [title] = text.split(/\s+-\s+/, 1)
  const normalized = (title || text).trim()
  return normalized.length > 90 ? `${normalized.slice(0, 89)}…` : normalized
}

function compactMemory(memory: MemoryRecord | MemorySearchResult): RichMemoryRecord {
  const search = memory as MemorySearchResult
  return {
    id: memory.id,
    kind: memory.kind,
    title: memory.title,
    summary: memory.summary,
    content: memory.content,
    source: memory.source,
    tags: memory.tags,
    createdAt: memory.createdAt,
    updatedAt: memory.updatedAt,
    score: typeof search.score === 'number' ? search.score : undefined,
    snippet: typeof search.snippet === 'string' ? search.snippet : undefined,
  }
}

const webSearch: VelaTool<WebSearchInput> = {
  description:
    'Search the web and return a compact result list for sources, links, and current facts. ' +
    'Returns source_id for each result; call web_read(source_id) when a snippet is not enough.',
  schema: z.object({
    query: z.string().min(1).max(500).describe('Search query.'),
    max_results: z
      .number()
      .int()
      .positive()
      .max(20)
      .optional()
      .describe('Optional legacy hint. The tool auto-decides result count and caps output.'),
  }),
  permissions: ['network'],
  isConcurrencySafe: () => true,
  execute: async ({ query, max_results }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    pruneSourceCache()

    const autoCount = decideSearchResultCount(query)
    const hintedCount =
      typeof max_results === 'number' ? Math.max(1, Math.floor(max_results)) : autoCount
    const limit = Math.min(WebSearchMaxResultsHardLimit, Math.max(1, hintedCount))
    const params = new URLSearchParams({
      q: query,
      format: 'json',
      no_html: '1',
      skip_disambig: '1',
    })
    const response = await fetch(`https://api.duckduckgo.com/?${params.toString()}`, {
      signal: ctx.abortSignal,
      headers: {
        accept: 'application/json',
      },
    })

    if (!response.ok) {
      throw new AppError('NETWORK', `Web search failed with HTTP ${response.status}.`)
    }

    const payload = (await response.json()) as DuckDuckGoInstantAnswer
    const rawResults = flattenDuckDuckGoTopics(payload.RelatedTopics)
      .map((topic, index) => ({
        title: toSearchTitle(topic.Text ?? topic.FirstURL ?? `Result ${index + 1}`),
        url: topic.FirstURL ?? '',
        content: topic.Text ?? '',
        score: 1 - index / Math.max(limit, 1),
      }))
      .filter((item) => item.url && item.content)
    const sanitized = sanitizeSearchResults(rawResults, limit)
    const related = sanitized.results.map((item) => ({
      ...item,
      source_id: upsertCachedSource(query, item),
    }))

    const answer = [payload.Answer, payload.AbstractText].filter(Boolean).join('\n\n')
    const compactAnswer = answer.isBlank
      ? undefined
      : truncateText(normalizeSnippet(answer), WebSearchAnswerMaxChars)

    return {
      query,
      answer: compactAnswer,
      source: 'duckduckgo_instant_answer',
      results: related,
      count: related.length,
      meta: sanitized.meta,
      read_hint:
        'If you need fuller details from a source, call web_read with that result source_id.',
      message:
        related.length || compactAnswer
          ? undefined
          : 'No direct web results were returned by the instant answer provider.',
    }
  },
}

const webRead: VelaTool<WebReadInput> = {
  description:
    'Read fuller content for a source previously returned by web_search. ' +
    'Call repeatedly with the same source_id while has_more is true.',
  schema: z.object({
    source_id: z.string().min(1).max(80).describe('source_id returned by web_search.'),
  }),
  permissions: ['network'],
  isConcurrencySafe: () => false,
  execute: async ({ source_id }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    pruneSourceCache()

    const cached = sourceCache.get(source_id)
    if (!cached) {
      return {
        error: true,
        message:
          'Unknown source_id. Use web_search first, then pass one of the returned source_id values to web_read.',
      }
    }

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
    cached.nextChunkIndex = Math.min(index + 1, chunks.length)
    cached.updatedAt = Date.now()
    sourceCache.set(cached.sourceId, cached)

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

const produceArtifact: VelaTool<ProduceArtifactInput> = {
  description:
    'Create a reusable artifact file from generated content or an existing source path. ' +
    'Use it for HTML reports, markdown documents, JSON/CSV data, SVGs, images, or other files that should be opened or referenced later.',
  schema: z.object({
    type: artifactTypeSchema
      .optional()
      .describe('Artifact type. Inferred from filename when omitted.'),
    filename: z
      .string()
      .min(1)
      .max(160)
      .optional()
      .describe('Output filename. Path separators are ignored.'),
    title: z.string().min(1).max(120).optional().describe('Human-friendly title for the artifact.'),
    content: z
      .string()
      .max(700_000)
      .optional()
      .describe('Content to write. For binary files, pass base64 and set encoding=base64.'),
    source_path: z
      .string()
      .min(1)
      .max(1200)
      .optional()
      .describe('Existing file to copy into the artifact store.'),
    encoding: z
      .enum(['utf-8', 'base64'])
      .optional()
      .describe('Encoding for content. Defaults to utf-8.'),
  }),
  permissions: ['fs:read', 'fs:write'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()

    if (!input.content && !input.source_path) {
      throw new AppError('VALIDATION', 'produce_artifact requires either content or source_path.')
    }

    const rootPath = ctx.workspace.getRootPath()
    const artifactType = normalizeArtifactType(input.type, input.filename ?? input.source_path)
    const outputPath = resolveArtifactPath(
      rootPath,
      artifactType,
      input.filename ?? input.source_path
    )
    await mkdir(join(rootPath, '.velaros', 'artifacts', artifactType), { recursive: true })

    if (input.source_path) {
      const sourcePath = resolveSourcePath(rootPath, input.source_path)
      await access(sourcePath)
      await copyFile(sourcePath, outputPath)
    } else {
      const data =
        input.encoding === 'base64'
          ? Buffer.from(input.content ?? '', 'base64')
          : Buffer.from(input.content ?? '', 'utf8')
      await writeFile(outputPath, data)
    }

    const fileStats = await stat(outputPath)
    return {
      created: true,
      type: artifactType,
      title: input.title ?? null,
      filename: basename(outputPath),
      path: outputPath,
      bytes: fileStats.size,
    }
  },
}

const recallMemory: VelaTool<MemoryRecallInput> = {
  description:
    'Recall saved memories that may be relevant to the current task. ' +
    'This is a richer AirJelly-compatible alias over the memory search system.',
  schema: z.object({
    query: z.string().min(1).max(500).describe('What to recall from memory.'),
    kinds: z.array(memoryKindSchema).max(4).optional().describe('Optional memory kinds to search.'),
    limit: z.number().int().positive().max(20).optional().describe('Maximum memories to return.'),
  }),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async ({ query, kinds, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const results = await ctx.memory.searchMemories(query, { kinds, limit })
    return {
      query,
      count: results.length,
      memories: results.map(compactMemory),
    }
  },
}

const browseMemory: VelaTool<BrowseMemoryInput> = {
  description: 'Browse recent saved memories by kind without requiring a semantic query.',
  schema: z.object({
    kind: memoryKindSchema.optional().describe('Optional memory kind to browse.'),
    limit: z.number().int().positive().max(50).optional().describe('Maximum memories to return.'),
    includeArchived: z.boolean().optional().describe('Include archived memories when true.'),
  }),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async ({ kind, limit, includeArchived }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const memories = await ctx.memory.listMemories({
      kinds: kind ? [kind] : undefined,
      limit: limit ?? 20,
      includeArchived,
    })
    return {
      count: memories.length,
      memories: memories.map(compactMemory),
    }
  },
}

const lookupEntity: VelaTool<LookupEntityInput> = {
  description:
    'Look up saved memory about a named person, project, product, organization, or other entity.',
  schema: z.object({
    name: z.string().min(1).max(200).describe('Entity name to look up.'),
    entity_type: z.string().min(1).max(80).optional().describe('Optional entity type hint.'),
    limit: z.number().int().positive().max(20).optional().describe('Maximum memories to return.'),
  }),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async ({ name, entity_type, limit }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const query = [entity_type, name].filter(Boolean).join(' ')
    const results = await ctx.memory.searchMemories(query, { limit: limit ?? 8 })
    return {
      entity: name,
      entityType: entity_type ?? null,
      count: results.length,
      memories: results.map(compactMemory),
    }
  },
}

const getUserProfile: VelaTool<Record<string, never>> = {
  description:
    'Return saved user-profile memories such as preferences, stable facts, and working style.',
  schema: z.object({}),
  permissions: ['memory:read'],
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const memories = await ctx.memory.listMemories({ kinds: [MemoryKinds.USER], limit: 20 })
    return {
      count: memories.length,
      profile: memories
        .map((memory) => memory.summary || memory.content || memory.title)
        .filter((value) => !value.isBlank)
        .join('\n'),
      memories: memories.map(compactMemory),
    }
  },
}

const getGitCommits: VelaTool<GitCommitsInput> = {
  description:
    'List recent git commits for the active workspace with author, date, subject, and refs.',
  schema: z.object({
    limit: z.number().int().positive().max(100).optional().describe('Maximum commits to return.'),
    author: z.string().min(1).max(120).optional().describe('Optional git author filter.'),
    since: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe('Optional git --since value, such as "2 weeks ago".'),
    path: z.string().min(1).max(1000).optional().describe('Optional repo-relative path filter.'),
  }),
  permissions: ['process:exec'],
  isAvailable: toolRequiresWorkspace,
  isConcurrencySafe: () => true,
  execute: async ({ limit, author, since, path }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const args = [
      'log',
      `-${limit ?? 12}`,
      '--date=iso-strict',
      '--format=%H%x1f%h%x1f%an%x1f%ae%x1f%ad%x1f%s%x1f%D%x1e',
    ]

    if (author) {
      args.push(`--author=${author}`)
    }
    if (since) {
      args.push(`--since=${since}`)
    }
    if (path) {
      args.push('--', path)
    }

    try {
      const { stdout } = await execFileAsync('git', args, {
        cwd: ctx.workspace.getRootPath(),
        encoding: 'utf8',
        maxBuffer: 1024 * 1024,
        signal: ctx.abortSignal,
      })
      const commits = stdout
        .split('\x1e')
        .map((entry) => entry.trim())
        .filter(Boolean)
        .map((entry) => {
          const [hash, shortHash, authorName, authorEmail, date, subject, refs] =
            entry.split('\x1f')
          return {
            hash,
            shortHash,
            authorName,
            authorEmail,
            date,
            subject,
            refs: refs || '',
          }
        })

      return {
        count: commits.length,
        commits,
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new AppError('VALIDATION', `Unable to read git commits: ${message}`)
    }
  },
}

export const richOutputTools = {
  web_search: webSearch,
  web_read: webRead,
  produce_artifact: produceArtifact,
  get_git_commits: getGitCommits,
}

export const memoryRecallTools = {
  recall_memory: recallMemory,
  browse_memory: browseMemory,
  lookup_entity: lookupEntity,
  get_user_profile: getUserProfile,
}
