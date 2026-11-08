import type {
  ChatSessionStateDiskEntry,
  ChatSessionStateSaveSnapshot,
  VelarHookListSessionsData,
} from '@velaros/ipc'
import type { ChatFolderRegistrySnapshot } from '@velaros/ipc/protocol'

import { Log, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { asRecord } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { readSelectedMemberSessionId } from '../../domain/rules/HistoryFolders'
import { buildVelarHookSessionCatalog } from '../../domain/rules/InspectionCatalog'
import { toIndexedSpace } from '../../domain/rules/InspectionCatalog'
import {
  ChatHookSessionRecordSchema,
  compactHookTranscriptMessage,
  historyEventPayload,
  parseChatHookSessionRecord,
  projectHookPlatformDebug,
  projectHookSessionContextState,
} from '../../domain/rules/InspectionProjections'
import type {
  ChatHookDebugData,
  ChatHookTranscriptData,
  HookSessionIndexEntry,
  SessionCatalogEntry,
  SessionHistoryEvent,
} from '../../domain/types/InspectionTypes'
import type { ProductAnalyticsMetricsApi } from '../state/ProductAnalyticsMetrics'

import type { HistoryObserver } from './HistoryService'

/** 查询来源和观察端口由应用组装，不在检视域加载存储或执行包。 */
export interface SessionInspectionOptions {
  analytics: Pick<ProductAnalyticsMetricsApi, 'recordSessionSaved' | 'markSessionLoaded'>
  recordHistoryEvent(event: SessionHistoryEvent): void
  loadSession(sessionId: string): Promise<Nullable<ChatSessionStateDiskEntry>>
  loadAllSessions(): Promise<ChatSessionStateDiskEntry[]>
  loadFolderRegistry(): Promise<Nullable<ChatFolderRegistrySnapshot>>
}

/** 会话寻址、目录、转录和调试的只读产品接口。 */
export interface SessionInspectionApi extends HistoryObserver {
  resolveHookMemberSessionId(sessionId: string): Promise<{ sessionId: string; found: boolean }>
  resolveHookSessionSpace(sessionId: string): Promise<Nullable<WorkspaceSpaceKind>>
  handleListHookSessions(): Promise<VelarHookListSessionsData>
  handleLoadSessionDebug(request: {
    sessionId: string
    limit?: number
    full?: boolean
  }): Promise<ChatHookDebugData>
  handleLoadSessionTranscript(request: {
    sessionId: string
    limit?: number
  }): Promise<ChatHookTranscriptData>
}

export class SessionInspectionService implements SessionInspectionApi {
  public readonly name = 'hooks'
  private readonly log = Log.tag('SessionInspectionService')
  private readonly knownSessions = new Set<string>()
  private sessionIndex: Nullable<Map<string, HookSessionIndexEntry>> = null

  private loading?: Promise<Map<string, HookSessionIndexEntry>>
  private readonly updates = new Map<string, HookSessionIndexEntry>()
  private readonly deletedSessions = new Set<string>()

  constructor(private readonly deps: SessionInspectionOptions) {}

  public saved(sessionId: string, snapshot: ChatSessionStateSaveSnapshot): void {
    this.noteSessionSaved(sessionId, snapshot.session)
    const known = this.knownSessions.has(sessionId)
    this.knownSessions.add(sessionId)
    this.deps.analytics.recordSessionSaved(sessionId, !known)
    this.deps.recordHistoryEvent({
      kind: known ? 'session.saved' : 'session.created',
      source: 'velar',
      sessionId,
      payload: {
        source: 'session-state-save',
        ...historyEventPayload(snapshot.session),
        timelineCount: snapshot.timelines.length,
      },
    })
  }

  public loaded(entry: ChatSessionStateDiskEntry, source: 'load-all' | 'startup'): void {
    this.knownSessions.add(entry.sessionId)
    this.deps.analytics.markSessionLoaded(entry.sessionId)
    this.deps.recordHistoryEvent({
      kind: 'session.loaded',
      source: 'velar',
      sessionId: entry.sessionId,
      payload: { source, ...historyEventPayload(JSON.parse(entry.data)) },
    })
  }

  public deleting(sessionId: string): void {
    this.noteSessionDeleted(sessionId)
  }

  public deleted(sessionId: string): void {
    this.knownSessions.delete(sessionId)
    this.noteSessionDeleted(sessionId)
  }

  /** 保存路径回调：用保存快照的 session 对象就地更新索引（索引未建则跳过，懒建时会读到）。 */
  private noteSessionSaved(sessionId: string, session: unknown): void {
    this.deletedSessions.delete(sessionId)
    const record = ChatHookSessionRecordSchema.parse(session)
    const entry = {
      folderId: record.folderId,
      space: toIndexedSpace(record.space),
    }
    this.sessionIndex?.set(sessionId, entry)
    if (this.loading) this.updates.set(sessionId, entry)
  }

  /** 删除路径回调：索引同步剔除。 */
  private noteSessionDeleted(sessionId: string): void {
    this.deletedSessions.add(sessionId)
    this.updates.delete(sessionId)
    this.sessionIndex?.delete(sessionId)
  }
  /** 精确成员直接命中；组 ID 使用注册表当前选择，不根据保存时间猜目标。 */
  public async resolveHookMemberSessionId(
    rawSessionId: string
  ): Promise<{ sessionId: string; found: boolean }> {
    const sessionId = rawSessionId.trim()
    if (!sessionId) return { sessionId, found: false }
    const index = await this.ensureSessionIndex()
    if (index.has(sessionId)) return { sessionId, found: true }

    const registry = await this.deps.loadFolderRegistry()
    const folder = registry?.folders.find((entry) => entry.id === sessionId)
    if (!folder) return { sessionId, found: false }
    const selected = readSelectedMemberSessionId(folder)
    if (
      !selected ||
      this.deletedSessions.has(selected) ||
      index.get(selected)?.folderId !== folder.id
    )
      throw new AppError(
        'NOT_FOUND',
        'Hook group has no available selected member; specify a member session ID.'
      )
    return { sessionId: selected, found: true }
  }

  /** 调用方已完成组寻址；这里只查确定成员的空间，新成员尚无空间。 */
  public async resolveHookSessionSpace(
    memberSessionId: string
  ): Promise<Nullable<WorkspaceSpaceKind>> {
    const index = await this.ensureSessionIndex()
    return toNullable(index.get(memberSessionId.trim())?.space)
  }

  /** 列出 folder 及成员，供 hook 发现真实成员会话 id。 */
  public async handleListHookSessions(): Promise<VelarHookListSessionsData> {
    const entries = await this.deps.loadAllSessions()
    const registry = await this.deps.loadFolderRegistry()
    const parsed: SessionCatalogEntry[] = []
    for (const entry of entries) {
      if (this.deletedSessions.has(entry.sessionId)) continue
      try {
        const session = asRecord(JSON.parse(entry.data))
        if (session) parsed.push({ sessionId: entry.sessionId, session })
      } catch (error) {
        this.log.warn('hook 会话目录忽略了无法解析的磁盘会话', {
          error,
          sessionId: entry.sessionId,
        })
      }
    }
    const visibleRegistry = registry && {
      ...registry,
      folders: registry.folders.map((folder) => ({
        ...folder,
        activeMemberSessionId: this.deletedSessions.has(folder.activeMemberSessionId)
          ? ''
          : folder.activeMemberSessionId,
        memberSessionIds: folder.memberSessionIds.filter((id) => !this.deletedSessions.has(id)),
      })),
    }
    return buildVelarHookSessionCatalog(parsed, visibleRegistry)
  }

  /**
   * 读取会话调试包：同时提供 Platform 保存快照与执行 span。
   */
  public async handleLoadSessionDebug(payload: {
    sessionId: string
    limit?: number
    full?: boolean
  }): Promise<ChatHookDebugData> {
    const sessionId = payload.sessionId.trim()
    const entry = await this.deps.loadSession(sessionId)
    if (!entry || this.deletedSessions.has(sessionId)) return { found: false, sessionId }

    const session = parseChatHookSessionRecord(entry.data)
    if (!session) return { found: false, sessionId, error: 'session_data_parse_failed' }

    const platform = projectHookPlatformDebug(session, {
      full: !!payload.full,
      limit: payload.limit,
    })
    return {
      found: true,
      sessionId,
      space: session.space,
      platform,
      // full 扩大摘要窗口；完整模型回合由 Platform trace 按页读取。
      context: projectHookSessionContextState(session, {
        usageTelemetryLimit: payload.full ? 200 : 12,
      }),
    }
  }

  /**
   * 读取会话转录（外部调试 hook 用）：从磁盘权威源取出 messages，压缩成
   * role/text/思考/工具调用(toolName+args)+截断后的工具结果，便于外部分析模型实际行为。
   */
  public async handleLoadSessionTranscript(payload: {
    sessionId: string
    limit?: number
  }): Promise<ChatHookTranscriptData> {
    const sessionId = payload.sessionId.trim()
    const entry = await this.deps.loadSession(sessionId)
    if (!entry || this.deletedSessions.has(sessionId)) return { found: false, sessionId }

    const session = parseChatHookSessionRecord(entry.data)
    if (!session) return { found: false, sessionId, error: 'session_data_parse_failed' }

    // member=session：会话即工作区，messages 直接落在 session 顶层。
    const allMessages = session.messages
    const limit = payload.limit && payload.limit > 0 ? payload.limit : allMessages.length
    return {
      found: true,
      sessionId,
      title: session.title,
      space: session.space,
      messageCount: allMessages.length,
      messages: allMessages.slice(-limit).map((message) => compactHookTranscriptMessage(message)),
    }
  }

  private ensureSessionIndex(): Promise<Map<string, HookSessionIndexEntry>> {
    if (this.sessionIndex) return Promise.resolve(this.sessionIndex)
    if (this.loading) return this.loading
    const loading = Promise.resolve()
      .then(() => this.buildSessionIndex())
      .finally(() => {
        if (this.loading === loading) this.loading = undefined
      })
    this.loading = loading
    return loading
  }

  private async buildSessionIndex(): Promise<Map<string, HookSessionIndexEntry>> {
    const entries = await this.deps.loadAllSessions()
    const index = new Map<string, HookSessionIndexEntry>()
    for (const entry of entries) {
      if (this.deletedSessions.has(entry.sessionId)) continue
      const record = parseChatHookSessionRecord(entry.data)
      if (!record) {
        this.log.warn('Hook 会话索引忽略了无效的会话对象', { sessionId: entry.sessionId })
        continue
      }
      index.set(entry.sessionId, {
        folderId: record.folderId,
        space: toIndexedSpace(record.space),
      })
    }
    for (const [id, entry] of this.updates) index.set(id, entry)
    this.updates.clear()
    this.sessionIndex = index
    return index
  }
}
