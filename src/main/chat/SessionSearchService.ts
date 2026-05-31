import { logRuntime } from '@velaros/core/logger'
import type {
  ChatSessionSearchMatch,
  ChatSessionSearchRequest,
  ChatSessionSearchResponse,
  ChatSessionSearchResultGroup,
} from '@velaros/core/types'
import type { Embeddings } from '@velaros/memory-knowledge'

import { AppError } from '@shared/error'

import type { ChatStateStore } from '../storage/chat/StateStore'

import {
  buildSearchSnippet,
  normalizeSearchTerms,
  rankContextText,
} from './contextRetrieval/Ranking'
import {
  CandidateEmbedTextMaxChars,
  DefaultSessionSearchLimit,
  EmbeddingCacheLimit,
  KeywordCandidateLimit,
  MatchesPerSession,
  MaxSessionSearchLimit,
  SessionListCacheTtlMs,
  SnippetMaxChars,
} from './sessionSearch/Constants'
import {
  buildIndexedSessionMessages,
  buildMessageEmbedText,
  type IndexedSessionMessage,
} from './sessionSearch/MessageIndexing'
import { cosineSimilarity, mergeSearchScores } from './sessionSearch/Scoring'
import {
  normalizeSessionSearchText,
  type ParsedSessionSummary,
  parseStoredSessionEntry,
} from './sessionSearch/SessionParsing'

const log = logRuntime.tag('SessionSearchService')

interface KeywordCandidate {
  session: ParsedSessionSummary
  message: IndexedSessionMessage
  keywordScore: number
  titleBoost: number
}

type RankedCandidate = KeywordCandidate & {
  finalScore: number
  matchType: ChatSessionSearchMatch['matchType']
  snippet: string
}

interface CachedSessionList {
  loadedAt: number
  sessions: ParsedSessionSummary[]
}

interface CachedEmbeddingEntry {
  runtimeKey: string
  vector: number[]
}

/**
 * 跨会话搜索服务：关键词粗排 + 查询期向量重排。
 *
 * 向量不可用时自动降级为纯关键词结果；不做持久化向量索引。
 */
class SessionSearchService {
  private sessionListCache: Nullable<CachedSessionList> = null
  private readonly embeddingCache = new Map<string, CachedEmbeddingEntry>()

  constructor(
    private readonly stateStore: ChatStateStore,
    private readonly embeddingService: Embeddings
  ) {}

  public async searchSessions(
    request: ChatSessionSearchRequest
  ): Promise<ChatSessionSearchResponse> {
    const query = request.query.trim()
    const normalizedQuery = normalizeSessionSearchText(query)
    const limit = this.normalizeLimit(request.limit)
    const allowedKinds = request.kinds?.length ? new Set(request.kinds) : null

    if (normalizedQuery.isBlank) {
      return { query, groups: [] }
    }

    const sessions = await this.loadSessions()
    const filteredSessions = allowedKinds
      ? sessions.filter((session) => allowedKinds.has(session.kind))
      : sessions
    const terms = normalizeSearchTerms(query)
    const keywordCandidates = this.collectKeywordCandidates(filteredSessions, query, terms)

    let warning: LooseOptional<string>
    let rerankedCandidates: RankedCandidate[]

    try {
      rerankedCandidates = await this.applyVectorRerank(query, keywordCandidates, terms)
    } catch (error) {
      // 向量失败时降级为关键词结果，仅记录一次告警。
      log.warn('session search vector rerank fallback to keyword', {
        error: AppError.getMessage(error),
      })
      warning = 'Vector search unavailable; showing keyword matches only.'
      rerankedCandidates = this.buildKeywordOnlyCandidates(keywordCandidates, terms)
    }

    const groups = this.groupCandidates(rerankedCandidates, limit)
    return {
      query,
      groups,
      warning,
    }
  }

  private normalizeLimit(value: LooseOptional<number>): number {
    if (!isFiniteNumber(value) || value <= 0) {
      return DefaultSessionSearchLimit
    }

    return Math.min(Math.floor(value), MaxSessionSearchLimit)
  }

  private async loadSessions(): Promise<ParsedSessionSummary[]> {
    const now = Date.now()
    if (
      this.sessionListCache &&
      now - this.sessionListCache.loadedAt < SessionListCacheTtlMs
    ) {
      return this.sessionListCache.sessions
    }

    const entries = await this.stateStore.loadAllSessions()
    const sessions = entries
      .map((entry) => parseStoredSessionEntry(entry))
      .compact()
      .sort((left, right) => right.updatedAt - left.updatedAt)

    this.sessionListCache = {
      loadedAt: now,
      sessions,
    }

    return sessions
  }

  private collectKeywordCandidates(
    sessions: ParsedSessionSummary[],
    query: string,
    terms: string[]
  ): KeywordCandidate[] {
    const normalizedQuery = normalizeSessionSearchText(query)
    const candidates: KeywordCandidate[] = []

    for (const session of sessions) {
      const indexedMessages = buildIndexedSessionMessages(session.messages)
      const totalMessages = indexedMessages.length
      const titleSearchable = normalizeSessionSearchText(`${session.title} ${session.sessionId}`)
      const titleBoost = titleSearchable.includes(normalizedQuery) ? 0.35 : 0
      let messageMatched = false

      for (const message of indexedMessages) {
        const ranking = rankContextText({
          query,
          terms,
          text: message.searchableText,
          index: message.messageIndex,
          total: totalMessages,
        })

        // 仅内容命中的消息才作为候选；标题命中不应把整段会话的消息全部灌入候选池。
        if (ranking.semanticScore <= 0) {
          continue
        }

        messageMatched = true
        candidates.push({
          session,
          message,
          keywordScore: ranking.score,
          titleBoost,
        })
      }

      // 仅靠标题命中（无任何内容命中）的会话补一个合成候选，保证其仍能出现在结果中。
      if (titleBoost > 0 && !messageMatched) {
        candidates.push({
          session,
          message: {
            messageId: `${session.sessionId}:title`,
            messageIndex: -1,
            role: 'user',
            timestamp: session.updatedAt,
            text: session.title,
            searchableText: session.title,
          },
          keywordScore: 0,
          titleBoost,
        })
      }
    }

    return candidates
      .sort((left, right) => {
        const leftScore = left.keywordScore + left.titleBoost
        const rightScore = right.keywordScore + right.titleBoost
        if (rightScore !== leftScore) {
          return rightScore - leftScore
        }

        return right.session.updatedAt - left.session.updatedAt
      })
      .slice(0, KeywordCandidateLimit)
  }

  private buildSnippet(candidate: KeywordCandidate, terms: string[]): string {
    return (
      buildSearchSnippet(
        candidate.message.text || candidate.message.searchableText,
        terms,
        SnippetMaxChars
      ) ?? candidate.message.text.truncate(SnippetMaxChars)
    )
  }

  private buildKeywordOnlyCandidates(
    candidates: KeywordCandidate[],
    terms: string[]
  ): RankedCandidate[] {
    return candidates
      .map((candidate) => ({
        ...candidate,
        finalScore: candidate.keywordScore + candidate.titleBoost,
        matchType: 'keyword' as const,
        snippet: this.buildSnippet(candidate, terms),
      }))
      .sort((left, right) => {
        if (right.finalScore !== left.finalScore) {
          return right.finalScore - left.finalScore
        }

        return right.session.updatedAt - left.session.updatedAt
      })
  }

  private async applyVectorRerank(
    query: string,
    candidates: KeywordCandidate[],
    terms: string[]
  ): Promise<RankedCandidate[]> {
    if (candidates.isEmpty) {
      return []
    }

    const runtime = this.embeddingService.getRuntimeSelection()
    const runtimeKey = `${runtime.provider}:${runtime.model}`
    const queryVector = await this.embeddingService.embedText(query)
    const embedTexts = candidates.map((candidate) =>
      buildMessageEmbedText(candidate.message, CandidateEmbedTextMaxChars)
    )
    const buildCacheKey = (index: number): string => {
      const candidate = candidates[index]
      return `${runtimeKey}:${candidate.session.sessionId}:${candidate.message.messageId}:${embedTexts[index]}`
    }
    const missingIndexes: number[] = []
    const candidateVectors: Array<Nullable<number[]>> = embedTexts.map((_text, index) => {
      const cached = this.readCachedVector(buildCacheKey(index), runtimeKey)
      if (cached) {
        return cached
      }

      missingIndexes.push(index)
      return null
    })

    if (!missingIndexes.isEmpty) {
      const missingTexts = missingIndexes.map((index) => embedTexts[index])
      const embeddedVectors = await this.embeddingService.embedTexts(missingTexts)
      missingIndexes.forEach((index, offset) => {
        const vector = embeddedVectors[offset]
        if (!vector) {
          return
        }

        candidateVectors[index] = vector
        this.writeCachedVector(buildCacheKey(index), runtimeKey, vector)
      })
    }

    return candidates
      .map((candidate, index) => {
        const vector = candidateVectors[index]
        const vectorScore = vector ? cosineSimilarity(queryVector, vector) : null
        const keywordScore = candidate.keywordScore + candidate.titleBoost
        const merged = mergeSearchScores({
          keywordScore,
          vectorScore,
        })

        return {
          ...candidate,
          finalScore: merged.score,
          matchType: merged.matchType,
          snippet: this.buildSnippet(candidate, terms),
        }
      })
      .sort((left, right) => {
        if (right.finalScore !== left.finalScore) {
          return right.finalScore - left.finalScore
        }

        return right.session.updatedAt - left.session.updatedAt
      })
  }

  /** 读取缓存向量并做 LRU 命中提升；runtime 不一致视为未命中。 */
  private readCachedVector(cacheKey: string, runtimeKey: string): Nullable<number[]> {
    const cached = this.embeddingCache.get(cacheKey)
    if (!cached || cached.runtimeKey !== runtimeKey) {
      return null
    }

    // 命中后删除再写回，使其成为 Map 中最新的条目（LRU 末尾）。
    this.embeddingCache.delete(cacheKey)
    this.embeddingCache.set(cacheKey, cached)
    return cached.vector
  }

  /** 写入缓存向量并在超过上限时淘汰最旧条目。 */
  private writeCachedVector(cacheKey: string, runtimeKey: string, vector: number[]): void {
    this.embeddingCache.delete(cacheKey)
    this.embeddingCache.set(cacheKey, { runtimeKey, vector })

    while (this.embeddingCache.size > EmbeddingCacheLimit) {
      const oldestKey = this.embeddingCache.keys().next().value
      if (!isPresent(oldestKey)) {
        break
      }

      this.embeddingCache.delete(oldestKey)
    }
  }

  private groupCandidates(
    candidates: RankedCandidate[],
    limit: number
  ): ChatSessionSearchResultGroup[] {
    const grouped = new Map<string, ChatSessionSearchResultGroup>()

    for (const candidate of candidates) {
      const existing = grouped.get(candidate.session.sessionId)
      const match: ChatSessionSearchMatch = {
        messageId: candidate.message.messageId,
        messageIndex: candidate.message.messageIndex,
        role: candidate.message.role,
        timestamp: candidate.message.timestamp,
        score: candidate.finalScore,
        matchType: candidate.matchType,
        snippet: candidate.snippet,
      }

      if (!existing) {
        grouped.set(candidate.session.sessionId, {
          sessionId: candidate.session.sessionId,
          title: candidate.session.title,
          kind: candidate.session.kind,
          createdAt: candidate.session.createdAt,
          updatedAt: candidate.session.updatedAt,
          topScore: candidate.finalScore,
          matches: [match],
        })
        continue
      }

      if (existing.matches.length < MatchesPerSession) {
        existing.matches.push(match)
      }

      existing.topScore = Math.max(existing.topScore, candidate.finalScore)
    }

    return [...grouped.values()]
      .sort((left, right) => {
        if (right.topScore !== left.topScore) {
          return right.topScore - left.topScore
        }

        return right.updatedAt - left.updatedAt
      })
      .slice(0, limit)
  }
}

export { SessionSearchService }
