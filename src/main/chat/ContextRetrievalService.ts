import { lstat, open } from 'node:fs/promises'
import { basename, extname, isAbsolute } from 'node:path'

import type {
  ChatContextEvidenceRecord,
  ChatContextReadEvidenceRequest,
  ChatContextReadEvidenceResult,
  ChatContextReadToolPayloadRequest,
  ChatContextRetrievalIndexLoadSource,
  ChatContextRetrievalQueryKind,
  ChatContextRetrievalQueryTraceEntry,
  ChatContextRetrievalScoreStats,
  ChatContextRetrievedPayload,
  ChatContextRetrievePayloadRequest,
  ChatContextSearchConversationHistoryItem,
  ChatContextSearchConversationHistoryRequest,
  ChatContextSearchConversationHistoryResult,
  ChatContextSearchTerminalOutputItem,
  ChatContextSearchTerminalOutputRequest,
  ChatContextSearchTerminalOutputResult,
  ChatMessage,
  SerializedMessage,
  TextBlock,
  ToolCallBlock,
} from '@shared/types'

import {
  type ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexFileStore,
  type ChatContextRetrievalIndexSnapshot,
  type ChatContextRetrievalIndexStore,
  ChatContextRetrievalIndexVersion,
} from './ContextRetrievalIndexStore'
import type { ChatPayloadStore } from './PayloadStore'
import type { ChatStateStore } from './StateStore'

const DefaultMaxRetrieveChars = 8_000
const MaxRetrieveChars = 30_000
const DefaultSearchResults = 8
const MaxSearchResults = 20
const MaxReferencedLogs = 4
const MaxReferencedArtifacts = 4
const LogReadHeadRatio = 0.35
const ArtifactPreviewChars = 1_500
const IndexedToolResultChars = 12_000
const IndexedToolDisplayChars = 4_000
const MaxRecentQueryTracesPerSession = 24
const RepeatedSearchWarningThreshold = 2
const InternalCommandLogPrefixes = [
  'vela-command-',
  'vela-bg-',
  'vela-system-command-',
  'vela-system-bg-',
]
const ErrorNeedleTerms = [
  'base_revision_mismatch',
  'denied',
  'error',
  'exception',
  'failed',
  'failure',
  'fatal',
  'mismatch',
  'panic',
  'stack',
  'timeout',
  'trace',
  '异常',
  '报错',
  '失败',
  '错误',
  '超时',
]
const PlanNeedleTerms = [
  'blocked',
  'next',
  'open issue',
  'pending',
  'plan',
  'remaining',
  'todo',
  'unresolved',
  '下一步',
  '待办',
  '未完成',
  '计划',
  '阻塞',
]
const CommonSymbolStopWords = new Set([
  'about',
  'after',
  'before',
  'context',
  'could',
  'error',
  'failed',
  'from',
  'handle',
  'history',
  'message',
  'need',
  'please',
  'result',
  'search',
  'session',
  'should',
  'that',
  'this',
  'tool',
  'with',
])

interface ReferencedLogPath {
  path: string
  source: string
}

interface ReferencedArtifactPath {
  path: string
  source: string
}

interface LogReadSnippet {
  path: string
  source: string
  content: string | null
  size: number | null
  truncated: boolean
  warning: string | null
}

interface ArtifactManifestSnippet {
  path: string
  source: string
  filename: string
  type: string
  size: number | null
  preview: string | null
  warning: string | null
}

interface RankingSignals {
  score: number
  semanticScore: number
  matchReasons: string[]
  pathHints: string[]
  symbolHints: string[]
  recencyScore: number
  errorFingerprint: string | null
}

interface SessionContextSnapshotForIndex {
  contextView: {
    evidenceLedger?: ChatContextEvidenceRecord[]
  } | null
  evidenceLedger: ChatContextEvidenceRecord[]
}

interface RetrievalQueryRegistration {
  retrievalScopeId: string
  normalizedQuery: string
  retrievalCount: number
  repeated: boolean
}

interface RetrievalIndexBuildTelemetry {
  lastLoadSource: ChatContextRetrievalIndexLoadSource
  lastBuildDurationMs: number | null
  lastBuiltAt: number | null
}

function clampMaxChars(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), MaxRetrieveChars)
    : DefaultMaxRetrieveChars
}

function clampMaxResults(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(Math.floor(value), MaxSearchResults)
    : DefaultSearchResults
}

function truncate(value: string, maxChars: number): string {
  const trimmed = value.trim()
  return trimmed.length > maxChars ? `${trimmed.slice(0, maxChars).trimEnd()}...` : trimmed
}

function stringifyPayload(value: unknown, maxChars: number): string {
  if (typeof value === 'string') {
    return truncate(value, maxChars)
  }

  try {
    return truncate(JSON.stringify(value, null, 2), maxChars)
  } catch {
    return truncate(String(value), maxChars)
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

function maybeParseJson(value: string): unknown {
  const trimmed = value.trim()
  if (!trimmed || (!trimmed.startsWith('{') && !trimmed.startsWith('['))) {
    return null
  }

  try {
    return JSON.parse(trimmed)
  } catch {
    return null
  }
}

function isInternalCommandLogPath(path: string): boolean {
  if (!isAbsolute(path)) {
    return false
  }

  const fileName = basename(path)
  return InternalCommandLogPrefixes.some((prefix) => fileName.startsWith(prefix))
    && fileName.endsWith('.log')
}

function isInternalArtifactPath(path: string): boolean {
  if (!isAbsolute(path)) {
    return false
  }

  return path.replaceAll('\\', '/').includes('/.velaros/artifacts/')
}

function collectLogPathsFromValue(
  value: unknown,
  source: string,
  paths: ReferencedLogPath[] = []
): ReferencedLogPath[] {
  if (paths.length >= MaxReferencedLogs) {
    return paths
  }

  if (typeof value === 'string') {
    const parsed = maybeParseJson(value)
    if (parsed !== null) {
      collectLogPathsFromValue(parsed, source, paths)
      return paths
    }

    for (const match of value.matchAll(/"logPath"\s*:\s*"([^"]+)"/g)) {
      const path = match[1]
      if (path && isInternalCommandLogPath(path)) {
        paths.push({ path, source })
      }
      if (paths.length >= MaxReferencedLogs) {
        break
      }
    }
    return paths
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectLogPathsFromValue(item, source, paths)
      if (paths.length >= MaxReferencedLogs) {
        break
      }
    }
    return paths
  }

  const record = asRecord(value)
  if (!record) {
    return paths
  }

  for (const [key, nestedValue] of Object.entries(record)) {
    if (key === 'logPath' && typeof nestedValue === 'string' && isInternalCommandLogPath(nestedValue)) {
      paths.push({ path: nestedValue, source: `${source}.${key}` })
      if (paths.length >= MaxReferencedLogs) {
        break
      }
      continue
    }

    collectLogPathsFromValue(nestedValue, `${source}.${key}`, paths)
    if (paths.length >= MaxReferencedLogs) {
      break
    }
  }

  return paths
}

function collectReferencedLogPaths(serializedResult: string, displayResult: unknown): ReferencedLogPath[] {
  const seen = new Set<string>()
  return [
    ...collectLogPathsFromValue(serializedResult, 'serializedResult'),
    ...collectLogPathsFromValue(displayResult, 'displayResult'),
  ].filter((entry) => {
    if (seen.has(entry.path)) {
      return false
    }
    seen.add(entry.path)
    return true
  })
}

function collectArtifactPathsFromValue(
  value: unknown,
  source: string,
  paths: ReferencedArtifactPath[] = []
): ReferencedArtifactPath[] {
  if (paths.length >= MaxReferencedArtifacts) {
    return paths
  }

  if (typeof value === 'string') {
    const parsed = maybeParseJson(value)
    if (parsed !== null) {
      collectArtifactPathsFromValue(parsed, source, paths)
      return paths
    }

    if (isInternalArtifactPath(value)) {
      paths.push({ path: value, source })
    }
    return paths
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      collectArtifactPathsFromValue(item, source, paths)
      if (paths.length >= MaxReferencedArtifacts) {
        break
      }
    }
    return paths
  }

  const record = asRecord(value)
  if (!record) {
    return paths
  }

  for (const [key, nestedValue] of Object.entries(record)) {
    if (
      (key === 'path' || key === 'artifactPath') &&
      typeof nestedValue === 'string' &&
      isInternalArtifactPath(nestedValue)
    ) {
      paths.push({ path: nestedValue, source: `${source}.${key}` })
      if (paths.length >= MaxReferencedArtifacts) {
        break
      }
      continue
    }

    collectArtifactPathsFromValue(nestedValue, `${source}.${key}`, paths)
    if (paths.length >= MaxReferencedArtifacts) {
      break
    }
  }

  return paths
}

function collectReferencedArtifactPaths(
  serializedResult: string,
  displayResult: unknown
): ReferencedArtifactPath[] {
  const seen = new Set<string>()
  return [
    ...collectArtifactPathsFromValue(serializedResult, 'serializedResult'),
    ...collectArtifactPathsFromValue(displayResult, 'displayResult'),
  ].filter((entry) => {
    if (seen.has(entry.path)) {
      return false
    }
    seen.add(entry.path)
    return true
  })
}

function isTextArtifactPath(path: string): boolean {
  return [
    '.csv',
    '.html',
    '.json',
    '.log',
    '.md',
    '.svg',
    '.text',
    '.txt',
    '.xml',
    '.yaml',
    '.yml',
  ].includes(extname(path).toLowerCase())
}

function isBinaryBuffer(buffer: Buffer): boolean {
  const checkLength = Math.min(buffer.length, 8192)
  for (let index = 0; index < checkLength; index += 1) {
    if (buffer[index] === 0) {
      return true
    }
  }
  return false
}

function getMessageText(message: ChatMessage): string {
  return message.blocks
    .filter((block): block is TextBlock => block.type === 'text')
    .map((block) => block.text.trim())
    .filter((text) => text.length)
    .join('\n')
}

function getMessageToolBlocks(message: ChatMessage): ToolCallBlock[] {
  return message.blocks.filter((block): block is ToolCallBlock => block.type === 'tool-call')
}

function normalizeSearchTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(/\s+/)
    .map((term) => term.trim())
    .filter((term) => term.length >= 2)
    .slice(0, 12)
}

function normalizeQuerySignature(query: string, terms: string[]): string {
  const normalized = query.toLowerCase().replace(/\s+/g, ' ').trim()
  const termSignature = [...terms].sort().join(' ')
  return termSignature || normalized
}

function extractPathHints(text: string): string[] {
  const hints = new Set<string>()
  for (const match of text.matchAll(/[~./\w-]*[\w.-]+\/[\w./-]+|[\w.-]+\.(?:[cm]?[jt]sx?|json|md|css|scss|py|rs|go|java|kt|swift|ya?ml|toml|html|xml|sh|sql|log|txt)/gi)) {
    const value = match[0]?.replace(/[),.;:'"`\]]+$/g, '').toLowerCase()
    if (value && value.length >= 4) {
      hints.add(value)
    }
    if (hints.size >= 16) {
      break
    }
  }
  return [...hints]
}

function extractSymbolHints(text: string): string[] {
  const hints = new Set<string>()
  for (const match of text.matchAll(/\b[A-Za-z_$][\w$]{2,}\b/g)) {
    const value = match[0]
    const normalized = value.toLowerCase()
    if (CommonSymbolStopWords.has(normalized)) {
      continue
    }

    if (value.includes('_') || value.includes('$') || /[A-Z]/.test(value.slice(1)) || value.length >= 6) {
      hints.add(value)
    }

    if (hints.size >= 16) {
      break
    }
  }
  return [...hints]
}

function countHintMatches(haystack: string, hints: string[]): number {
  return hints.reduce((count, hint) => {
    const basenameHint = hint.split('/').pop() ?? hint
    return haystack.includes(hint.toLowerCase()) || haystack.includes(basenameHint.toLowerCase())
      ? count + 1
      : count
  }, 0)
}

function findNeedleTerms(text: string, needles: string[]): string[] {
  return needles.filter((term) => text.includes(term))
}

function scoreTextMatch(text: string, terms: string[]): number {
  if (!terms.length) {
    return 0
  }

  const lower = text.toLowerCase()
  return terms.reduce((score, term) => score + (lower.includes(term) ? 1 : 0), 0) / terms.length
}

function rankContextText(input: {
  query: string
  terms: string[]
  text: string
  index?: number
  total?: number
}): RankingSignals {
  const lowerText = input.text.toLowerCase()
  const lowerQuery = input.query.toLowerCase()
  const queryPathHints = extractPathHints(input.query)
  const textPathHints = extractPathHints(input.text)
  const querySymbolHints = extractSymbolHints(input.query)
  const textSymbolHints = extractSymbolHints(input.text)
  const matchedPaths = queryPathHints.filter((hint) => countHintMatches(lowerText, [hint]) > 0)
  const matchedSymbols = querySymbolHints.filter((hint) =>
    lowerText.includes(hint.toLowerCase())
  )
  const termScore = scoreTextMatch(input.text, input.terms)
  const exactPhraseScore =
    lowerQuery.length >= 4 && lowerText.includes(lowerQuery)
      ? 1
      : 0
  const pathScore = queryPathHints.length
    ? matchedPaths.length / queryPathHints.length
    : 0
  const symbolScore = querySymbolHints.length
    ? matchedSymbols.length / querySymbolHints.length
    : 0
  const queryErrorTerms = findNeedleTerms(lowerQuery, ErrorNeedleTerms)
  const textErrorTerms = findNeedleTerms(lowerText, ErrorNeedleTerms)
  const errorScore = queryErrorTerms.length && textErrorTerms.length ? 1 : 0
  const queryPlanTerms = findNeedleTerms(lowerQuery, PlanNeedleTerms)
  const textPlanTerms = findNeedleTerms(lowerText, PlanNeedleTerms)
  const planScore = queryPlanTerms.length && textPlanTerms.length ? 1 : 0
  const total = Math.max(1, input.total ?? 1)
  const index = Math.max(0, input.index ?? total - 1)
  const recencyScore = total <= 1 ? 1 : index / (total - 1)
  const semanticScore =
    termScore * 0.48 +
    exactPhraseScore * 0.18 +
    pathScore * 0.22 +
    symbolScore * 0.18 +
    errorScore * 0.16 +
    planScore * 0.1
  const matchReasons = [
    termScore > 0 ? 'term-match' : null,
    exactPhraseScore > 0 ? 'exact-phrase' : null,
    pathScore > 0 ? 'path-overlap' : null,
    symbolScore > 0 ? 'symbol-overlap' : null,
    errorScore > 0 ? 'error-fingerprint' : null,
    planScore > 0 ? 'plan-link' : null,
    semanticScore > 0 && recencyScore >= 0.75 ? 'recent-turn' : null,
  ].filter((item): item is string => !!item)
  const score = semanticScore + (semanticScore > 0 ? recencyScore * 0.12 : 0)
  const errorFingerprint = textErrorTerms.length
    ? [...new Set(textErrorTerms)].slice(0, 4).join(',')
    : null

  return {
    score,
    semanticScore,
    matchReasons,
    pathHints: matchedPaths.length ? matchedPaths : textPathHints.slice(0, 4),
    symbolHints: matchedSymbols.length ? matchedSymbols : textSymbolHints.slice(0, 4),
    recencyScore,
    errorFingerprint,
  }
}

function buildSearchSnippet(text: string, terms: string[], maxChars: number): string | null {
  const trimmed = text.trim()
  if (!trimmed) {
    return null
  }

  const lower = trimmed.toLowerCase()
  const firstMatch = terms
    .map((term) => lower.indexOf(term))
    .filter((index) => index >= 0)
    .sort((left, right) => left - right)[0]
  const start = firstMatch === undefined ? 0 : Math.max(0, firstMatch - Math.floor(maxChars / 3))
  return truncate(trimmed.slice(start, start + maxChars), maxChars)
}

function buildRetrievalScoreStats(scores: number[]): ChatContextRetrievalScoreStats {
  const buckets = [
    { label: '0.75-1.00', minScore: 0.75, maxScore: 1, count: 0 },
    { label: '0.50-0.75', minScore: 0.5, maxScore: 0.75, count: 0 },
    { label: '0.25-0.50', minScore: 0.25, maxScore: 0.5, count: 0 },
    { label: '0.00-0.25', minScore: 0, maxScore: 0.25, count: 0 },
  ]
  const normalizedScores = scores.filter((score) => Number.isFinite(score))
  for (const score of normalizedScores) {
    const bucket = buckets.find((item) =>
      item.maxScore === 1
        ? score >= item.minScore && score <= item.maxScore
        : score >= item.minScore && score < item.maxScore
    )
    if (bucket) {
      bucket.count += 1
    }
  }

  if (!normalizedScores.length) {
    return {
      min: null,
      max: null,
      average: null,
      buckets,
    }
  }

  const min = Math.min(...normalizedScores)
  const max = Math.max(...normalizedScores)
  const average =
    normalizedScores.reduce((total, score) => total + score, 0) / normalizedScores.length

  return {
    min,
    max,
    average,
    buckets,
  }
}

class ChatContextRetrievalService {
  private readonly retrievalCounts = new Map<string, number>()
  private readonly queryCounts = new Map<string, number>()
  private readonly recentQueryTracesBySession = new Map<string, ChatContextRetrievalQueryTraceEntry[]>()
  private readonly indexBuildTelemetryBySession = new Map<string, RetrievalIndexBuildTelemetry>()

  constructor(
    private readonly payloadStore: ChatPayloadStore,
    private readonly stateStore: ChatStateStore,
    private readonly indexStore: ChatContextRetrievalIndexStore =
      new ChatContextRetrievalIndexFileStore()
  ) {}

  async retrieveContextPayload(
    request: ChatContextRetrievePayloadRequest
  ): Promise<ChatContextRetrievedPayload> {
    const sessionId = request.sessionId.trim()
    const handleId = request.handleId.trim()
    const retrievalScopeId = request.retrievalScopeId?.trim() || sessionId
    const maxChars = clampMaxChars(request.maxChars)
    const countKey = `${sessionId}:${retrievalScopeId}:${handleId}`
    const retrievalCount = (this.retrievalCounts.get(countKey) ?? 0) + 1
    this.retrievalCounts.set(countKey, retrievalCount)
    const repeated = retrievalCount > 1

    if (handleId.startsWith('tool:')) {
      return this.retrieveToolPayload(
        sessionId,
        handleId,
        retrievalScopeId,
        maxChars,
        repeated,
        retrievalCount
      )
    }

    if (handleId.startsWith('message:')) {
      return this.retrieveMessagePayload(
        sessionId,
        handleId,
        retrievalScopeId,
        maxChars,
        repeated,
        retrievalCount
      )
    }

    return {
      handleId,
      sessionId,
      found: false,
      kind: 'unknown',
      content: null,
      repeated,
      retrievalCount,
      warning:
        'Unknown dynamic context handle. Use one of the handles shown in the compacted context.',
    }
  }

  async searchConversationHistory(
    request: ChatContextSearchConversationHistoryRequest
  ): Promise<ChatContextSearchConversationHistoryResult> {
    const sessionId = request.sessionId.trim()
    const query = request.query.trim()
    const retrievalScopeId = request.retrievalScopeId?.trim() || sessionId
    const maxResults = clampMaxResults(request.maxResults)
    const maxChars = clampMaxChars(request.maxChars)
    const terms = normalizeSearchTerms(query)
    const queryRegistration = this.registerRetrievalQuery({
      sessionId,
      retrievalScopeId,
      kind: 'conversation-history',
      query,
      terms,
    })
    const index = await this.loadRetrievalIndex(sessionId)
    const totalMessages = index.messages.length

    const matchedItems = index.messages
      .map((message): ChatContextSearchConversationHistoryItem | null => {
        const ranking = rankContextText({
          query,
          terms,
          text: message.searchableText,
          index: message.messageIndex,
          total: totalMessages,
        })
        if (ranking.semanticScore <= 0 && terms.length) {
          return null
        }

        return {
          handleId: message.handleId,
          messageId: message.messageId,
          messageIndex: message.messageIndex,
          role: message.role,
          timestamp: message.timestamp,
          score: ranking.score,
          matchReasons: ranking.matchReasons,
          pathHints: ranking.pathHints,
          symbolHints: ranking.symbolHints,
          recencyScore: ranking.recencyScore,
          errorFingerprint: ranking.errorFingerprint,
          summary: truncate(message.summary, Math.min(240, maxChars)),
          matchedText: buildSearchSnippet(
            message.text || message.searchableText,
            terms,
            Math.min(900, maxChars)
          ),
          toolNames: message.toolNames,
        }
      })
      .filter((item): item is ChatContextSearchConversationHistoryItem => !!item)
      .sort((left, right) => {
        if (right.score !== left.score) {
          return right.score - left.score
        }

        return right.messageIndex - left.messageIndex
      })
    const items = matchedItems.slice(0, maxResults)
    const trace = this.recordRetrievalQueryTrace({
      sessionId,
      retrievalScopeId,
      kind: 'conversation-history',
      query,
      registration: queryRegistration,
      totalCandidates: totalMessages,
      matchedCount: matchedItems.length,
      matchedScores: matchedItems.map((item) => item.score),
      returnedItems: items.map((item) => ({
        handleId: item.handleId,
        score: item.score,
        matchReasons: item.matchReasons,
      })),
    })

    return {
      sessionId,
      query,
      totalMessages: index.messages.length,
      items,
      trace,
      warning: trace.warning,
    }
  }

  async readEvidence(
    request: ChatContextReadEvidenceRequest
  ): Promise<ChatContextReadEvidenceResult> {
    const sessionId = request.sessionId.trim()
    const evidenceId = request.evidenceId.trim()
    const retrievalScopeId = request.retrievalScopeId?.trim() || sessionId
    const maxChars = clampMaxChars(request.maxChars)
    const countKey = `${sessionId}:${retrievalScopeId}:evidence:${evidenceId}`
    const retrievalCount = (this.retrievalCounts.get(countKey) ?? 0) + 1
    this.retrievalCounts.set(countKey, retrievalCount)
    const repeated = retrievalCount > 1
    const index = await this.loadRetrievalIndex(sessionId)
    const evidence = index.evidence.find((record) => record.id === evidenceId) ?? null

    if (!evidence) {
      return {
        sessionId,
        evidenceId,
        found: false,
        evidence: null,
        payloadHandleId: null,
        repeated,
        retrievalCount,
        warning: 'Evidence was not found in the active Context OS view or runtime ledger.',
      }
    }

    const stale = evidence.lifecycle === 'stale' || evidence.lifecycle === 'reread-required'
    const payloadHandleId = this.resolveEvidencePayloadHandle(evidence)
    const repeatedWarning = repeated
      ? 'This evidence has already been read in the current execution scope; use the returned record or read its payload handle instead of rereading it.'
      : null
    const warning = [
      stale
        ? 'This evidence is stale or reread-required. Re-read the workspace file before relying on its old excerpt.'
        : null,
      repeatedWarning,
    ]
      .filter((item): item is string => !!item)
      .join(' ')
    return {
      sessionId,
      evidenceId,
      found: true,
      evidence: {
        ...evidence,
        excerpt: evidence.excerpt ? truncate(evidence.excerpt, maxChars) : evidence.excerpt,
      },
      payloadHandleId,
      repeated,
      retrievalCount,
      warning: warning || null,
    }
  }

  async readToolPayload(
    request: ChatContextReadToolPayloadRequest
  ): Promise<ChatContextRetrievedPayload> {
    return this.retrieveContextPayload({
      sessionId: request.sessionId,
      handleId: `tool:${request.toolCallId.trim()}`,
      retrievalScopeId: request.retrievalScopeId,
      reason: request.reason ?? 'Read specific saved tool payload',
      maxChars: request.maxChars,
    })
  }

  async searchTerminalOutput(
    request: ChatContextSearchTerminalOutputRequest
  ): Promise<ChatContextSearchTerminalOutputResult> {
    const sessionId = request.sessionId.trim()
    const query = request.query.trim()
    const retrievalScopeId = request.retrievalScopeId?.trim() || sessionId
    const terms = normalizeSearchTerms(query)
    const queryRegistration = this.registerRetrievalQuery({
      sessionId,
      retrievalScopeId,
      kind: 'terminal-output',
      query,
      terms,
    })
    const maxResults = clampMaxResults(request.maxResults)
    const maxChars = clampMaxChars(request.maxChars)
    const index = await this.loadRetrievalIndex(sessionId)
    const items: ChatContextSearchTerminalOutputItem[] = []

    for (const toolPayload of index.toolPayloads) {
      const snippets = await this.readReferencedLogs(toolPayload.logReferences, maxChars)
      for (const snippet of snippets) {
        const haystack = [
          toolPayload.searchableText,
          snippet.path,
          snippet.source,
          snippet.content ?? '',
        ].join('\n')
        const ranking = rankContextText({
          query,
          terms,
          text: haystack,
        })
        if (ranking.semanticScore <= 0 && terms.length) {
          continue
        }

        items.push({
          handleId: toolPayload.handleId,
          toolCallId: toolPayload.toolCallId,
          logPath: snippet.path,
          source: snippet.source,
          score: ranking.score,
          matchReasons: ranking.matchReasons,
          snippet: buildSearchSnippet(snippet.content ?? snippet.path, terms, Math.min(1_500, maxChars)) ?? '',
          truncated: snippet.truncated,
          warning: snippet.warning,
        })
      }
    }
    const sortedItems = items.sort((left, right) => {
      if (right.score !== left.score) {
        return right.score - left.score
      }

      return left.logPath.localeCompare(right.logPath)
    })
    const returnedItems = sortedItems.slice(0, maxResults)
    const trace = this.recordRetrievalQueryTrace({
      sessionId,
      retrievalScopeId,
      kind: 'terminal-output',
      query,
      registration: queryRegistration,
      totalCandidates: index.toolPayloads.reduce(
        (total, toolPayload) => total + toolPayload.logReferences.length,
        0
      ),
      matchedCount: sortedItems.length,
      matchedScores: sortedItems.map((item) => item.score),
      returnedItems: returnedItems.map((item) => ({
        handleId: item.handleId,
        score: item.score,
        matchReasons: item.matchReasons,
      })),
    })

    return {
      sessionId,
      query,
      items: returnedItems,
      trace,
      warning: trace.warning,
    }
  }

  async getRetrievalIndexDiagnostics(
    sessionId: string
  ): Promise<ChatContextRetrievalIndexDiagnostics | null> {
    const diagnostics = await (this.indexStore.getDiagnostics?.(sessionId) ?? null)
    if (!diagnostics) {
      return null
    }

    const telemetry = this.indexBuildTelemetryBySession.get(sessionId.trim())

    return {
      ...diagnostics,
      lastLoadSource: telemetry?.lastLoadSource ?? diagnostics.lastLoadSource,
      lastBuildDurationMs: telemetry?.lastBuildDurationMs ?? diagnostics.lastBuildDurationMs,
      lastBuiltAt: telemetry?.lastBuiltAt ?? diagnostics.lastBuiltAt,
      recentQueries: this.getRecentQueryTraces(sessionId),
    }
  }

  private registerRetrievalQuery(input: {
    sessionId: string
    retrievalScopeId: string
    kind: ChatContextRetrievalQueryKind
    query: string
    terms: string[]
  }): RetrievalQueryRegistration {
    const normalizedQuery = normalizeQuerySignature(input.query, input.terms)
    const key = [
      input.sessionId,
      input.retrievalScopeId,
      input.kind,
      normalizedQuery,
    ].join(':')
    const retrievalCount = (this.queryCounts.get(key) ?? 0) + 1
    this.queryCounts.set(key, retrievalCount)

    return {
      retrievalScopeId: input.retrievalScopeId,
      normalizedQuery,
      retrievalCount,
      repeated: retrievalCount > 1,
    }
  }

  private recordRetrievalQueryTrace(input: {
    sessionId: string
    retrievalScopeId: string
    kind: ChatContextRetrievalQueryKind
    query: string
    registration: RetrievalQueryRegistration
    totalCandidates: number
    matchedCount: number
    matchedScores: number[]
    returnedItems: Array<{
      handleId: string
      score: number
      matchReasons: string[]
    }>
  }): ChatContextRetrievalQueryTraceEntry {
    const repeatedWarning = input.registration.retrievalCount >= RepeatedSearchWarningThreshold
      ? 'This retrieval query was already searched in the current execution scope; use the returned handles/evidence ids, or narrow the query with a new file path, symbol, or error fingerprint.'
      : null
    const trace: ChatContextRetrievalQueryTraceEntry = {
      id: `retrieval-query-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      sessionId: input.sessionId,
      retrievalScopeId: input.retrievalScopeId,
      kind: input.kind,
      query: input.query,
      normalizedQuery: input.registration.normalizedQuery,
      requestedAt: Date.now(),
      repeated: input.registration.repeated,
      retrievalCount: input.registration.retrievalCount,
      totalCandidates: input.totalCandidates,
      matchedCount: input.matchedCount,
      returnedCount: input.returnedItems.length,
      topScore: input.returnedItems[0]?.score ?? null,
      topHandleIds: input.returnedItems.slice(0, 6).map((item) => item.handleId),
      matchReasons: [
        ...new Set(input.returnedItems.flatMap((item) => item.matchReasons)),
      ].slice(0, 10),
      scoreStats: buildRetrievalScoreStats(input.matchedScores),
      warning: repeatedWarning,
    }
    const traces = this.recentQueryTracesBySession.get(input.sessionId) ?? []
    this.recentQueryTracesBySession.set(
      input.sessionId,
      [...traces, trace].slice(-MaxRecentQueryTracesPerSession)
    )
    return trace
  }

  private getRecentQueryTraces(sessionId: string): ChatContextRetrievalQueryTraceEntry[] {
    return this.recentQueryTracesBySession.get(sessionId.trim()) ?? []
  }

  private async loadRetrievalIndex(sessionId: string): Promise<ChatContextRetrievalIndexSnapshot> {
    const normalizedSessionId = sessionId.trim()
    const freshIndex = await this.indexStore
      .loadFresh(normalizedSessionId)
      .catch(() => null)
    if (freshIndex) {
      this.indexBuildTelemetryBySession.set(normalizedSessionId, {
        lastLoadSource: 'fresh-index',
        lastBuildDurationMs: null,
        lastBuiltAt: freshIndex.builtAt,
      })
      return freshIndex
    }

    const buildStartedAt = Date.now()
    const rebuiltIndex = await this.buildRetrievalIndex(normalizedSessionId)
    await this.indexStore.save(normalizedSessionId, rebuiltIndex).catch(() => undefined)
    this.indexBuildTelemetryBySession.set(normalizedSessionId, {
      lastLoadSource: 'rebuilt-index',
      lastBuildDurationMs: Date.now() - buildStartedAt,
      lastBuiltAt: rebuiltIndex.builtAt,
    })
    return rebuiltIndex
  }

  private async buildRetrievalIndex(sessionId: string): Promise<ChatContextRetrievalIndexSnapshot> {
    const [messages, payloads, contextSnapshot] = await Promise.all([
      this.stateStore.loadSessionMessages(sessionId),
      this.payloadStore.loadSessionPayloads(sessionId),
      this.loadSessionContextSnapshotForIndex(sessionId),
    ])
    const evidence = this.dedupeEvidence([
      ...(contextSnapshot.contextView?.evidenceLedger ?? []),
      ...contextSnapshot.evidenceLedger,
    ])

    return {
      version: ChatContextRetrievalIndexVersion,
      sessionId,
      builtAt: Date.now(),
      sourceFingerprint: {
        stateMtimeMs: null,
        payloadMtimeMs: null,
      },
      messages: messages.map((message, index) => {
        const text = getMessageText(message)
        const toolBlocks = getMessageToolBlocks(message)
        const toolNames = [...new Set(toolBlocks.map((block) => block.toolName))]
        const searchableText = [
          text,
          message.role,
          message.id,
          ...toolNames,
          ...toolBlocks.map((block) => stringifyPayload(block.args, 1_000)),
        ].join('\n')

        return {
          handleId: `message:${index}`,
          messageId: message.id,
          messageIndex: index,
          role: message.role,
          timestamp: message.timestamp,
          text,
          searchableText,
          summary: truncate(text || `${message.role} message`, 240),
          toolNames,
        }
      }),
      toolPayloads: Object.entries(payloads.toolResults).map(([toolCallId, payload]) => ({
        handleId: `tool:${toolCallId}`,
        toolCallId,
        searchableText: [
          toolCallId,
          truncate(payload.serializedResult, IndexedToolResultChars),
          stringifyPayload(payload.displayResult, IndexedToolDisplayChars),
        ].join('\n'),
        logReferences: collectReferencedLogPaths(payload.serializedResult, payload.displayResult),
        artifactReferences: collectReferencedArtifactPaths(
          payload.serializedResult,
          payload.displayResult
        ),
      })),
      evidence,
    }
  }

  private async loadSessionContextSnapshotForIndex(
    sessionId: string
  ): Promise<SessionContextSnapshotForIndex> {
    const maybeStateStore = this.stateStore as {
      loadSessionContextSnapshot?: (sessionId: string) => Promise<SessionContextSnapshotForIndex>
    }
    if (typeof maybeStateStore.loadSessionContextSnapshot !== 'function') {
      return {
        contextView: null,
        evidenceLedger: [],
      }
    }

    const snapshot = await maybeStateStore.loadSessionContextSnapshot(sessionId)
    return {
      contextView: snapshot.contextView ?? null,
      evidenceLedger: Array.isArray(snapshot.evidenceLedger) ? snapshot.evidenceLedger : [],
    }
  }

  private dedupeEvidence(
    records: ChatContextEvidenceRecord[]
  ): ChatContextEvidenceRecord[] {
    const seen = new Set<string>()
    const deduped: ChatContextEvidenceRecord[] = []

    for (const record of records) {
      if (!record.id || seen.has(record.id)) {
        continue
      }

      seen.add(record.id)
      deduped.push(record)
    }

    return deduped
  }

  private resolveEvidencePayloadHandle(evidence: ChatContextEvidenceRecord): string | null {
    if (evidence.fullPayloadRef?.startsWith('tool:')) {
      return evidence.fullPayloadRef
    }

    return evidence.toolCallId ? `tool:${evidence.toolCallId}` : null
  }

  private async retrieveToolPayload(
    sessionId: string,
    handleId: string,
    retrievalScopeId: string,
    maxChars: number,
    repeated: boolean,
    retrievalCount: number
  ): Promise<ChatContextRetrievedPayload> {
    const toolCallId = handleId.slice('tool:'.length)
    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    const payload = snapshot.toolResults[toolCallId]

    if (!payload) {
      return {
        handleId,
        sessionId,
        found: false,
        kind: 'tool-result',
        content: null,
        repeated,
        retrievalCount,
        warning: 'Tool payload was not found in the session workspace payload store.',
        metadata: { toolCallId },
      }
    }

    const logReferences = collectReferencedLogPaths(payload.serializedResult, payload.displayResult)
    const logSnippets = await this.readReferencedLogs(
      logReferences,
      Math.max(1_000, Math.floor(maxChars * 0.35))
    )
    const artifactReferences = collectReferencedArtifactPaths(
      payload.serializedResult,
      payload.displayResult
    )
    const artifactManifests = await this.readReferencedArtifactManifests(artifactReferences)
    const hasReferences = logSnippets.length > 0 || artifactManifests.length > 0
    const serializedBudget = hasReferences
      ? Math.max(1_000, Math.floor(maxChars * 0.42))
      : maxChars
    const displayBudget = hasReferences
      ? Math.max(1_000, Math.floor(maxChars * 0.16))
      : Math.max(1_000, Math.floor(maxChars / 2))
    const content = [
      `toolCallId: ${toolCallId}`,
      'serializedResult:',
      truncate(payload.serializedResult, serializedBudget),
      'displayResult:',
      stringifyPayload(payload.displayResult, displayBudget),
      logSnippets.length ? `referencedLogs:\n${this.formatLogSnippets(logSnippets)}` : null,
      artifactManifests.length
        ? `referencedArtifacts:\n${this.formatArtifactManifests(artifactManifests)}`
        : null,
    ]
      .filter((item): item is string => !!item)
      .join('\n')

    return {
      handleId,
      sessionId,
      found: true,
      kind: 'tool-result',
      content,
      repeated,
      retrievalCount,
      warning: repeated
        ? 'This handle has already been retrieved in the current execution scope; use the returned content before retrieving it again.'
        : null,
      metadata: {
        toolCallId,
        retrievalScopeId,
        referencedLogs: logSnippets.map((snippet) => ({
          path: snippet.path,
          source: snippet.source,
          size: snippet.size,
          truncated: snippet.truncated,
          warning: snippet.warning,
        })),
        referencedArtifacts: artifactManifests.map((artifact) => ({
          path: artifact.path,
          source: artifact.source,
          filename: artifact.filename,
          type: artifact.type,
          size: artifact.size,
          hasPreview: artifact.preview !== null,
          warning: artifact.warning,
        })),
      },
    }
  }

  private async retrieveMessagePayload(
    sessionId: string,
    handleId: string,
    retrievalScopeId: string,
    maxChars: number,
    repeated: boolean,
    retrievalCount: number
  ): Promise<ChatContextRetrievedPayload> {
    const index = Number.parseInt(handleId.slice('message:'.length), 10)
    if (!Number.isInteger(index) || index < 0) {
      return {
        handleId,
        sessionId,
        found: false,
        kind: 'message',
        content: null,
        repeated,
        retrievalCount,
        warning: 'Invalid message handle index.',
      }
    }

    const messages = await this.stateStore.loadSessionMessages(sessionId)
    const message = messages[index]
    if (!message) {
      return {
        handleId,
        sessionId,
        found: false,
        kind: 'message',
        content: null,
        repeated,
        retrievalCount,
        warning: 'Message was not found in the saved session state.',
        metadata: { index },
      }
    }

    const serialized = await this.loadSerializedMessage(sessionId, message)
    const toolBlocks = getMessageToolBlocks(message)
    const content = [
      `messageIndex: ${index}`,
      `role: ${message.role}`,
      `timestamp: ${message.timestamp}`,
      getMessageText(message) ? `text:\n${getMessageText(message)}` : null,
      serialized ? `serialized:\n${stringifyPayload(serialized, maxChars)}` : null,
      toolBlocks.length
        ? `toolBlocks:\n${stringifyPayload(
            toolBlocks.map((block) => ({
              toolCallId: block.toolCallId,
              toolName: block.toolName,
              args: block.args,
              error: block.error,
            })),
            Math.max(1_000, Math.floor(maxChars / 2))
          )}`
        : null,
    ]
      .filter((item): item is string => !!item)
      .join('\n')

    return {
      handleId,
      sessionId,
      found: true,
      kind: 'message',
      content: truncate(content, maxChars),
      repeated,
      retrievalCount,
      warning: repeated
        ? 'This handle has already been retrieved in the current execution scope; avoid repeated retrieval loops.'
        : null,
      metadata: {
        index,
        messageId: message.id,
        retrievalScopeId,
      },
    }
  }

  private async loadSerializedMessage(
    sessionId: string,
    message: ChatMessage
  ): Promise<SerializedMessage | null> {
    if (message.serialized) {
      return message.serialized
    }

    if (!message.serializedStoredInWorkspace) {
      return null
    }

    const snapshot = await this.payloadStore.loadSessionPayloads(sessionId)
    return message.role === 'assistant'
      ? snapshot.assistantMessages[message.id] ?? null
      : snapshot.userMessages[message.id] ?? null
  }

  private async readReferencedLogs(
    references: ReferencedLogPath[],
    totalBudgetChars: number
  ): Promise<LogReadSnippet[]> {
    if (!references.length) {
      return []
    }

    const perLogBudget = Math.max(
      800,
      Math.floor(totalBudgetChars / Math.min(references.length, MaxReferencedLogs))
    )
    const snippets: LogReadSnippet[] = []

    for (const reference of references.slice(0, MaxReferencedLogs)) {
      snippets.push(await this.readReferencedLog(reference, perLogBudget))
    }

    return snippets
  }

  private async readReferencedLog(
    reference: ReferencedLogPath,
    maxChars: number
  ): Promise<LogReadSnippet> {
    if (!isInternalCommandLogPath(reference.path)) {
      return {
        ...reference,
        content: null,
        size: null,
        truncated: false,
        warning: 'Skipped non-internal log path.',
      }
    }

    const stats = await lstat(reference.path).catch(() => null)
    if (!stats) {
      return {
        ...reference,
        content: null,
        size: null,
        truncated: false,
        warning: 'Referenced log file no longer exists.',
      }
    }

    if (!stats.isFile() || stats.isSymbolicLink()) {
      return {
        ...reference,
        content: null,
        size: stats.size,
        truncated: false,
        warning: 'Referenced log is not a regular file.',
      }
    }

    const handle = await open(reference.path, 'r').catch(() => null)
    if (!handle) {
      return {
        ...reference,
        content: null,
        size: stats.size,
        truncated: false,
        warning: 'Referenced log could not be opened.',
      }
    }

    try {
      const maxBytes = Math.max(maxChars * 4, 1)
      const truncated = stats.size > maxBytes
      const buffer = truncated
        ? await this.readHeadAndTail(handle, stats.size, maxBytes)
        : await this.readBytes(handle, stats.size, 0)

      if (isBinaryBuffer(buffer)) {
        return {
          ...reference,
          content: null,
          size: stats.size,
          truncated,
          warning: 'Referenced log appears to be binary.',
        }
      }

      return {
        ...reference,
        content: truncate(buffer.toString('utf-8'), maxChars),
        size: stats.size,
        truncated,
        warning: null,
      }
    } finally {
      await handle.close().catch(() => null)
    }
  }

  private async readHeadAndTail(
    handle: Awaited<ReturnType<typeof open>>,
    fileSize: number,
    maxBytes: number
  ): Promise<Buffer> {
    const headBytes = Math.max(1, Math.floor(maxBytes * LogReadHeadRatio))
    const tailBytes = Math.max(1, maxBytes - headBytes)
    const head = await this.readBytes(handle, headBytes, 0)
    const tailStart = Math.max(fileSize - tailBytes, headBytes)
    const tail = await this.readBytes(handle, Math.max(fileSize - tailStart, 0), tailStart)
    const marker = Buffer.from(
      `\n... omitted ${Math.max(fileSize - head.length - tail.length, 0)} bytes ...\n`
    )
    return Buffer.concat([head, marker, tail])
  }

  private async readBytes(
    handle: Awaited<ReturnType<typeof open>>,
    bytesToRead: number,
    position: number
  ): Promise<Buffer> {
    if (bytesToRead <= 0) {
      return Buffer.alloc(0)
    }

    const buffer = Buffer.alloc(bytesToRead)
    const { bytesRead } = await handle.read(buffer, 0, bytesToRead, position)
    return buffer.subarray(0, bytesRead)
  }

  private async readReferencedArtifactManifests(
    references: ReferencedArtifactPath[]
  ): Promise<ArtifactManifestSnippet[]> {
    const snippets: ArtifactManifestSnippet[] = []

    for (const reference of references.slice(0, MaxReferencedArtifacts)) {
      snippets.push(await this.readReferencedArtifactManifest(reference))
    }

    return snippets
  }

  private async readReferencedArtifactManifest(
    reference: ReferencedArtifactPath
  ): Promise<ArtifactManifestSnippet> {
    const filename = basename(reference.path)
    const type = this.inferArtifactType(reference.path)

    if (!isInternalArtifactPath(reference.path)) {
      return {
        ...reference,
        filename,
        type,
        size: null,
        preview: null,
        warning: 'Skipped non-internal artifact path.',
      }
    }

    const stats = await lstat(reference.path).catch(() => null)
    if (!stats) {
      return {
        ...reference,
        filename,
        type,
        size: null,
        preview: null,
        warning: 'Referenced artifact no longer exists.',
      }
    }

    if (!stats.isFile() || stats.isSymbolicLink()) {
      return {
        ...reference,
        filename,
        type,
        size: stats.size,
        preview: null,
        warning: 'Referenced artifact is not a regular file.',
      }
    }

    if (!isTextArtifactPath(reference.path)) {
      return {
        ...reference,
        filename,
        type,
        size: stats.size,
        preview: null,
        warning: null,
      }
    }

    const handle = await open(reference.path, 'r').catch(() => null)
    if (!handle) {
      return {
        ...reference,
        filename,
        type,
        size: stats.size,
        preview: null,
        warning: 'Referenced artifact could not be opened.',
      }
    }

    try {
      const buffer = await this.readBytes(
        handle,
        Math.min(stats.size, ArtifactPreviewChars * 4),
        0
      )

      if (isBinaryBuffer(buffer)) {
        return {
          ...reference,
          filename,
          type,
          size: stats.size,
          preview: null,
          warning: 'Referenced artifact appears to be binary.',
        }
      }

      return {
        ...reference,
        filename,
        type,
        size: stats.size,
        preview: truncate(buffer.toString('utf-8'), ArtifactPreviewChars),
        warning: null,
      }
    } finally {
      await handle.close().catch(() => null)
    }
  }

  private inferArtifactType(path: string): string {
    const normalized = path.replaceAll('\\', '/')
    const marker = '/.velaros/artifacts/'
    const markerIndex = normalized.indexOf(marker)
    if (markerIndex < 0) {
      return extname(path).replace(/^\./, '') || 'unknown'
    }

    const tail = normalized.slice(markerIndex + marker.length)
    return tail.split('/')[0] || extname(path).replace(/^\./, '') || 'unknown'
  }

  private formatLogSnippets(snippets: LogReadSnippet[]): string {
    return snippets
      .map((snippet, index) => {
        const header = [
          `#${index + 1}`,
          `path: ${snippet.path}`,
          `source: ${snippet.source}`,
          `size: ${snippet.size ?? 'unknown'}`,
          `truncated: ${snippet.truncated}`,
          snippet.warning ? `warning: ${snippet.warning}` : null,
        ]
          .filter((item): item is string => !!item)
          .join('\n')
        const body = snippet.content ? `content:\n${snippet.content}` : 'content: <unavailable>'
        return `${header}\n${body}`
      })
      .join('\n---\n')
  }

  private formatArtifactManifests(snippets: ArtifactManifestSnippet[]): string {
    return snippets
      .map((snippet, index) => {
        const header = [
          `#${index + 1}`,
          `path: ${snippet.path}`,
          `source: ${snippet.source}`,
          `type: ${snippet.type}`,
          `filename: ${snippet.filename}`,
          `size: ${snippet.size ?? 'unknown'}`,
          snippet.warning ? `warning: ${snippet.warning}` : null,
        ]
          .filter((item): item is string => !!item)
          .join('\n')
        const preview = snippet.preview ? `preview:\n${snippet.preview}` : 'preview: <not included>'
        return `${header}\n${preview}`
      })
      .join('\n---\n')
  }
}

export { ChatContextRetrievalService }
