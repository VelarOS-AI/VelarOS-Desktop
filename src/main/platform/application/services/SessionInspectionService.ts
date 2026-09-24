import { Log, toNullable } from '@velaros-ai/core'
import { asRecord } from '@velaros-ai/core/utils/unknownJsonRecord'
import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'
import type {
  ChatSessionStateDiskEntry,
  ChatSessionStateSaveSnapshot,
  VelarHookListSessionsData,
} from '@velaros/ipc'
import type { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import type { HistoryObserver } from './HistoryService'
import type { ProductAnalyticsMetricsApi } from '../state/ProductAnalyticsMetrics'
import type {
  ChatHookDebugData,
  ChatHookTranscriptData,
  HookSessionIndexEntry,
  SessionSpanDebug,
  SessionHistoryEvent,
  SessionCatalogEntry,
} from '../../domain/types/InspectionTypes'
import { buildVelarHookSessionCatalog } from '../../domain/rules/InspectionCatalog'
import { resolveFromIndex, toIndexedSpace } from '../../domain/rules/InspectionCatalog'
import {
  historyEventPayload,
  coerceChatHookSessionRecord,
  compactHookTranscriptMessage,
  parseChatHookSessionRecord,
  projectHookSessionContextState,
  projectHookPlatformDebug,
} from '../../domain/rules/InspectionProjections'

/** 查询来源和观察端口由应用组装，不在检视域加载存储或执行包。 */
export interface SessionInspectionOptions {
  analytics: Pick<ProductAnalyticsMetricsApi, 'recordSessionSnapshot' | 'markSessionLoaded'>
  recordHistoryEvent(event: SessionHistoryEvent): void
  loadAllSessions(): Promise<ChatSessionStateDiskEntry[]>
  loadFolderRegistry(): Promise<Nullable<ChatFolderRegistrySnapshot>>
  readSpanDebug(
    sessionId: string,
    options: { full: boolean; limit?: number }
  ): Promise<Nullable<SessionSpanDebug>>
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
    this.deps.analytics.recordSessionSnapshot(sessionId, snapshot, !known)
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
    const record = coerceChatHookSessionRecord(session)
    const entry = {
      folderId: record.folderId,
      updatedAt: record.updatedAt,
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

  /**
   * 解析 hook 传入的会话 id 到「成员（工作区）会话 id」：
   * 精确命中成员 → 该成员；否则按 folder（对话）id 取其最近更新的成员（≈活跃成员）；都不命中 found:false。
   * 统一 send（renderer 解析）与读/控命令（main 解析）的 id 语义，并让事件流落到同一成员 id 下。
   */
  public async resolveHookMemberSessionId(
    rawSessionId: string
  ): Promise<{ sessionId: string; found: boolean }> {
    const sessionId = (rawSessionId ?? '').trim()
    if (!sessionId) return { sessionId, found: false }

    const resolved = resolveFromIndex(await this.ensureSessionIndex(), sessionId)
    if (resolved) return resolved

    // 索引未命中：全量重建一次再判（防外部写盘/恢复绕过保存回调）；仍未命中即真不存在。
    this.sessionIndex = null
    return (
      resolveFromIndex(await this.ensureSessionIndex(), sessionId) ?? {
        sessionId,
        found: false,
      }
    )
  }

  /**
   * 已存在会话自己的空间；会话不存在（= 这次 send 要新建）时返回 null。
   *
   * 空间门要判的是「这条消息最终会落在哪个空间」，而 send 的 `--space` 只对**新建**生效
   * （已存在的会话按自己的空间跑，flag 被忽略）。不先问一句会话自己是什么，门就会去检查
   * 一个根本不会生效的空间——对 gated 空间而言那是"该拦的没拦、不该拦的拦了"两头错。
   */
  public async resolveHookSessionSpace(
    rawSessionId: string
  ): Promise<Nullable<WorkspaceSpaceKind>> {
    const sessionId = (rawSessionId ?? '').trim()
    if (!sessionId) return null
    const index = await this.ensureSessionIndex()
    // 只查现成索引，**不**走 resolveHookMemberSessionId 的「未命中即整表重建」分支：调用点
    // （hook 网关的空间门）传进来的已经是刚解析过的成员 id，未命中就是真·新会话——而那正是
    // 每次 `send --session <新 id>` 的常态，为它再全量扫一遍盘等于把新建路径的磁盘开销翻倍。
    // 查不到即 null，调用方回落到 `--space`（新建本来就该按 `--space` 判门）。
    const resolved = resolveFromIndex(index, sessionId)
    return resolved ? toNullable(index.get(resolved.sessionId)?.space) : null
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
   * 读取会话调试包：同时提供 Platform 保存快照与执行 span，保留切换执行引擎前后的调试证据。
   */
  public async handleLoadSessionDebug(payload: {
    sessionId: string
    limit?: number
    full?: boolean
  }): Promise<ChatHookDebugData> {
    const sessionId = payload.sessionId.trim()
    const entries = await this.deps.loadAllSessions()
    const entry = entries.find((candidate) => candidate.sessionId === sessionId)
    if (!entry || this.deletedSessions.has(sessionId)) return { found: false, sessionId }

    const session = parseChatHookSessionRecord(entry.data)
    if (!session) return { found: false, sessionId, error: 'session_data_parse_failed' }

    const platform = projectHookPlatformDebug(session, {
      full: !!payload.full,
      limit: payload.limit,
    })
    const spanProjection = await this.deps.readSpanDebug(sessionId, {
      full: !!payload.full,
      limit: payload.limit,
    })
    if (this.deletedSessions.has(sessionId)) return { found: false, sessionId }
    return {
      found: true,
      sessionId,
      space: session.space,
      turnCount: spanProjection?.turnCount ?? 0,
      platform,
      turns: spanProjection?.turns ?? [],
      // full=true 是"把这一轮的全部可观测性交出来"的既有语义，用量遥测同样按它放宽窗口
      // （运行态最多保留 200 条，取满即等于全量）。
      context: projectHookSessionContextState(session, {
        usageTelemetryLimit: payload.full ? 200 : 12,
      }),
      executionSpans: toNullable(spanProjection),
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
    const entries = await this.deps.loadAllSessions()
    const entry = entries.find((candidate) => candidate.sessionId === sessionId)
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
      index.set(entry.sessionId, {
        folderId: toNullable(record?.folderId),
        updatedAt: record?.updatedAt ?? 0,
        space: toIndexedSpace(record?.space),
      })
    }
    for (const [id, entry] of this.updates) index.set(id, entry)
    this.updates.clear()
    this.sessionIndex = index
    return index
  }
}
