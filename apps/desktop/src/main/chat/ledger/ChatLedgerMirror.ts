// 域：WS2 阶段 B 影子镜像适配器（主进程旁路观察者）。把「会话变更到达 main 的两条路」——renderer
//     快照保存（Chat_SaveSessionState 一族）与 main 侧压缩产物——投影成 SessionStore 树形账本 entry
//     追加，落进数据根隔离分区 storage/chat/ledger/，**不切权威、不改 renderer、不动现存三 store 写路径**。
//
// 铁律（宪章 §14 WS2「影子双跑 diff 一致才切写」+ 任务门）：
//   - **观察者不得影响生产路径**：任何镜像失败只 Log，绝不抛（`mirrorSnapshot` 恒 resolve）；
//   - **惰性开档、退出 flush**：每会话首次触达才 openOrCreate 账本，进程退出前 `flush()` 排空写队列;
//   - **旁路追加**：只经 SessionStore 追加，ChatStateStore/PayloadStore 写路径一字不动;
//   - **单调去重**：按 ChatMessage.id 去重，只追加未镜像过的新消息（append-only 账本不回改既有 entry）。
import {
  type SessionLedger,
  type SessionLedgerLocator,
  SessionStore,
} from '@velaros/agent-runtime'
import { isArray, isNonBlankString, isRecord, isString, Log, numberOrNull } from '@velaros/core'
import { AppError } from '@velaros/core/error'
import { spaceRegistry } from '@velaros/core/spaces/spaceDescriptors'
import type { ChatSessionStateSaveSnapshot } from '@velaros/core/types'

import {
  type ChatLedgerProjectionSource,
  type ProjectableChatMessage,
  projectChatMessageToDrafts,
} from './chatSessionLedgerProjection'

/**
 * 压缩产物入账本的接收端口（宪章 §6 CompactionEntry「治理产物即会话数据」）。
 *
 * ContextViewCompactionService 生成压缩视图时经此端口把 summary 文本 + 被替换的源消息交给影子镜像，
 * 由镜像解析成账本 entry id 并追加 CompactionEntry——现状「摘要文本不持久化」的缺口从源头堵上。
 */
export interface ChatCompactionLedgerSink {
  recordCompaction(input: {
    sessionId: string
    /** 压缩摘要正文（语义摘要 body 优先，回落规则摘要）。 */
    summary: string
    /** 被折叠的源消息 id（ChatMessage.id）；镜像据此解析成账本 entry id。 */
    replacedSourceMessageIds: readonly string[]
  }): void
}

/** 每会话镜像态：账本 handle（惰性开档）+ 去重集 + messageId→entryId 映射 + 串行 op 链。 */
interface SessionMirrorState {
  ledgerPromise: Promise<SessionLedger>
  seenMessageIds: Set<string>
  messageIdToEntryIds: Map<string, string[]>
  tail: Promise<unknown>
}

/**
 * 会话账本影子镜像。只认注入端口（{@link SessionLedgerLocator}），不直读 app 路径——composition 用真实
 * 数据根 locator 装配，harness 用确定性 locator 驱动「影子模式代码路径」。
 */
export class ChatLedgerMirror implements ChatCompactionLedgerSink {
  private readonly log = Log.tag('ChatLedgerMirror')
  private readonly store: SessionStore
  private readonly states = new Map<string, SessionMirrorState>()

  constructor(deps: { locator: SessionLedgerLocator; now?: () => number; nextEntryId?: () => string }) {
    this.store = new SessionStore({
      locator: deps.locator,
      now: deps.now,
      nextEntryId: deps.nextEntryId,
      // 镜像层告警统一走本类 Log；SessionStore 的尾行修复等非致命事件在此汇聚。
      warn: (message, detail) => this.log.warn(`session ledger: ${message}`, detail),
    })
  }

  /**
   * 镜像一次会话快照保存：投影 active timeline 的新消息并追加账本 entry。恒 resolve（失败只 Log）。
   * 返回的 Promise 供 ChatService 纳入 pendingWrites，退出前一并 flush。
   */
  public mirrorSnapshot(sessionId: string, snapshot: Nullable<ChatSessionStateSaveSnapshot>): Promise<void> {
    if (!isNonBlankString(sessionId) || !snapshot) return Promise.resolve()
    // 会话声明式 spaceId（宪章 §2 阶段①）：从快照的成员元数据取固定空间身份，新账本首触时写入头 entry。
    const declaredSpaceId = resolveDeclaredSpaceId(snapshot)
    return this.enqueue(sessionId, async (state) => {
      const ledger = await state.ledgerPromise
      await this.ensureSessionInfoEntry(ledger, declaredSpaceId)
      const source = chatSaveSnapshotToProjectionSource(sessionId, snapshot)
      for (const message of source.messages) {
        await this.appendMessageIfNew(ledger, state, message)
      }
    })
  }

  /**
   * 全新会话账本首触时写入 `session-info` 头 entry（声明式 spaceId）。
   *
   * 只在账本为空且空间已声明时写:append-only 账本不给既有会话回插头(缺席=旧会话按运行态推断,双轨零
   * 迁移);写入即成根 entry,后续消息挂其下。
   */
  private async ensureSessionInfoEntry(ledger: SessionLedger, spaceId: Nullable<string>): Promise<void> {
    if (!spaceId) return
    if (ledger.getEntries().length > 0) return
    await ledger.append({ type: 'session-info', spaceId })
  }

  /** 压缩产物入账本：解析被替换源消息→entry id，追加 CompactionEntry。恒不抛（fire-and-forget）。 */
  public recordCompaction(input: {
    sessionId: string
    summary: string
    replacedSourceMessageIds: readonly string[]
  }): void {
    if (!isNonBlankString(input.sessionId)) return
    void this.enqueue(input.sessionId, async (state) => {
      const ledger = await state.ledgerPromise
      const replacedEntryIds: string[] = []
      let unresolved = 0
      for (const messageId of input.replacedSourceMessageIds) {
        const ids = state.messageIdToEntryIds.get(messageId)
        if (ids && ids.length > 0) replacedEntryIds.push(...ids)
        else unresolved += 1
      }
      // 摘要必须落盘（本刀的核心）：即便 replacedEntryIds 全未解析，也追加以持久化 summary 文本。
      await ledger.append({
        type: 'compaction',
        summary: input.summary,
        replacedEntryIds,
      })
      if (unresolved > 0) {
        this.log.warn('compaction entry: some replaced source messages not yet mirrored', {
          sessionId: input.sessionId,
          unresolved,
          replacedEntryCount: replacedEntryIds.length,
        })
      }
    })
  }

  /** 排空所有会话的挂起镜像 op（每条 append 已 fsync，tail resolve 即持久化）。退出前调用。 */
  public async flush(): Promise<void> {
    for (const state of [...this.states.values()]) {
      await settle(state.tail)
    }
  }

  /** 排空并关闭全部账本 handle（进程退出）；关闭后再镜像会惰性重开。 */
  public async close(): Promise<void> {
    for (const [sessionId, state] of [...this.states.entries()]) {
      await settle(state.tail)
      const ledger = await state.ledgerPromise.then(
        (value) => value,
        () => null
      )
      if (ledger) await settle(ledger.close())
      this.states.delete(sessionId)
    }
  }

  private async appendMessageIfNew(
    ledger: SessionLedger,
    state: SessionMirrorState,
    message: ProjectableChatMessage
  ): Promise<void> {
    const messageId = isNonBlankString(message.id) ? message.id : null
    if (!messageId) {
      // 无稳定 id 无法去重（append-only 会重复），跳过——真实 ChatMessage 恒带 id，此为防御分支。
      this.log.warn('skip mirroring message without stable id', { sessionId: ledger.sessionId })
      return
    }
    if (state.seenMessageIds.has(messageId)) return
    const projection = projectChatMessageToDrafts(message)
    const entryIds: string[] = []
    for (const draft of projection.drafts) {
      const entry = await ledger.append(draft)
      entryIds.push(entry.id)
    }
    state.seenMessageIds.add(messageId)
    state.messageIdToEntryIds.set(messageId, entryIds)
  }

  /** 惰性建立会话镜像态（首次触达 openOrCreate 账本）。 */
  private ensureState(sessionId: string): SessionMirrorState {
    const existing = this.states.get(sessionId)
    if (existing) return existing
    const ledgerPromise = this.store.openOrCreate(sessionId)
    // 标记为已处理，避免未被任何 op 消费时的 unhandled rejection；op 仍 await 原 promise 取真值/错误。
    void ledgerPromise.catch((error) => {
      this.log.error('open session ledger failed', AppError.from(error))
    })
    const state: SessionMirrorState = {
      ledgerPromise,
      seenMessageIds: new Set<string>(),
      messageIdToEntryIds: new Map<string, string[]>(),
      tail: Promise.resolve(),
    }
    this.states.set(sessionId, state)
    return state
  }

  /** 每会话串行 op 链：投影去重 + append 的读改写必须原子，不能与同会话另一次保存交错。 */
  private enqueue(sessionId: string, op: (state: SessionMirrorState) => Promise<void>): Promise<void> {
    const state = this.ensureState(sessionId)
    const run = settle(state.tail).then(() =>
      op(state).catch((error) => {
        // 观察者不得影响生产路径：任何镜像失败只 Log，绝不向上抛。
        this.log.error('shadow mirror op failed', AppError.from(error))
      })
    )
    state.tail = run
    return run
  }
}

/**
 * renderer 保存快照 → 归一化投影输入（active spine 消息 + 会话级缺口信号）。
 *
 * 与磁盘转换器的 disk→source 归一化并列：各自一个 normalizer 喂同一套 source→drafts 投影（§12.7）。
 * active timeline key 复刻 ChatStateStore：`branch:${session.activeBranchId ?? 'active'}`。
 */
export function chatSaveSnapshotToProjectionSource(
  sessionId: string,
  snapshot: ChatSessionStateSaveSnapshot
): ChatLedgerProjectionSource {
  const session = isRecord(snapshot.session) ? snapshot.session : {}
  const activeBranchId = isNonBlankString(session.activeBranchId) ? session.activeBranchId : 'active'
  const activeTimelineKey = `branch:${activeBranchId}`
  const timelines = isArray(snapshot.timelines) ? snapshot.timelines : []
  const timelineKeys = timelines
    .map((timeline) => (isRecord(timeline) && isString(timeline.key) ? timeline.key : ''))
    .filter((key) => key !== '')
  const active = timelines.find((timeline) => isRecord(timeline) && timeline.key === activeTimelineKey)
  const messages = active && isArray(active.messages) ? toProjectableMessages(active.messages) : []
  const runMarkers = session.messageRunMarkers
  const hasRuntimeMarkers = isArray(runMarkers) && runMarkers.length > 0
  return { sessionId, activeTimelineKey, timelineKeys, messages, hasRuntimeMarkers }
}

/**
 * 从保存快照的成员元数据解析声明式 spaceId。
 *
 * 经 `spaceRegistry.resolve` 单源校验:命中预制空间返回其规范 id,未知/缺席返回 null（不写头 entry,
 * 交由运行态推断双轨兜底）。
 */
function resolveDeclaredSpaceId(snapshot: ChatSessionStateSaveSnapshot): Nullable<string> {
  const session = isRecord(snapshot.session) ? snapshot.session : {}
  const descriptor = spaceRegistry.resolve(isString(session.space) ? session.space : null)
  return descriptor ? descriptor.id : null
}

/** ChatMessage[] → 投影输入的结构子集（只保留投影会读到的字段，防御非法元素）。 */
function toProjectableMessages(messages: readonly unknown[]): ProjectableChatMessage[] {
  const out: ProjectableChatMessage[] = []
  for (const message of messages) {
    if (!isRecord(message)) continue
    out.push({
      id: isString(message.id) ? message.id : null,
      role: isString(message.role) ? message.role : null,
      runId: isString(message.runId) ? message.runId : null,
      turnId: isString(message.turnId) ? message.turnId : null,
      timestamp: numberOrNull(message.timestamp),
      blocks: isArray(message.blocks) ? message.blocks : null,
    })
  }
  return out
}

/** 吞掉 promise 的 settle（用于排空写队列 / 关闭 handle，不关心具体结果）。 */
function settle(value: Promise<unknown>): Promise<void> {
  return value.then(
    () => undefined,
    () => undefined
  )
}
