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
  SessionLineageContext,
} from '@velaros/core/types'
import {
  normalizeSessionLineageId,
  normalizeSessionLineageIdList,
} from '@velaros/core/utils/sessionLineage'

import {
  type ChatContextRetrievalIndexDiagnostics,
  ChatContextRetrievalIndexFileStore,
  type ChatContextRetrievalIndexSnapshot,
  type ChatContextRetrievalIndexStore,
} from '../storage/chat/ContextRetrievalIndexStore'
import type { ChatPayloadStore } from '../storage/chat/PayloadStore'
import type { ChatStateStore } from '../storage/chat/StateStore'

import {
  ContextRetrievalBoundedCounter,
  ContextRetrievalBoundedRecentMap,
} from './contextRetrieval/BoundedRecentMap'
import { ContextRetrievalIndexBuilder } from './contextRetrieval/IndexBuilder'
import { ContextRetrievalPayloadReader } from './contextRetrieval/PayloadReader'
import {
  ContextRetrievalQueryTraceStore,
  type ContextRetrievalQueryTraceStoreOptions,
} from './contextRetrieval/QueryTraceStore'
import { ContextRetrievalReferenceReader } from './contextRetrieval/ReferenceReader'
import {
  contextRetrievalReferences,
  type LogReadSnippet,
  type ReferencedLogPath,
} from './contextRetrieval/References'
import { chatSearchRanking } from './search/Ranking'
import { chatSearchText } from './search/Text'

const DefaultRetrievalCountEntryLimit = 4_096
const DefaultIndexBuildTelemetrySessionLimit = 512
const DefaultTerminalOutputPayloadCandidateLimit = 64

type ChatContextRetrievalIndexToolPayload =
  ChatContextRetrievalIndexSnapshot['toolPayloads'][number]

interface ChatContextRetrievalServiceOptions {
  maxRetrievalCountEntries?: LooseOptional<number>
  maxIndexBuildTelemetrySessions?: LooseOptional<number>
  maxTerminalOutputPayloadCandidates?: LooseOptional<number>
  queryTrace?: ContextRetrievalQueryTraceStoreOptions
}

/**
 * 单次 loadRetrievalIndex 的构建遥测，合并进 diagnostics。
 */
interface RetrievalIndexBuildTelemetry {
  /** 本次命中 fresh 磁盘索引还是内存 rebuild。 */
  lastLoadSource: ChatContextRetrievalIndexLoadSource
  /** rebuild 耗时 ms；loadFresh 命中时为 null。 */
  lastBuildDurationMs: LooseOptional<number>
  /** 索引 snapshot.builtAt。 */
  lastBuiltAt: LooseOptional<number>
}

/**
 * 上下文检索的**主进程门面**（`IPC` 层直接调用）。
 *
 * ## 模块分层
 * ```
 * ChatContextRetrievalService（本类：`API` + 重复计数 + 索引 `load` 编排）
 *   ├─ ContextRetrievalIndexBuilder + ChatContextRetrievalIndexStore
 *   ├─ chatSearchRanking + chatSearchText
 *   ├─ ContextRetrievalPayloadReader + ContextRetrievalReferenceReader
 *   └─ ContextRetrievalQueryTraceStore
 * ```
 *
 * ## 两类「重复」防护
 * | 机制 | 键 | 触发 `warning` |
 * |------|-----|--------------|
 * | `retrievalCounts` | `session:scope:handle` 或 `evidence:id` | 第 2+ 次 `retrieve`/`read` |
 * | `queryTraceStore` | `session:scope:kind:normalizedQuery` | 第 2+ 次同类 `search` |
 *
 * ## 与 SessionSearchService 的区别
 * 本服务仅操作**单个 `sessionId`** 的索引与 `workspace`；`SessionSearchService` 跨会话扫磁盘。
 */
class ChatContextRetrievalService {
  /**
   * handle / evidence 重复读取计数。
   * 键：`{sessionId}:{retrievalScopeId}:{handleId}` 或 `…:evidence:{evidenceId}`。
   */
  private readonly retrievalCounts: ContextRetrievalBoundedCounter

  /** 搜索 query  trace 与重复 search 检测。 */
  private readonly queryTraceStore: ContextRetrievalQueryTraceStore

  /** 日志/artifact 读盘。 */
  private readonly referenceReader = new ContextRetrievalReferenceReader()

  /** 索引构建（messages + toolPayloads + evidence）。 */
  private readonly indexBuilder: ContextRetrievalIndexBuilder

  /** handle → 正文展开。 */
  private readonly payloadReader: ContextRetrievalPayloadReader

  /** sessionId → 最近一次索引 load/rebuild 遥测。 */
  private readonly indexBuildTelemetryBySession: ContextRetrievalBoundedRecentMap<RetrievalIndexBuildTelemetry>
  /** sessionId → 正在进行的 loadFresh/rebuild，避免并发查询重复构建同一索引。 */
  private readonly pendingIndexLoads = new Map<string, Promise<ChatContextRetrievalIndexSnapshot>>()
  private readonly terminalOutputPayloadCandidateLimit: number

  constructor(
    payloadStore: ChatPayloadStore,
    stateStore: ChatStateStore,
    private readonly indexStore: ChatContextRetrievalIndexStore =
      new ChatContextRetrievalIndexFileStore(),
    options: ChatContextRetrievalServiceOptions = {}
  ) {
    this.retrievalCounts = new ContextRetrievalBoundedCounter(
      this.normalizeLimit(options.maxRetrievalCountEntries, DefaultRetrievalCountEntryLimit)
    )
    this.queryTraceStore = new ContextRetrievalQueryTraceStore(options.queryTrace)
    this.indexBuildTelemetryBySession = new ContextRetrievalBoundedRecentMap(
      this.normalizeLimit(
        options.maxIndexBuildTelemetrySessions,
        DefaultIndexBuildTelemetrySessionLimit
      )
    )
    this.terminalOutputPayloadCandidateLimit = this.normalizeLimit(
      options.maxTerminalOutputPayloadCandidates,
      DefaultTerminalOutputPayloadCandidateLimit
    )
    this.indexBuilder = new ContextRetrievalIndexBuilder(payloadStore, stateStore)
    this.payloadReader = new ContextRetrievalPayloadReader(
      payloadStore,
      stateStore,
      this.referenceReader
    )
  }

  /**
   * 按动态上下文 **`handle`** 拉取完整 `payload` 正文。
   *
   * `Handle` 分发：
   * - `tool:*` / `ctx-payload:*` → `PayloadReader.retrieveToolPayload`
   * - `message:*` → `PayloadReader.retrieveMessagePayload`
   * - 其它 → `found=false`, `kind=unknown`
   *
   * `retrievalScopeId` 默认 `sessionId`；同一 `scope` 内重复请求同一 `handle` 会告警。
   */
  public async retrieveContextPayload(
    request: ChatContextRetrievePayloadRequest
  ): Promise<ChatContextRetrievedPayload> {
    const sessionId = request.sessionId.trim()
    const workspaceContextId = request.workspaceContextId?.trim() || undefined
    const handleId = request.handleId.trim()
    const jsonPath = request.jsonPath?.trim() || null
    const retrievalScopeId = this.resolveRetrievalScopeId(
      sessionId,
      request.retrievalScopeId,
      request.sessionLineage,
      workspaceContextId
    )
    const maxChars = chatSearchText.clampMaxChars(request.maxChars)
    const countKey = `${sessionId}:${retrievalScopeId}:${handleId}:${jsonPath ?? ''}`
    const retrievalCount = this.retrievalCounts.increment(countKey)
    const repeated = retrievalCount > 1

    if (handleId.startsWith('tool:') || handleId.startsWith('ctx-payload:')) {
      const allowed = await this.isToolPayloadHandleVisibleInWorkspaceContext({
        sessionId,
        workspaceContextId,
        handleId,
      })
      if (!allowed) return this.buildWorkspaceContextHiddenPayloadResult({
          sessionId,
          handleId,
          repeated,
          retrievalCount,
        })

      return this.payloadReader.retrieveToolPayload({
        sessionId,
        handleId,
        retrievalScopeId,
        maxChars,
        jsonPath,
        repeated,
        retrievalCount,
      })
    }

    if (handleId.startsWith('message:')) return this.payloadReader.retrieveMessagePayload({
        sessionId,
        workspaceContextId,
        handleId,
        retrievalScopeId,
        maxChars,
        repeated,
        retrievalCount,
      })

    return {
      handleId,
      sessionId,
      found: false,
      kind: 'unknown',
      content: null,
      repeated,
      retrievalCount,
      warning:
        '未知的动态上下文 handle；请使用压缩上下文中列出的 handle。',
    }
  }

  /**
   * 在当前会话**已索引消息**中关键词搜索（无向量）。
   *
   * 流程：
   * 1. queryTraceStore.register
   * 2. loadRetrievalIndex → index.messages
   * 3. 每条 message.searchableText 上 rankContextText（带 recency）
   * 4. semanticScore≤0 且 terms 非空 → 丢弃
   * 5. 按 score 降序、messageIndex 降序排序，取 maxResults
   * 6. queryTraceStore.record → 返回 items + trace
   */
  public async searchConversationHistory(
    request: ChatContextSearchConversationHistoryRequest
  ): Promise<ChatContextSearchConversationHistoryResult> {
    const sessionId = request.sessionId.trim()
    const workspaceContextId = request.workspaceContextId?.trim() || undefined
    const query = request.query.trim()
    const retrievalScopeId = this.resolveRetrievalScopeId(
      sessionId,
      request.retrievalScopeId,
      request.sessionLineage,
      workspaceContextId
    )
    const maxResults = chatSearchText.clampMaxResults(request.maxResults)
    const maxChars = chatSearchText.clampMaxChars(request.maxChars)
    const terms = chatSearchRanking.normalizeSearchTerms(query)
    const queryRegistration = this.queryTraceStore.register({
      sessionId,
      retrievalScopeId,
      kind: 'conversation-history',
      query,
      terms,
    })
    const index = await this.loadRetrievalIndex(sessionId, workspaceContextId)
    const totalMessages = index.messages.length

    const matchedItems = index.messages
      .map((message): LooseOptional<ChatContextSearchConversationHistoryItem> => {
        const ranking = chatSearchRanking.rankContextText({
          query,
          terms,
          text: message.searchableText,
          index: message.messageIndex,
          total: totalMessages,
        })
        if (ranking.semanticScore <= 0 && !terms.isEmpty) return null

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
          summary: chatSearchText.truncate(message.summary, Math.min(240, maxChars)),
          matchedText: toNullable(
            chatSearchRanking.buildSearchSnippet(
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
        if (right.score !== left.score) return right.score - left.score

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
    const retryHints = this.buildEmptySearchRetryHints({
      kind: 'conversation-history',
      matchedCount: matchedItems.length,
      totalCandidates: totalMessages,
    })

    return {
      sessionId,
      query,
      totalMessages: index.messages.length,
      items,
      trace,
      retryHints: retryHints.isEmpty ? undefined : retryHints,
      warning: this.combineSearchWarnings(trace.warning, retryHints),
    }
  }

  /**
   * 读取 Context OS **evidence** 记录（不自动展开 payload 全文）。
   *
   * 从 index.evidence 按 id 查找；命中则 truncate excerpt，并通过
   * resolveEvidencePayloadHandle 给出可选的 payloadHandleId 供后续 retrieve。
   *
   * lifecycle 为 stale / reread-required 时附加过期 warning。
   */
  public async readEvidence(
    request: ChatContextReadEvidenceRequest
  ): Promise<ChatContextReadEvidenceResult> {
    const sessionId = request.sessionId.trim()
    const workspaceContextId = request.workspaceContextId?.trim() || undefined
    const evidenceId = request.evidenceId.trim()
    const retrievalScopeId = this.resolveRetrievalScopeId(
      sessionId,
      request.retrievalScopeId,
      request.sessionLineage,
      workspaceContextId
    )
    const maxChars = chatSearchText.clampMaxChars(request.maxChars)
    const countKey = `${sessionId}:${retrievalScopeId}:evidence:${evidenceId}`
    const retrievalCount = this.retrievalCounts.increment(countKey)
    const repeated = retrievalCount > 1
    const index = await this.loadRetrievalIndex(sessionId, workspaceContextId)
    const evidence = index.evidence.find((record) => record.id === evidenceId)

    if (!evidence) return {
        sessionId,
        evidenceId,
        found: false,
        evidence: null,
        payloadHandleId: null,
        repeated,
        retrievalCount,
        warning: '未在活跃 Context OS 视图或运行时账本中找到该证据。',
      }

    const stale = evidence.lifecycle === 'stale' || evidence.lifecycle === 'reread-required'
    const payloadHandleId = this.payloadReader.resolveEvidencePayloadHandle(evidence)
    const repeatedWarning = repeated
      ? '当前执行范围内已读过该证据；请使用已返回记录或其 payload handle，勿重复读取。'
      : null
    const warning = [
      stale
        ? '该证据已过期或需要重读；在依赖旧摘录前请重新读取工作区文件。'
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
        excerpt: evidence.excerpt ? chatSearchText.truncate(evidence.excerpt, maxChars) : evidence.excerpt,
      },
      payloadHandleId: toNullable(payloadHandleId),
      repeated,
      retrievalCount,
      warning: warning ? warning : null,
    }
  }

  /**
   * 便捷 API：用 payloadRef 或 toolCallId 构造 handle 并调用 retrieveContextPayload。
   * payloadRef 优先于 toolCallId。
   */
  public async readToolPayload(
    request: ChatContextReadToolPayloadRequest
  ): Promise<ChatContextRetrievedPayload> {
    const payloadRef = request.payloadRef?.trim()
    const toolCallId = request.toolCallId?.trim()

    return this.retrieveContextPayload({
      sessionId: request.sessionId,
      workspaceContextId: request.workspaceContextId,
      handleId: payloadRef || `tool:${toolCallId ?? ''}`,
      jsonPath: request.jsonPath,
      retrievalScopeId: request.retrievalScopeId,
      sessionLineage: request.sessionLineage,
      reason: request.reason ?? '读取指定已保存工具 payload',
      maxChars: request.maxChars,
    })
  }

  /**
   * 在工具结果引用的**内部命令日志**中搜索。
   *
   * 与 searchConversationHistory 不同：需要**读盘**每条 logReference。
   *
   * 对 index.toolPayloads 双重循环：
   * - 外层：每个工具 payload
   * - 内层：readReferencedLogs → 对 haystack = searchableText + path + content 打分
   *
   * 命中项带 logPath、truncated、warning（读盘层问题）。
   */
  public async searchTerminalOutput(
    request: ChatContextSearchTerminalOutputRequest
  ): Promise<ChatContextSearchTerminalOutputResult> {
    const sessionId = request.sessionId.trim()
    const workspaceContextId = request.workspaceContextId?.trim() || undefined
    const query = request.query.trim()
    const retrievalScopeId = this.resolveRetrievalScopeId(
      sessionId,
      request.retrievalScopeId,
      request.sessionLineage,
      workspaceContextId
    )
    const terms = chatSearchRanking.normalizeSearchTerms(query)
    const queryRegistration = this.queryTraceStore.register({
      sessionId,
      retrievalScopeId,
      kind: 'terminal-output',
      query,
      terms,
    })
    const maxResults = chatSearchText.clampMaxResults(request.maxResults)
    const maxChars = chatSearchText.clampMaxChars(request.maxChars)
    const index = await this.loadRetrievalIndex(sessionId, workspaceContextId)
    const items: ChatContextSearchTerminalOutputItem[] = []
    const logSnippetByPath = new Map<string, LogReadSnippet>()
    const payloadCandidates = this.selectTerminalOutputPayloadCandidates({
      toolPayloads: index.toolPayloads,
      query,
      terms,
    })

    for (const toolPayload of payloadCandidates) {
      const snippets = await this.readReferencedLogsOnce({
        references: toolPayload.logReferences,
        cacheByPath: logSnippetByPath,
        totalBudgetChars: maxChars,
      })
      for (const snippet of snippets) {
        const haystack = [
          toolPayload.searchableText,
          snippet.path,
          snippet.source,
          snippet.content ?? '',
        ].join('\n')
        const ranking = chatSearchRanking.rankContextText({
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
          snippet: chatSearchRanking.buildSearchSnippet(snippet.content ?? snippet.path, terms, Math.min(1_500, maxChars)) ?? '',
          truncated: snippet.truncated,
          warning: snippet.warning,
        })
      }
    }
    const sortedItems = items.sort((left, right) => {
      if (right.score !== left.score) return right.score - left.score

      return left.logPath.localeCompare(right.logPath)
    })
    const returnedItems = sortedItems.slice(0, maxResults)
    const totalLogReferences = index.toolPayloads.reduce(
      (total, toolPayload) => total + toolPayload.logReferences.length,
      0
    )
    const trace = this.queryTraceStore.record({
      sessionId,
      retrievalScopeId,
      kind: 'terminal-output',
      query,
      registration: queryRegistration,
      totalCandidates: totalLogReferences,
      matchedCount: sortedItems.length,
      matchedScores: sortedItems.map((item) => item.score),
      returnedItems: returnedItems.map((item) => ({
        handleId: item.handleId,
        score: item.score,
        matchReasons: item.matchReasons,
      })),
    })
    const retryHints = this.buildEmptySearchRetryHints({
      kind: 'terminal-output',
      matchedCount: sortedItems.length,
      totalCandidates: totalLogReferences,
    })

    return {
      sessionId,
      query,
      items: returnedItems,
      trace,
      retryHints: retryHints.isEmpty ? undefined : retryHints,
      warning: this.combineSearchWarnings(trace.warning, retryHints),
    }
  }

  /**
   * 返回索引诊断：新鲜度、构建来源/耗时、recentQueries。
   * 若 indexStore 报告 !fresh，会先 loadRetrievalIndex 触发 rebuild 再读 diagnostics。
   */
  public async getRetrievalIndexDiagnostics(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): Promise<Nullable<ChatContextRetrievalIndexDiagnostics>> {
    const normalizedSessionId = sessionId.trim()
    const normalizedContextId = workspaceContextId?.trim()
    if (normalizedContextId) {
      return this.getWorkspaceContextRetrievalIndexDiagnostics(
        normalizedSessionId,
        normalizedContextId
      )
    }

    let diagnostics = await (this.indexStore.getDiagnostics?.(normalizedSessionId))
    if (!diagnostics) return null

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
      recentQueries: this.getRecentQueriesForWorkspaceContext(normalizedSessionId),
    }
  }

  private async getWorkspaceContextRetrievalIndexDiagnostics(
    sessionId: string,
    workspaceContextId: string
  ): Promise<ChatContextRetrievalIndexDiagnostics> {
    const index = await this.loadRetrievalIndex(sessionId, workspaceContextId)
    const cacheKey = this.createRetrievalIndexCacheKey(sessionId, workspaceContextId)
    const telemetry = this.indexBuildTelemetryBySession.get(cacheKey)
    const logReferenceCount = index.toolPayloads.reduce(
      (total, toolPayload) => total + toolPayload.logReferences.length,
      0
    )
    const artifactReferenceCount = index.toolPayloads.reduce(
      (total, toolPayload) => total + toolPayload.artifactReferences.length,
      0
    )

    return {
      sessionId,
      workspaceContextId,
      indexPath: `workspace-context:${workspaceContextId}`,
      exists: true,
      fresh: true,
      staleReason: null,
      builtAt: index.builtAt,
      sourceFingerprint: index.sourceFingerprint,
      currentFingerprint: index.sourceFingerprint,
      messageCount: index.messages.length,
      toolPayloadCount: index.toolPayloads.length,
      evidenceCount: index.evidence.length,
      logReferenceCount,
      artifactReferenceCount,
      lastLoadSource: telemetry?.lastLoadSource ?? 'rebuilt-index',
      lastBuildDurationMs: toNullable(telemetry?.lastBuildDurationMs),
      lastBuiltAt: telemetry?.lastBuiltAt ?? index.builtAt,
      recentQueries: this.getRecentQueriesForWorkspaceContext(sessionId, workspaceContextId),
    }
  }

  private getRecentQueriesForWorkspaceContext(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): ChatContextRetrievalIndexDiagnostics['recentQueries'] {
    const recentQueries = this.queryTraceStore.getRecent(sessionId)
    const normalizedContextId = workspaceContextId?.trim()
    if (!normalizedContextId) return recentQueries

    const workspaceScopeToken = `workspace=${normalizedContextId}`
    return recentQueries.filter((query) => query.retrievalScopeId.includes(workspaceScopeToken))
  }

  /**
   * 加载会话检索索引的核心路径。
   *
   * 1. indexStore.loadFresh(sessionId) — 磁盘有且未过期则直接返回
   * 2. 否则 indexBuilder.build → indexStore.save（save 失败仍返回内存 snapshot）
   * 3. 写入 indexBuildTelemetryBySession 供 diagnostics
   */
  private async loadRetrievalIndex(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): Promise<ChatContextRetrievalIndexSnapshot> {
    const normalizedSessionId = sessionId.trim()
    const normalizedContextId = workspaceContextId?.trim() || undefined
    const cacheKey = this.createRetrievalIndexCacheKey(normalizedSessionId, normalizedContextId)
    const pending = this.pendingIndexLoads.get(cacheKey)
    if (pending) return pending

    const load = this.loadRetrievalIndexUncoalesced(
      normalizedSessionId,
      normalizedContextId
    ).finally(() => {
      this.pendingIndexLoads.delete(cacheKey)
    })
    this.pendingIndexLoads.set(cacheKey, load)
    return load
  }

  private async loadRetrievalIndexUncoalesced(
    normalizedSessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): Promise<ChatContextRetrievalIndexSnapshot> {
    const cacheKey = this.createRetrievalIndexCacheKey(normalizedSessionId, workspaceContextId)
    if (workspaceContextId?.trim()) {
      const buildStartedAt = Date.now()
      const rebuiltIndex = await this.indexBuilder.build(normalizedSessionId, workspaceContextId)
      this.indexBuildTelemetryBySession.set(cacheKey, {
        lastLoadSource: 'rebuilt-index',
        lastBuildDurationMs: Date.now() - buildStartedAt,
        lastBuiltAt: rebuiltIndex.builtAt,
      })
      return rebuiltIndex
    }

    const freshIndex = await this.indexStore
      .loadFresh(normalizedSessionId)
      .catch(() => null)
    if (freshIndex) {
      this.indexBuildTelemetryBySession.set(cacheKey, {
        lastLoadSource: 'fresh-index',
        lastBuildDurationMs: null,
        lastBuiltAt: freshIndex.builtAt,
      })
      return freshIndex
    }

    const buildStartedAt = Date.now()
    const rebuiltIndex = await this.indexBuilder.build(normalizedSessionId)
    await this.indexStore.save(normalizedSessionId, rebuiltIndex).catch(() => undefined)
    this.indexBuildTelemetryBySession.set(cacheKey, {
      lastLoadSource: 'rebuilt-index',
      lastBuildDurationMs: Date.now() - buildStartedAt,
      lastBuiltAt: rebuiltIndex.builtAt,
    })
    return rebuiltIndex
  }

  private createRetrievalIndexCacheKey(
    sessionId: string,
    workspaceContextId?: LooseOptional<string>
  ): string {
    const normalizedContextId = workspaceContextId?.trim()
    return normalizedContextId ? `${sessionId}\u0000workspace:${normalizedContextId}` : sessionId
  }

  private async isToolPayloadHandleVisibleInWorkspaceContext(input: {
    sessionId: string
    workspaceContextId?: LooseOptional<string>
    handleId: string
  }): Promise<boolean> {
    const workspaceContextId = input.workspaceContextId?.trim()
    if (!workspaceContextId) return true

    const index = await this.loadRetrievalIndex(input.sessionId, workspaceContextId)
    return index.toolPayloads.some((payload) => {
      if (payload.handleId === input.handleId) return true
      return `tool:${payload.toolCallId}` === input.handleId
    })
  }

  private buildWorkspaceContextHiddenPayloadResult(input: {
    sessionId: string
    handleId: string
    repeated: boolean
    retrievalCount: number
  }): ChatContextRetrievedPayload {
    return {
      sessionId: input.sessionId,
      handleId: input.handleId,
      found: false,
      kind: 'tool-result',
      content: null,
      repeated: input.repeated,
      retrievalCount: input.retrievalCount,
      warning: '该 payload handle 不属于当前工作区上下文，已阻止跨上下文读取。',
    }
  }

  private selectTerminalOutputPayloadCandidates(input: {
    toolPayloads: ChatContextRetrievalIndexToolPayload[]
    query: string
    terms: string[]
  }): ChatContextRetrievalIndexToolPayload[] {
    const withLogs = input.toolPayloads.filter((toolPayload) => !toolPayload.logReferences.isEmpty)
    if (withLogs.length <= this.terminalOutputPayloadCandidateLimit) return withLogs

    const ranked = withLogs.map((toolPayload) => {
      const referenceText = toolPayload.logReferences
        .map((reference) => `${reference.path}\n${reference.source}`)
        .join('\n')
      const ranking = chatSearchRanking.rankContextText({
        query: input.query,
        terms: input.terms,
        text: `${toolPayload.searchableText}\n${referenceText}`,
      })
      return { toolPayload, ranking }
    })
    const matched = ranked.filter(
      (item) => item.ranking.score > 0 || item.ranking.semanticScore > 0
    )
    const candidates = matched.isEmpty ? ranked : matched

    return candidates
      .sort((left, right) => {
        if (right.ranking.score !== left.ranking.score) return right.ranking.score - left.ranking.score
        return left.toolPayload.handleId.localeCompare(right.toolPayload.handleId)
      })
      .slice(0, this.terminalOutputPayloadCandidateLimit)
      .map((item) => item.toolPayload)
  }

  private buildEmptySearchRetryHints(input: {
    kind: 'conversation-history' | 'terminal-output'
    matchedCount: number
    totalCandidates: number
  }): string[] {
    if (input.matchedCount > 0) return []

    const hints = [
      '0 条召回不代表事件没有发生；只表示当前已索引范围和本次 query 没命中。',
      '请换用更少、更罕见的文件名、符号名、错误指纹或用户原话关键词重新搜索。',
    ]

    if (input.totalCandidates <= 0) {
      hints.push(
        input.kind === 'terminal-output'
          ? '当前会话没有可搜索的内部终端日志引用；需要命令输出时应先确认相关工具结果是否保存了 logPath。'
          : '当前会话还没有可搜索的历史消息；需要当前状态时请改用工作区或系统检查工具。'
      )
    }

    if (input.kind === 'terminal-output') {
      hints.push(
        'terminal 搜索只覆盖内部命令日志；如果要找对话结论、普通工具摘要或保存 payload，请用 recall_context kind=conversation/all 或按 ref 精确取回。'
      )
    } else {
      hints.push(
        'conversation 搜索只覆盖已索引聊天记录；如果要找命令输出或测试日志，请用 recall_context kind=terminal/all。'
      )
    }

    return hints
  }

  private combineSearchWarnings(
    traceWarning: LooseOptional<string>,
    retryHints: string[]
  ): LooseOptional<string> {
    const parts = [traceWarning, ...retryHints].filter((part): part is string =>
      Boolean(part?.trim())
    )

    return parts.isEmpty ? null : parts.join(' ')
  }

  private async readReferencedLogsOnce(input: {
    references: ReferencedLogPath[]
    cacheByPath: Map<string, LogReadSnippet>
    totalBudgetChars: number
  }): Promise<LogReadSnippet[]> {
    const references = input.references.slice(0, contextRetrievalReferences.maxReferencedLogs)
    const missingReferences = references.filter((reference) => !input.cacheByPath.has(reference.path))
    if (!missingReferences.isEmpty) {
      const missingSnippets = await this.referenceReader.readReferencedLogs(
        missingReferences,
        input.totalBudgetChars
      )
      for (const snippet of missingSnippets) {
        input.cacheByPath.set(snippet.path, snippet)
      }
    }

    return references
      .map((reference): Nullable<LogReadSnippet> => {
        const snippet = input.cacheByPath.get(reference.path)
        if (!snippet) return null

        return {
          ...snippet,
          source: reference.source,
        }
      })
      .filter((snippet): snippet is LogReadSnippet => isNotNull(snippet))
  }

  private resolveRetrievalScopeId(
    sessionId: string,
    retrievalScopeId: LooseOptional<string>,
    lineage: LooseOptional<SessionLineageContext>,
    workspaceContextId?: LooseOptional<string>
  ): string {
    const baseScope = retrievalScopeId?.trim() || sessionId
    const lineageScope = this.buildLineageScopeKey(sessionId, lineage)
    const workspaceScope = workspaceContextId?.trim()
      ? `workspace=${workspaceContextId.trim()}`
      : null
    return [baseScope, workspaceScope, lineageScope].filter((item): item is string => !!item).join(':')
  }

  private buildLineageScopeKey(
    sessionId: string,
    lineage: LooseOptional<SessionLineageContext>
  ): Nullable<string> {
    const lineageSessionId = lineage?.sessionId?.trim()
    if (!lineage || !lineageSessionId || lineageSessionId !== sessionId) return null

    const branchId = normalizeSessionLineageId(lineage.activeBranchId) || 'branch:unknown'
    const checkpointId = normalizeSessionLineageId(lineage.activeCheckpointId) || 'head'
    const cutoffTimestamp = numberOrNull(lineage.cutoffTimestamp)
    const cutoff = isPositiveNumber(cutoffTimestamp) ? String(cutoffTimestamp) : 'none'
    const visibleBranchKey = normalizeSessionLineageIdList(lineage.visibleBranchIds).join(',')

    return [
      `branch=${branchId}`,
      `checkpoint=${checkpointId}`,
      `cutoff=${cutoff}`,
      `visible=${visibleBranchKey}`,
    ].join('|')
  }

  private normalizeLimit(value: LooseOptional<number>, fallback: number): number {
    if (!isFiniteNumber(value)) return fallback

    return Math.max(1, Math.floor(value))
  }
}

export { ChatContextRetrievalService, type ChatContextRetrievalServiceOptions }
