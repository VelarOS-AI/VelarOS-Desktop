import type { ChatSessionSearchRequest, ChatSessionSearchResponse } from '@velaros/ipc'

import { isPresent } from '@velaros-ai/velaros/core'

import {
  indexHistorySession,
  normalizeSearchLimit,
  prepareHistoryQuery,
  SearchCacheTtlMs,
  searchHistorySessions,
} from '../../domain/rules/HistorySearch'
import type { HistorySearchCache, SearchSession } from '../../domain/types/HistoryTypes'
import type { ChatFolderRegistryStoreApi } from '../state/ChatFolderRegistryStore'
import type { ChatStateStoreApi } from '../state/ChatStateStore'

/** 产品历史搜索的存储读取与时钟注入。 */
interface SessionSearchServiceOptions {
  state: Pick<ChatStateStoreApi, 'iterateSearchSessions' | 'getRevision'>
  folders: Pick<ChatFolderRegistryStoreApi, 'load' | 'getRevision'>
  now?: () => number
}
/** 完整历史搜索；结果位置使用消息全局下标。 */
export interface SessionSearchServiceApi {
  searchSessions(request: ChatSessionSearchRequest): Promise<ChatSessionSearchResponse>
}

export class SessionSearchService implements SessionSearchServiceApi {
  private cache?: HistorySearchCache
  private pending?: { revision: string; promise: Promise<SearchSession[]> }
  private readonly now: () => number

  constructor(private readonly options: SessionSearchServiceOptions) {
    this.now = options.now ?? Date.now
  }

  public async searchSessions(
    request: ChatSessionSearchRequest
  ): Promise<ChatSessionSearchResponse> {
    const query = request.query.trim()
    const limit = normalizeSearchLimit(request.limit)
    const prepared = prepareHistoryQuery(query)
    const sessions = await this.loadSessions()
    return { query, groups: searchHistorySessions(sessions, prepared, limit) }
  }

  /** 同一代次共享索引读取；读到旧代次时重读，避免缓存重新发布已删除内容。 */
  private async loadSessions(): Promise<SearchSession[]> {
    while (true) {
      const revision = this.currentRevision()
      const now = this.now()
      if (
        this.cache?.revision === revision &&
        now >= this.cache.loadedAt &&
        now - this.cache.loadedAt < SearchCacheTtlMs
      )
        return this.cache.sessions
      if (!this.pending || this.pending.revision !== revision)
        this.pending = { revision, promise: this.buildIndex() }
      const pending = this.pending
      let sessions: SearchSession[]
      try {
        sessions = await pending.promise
      } finally {
        if (this.pending === pending) this.pending = undefined
      }
      if (this.currentRevision() !== revision) continue
      this.cache = { revision, loadedAt: this.now(), sessions }
      return sessions
    }
  }

  /** 分会话读取完整时间线，索引只保留搜索所需文本。 */
  private async buildIndex(): Promise<SearchSession[]> {
    const folders = (await this.options.folders.load())?.folders ?? []
    const byMember = new Map(
      folders
        .filter((folder) => !isPresent(folder.archivedAt))
        .flatMap((folder) => {
          const archived = new Set(folder.archivedMembers?.map((member) => member.memberSessionId))
          return folder.memberSessionIds
            .filter((id) => !archived.has(id))
            .map((id) => [id, folder] as const)
        })
    )
    const sessions: SearchSession[] = []
    const include = (id: string, session: Record<string, unknown>): boolean =>
      byMember.has(id) || (session.folderId === null && !isPresent(session.archivedAt))
    for await (const source of this.options.state.iterateSearchSessions(include)) {
      const folder = byMember.get(source.sessionId)
      sessions.push(indexHistorySession(source, folder ?? null))
    }
    return sessions
  }

  private currentRevision(): string {
    return `${this.options.state.getRevision()}:${this.options.folders.getRevision()}`
  }
}
