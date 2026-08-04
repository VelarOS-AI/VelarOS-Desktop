import {
  type ExecutionSpanDebugProjection,
  projectExecutionSpanDebug,
  type PromptAuditRecord,
  readPromptAuditFile,
  readSpanLedgerFile,
} from '@velaros-ai/agent'
import type { ChatFolderRegistrySnapshot } from '@velaros-ai/agent/protocol'
import { isEmpty, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import {
  type ChatSessionStateDiskEntry,
  type VelarHookListSessionsCommand,
  type VelarHookListSessionsData,
} from '@velaros/ipc'

import {
  isWorkspaceSpaceKind,
  type WorkspaceSpaceKind,
} from '@shared/capabilities/DesktopCapabilityScopes'

import { buildVelarHookSessionCatalog } from '../hooks/VelarHookSessionCatalog'
import { storagePathService } from '../storage/core/PathService'

import {
  type ChatHookTranscriptData,
  coerceChatHookSessionRecord,
  compactHookDebugTurn,
  compactHookTranscriptMessage,
  fullHookDebugTurn,
  parseChatHookSessionRecord,
  projectHookSessionContextState,
} from './hookProjections'
import type { SessionLedgerReadAssembler } from './ledger'

/**
 * hook 会话的窗口路由面。desktop 已摘除 workbench 工作台页（Workbench 独立 IDE 化裁决），
 * 全部 hook 会话恒并入 chat 面（主窗口）；遗留 surfaceScope 只保留只读数据兼容（归档/目录）。
 */
type HookSessionSurface = 'chat'

type SessionLedgerReadTelemetry = ReturnType<SessionLedgerReadAssembler['telemetrySnapshot']>

/** hook get_debug 的数据契约（found=false 时仅回 sessionId/error）。 */
type ChatHookDebugData = {
  found: boolean
  sessionId: string
  error?: 'session_data_parse_failed'
  space?: unknown
  turnCount?: number
  turns?: Array<Record<string, unknown>>
  context?: Record<string, unknown>
  /** 执行观测段数据源：'spans'=读到 span 旁账本；'legacy'=账本缺失回落旧通道。 */
  source?: 'spans' | 'legacy'
  executionSpans?: Nullable<ExecutionSpanDebugProjection & { truncatedTail: boolean }>
  ledgerRead?: Nullable<SessionLedgerReadTelemetry>
}

interface HookSessionIndexEntry {
  folderId: Nullable<string>
  updatedAt: number
  /**
   * 会话自己的空间（磁盘记录的 `space`，非法/缺席即 null）。
   *
   * 进索引而不是临时读盘：空间门要在**每次 send** 之前判"这个会话此刻能不能干活"，
   * 而索引本来就随保存/删除回调维护——为一个布尔判定退回 O(N) 全量扫盘是本服务当初
   * 建索引要消灭的那件事。
   */
  space: Nullable<WorkspaceSpaceKind>
}

/**
 * 磁盘记录的 `space`（unknown）→ 索引里的空间值；非法/缺席一律 null。
 *
 * 刻意用**判定**而不是 `parseOptionalWorkspaceSpaceKind`：后者对陌生取值抛 TypeError，
 * 而这里是索引重建路径——一条脏记录不该把整张索引连同所有 hook 寻址一起炸掉。
 */
function toIndexedSpace(value: unknown): Nullable<WorkspaceSpaceKind> {
  return isWorkspaceSpaceKind(value) ? value : null
}

interface ChatHookInspectionDependencies {
  /** 磁盘会话全量读（仅索引重建/目录构建/单会话投影时调用）。 */
  loadAllSessions: () => Promise<ChatSessionStateDiskEntry[]>
  /** folder 注册表读（surface 判定与目录构建）。 */
  loadFolderRegistry: () => Promise<Nullable<ChatFolderRegistrySnapshot>>
  /** 阶段 C 账本读对照遥测快照（get_debug 附带；无装配器时为 null）。 */
  readSessionLedgerTelemetry: () => Nullable<SessionLedgerReadTelemetry>
}

/**
 * hook 检视域：外部 hook 的会话寻址（成员 id 解析 / surface 路由）与只读调试投影
 * （转录 / 调试包 / 会话目录）。从 ChatService 门面拆出的独立域服务。
 *
 * 寻址走会话索引缓存（sessionId → folderId/updatedAt）：懒建一次全量扫盘，此后由
 * 保存/删除回调就地更新——替代旧实现每个 hook 命令 `loadAllSessions` 全量扫盘 O(N)。
 * 索引未命中时全量重建一次，防外部写盘绕过保存回调导致漏判。
 */
class ChatHookInspectionService {
  private readonly log = Log.tag('ChatHookInspection')
  private sessionIndex: Nullable<Map<string, HookSessionIndexEntry>> = null

  constructor(private readonly deps: ChatHookInspectionDependencies) {}

  /** 保存路径回调：用保存快照的 session 对象就地更新索引（索引未建则跳过，懒建时会读到）。 */
  public noteSessionSaved(sessionId: string, session: unknown): void {
    if (!this.sessionIndex) return
    const record = coerceChatHookSessionRecord(session)
    this.sessionIndex.set(sessionId, {
      folderId: record.folderId,
      updatedAt: record.updatedAt,
      space: toIndexedSpace(record.space),
    })
  }

  /** 删除路径回调：索引同步剔除。 */
  public noteSessionDeleted(sessionId: string): void {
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

    const resolved = this.resolveFromIndex(await this.ensureSessionIndex(), sessionId)
    if (resolved) return resolved

    // 索引未命中：全量重建一次再判（防外部写盘/恢复绕过保存回调）；仍未命中即真不存在。
    this.sessionIndex = null
    return (
      this.resolveFromIndex(await this.ensureSessionIndex(), sessionId) ?? {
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
    const resolved = this.resolveFromIndex(index, sessionId)
    return resolved ? toNullable(index.get(resolved.sessionId)?.space) : null
  }

  /**
   * 解析 hook 目标会话的 surface 与项目根：surface 恒为 chat（主窗口）。
   * 遗留 Workbench scoped folder 仍回其项目根，供 send 的 workspaceRoot 回落，
   * 但窗口路由不再指向已摘除的项目窗口。
   */
  public async resolveHookSessionSurface(
    rawSessionId: string
  ): Promise<{ surface: HookSessionSurface; projectRoot: Nullable<string> }> {
    const sessionId = (rawSessionId ?? '').trim()
    if (!sessionId) return { surface: 'chat', projectRoot: null }

    const index = await this.ensureSessionIndex()
    const registry = await this.deps.loadFolderRegistry()
    // 会话所属 folder：索引里的 folderId，孤儿成员自身即 folder。
    const memberFolderId =
      index.get(sessionId)?.folderId ?? (index.has(sessionId) ? sessionId : null)
    for (const folder of registry?.folders ?? []) {
      const isMember =
        folder.id === memberFolderId ||
        folder.activeMemberSessionId === sessionId ||
        folder.memberSessionIds.includes(sessionId)
      if (!isMember) continue
      const surfaceScope = toNullable(folder.surfaceScope)
      return { surface: 'chat', projectRoot: toNullable(surfaceScope?.resourceId) }
    }
    // 不在注册表任何 folder 里（含纯磁盘孤儿 folder）：chat surface。
    return { surface: 'chat', projectRoot: null }
  }

  /** 列出 folder 及成员，并按普通聊天/Workbench 项目过滤，供 hook 发现真实成员会话 id。 */
  public async handleListHookSessions(
    query: Pick<VelarHookListSessionsCommand, 'surface' | 'projectRoot'> = {}
  ): Promise<VelarHookListSessionsData> {
    const entries = await this.deps.loadAllSessions()
    const registry = await this.deps.loadFolderRegistry()
    return buildVelarHookSessionCatalog(entries, registry, query)
  }

  /**
   * 读取会话调试包（外部调试 hook 用）：等价于调试面板「下载」按钮里的 providerTurns。
   * 从磁盘权威源取出 turnContexts，每轮压缩为 rawRequest(发给模型的 provider messages +
   * systemPrompt 概要) + rawResponse(assistantResponse) + 工具/分类遥测，长字符串截断控体积。
   */
  public async handleLoadSessionDebug(payload: {
    sessionId: string
    limit?: number
    full?: boolean
  }): Promise<ChatHookDebugData> {
    const sessionId = payload.sessionId.trim()
    const entries = await this.deps.loadAllSessions()
    const entry = entries.find((candidate) => candidate.sessionId === sessionId)
    if (!entry) return { found: false, sessionId }

    const session = parseChatHookSessionRecord(entry.data)
    if (!session) return { found: false, sessionId, error: 'session_data_parse_failed' }

    // member=session：会话即工作区，turnContexts 直接落在 session 顶层。
    const turns = session.turnContexts
    const limit = payload.limit && payload.limit > 0 ? payload.limit : turns.length
    const project = payload.full ? fullHookDebugTurn : compactHookDebugTurn
    // 执行观测段重定向（#37 阶段 C 片 1）：优先读执行 span 旁账本投影；账本缺失/空/损坏则回落
    // legacy turnContexts 通道（本片绝不删旧家，退役随 WS2）。数据源标注供真机双源核对。
    const spanProjection = await this.loadExecutionSpanDebugProjection(sessionId, {
      full: !!payload.full,
      limit: payload.limit,
    })
    return {
      found: true,
      sessionId,
      space: session.space,
      turnCount: turns.length,
      // legacy 转录权威：turnContexts 未随会话落盘则为空——此时 hook 如实返回 0。
      // 执行指标/结构改由 executionSpans（span 账本）承载，转录内容仍靠此段（D3 prompt 审计侧信道前）。
      turns: turns.slice(-limit).map((turn) => project(turn)),
      // full=true 是"把这一轮的全部可观测性交出来"的既有语义，用量遥测同样按它放宽窗口
      // （运行态最多保留 200 条，取满即等于全量）。
      context: projectHookSessionContextState(session, {
        usageTelemetryLimit: payload.full ? 200 : 12,
      }),
      // 执行观测段数据源：'spans'=读到 span 旁账本；'legacy'=账本缺失回落旧通道。
      source: spanProjection ? 'spans' : 'legacy',
      executionSpans: toNullable(spanProjection),
      // 阶段 C 会话账本读对照遥测（drift 计数/分类可见面；正式 span 归 #37）。
      ledgerRead: this.deps.readSessionLedgerTelemetry(),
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
    if (!entry) return { found: false, sessionId }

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
      pureChatMode: session.pureChatMode,
      messageCount: allMessages.length,
      messages: allMessages.slice(-limit).map((message) => compactHookTranscriptMessage(message)),
    }
  }

  private async ensureSessionIndex(): Promise<Map<string, HookSessionIndexEntry>> {
    if (this.sessionIndex) return this.sessionIndex

    const entries = await this.deps.loadAllSessions()
    const index = new Map<string, HookSessionIndexEntry>()
    for (const entry of entries) {
      const record = parseChatHookSessionRecord(entry.data)
      // 损坏条目仍按 id 精确命中（与旧行为一致），只是不参与 folder 归属。
      index.set(entry.sessionId, {
        folderId: record?.folderId ?? null,
        updatedAt: record?.updatedAt ?? 0,
        space: toIndexedSpace(record?.space),
      })
    }
    this.sessionIndex = index
    return index
  }

  private resolveFromIndex(
    index: Map<string, HookSessionIndexEntry>,
    sessionId: string
  ): Nullable<{ sessionId: string; found: boolean }> {
    if (index.has(sessionId)) return { sessionId, found: true }

    let best: Nullable<{ id: string; updatedAt: number }> = null
    for (const [memberSessionId, entry] of index) {
      if (entry.folderId !== sessionId) continue
      if (!best || entry.updatedAt > best.updatedAt)
        best = { id: memberSessionId, updatedAt: entry.updatedAt }
    }
    return best ? { sessionId: best.id, found: true } : null
  }

  /**
   * 读取并投影本会话的执行 span 旁账本（#37 阶段 C 片 1 的 get_debug 重定向核心）。
   * 账本不存在/空/损坏一律返回 null（get_debug 是只读调试面，绝不因观测账本异常而崩），
   * 调用方据此回落 legacy 通道并标注数据源。
   */
  private async loadExecutionSpanDebugProjection(
    sessionId: string,
    options: { full: boolean; limit?: number }
  ): Promise<Nullable<ExecutionSpanDebugProjection & { truncatedTail: boolean }>> {
    try {
      const ledgerPath = storagePathService.getExecutionSpanLedgerPath(sessionId)
      const read = await readSpanLedgerFile(ledgerPath)
      if (isEmpty(read.spans)) return null
      // D3：full 档带出 prompt 审计侧信道（best-effort；sidecar 缺失/损坏则不带，projection 不受影响）。
      const promptAudit = options.full ? await this.loadPromptAuditRecords(sessionId) : []
      const projection = projectExecutionSpanDebug(read.spans, {
        full: options.full,
        promptAudit,
        ...(options.limit && options.limit > 0 ? { limit: options.limit } : {}),
      })
      return { ...projection, truncatedTail: read.truncatedTail }
    } catch (error) {
      this.log.warn('execution span debug projection failed; falling back to legacy', {
        sessionId,
        error: AppError.getMessage(error),
      })
      return null
    }
  }

  /**
   * D3：读取本会话 prompt 审计侧信道记录（get_debug full 档关联带出）。sidecar 不存在/损坏返回空数组
   * （best-effort——审计侧信道异常绝不影响 span 投影或 get_debug）。
   */
  private async loadPromptAuditRecords(sessionId: string): Promise<PromptAuditRecord[]> {
    try {
      const path = storagePathService.getPromptAuditLedgerPath(sessionId)
      const read = await readPromptAuditFile(path)
      return read.records
    } catch (error) {
      this.log.warn('prompt audit sidecar read failed; omitting from debug', {
        sessionId,
        error: AppError.getMessage(error),
      })
      return []
    }
  }
}

export { ChatHookInspectionService }
export type { ChatHookDebugData, ChatHookInspectionDependencies, HookSessionSurface }
