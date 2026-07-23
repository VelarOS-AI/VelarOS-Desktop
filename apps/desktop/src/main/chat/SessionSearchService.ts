import { compact, isBlank, isFiniteNumber, truncate } from '@velaros/core'
import { logRuntime } from '@velaros/core/logger'
import type {
  ChatMessage,
  ChatSessionSearchMatch,
  ChatSessionSearchRequest,
  ChatSessionSearchResponse,
  ChatSessionSearchResultGroup,
  StoredChatSession,
} from '@velaros/core/types'
import { normalizeSessionSearchText } from '@velaros/core/utils/sessionSearchText'

import type { ChatStateStore } from '../storage/chat/StateStore'

import { chatSearchMessages, type IndexedSessionMessage } from './search/Messages'
import { chatSearchRanking } from './search/Ranking'

const log = logRuntime.tag('SessionSearchService')

/**
 * 候选收集阶段的中间结构：尚未生成 snippet，尚未按会话分组。
 */
interface KeywordCandidate {
  /** 命中的会话完整快照（含 messages）。 */
  session: StoredChatSession
  /** 命中的消息行，或标题占位行（messageIndex=-1）。 */
  message: IndexedSessionMessage
  /** rankContextText 得到的 score（已含 recency 微调）。 */
  keywordScore: number
  /**
   * 标题额外加成：标题+id 归一化文本包含整句 query 时为 0.35，否则 0。
   * 与 keywordScore 相加得 finalScore。
   */
  titleBoost: number
}

/** 候选排序后：已附加 snippet 与 finalScore。 */
type RankedCandidate = KeywordCandidate & {
  finalScore: number
  snippet: string
}

interface SearchMessageScope {
  title: string
  messages: ChatMessage[]
}

/** loadSessions 的内存缓存条目。 */
interface CachedSessionList {
  /** 缓存写入时间（Date.now）。 */
  loadedAt: number
  /** 已解析、按 updatedAt 降序的会话列表。 */
  sessions: StoredChatSession[]
}

/**
 * 跨会话关键词搜索服务（**无向量**）。
 *
 * ## 端到端链路
 * ```
 * searchSessions
 *   → loadSessions（5s TTL 缓存）
 *   → 按 kinds 过滤
 *   → collectKeywordCandidates（逐会话 rankContextText）
 *   → rankKeywordCandidates（snippet + 再排序）
 *   → groupCandidates（按 sessionId 聚合，每会话最多 3 match）
 * ```
 *
 * ## 与 ContextRetrieval 的区别
 * - 本服务扫**全部会话**磁盘条目；ContextRetrieval 只搜**单会话**预建索引
 * - 本服务结果按「会话 group」返回；ContextRetrieval 返回 flat items + handle
 *
 * 每实例绑定一个 {@link ChatStateStore}（通常主进程单例）。
 */
class SessionSearchService {
  /** request.limit 缺省时的返回会话 group 数。 */
  private readonly defaultSessionSearchLimit = 20
  /** limit 硬顶。 */
  private readonly maxSessionSearchLimit = 50
  /** 每个会话 group 内最多保留的 match 条数。 */
  private readonly matchesPerSession = 3
  /**
   * collect 阶段全局候选上限（跨所有会话的消息条数之和）。
   * 防止超大安装盘下 O(会话×消息) snippet 构建过慢。
   */
  private readonly keywordCandidateLimit = this.maxSessionSearchLimit * this.matchesPerSession
  /** loadSessions 缓存有效毫秒数。 */
  private readonly sessionListCacheTtlMs = 5_000
  /** 返回给 UI 的单条 match snippet 字符上限。 */
  private readonly snippetMaxChars = 180

  /** 全量会话列表缓存；null 表示尚未加载或已过期。 */
  private sessionListCache: Nullable<CachedSessionList> = null

  constructor(private readonly stateStore: ChatStateStore) {}

  /**
   * IPC 入口：跨会话搜索。
   *
   * @param request.query 用户输入；空白（归一化后）直接 `{ query, groups: [] }`
   * @param request.limit 返回的会话 group 数上限，见 normalizeLimit
   * @param request.kinds 可选，只搜指定 kind（如 chat / composer）；缺省搜全部
   */
  public async searchSessions(
    request: ChatSessionSearchRequest
  ): Promise<ChatSessionSearchResponse> {
    const query = request.query.trim()
    const limit = this.normalizeLimit(request.limit)
    const allowedKinds = request.kinds?.length ? new Set(request.kinds) : null

    const normalizedQuery = normalizeSessionSearchText(query)
    const sessions = await this.loadSessions()
    const filteredSessions = allowedKinds
      ? sessions.filter((session) => allowedKinds.has(session.kind ?? 'chat'))
      : sessions
    if (isBlank(normalizedQuery))
      return {
        query,
        groups: this.listSessionGroups(filteredSessions),
      }

    const terms = chatSearchRanking.normalizeSearchTerms(query)
    const rankedCandidates = this.rankKeywordCandidates(
      this.collectKeywordCandidates(filteredSessions, query, terms),
      terms
    )

    return {
      query,
      groups: this.groupCandidates(rankedCandidates, limit),
    }
  }

  /**
   * 将 IPC limit  clamp 到 [defaultSessionSearchLimit, maxSessionSearchLimit] 逻辑：
   * 非法/缺失 → default；过大 → max。
   */
  private normalizeLimit(value: LooseOptional<number>): number {
    if (!isFiniteNumber(value) || value <= 0) return this.defaultSessionSearchLimit

    return Math.min(Math.floor(value), this.maxSessionSearchLimit)
  }

  /**
   * 从 StateStore 加载全部会话，解析为 StoredChatSession，按 updatedAt 降序。
   * sessionListCacheTtlMs 内命中缓存则跳过磁盘。
   */
  private async loadSessions(): Promise<StoredChatSession[]> {
    const now = Date.now()
    if (
      this.sessionListCache &&
      now - this.sessionListCache.loadedAt < this.sessionListCacheTtlMs
    ) return this.sessionListCache.sessions

    const entries = await this.stateStore.loadAllSessions()
    const sessions = compact(entries
      .map((entry) => this.parseStoredSession(entry.data, entry.sessionId)))
      .sort((left, right) => right.updatedAt - left.updatedAt)

    this.sessionListCache = {
      loadedAt: now,
      sessions,
    }

    return sessions
  }

  private listSessionGroups(sessions: StoredChatSession[]): ChatSessionSearchResultGroup[] {
    return sessions.map((session) => ({
      sessionId: session.id,
      folderId: this.resolveSessionFolderId(session),
      title: session.title,
      kind: session.kind ?? 'chat',
      createdAt: session.createdAt,
      updatedAt: session.updatedAt,
      topScore: 0,
      matches: [],
    }))
  }

  /**
   * 解析单条磁盘会话 JSON。
   * 约定格式为 {@link StoredChatSession}；失败只打 warn，不抛错、不阻塞其它会话。
   */
  private parseStoredSession(data: string, sessionId: string): Nullable<StoredChatSession> {
    try {
      return JSON.parse(data) as StoredChatSession
    } catch (error) {
      log.warn('搜索时解析已存会话条目失败，已跳过', { sessionId, error })
      return null
    }
  }

  /**
   * 第一遍：遍历所有会话的所有消息，`semanticScore>0` 的入候选池。
   *
   * 特殊场景——**仅标题命中**：
   * `titleBoost>0` 且该会话无任何消息命中时，推入合成行（`messageIndex=-1`, `keywordScore=0`），
   * 保证用户搜会话名仍能看到该会话。
   *
   * 出池前按 (`keywordScore+titleBoost`) 降序、`updatedAt` 次序排序，截断 `keywordCandidateLimit`。
   */
  private collectKeywordCandidates(
    sessions: StoredChatSession[],
    query: string,
    terms: string[]
  ): KeywordCandidate[] {
    const normalizedQuery = normalizeSessionSearchText(query)
    const candidates: KeywordCandidate[] = []

    for (const session of sessions) {
      const sessionCandidates: KeywordCandidate[] = []

      for (const scope of this.listSearchMessageScopes(session)) {
        const indexedMessages = chatSearchMessages.buildIndexedSessionMessages(scope.messages)
        const totalMessages = indexedMessages.length
        const titleSearchable = normalizeSessionSearchText(
          `${session.title} ${scope.title} ${session.id}`
        )
        const titleBoost = titleSearchable.includes(normalizedQuery) ? 0.35 : 0
        let messageMatched = false

        for (const message of indexedMessages) {
          const ranking = chatSearchRanking.rankContextText({
            query,
            terms,
            text: message.searchableText,
            index: message.messageIndex,
            total: totalMessages,
          })

          if (ranking.semanticScore <= 0) {
            continue
          }

          messageMatched = true
          sessionCandidates.push({
            session,
            message,
            keywordScore: ranking.score,
            titleBoost,
          })
        }

        if (titleBoost > 0 && !messageMatched) {
          sessionCandidates.push({
            session,
            message: {
              messageId: `${session.id}:title`,
              messageIndex: -1,
              role: 'user',
              timestamp: session.updatedAt,
              text: scope.title,
              searchableText: `${session.title}\n${scope.title}`,
            },
            keywordScore: 0,
            titleBoost,
          })
        }
      }

      candidates.push(...this.limitSessionCandidates(sessionCandidates))
    }

    return candidates
      .sort((left, right) => {
        const leftScore = left.keywordScore + left.titleBoost
        const rightScore = right.keywordScore + right.titleBoost
        if (rightScore !== leftScore) return rightScore - leftScore

        return right.session.updatedAt - left.session.updatedAt
      })
      .slice(0, this.keywordCandidateLimit)
  }

  private limitSessionCandidates(candidates: KeywordCandidate[]): KeywordCandidate[] {
    return candidates
      .sort((left, right) => {
        const leftScore = left.keywordScore + left.titleBoost
        const rightScore = right.keywordScore + right.titleBoost
        if (rightScore !== leftScore) return rightScore - leftScore

        return right.session.updatedAt - left.session.updatedAt
      })
      .slice(0, this.matchesPerSession)
  }

  private listSearchMessageScopes(session: StoredChatSession): SearchMessageScope[] {
    // 会话即工作区，直接搜索其线性消息。
    return [
      {
        title: session.title,
        messages: session.messages,
      },
    ]
  }

  /**
   * 第二遍：为每条候选生成 snippet，计算 finalScore = keywordScore + titleBoost，再排序。
   * 排序 tie-break：会话 updatedAt 更新的靠前。
   */
  private rankKeywordCandidates(
    candidates: KeywordCandidate[],
    terms: string[]
  ): RankedCandidate[] {
    return candidates
      .map((candidate) => ({
        ...candidate,
        finalScore: candidate.keywordScore + candidate.titleBoost,
        snippet: this.buildSnippet(candidate, terms),
      }))
      .sort((left, right) => {
        if (right.finalScore !== left.finalScore) return right.finalScore - left.finalScore

        return right.session.updatedAt - left.session.updatedAt
      })
  }

  /**
   * 优先用 rankContextText 的锚点 snippet；buildSearchSnippet 返回 null 时 fallback 截断 text。
   */
  private buildSnippet(candidate: KeywordCandidate, terms: string[]): string {
    return (
      chatSearchRanking.buildSearchSnippet(
        candidate.message.text || candidate.message.searchableText,
        terms,
        this.snippetMaxChars
      ) ?? truncate(candidate.message.text, this.snippetMaxChars)
    )
  }

  /**
   * 将 flat RankedCandidate 按 sessionId 聚合成 {@link ChatSessionSearchResultGroup}。
   *
   * - 每个 group 的 topScore = 该会话内候选的最高 finalScore
   * - matches 最多 matchesPerSession 条（先到先得，候选已全局排序）
   * - 最终 groups 按 topScore、updatedAt 排序，取前 limit 个会话
   */
  private groupCandidates(
    candidates: RankedCandidate[],
    limit: number
  ): ChatSessionSearchResultGroup[] {
    const grouped = new Map<string, ChatSessionSearchResultGroup>()

    for (const candidate of candidates) {
      const existing = grouped.get(candidate.session.id)
      const match: ChatSessionSearchMatch = {
        messageId: candidate.message.messageId,
        messageIndex: candidate.message.messageIndex,
        role: candidate.message.role,
        timestamp: candidate.message.timestamp,
        score: candidate.finalScore,
        matchType: 'keyword',
        snippet: candidate.snippet,
      }

      if (!existing) {
        grouped.set(candidate.session.id, {
          sessionId: candidate.session.id,
          folderId: this.resolveSessionFolderId(candidate.session),
          title: candidate.session.title,
          kind: candidate.session.kind ?? 'chat',
          createdAt: candidate.session.createdAt,
          updatedAt: candidate.session.updatedAt,
          topScore: candidate.finalScore,
          matches: [match],
        })
        continue
      }

      if (existing.matches.length < this.matchesPerSession) {
        existing.matches.push(match)
      }

      existing.topScore = Math.max(existing.topScore, candidate.finalScore)
    }

    return [...grouped.values()]
      .sort((left, right) => {
        if (right.topScore !== left.topScore) return right.topScore - left.topScore

        return right.updatedAt - left.updatedAt
      })
      .slice(0, limit)
  }

  private resolveSessionFolderId(session: StoredChatSession): string {
    const folderId = (session as StoredChatSession & { folderId?: LooseOptional<string> }).folderId
    return folderId?.trim() || session.id
  }
}

export { SessionSearchService }
