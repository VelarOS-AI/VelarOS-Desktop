import type {
  ChatContextReadEvidenceRequest,
  ChatContextReadEvidenceResult,
  ChatContextReadToolPayloadRequest,
  ChatContextRetrievalIndexLoadSource,
  ChatContextRetrievedPayload,
  ChatContextRetrievePayloadRequest,
  ChatContextSearchConversationHistoryItem,
  ChatContextSearchConversationHistoryRequest,
  ChatContextSearchConversationHistoryResult,
  ChatContextSearchTerminalOutputItem,
  ChatContextSearchTerminalOutputRequest,
  ChatContextSearchTerminalOutputResult,
} from '@shared/types'

import {
  type ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexFileStore,
  type ChatContextRetrievalIndexSnapshot,
  type ChatContextRetrievalIndexStore,
} from '../storage/chat/ContextRetrievalIndexStore'
import type { ChatPayloadStore } from '../storage/chat/PayloadStore'
import type { ChatStateStore } from '../storage/chat/StateStore'

import { ContextRetrievalIndexBuilder } from './contextRetrieval/IndexBuilder'
import { ContextRetrievalPayloadReader } from './contextRetrieval/PayloadReader'
import { ContextRetrievalQueryTraceStore } from './contextRetrieval/QueryTraceStore'
import {
  buildSearchSnippet,
  normalizeSearchTerms,
  rankContextText,
} from './contextRetrieval/Ranking'
import { ContextRetrievalReferenceReader } from './contextRetrieval/ReferenceReader'
import { clampMaxChars, clampMaxResults, truncate } from './contextRetrieval/Text'

interface RetrievalIndexBuildTelemetry {
  lastLoadSource: ChatContextRetrievalIndexLoadSource
  lastBuildDurationMs: LooseOptional<number>
  lastBuiltAt: LooseOptional<number>
}

/**
 * Context retrieval 的主进程门面。
 *
 * 这里只保留对外 API、重复读取计数和索引缓存编排；搜索排序、索引构建以及
 * payload/reference 文件读取都在 contextRetrieval 子模块中实现。
 */
class ChatContextRetrievalService {
  private readonly retrievalCounts = new Map<string, number>()
  private readonly queryTraceStore = new ContextRetrievalQueryTraceStore()
  private readonly referenceReader = new ContextRetrievalReferenceReader()
  private readonly indexBuilder: ContextRetrievalIndexBuilder
  private readonly payloadReader: ContextRetrievalPayloadReader
  private readonly indexBuildTelemetryBySession = new Map<string, RetrievalIndexBuildTelemetry>()

  constructor(
    payloadStore: ChatPayloadStore,
    stateStore: ChatStateStore,
    private readonly indexStore: ChatContextRetrievalIndexStore =
      new ChatContextRetrievalIndexFileStore()
  ) {
    this.indexBuilder = new ContextRetrievalIndexBuilder(payloadStore, stateStore)
    this.payloadReader = new ContextRetrievalPayloadReader(
      payloadStore,
      stateStore,
      this.referenceReader
    )
  }

  public async retrieveContextPayload(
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

    if (handleId.startsWith('tool:') || handleId.startsWith('ctx-payload:')) {
      return this.payloadReader.retrieveToolPayload({
        sessionId,
        handleId,
        retrievalScopeId,
        maxChars,
        repeated,
        retrievalCount,
      })
    }

    if (handleId.startsWith('message:')) {
      return this.payloadReader.retrieveMessagePayload({
        sessionId,
        handleId,
        retrievalScopeId,
        maxChars,
        repeated,
        retrievalCount,
      })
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

  public async searchConversationHistory(
    request: ChatContextSearchConversationHistoryRequest
  ): Promise<ChatContextSearchConversationHistoryResult> {
    const sessionId = request.sessionId.trim()
    const query = request.query.trim()
    const retrievalScopeId = request.retrievalScopeId?.trim() || sessionId
    const maxResults = clampMaxResults(request.maxResults)
    const maxChars = clampMaxChars(request.maxChars)
    const terms = normalizeSearchTerms(query)
    const queryRegistration = this.queryTraceStore.register({
      sessionId,
      retrievalScopeId,
      kind: 'conversation-history',
      query,
      terms,
    })
    const index = await this.loadRetrievalIndex(sessionId)
    const totalMessages = index.messages.length

    const matchedItems = index.messages
      .map((message): LooseOptional<ChatContextSearchConversationHistoryItem> => {
        const ranking = rankContextText({
          query,
          terms,
          text: message.searchableText,
          index: message.messageIndex,
          total: totalMessages,
        })
        if (ranking.semanticScore <= 0 && !terms.isEmpty) {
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
          errorFingerprint: toNullable(ranking.errorFingerprint),
          summary: truncate(message.summary, Math.min(240, maxChars)),
          matchedText: toNullable(
            buildSearchSnippet(
              message.text || message.searchableText,
              terms,
              Math.min(900, maxChars)
            )
          ),
          toolNames: message.toolNames,
        }
      })
      .filter((item): item is ChatContextSearchConversationHistoryItem => Boolean(item))
      .sort((left, right) => {
        if (right.score !== left.score) {
          return right.score - left.score
        }

        return right.messageIndex - left.messageIndex
      })
    const items = matchedItems.slice(0, maxResults)
    const trace = this.queryTraceStore.record({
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

  public async readEvidence(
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
    const evidence = index.evidence.find((record) => record.id === evidenceId)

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
    const payloadHandleId = this.payloadReader.resolveEvidencePayloadHandle(evidence)
    const repeatedWarning = repeated
      ? 'This evidence has already been read in the current execution scope; use the returned record or read its payload handle instead of rereading it.'
      : null
    const warning = [
      stale
        ? 'This evidence is stale or reread-required. Re-read the workspace file before relying on its old excerpt.'
        : null,
      repeatedWarning,
    ]
      .filter((item): item is string => Boolean(item))
      .join(' ')

    return {
      sessionId,
      evidenceId,
      found: true,
      evidence: {
        ...evidence,
        excerpt: evidence.excerpt ? truncate(evidence.excerpt, maxChars) : evidence.excerpt,
      },
      payloadHandleId: toNullable(payloadHandleId),
      repeated,
      retrievalCount,
      warning: warning ? warning : null,
    }
  }

  public async readToolPayload(
    request: ChatContextReadToolPayloadRequest
  ): Promise<ChatContextRetrievedPayload> {
    const payloadRef = request.payloadRef?.trim()
    const toolCallId = request.toolCallId?.trim()

    return this.retrieveContextPayload({
      sessionId: request.sessionId,
      handleId: payloadRef || `tool:${toolCallId ?? ''}`,
      retrievalScopeId: request.retrievalScopeId,
      reason: request.reason ?? 'Read specific saved tool payload',
      maxChars: request.maxChars,
    })
  }

  public async searchTerminalOutput(
    request: ChatContextSearchTerminalOutputRequest
  ): Promise<ChatContextSearchTerminalOutputResult> {
    const sessionId = request.sessionId.trim()
    const query = request.query.trim()
    const retrievalScopeId = request.retrievalScopeId?.trim() || sessionId
    const terms = normalizeSearchTerms(query)
    const queryRegistration = this.queryTraceStore.register({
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
      const snippets = await this.referenceReader.readReferencedLogs(
        toolPayload.logReferences,
        maxChars
      )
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
        if (ranking.semanticScore <= 0 && !terms.isEmpty) {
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
    const trace = this.queryTraceStore.record({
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

  public async getRetrievalIndexDiagnostics(
    sessionId: string
  ): Promise<Nullable<ChatContextRetrievalIndexDiagnostics>> {
    const normalizedSessionId = sessionId.trim()
    let diagnostics = await (this.indexStore.getDiagnostics?.(normalizedSessionId))
    if (!diagnostics) {
      return null
    }

    if (!diagnostics.fresh) {
      await this.loadRetrievalIndex(normalizedSessionId)
      diagnostics = (await this.indexStore.getDiagnostics?.(normalizedSessionId)) ?? diagnostics
    }

    const telemetry = this.indexBuildTelemetryBySession.get(normalizedSessionId)

    return {
      ...diagnostics,
      lastLoadSource: telemetry?.lastLoadSource ?? diagnostics.lastLoadSource,
      lastBuildDurationMs: telemetry?.lastBuildDurationMs ?? diagnostics.lastBuildDurationMs,
      lastBuiltAt: telemetry?.lastBuiltAt ?? diagnostics.lastBuiltAt,
      recentQueries: this.queryTraceStore.getRecent(normalizedSessionId),
    }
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
    const rebuiltIndex = await this.indexBuilder.build(normalizedSessionId)
    await this.indexStore.save(normalizedSessionId, rebuiltIndex).catch(() => undefined)
    this.indexBuildTelemetryBySession.set(normalizedSessionId, {
      lastLoadSource: 'rebuilt-index',
      lastBuildDurationMs: Date.now() - buildStartedAt,
      lastBuiltAt: rebuiltIndex.builtAt,
    })
    return rebuiltIndex
  }
}

export { ChatContextRetrievalService }
