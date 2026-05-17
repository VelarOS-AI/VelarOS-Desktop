import type {
  ChatContextRetrievalQueryKind,
  ChatContextRetrievalQueryTraceEntry,
} from '@shared/types'

import {
  buildRetrievalScoreStats,
  normalizeQuerySignature,
} from './Ranking'

const MaxRecentQueryTracesPerSession = 24
const RepeatedSearchWarningThreshold = 2

interface RetrievalQueryRegistration {
  retrievalScopeId: string
  normalizedQuery: string
  retrievalCount: number
  repeated: boolean
}

class ContextRetrievalQueryTraceStore {
  private readonly queryCounts = new Map<string, number>()
  private readonly recentQueryTracesBySession = new Map<string, ChatContextRetrievalQueryTraceEntry[]>()

  public register(input: {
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

  public record(input: {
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
      topScore: input.returnedItems[0]?.score,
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

  public getRecent(sessionId: string): ChatContextRetrievalQueryTraceEntry[] {
    return this.recentQueryTracesBySession.get(sessionId.trim()) ?? []
  }
}

export {
  ContextRetrievalQueryTraceStore,
  type RetrievalQueryRegistration,
}
