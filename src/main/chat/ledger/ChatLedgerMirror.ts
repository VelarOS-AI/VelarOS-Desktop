// 域：WS2 阶段 B 影子镜像适配器（主进程旁路观察者）。把「会话变更到达 main 的两条路」——renderer
//     快照保存（Chat_SaveSessionState 一族）——投影成 SessionStore 树形账本 entry
//     追加，落进数据根隔离分区 storage/chat/ledger/，**不切权威、不改 renderer、不动现存三 store 写路径**。
//
// 身份模型（P0-1/P0-2 根因修复）：每会话一份 **sidecar**（`<sessionId>.mirror.json`，{@link MutableMirrorSidecar}）
// 记录「已镜像消息 → 账本 entry id + 内容指纹」，开档加载重建 seen 集——**杜绝重启后整窗重投**（账本线性膨胀）。
//
// 铁律（宪章 §14 WS2「影子双跑 diff 一致才切写」+ 任务门）：
//   - **观察者不得影响生产路径**：任何镜像失败只 Log，绝不抛（`mirrorSnapshot` 恒 resolve）；
//   - **终态门**（P0-2）：只镜像**终态消息**（流结束/工具有结局），流式/演化期消息不投——半成品不再被首见冻结；
//   - **惰性开档、退出 flush/close**：每会话首次触达才 openOrCreate + 加载 sidecar；退出前 flush 排空、close 关句柄；
//   - **同队列保序**：sidecar 写与账本 append 在同一会话串行 op 内（append→登记→持久化 sidecar），崩溃对账靠 ledgerEntryCount；
//   - **锚点追加 + 历史盲区**（P0-1）：只追加锚点（最近已镜像消息）之后的新终态消息；分页载入的窗口外旧消息 skip 并记数，绝不乱序追加尾部。
import {
  canonicalJsonStringify,
  readLedgerFile,
  type SessionLedger,
  type SessionLedgerLocator,
  SessionStore,
  truncateLedgerToEntryCount,
} from '@velaros-ai/agent'
import { branchTimelineKey, DEFAULT_ACTIVE_BRANCH_ID } from '@velaros-ai/agent/protocol'
import { isArray, isEmpty, isNonBlankString, isPresent, isRecord, isString, isTrue, Log, numberOrNull } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { ChatSessionStateSaveSnapshot } from '@velaros/ipc'

import { spaceRegistry } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'

import {
  type ChatLedgerProjectionSource,
  type ProjectableChatMessage,
  projectChatMessageToDrafts,
} from './chatSessionLedgerProjection'
import { type MirrorSidecarStore, MutableMirrorSidecar } from './mirrorSidecar'

/** 默认最多同时持有的会话账本 handle 数（P2-7）：超出按 LRU 驱逐空闲会话，关句柄 + 持久化 sidecar；再触达惰性重开。 */
const DEFAULT_MAX_OPEN_SESSIONS = 64
const ACTIVE_RUN_STATUSES = new Set(['running', 'awaiting-confirmation', 'awaiting-input'])

/** 一个打开的会话镜像：账本 handle + 其 sidecar 身份账（惰性开档时对账重建）。 */
interface OpenSession {
  ledger: SessionLedger
  sidecar: MutableMirrorSidecar
}

/** 每会话镜像态：开档 promise（含 sidecar 对账）+ 串行 op 链 + LRU 空闲统计。 */
interface SessionMirrorState {
  openPromise: Promise<OpenSession>
  tail: Promise<unknown>
  /** 在途 op 计数（>0 = 忙，不驱逐）。 */
  inFlight: number
  lastTouchedAt: number
}

/** 镜像遥测（skip 的历史盲区 + 检出的终态后变异；观察者健康度，进 get_debug 属后续）。 */
export interface ChatLedgerMirrorTelemetry {
  /** 分页载入的窗口外旧消息（sidecar 缺失）被 skip 的累计次数。 */
  blindSpotSkips: number
  /** 已 seen 消息内容指纹变异（终态门理应罕见）检出次数。 */
  fingerprintMutations: number
}

/**
 * 会话账本影子镜像。只认注入端口（{@link SessionLedgerLocator}），不直读 app 路径——composition 用真实
 * 数据根 locator 装配，harness 用确定性 locator 驱动「影子模式代码路径」。sidecar fs 默认从 locator 推导，
 * 可注入（harness/测试）。
 */
export class ChatLedgerMirror {
  private readonly log = Log.tag('ChatLedgerMirror')
  private readonly store: SessionStore
  private readonly locator: SessionLedgerLocator
  private readonly sidecarStore: MirrorSidecarStore
  private readonly now: () => number
  private readonly maxOpenSessions: number
  private readonly states = new Map<string, SessionMirrorState>()
  /** 会话删除后，迟到的保存观察不能再惰性重开旁账本。 */
  private readonly deletedSessionIds = new Set<string>()
  /** 正在驱逐/关闭的会话 → 其关闭 promise：re-open 必须排在关闭之后，避免双开断言（P1-10）撞车。 */
  private readonly closing = new Map<string, Promise<void>>()
  private readonly telemetry: ChatLedgerMirrorTelemetry = {
    blindSpotSkips: 0,
    fingerprintMutations: 0,
  }

  constructor(deps: {
    locator: SessionLedgerLocator
    /** sidecar 只读/写源（持久化 fs 隔在 storage 层，注入实现；harness 用确定性等价实现）。 */
    sidecarStore: MirrorSidecarStore
    now?: () => number
    nextEntryId?: () => string
    maxOpenSessions?: number
  }) {
    this.locator = deps.locator
    this.sidecarStore = deps.sidecarStore
    this.now = deps.now ?? (() => Date.now())
    this.maxOpenSessions = deps.maxOpenSessions ?? DEFAULT_MAX_OPEN_SESSIONS
    this.store = new SessionStore({
      locator: deps.locator,
      now: deps.now,
      nextEntryId: deps.nextEntryId,
      // 镜像层告警统一走本类 Log；SessionStore 的尾行修复等非致命事件在此汇聚。
      warn: (message, detail) => this.log.warn(`session ledger: ${message}`, detail),
    })
  }

  /**
   * 镜像一次会话快照保存：追加 active timeline 的新**终态**消息并登记 sidecar。恒 resolve（失败只 Log）。
   * 返回的 Promise 供 ChatService 纳入 pendingWrites，退出前一并 flush。
   */
  public mirrorSnapshot(
    sessionId: string,
    snapshot: Nullable<ChatSessionStateSaveSnapshot>
  ): Promise<void> {
    if (!isNonBlankString(sessionId) || !snapshot) return Promise.resolve()
    // 会话声明式 spaceId（宪章 §2 阶段①）：从快照成员元数据取固定空间身份，新账本首触时写头 entry。
    const declaredSpaceId = resolveDeclaredSpaceId(snapshot)
    const sessionActive = isChatSnapshotActive(snapshot)
    const source = chatSaveSnapshotToProjectionSource(sessionId, snapshot)
    return this.enqueue(sessionId, async (open) => {
      await this.ensureSessionInfoEntry(open, declaredSpaceId)
      await this.appendNewTerminalMessages(open, source.messages, sessionActive)
      await this.persistSidecar(open)
    })
  }

  /** 等待某会话在途镜像 op 排空（P1-6）：读对照前 await，避免账本半写与快照对比出假 drift。 */
  public async quiesce(sessionId: string): Promise<void> {
    const state = this.states.get(sessionId)
    if (state) await settle(state.tail)
    const closingPromise = this.closing.get(sessionId)
    if (closingPromise) await settle(closingPromise)
  }

  /** 观察者健康遥测快照（返回副本）。 */
  public telemetrySnapshot(): ChatLedgerMirrorTelemetry {
    return { ...this.telemetry }
  }

  /** 排空所有会话的挂起镜像 op（每条 append 已 fsync，tail resolve 即持久化）。退出前调用。 */
  public async flush(): Promise<void> {
    for (const state of [...this.states.values()]) await settle(state.tail)
    for (const closingPromise of [...this.closing.values()]) await settle(closingPromise)
  }

  /**
   * 排空并关闭**单个**会话的账本 handle（删除会话前必须先叫它）。
   *
   * 影子账本是 append-only 长句柄：删文件时句柄还开着的话，后续一次 append 会把已删文件
   * 在盘上复活（unlink 后 fd 仍可写，Windows 上更直接删不掉），于是「删除会话」把全量转录
   * 又写回来了。普通关闭允许惰性重开；删除关闭会在本进程内封闭该会话 ID。
   */
  public async closeSession(sessionId: string, options: { deleted?: boolean } = {}): Promise<void> {
    if (options.deleted) this.deletedSessionIds.add(sessionId)
    const state = this.states.get(sessionId)
    if (state) {
      this.states.delete(sessionId)
      const closePromise = this.closeOpenSession(state).finally(() => {
        if (this.closing.get(sessionId) === closePromise) this.closing.delete(sessionId)
      })
      this.closing.set(sessionId, closePromise)
    }
    const pending = this.closing.get(sessionId)
    if (pending) await settle(pending)
  }

  /** 排空并关闭全部账本 handle + 持久化 sidecar（进程退出）；关闭后再镜像会惰性重开。挂进 shutdown 链。 */
  public async close(): Promise<void> {
    for (const closingPromise of [...this.closing.values()]) await settle(closingPromise)
    for (const [sessionId, state] of [...this.states.entries()]) {
      this.states.delete(sessionId)
      await this.closeOpenSession(state)
    }
  }

  // ── 开档 + 对账 ──────────────────────────────────────────────────────────────────

  /**
   * 惰性开档：加载 sidecar → 与账本对账 → 打开 handle。三态：
   *   - **一致**（sidecar.ledgerEntryCount === 账本条数 且无半截尾行）：直接用 sidecar 重建 seen 集；
   *   - **账本领先 sidecar**（crash 后 append 已落但 sidecar 未持久 / 半截尾行）：`ftruncate` 截回 sidecar 已确认条数；
   *   - **无 sidecar 但账本有内容**（迁移：存量老账本无 sidecar / sidecar 越界或损坏）：截空账本，从当前窗口重镜像。
   */
  private openSession(sessionId: string): Promise<OpenSession> {
    const prior = this.closing.get(sessionId) ?? Promise.resolve()
    return settle(prior).then(() => this.reconcileAndOpen(sessionId))
  }

  private async reconcileAndOpen(sessionId: string): Promise<OpenSession> {
    const path = this.locator.resolveLedgerPath(sessionId)
    const persisted = await this.sidecarStore.load(sessionId)
    const read = await readLedgerFile(path).catch(() => ({ entries: [], truncatedTail: false }))
    const ledgerCount = read.entries.length

    if (persisted) {
      const consistent = persisted.ledgerEntryCount === ledgerCount && !read.truncatedTail
      if (consistent) {
        const ledger = await this.store.openOrCreate(sessionId)
        return { ledger, sidecar: MutableMirrorSidecar.from(persisted) }
      }
      if (persisted.ledgerEntryCount <= ledgerCount) {
        // 账本领先 sidecar（crash residue）或半截尾行 → 截回 sidecar 已确认条数。
        await truncateLedgerToEntryCount(path, persisted.ledgerEntryCount)
        this.log.warn('mirror ledger reconciled to sidecar on open (crash residue / torn tail)', {
          sessionId,
          sidecarCount: persisted.ledgerEntryCount,
          ledgerCount,
          truncatedTail: read.truncatedTail,
        })
        const ledger = await this.store.openOrCreate(sessionId)
        return { ledger, sidecar: MutableMirrorSidecar.from(persisted) }
      }
      // sidecar 越界领先账本（双重故障：账本尾行修复删掉了 sidecar 记过的 entry）→ 截空重镜像（安全回退）。
      this.log.warn(
        'mirror sidecar ahead of ledger on open (double fault); resetting to re-mirror',
        {
          sessionId,
          sidecarCount: persisted.ledgerEntryCount,
          ledgerCount,
        }
      )
    } else if (ledgerCount > 0) {
      // 迁移：存量老账本无 sidecar → 截空，从当前窗口重镜像（影子非权威，读对照按尾窗对齐，损失前缀会自愈重积累）。
      this.log.warn(
        'reset sidecar-less ledger on open (migration: re-mirror from current window)',
        {
          sessionId,
          ledgerCount,
        }
      )
    }
    await truncateLedgerToEntryCount(path, 0)
    const ledger = await this.store.openOrCreate(sessionId)
    return { ledger, sidecar: MutableMirrorSidecar.fresh(sessionId) }
  }

  // ── 追加逻辑 ─────────────────────────────────────────────────────────────────────

  /**
   * 全新会话账本首触时写入 `session-info` 头 entry（声明式 spaceId）。
   *
   * 只在账本为空且空间已声明时写；append-only 账本不给既有会话回插头（缺席 = 旧会话按运行态推断，双轨零迁移）。
   */
  private async ensureSessionInfoEntry(
    open: OpenSession,
    spaceId: Nullable<string>
  ): Promise<void> {
    if (!spaceId) return
    if (!isEmpty(open.ledger.getEntries())) return
    await open.ledger.append({ type: 'session-info', spaceId })
    open.sidecar.markDirty()
  }

  /**
   * 锚点追加（P0-1/P0-2）：以 sidecar 已镜像消息为锚，只追加锚点之后的新**终态**消息；分页载入的窗口外旧消息
   * （位于锚点之前且 sidecar 缺失）记为历史盲区 skip；窗口与已镜像集完全不相交（分页翻到很上面）则整体 skip。
   */
  private async appendNewTerminalMessages(
    open: OpenSession,
    messages: readonly ProjectableChatMessage[],
    sessionActive: boolean
  ): Promise<void> {
    const { sidecar } = open

    // 锚点 = 窗口内最后一条已镜像消息的下标。
    let anchorIndex = findLastMirroredMessageIndex(messages, sidecar)

    if (anchorIndex === -1 && !sidecar.isEmpty) {
      // 已镜像过但窗口无一命中 = 窗口与已镜像集不相交（分页翻到很上面）→ 全窗口记盲区、绝不乱序追加。
      for (const message of messages) {
        if (isNonBlankString(message.id) && !sidecar.has(message.id))
          this.telemetry.blindSpotSkips += 1
      }
      if (messages.length > 0) {
        this.log.warn('mirror window disjoint from mirrored set; skipping (paged-away history)', {
          sessionId: sidecar.sessionId,
          windowSize: messages.length,
        })
      }
      return
    }

    // 锚点之前的未见消息 = 分页载入的历史盲区，记数不追加。
    for (let i = 0; i <= anchorIndex; i += 1) {
      const id = messages[i].id
      if (isNonBlankString(id) && !sidecar.has(id)) this.telemetry.blindSpotSkips += 1
    }

    // 任何已镜像消息发生变异都说明曾过早冻结。影子账本尚未切权威，可安全回卷到首个变异消息前，
    // 删除其后 sidecar 身份并用当前快照重投；只告警不修复会让该会话以后每次启动永久 drift。
    const mutationIndex = findFirstMirroredMutationIndex(messages, sidecar)
    if (mutationIndex >= 0) {
      const mutatedMessageId = messages[mutationIndex].id
      if (isNonBlankString(mutatedMessageId)) {
        this.telemetry.fingerprintMutations += 1
        this.log.warn('mirror detected terminal message mutation; rewinding shadow ledger', {
          sessionId: sidecar.sessionId,
          messageId: mutatedMessageId,
        })
        await this.rewindFromMessage(open, mutatedMessageId)
        anchorIndex = findLastMirroredMessageIndex(messages, sidecar)
      }
    }

    // 追加锚点之后的新终态消息；遇首个非终态即停（保契约连续性，半成品留待下次快照）。
    for (let i = anchorIndex + 1; i < messages.length; i += 1) {
      const message = messages[i]
      const messageId = isNonBlankString(message.id) ? message.id : null
      if (!messageId) {
        // 无稳定 id 无法去重（append-only 会重复），跳过——真实 ChatMessage 恒带 id，此为防御分支。
        this.log.warn('skip mirroring message without stable id', { sessionId: sidecar.sessionId })
        continue
      }
      if (sidecar.has(messageId)) continue // 防御：锚点之后理应全未见
      if (!isMessageTerminal(message, { isLast: i === messages.length - 1, sessionActive }))
        break

      const projection = projectChatMessageToDrafts(message)
      const entryIds: string[] = []
      for (const draft of projection.drafts) {
        const entry = await open.ledger.append(draft)
        entryIds.push(entry.id)
      }
      sidecar.recordMessage(messageId, entryIds, canonicalJsonStringify(projection.drafts))
    }
  }

  /**
   * 把影子账本回卷到指定源消息之前。先关闭 append handle，再做字节截断并重开，最后才更新 sidecar；
   * 截断失败时 sidecar 保持原样，重开旧账本供后续操作继续，避免内存/磁盘身份账各走一半。
   */
  private async rewindFromMessage(open: OpenSession, messageId: string): Promise<void> {
    const records = open.sidecar.recordsFrom(messageId)
    if (isEmpty(records)) return
    const removedEntryIds = new Set(records.flatMap((record) => record.entryIds))
    const ledgerEntries = open.ledger.getEntries()
    const firstRemovedEntryIndex = ledgerEntries.findIndex((entry) => removedEntryIds.has(entry.id))
    const truncateAt = firstRemovedEntryIndex >= 0 ? firstRemovedEntryIndex : ledgerEntries.length

    if (removedEntryIds.size > 0 && firstRemovedEntryIndex < 0) {
      throw new AppError('INVARIANT', 'mirror sidecar entry ids are missing from the open ledger', undefined, {
        sessionId: open.sidecar.sessionId,
        messageId,
      })
    }

    const path = this.locator.resolveLedgerPath(open.sidecar.sessionId)
    await open.ledger.close()
    try {
      await truncateLedgerToEntryCount(path, truncateAt)
    } finally {
      open.ledger = await this.store.openOrCreate(open.sidecar.sessionId)
    }
    open.sidecar.truncateFrom(messageId)
  }

  /** 以真实账本条数为准持久化 sidecar（脏才写）；恒不抛（失败在 op 的 catch 里被 Log）。 */
  private async persistSidecar(open: OpenSession): Promise<void> {
    if (!open.sidecar.isDirty) return
    const snapshot = open.sidecar.toSnapshot(open.ledger.getEntries().length)
    await this.sidecarStore.save(open.sidecar.sessionId, snapshot)
  }

  // ── 会话态生命周期 + LRU ──────────────────────────────────────────────────────────

  /** 惰性建立会话镜像态（首次触达 openSession）。 */
  private ensureState(sessionId: string): SessionMirrorState {
    const existing = this.states.get(sessionId)
    if (existing) return existing
    const openPromise = this.openSession(sessionId)
    // 标记为已处理，避免未被任何 op 消费时的 unhandled rejection；op 仍 await 原 promise 取真值/错误。
    void openPromise.catch((error) =>
      this.log.error('open session ledger failed', AppError.from(error))
    )
    const state: SessionMirrorState = {
      openPromise,
      tail: Promise.resolve(),
      inFlight: 0,
      lastTouchedAt: this.now(),
    }
    this.states.set(sessionId, state)
    return state
  }

  /** 每会话串行 op 链：投影去重 + append 的读改写必须原子，不能与同会话另一次保存交错。 */
  private enqueue(sessionId: string, op: (open: OpenSession) => Promise<void>): Promise<void> {
    if (this.deletedSessionIds.has(sessionId)) return Promise.resolve()
    const state = this.ensureState(sessionId)
    state.lastTouchedAt = this.now()
    state.inFlight += 1
    const run = settle(state.tail).then(async () => {
      try {
        const open = await state.openPromise
        await op(open)
      } catch (error) {
        // 观察者不得影响生产路径：任何镜像失败只 Log，绝不向上抛。
        this.log.error('shadow mirror op failed', AppError.from(error))
      } finally {
        state.inFlight -= 1
      }
    })
    state.tail = run
    this.maybeEvict()
    return run
  }

  /** LRU 驱逐（P2-7）：持有会话数超上限时，关掉空闲（inFlight===0）中最久未触达的会话，关句柄 + 持久化 sidecar。 */
  private maybeEvict(): void {
    while (this.states.size > this.maxOpenSessions) {
      let victimId: Nullable<string> = null
      let victim: Nullable<SessionMirrorState> = null
      for (const [id, state] of this.states) {
        if (state.inFlight > 0) continue
        if (!victim || state.lastTouchedAt < victim.lastTouchedAt) {
          victimId = id
          victim = state
        }
      }
      if (!victimId || !victim) return // 全忙，无可驱逐
      this.states.delete(victimId)
      // re-open 会 await 本关闭 promise（openSession 排在 closing 之后），避免双开断言撞车。
      const closePromise = this.closeOpenSession(victim).finally(() => {
        if (this.closing.get(victimId) === closePromise) this.closing.delete(victimId)
      })
      this.closing.set(victimId, closePromise)
    }
  }

  /** 排空会话 op、持久化 sidecar、关闭账本 handle（驱逐 / 全局 close 共用）。 */
  private async closeOpenSession(state: SessionMirrorState): Promise<void> {
    await settle(state.tail)
    const open = await state.openPromise.then(
      (value) => value,
      () => null
    )
    if (!open) return
    try {
      await this.persistSidecar(open)
    } catch (error) {
      this.log.error('mirror sidecar persist on close failed', AppError.from(error))
    }
    await settle(open.ledger.close())
  }
}

// ── 快照 → 投影输入 + 终态判定 ───────────────────────────────────────────────────────

/**
 * renderer 保存快照 → 归一化投影输入（active spine 消息 + 会话级缺口信号）。
 *
 * 与磁盘转换器的 disk→source 归一化并列：各自一个 normalizer 喂同一套 source→drafts 投影（§12.7）。
 * active timeline key 复刻 ChatStateStore：`branchTimelineKey(session.activeBranchId ?? DEFAULT_ACTIVE_BRANCH_ID)`（P3-11 单源）。
 */
export function chatSaveSnapshotToProjectionSource(
  sessionId: string,
  snapshot: ChatSessionStateSaveSnapshot
): ChatLedgerProjectionSource {
  const session = isRecord(snapshot.session) ? snapshot.session : {}
  const activeBranchId = isNonBlankString(session.activeBranchId)
    ? session.activeBranchId
    : DEFAULT_ACTIVE_BRANCH_ID
  const activeTimelineKey = branchTimelineKey(activeBranchId)
  const timelines = isArray(snapshot.timelines) ? snapshot.timelines : []
  const timelineKeys = timelines
    .map((timeline) => (isRecord(timeline) && isString(timeline.key) ? timeline.key : ''))
    .filter((key) => !isEmpty(key))
  const active = timelines.find(
    (timeline) => isRecord(timeline) && timeline.key === activeTimelineKey
  )
  const messages = active && isArray(active.messages) ? toProjectableMessages(active.messages) : []
  const runMarkers = session.messageRunMarkers
  const hasRuntimeMarkers = isArray(runMarkers) && runMarkers.length > 0
  return { sessionId, activeTimelineKey, timelineKeys, messages, hasRuntimeMarkers }
}

/**
 * Snapshot-level activity is shared by the mirror terminal gate and the read
 * verifier. Comparing an append-only terminal ledger against an evolving
 * assistant draft would otherwise report expected in-flight state as drift.
 */
function isChatSnapshotActive(snapshot: ChatSessionStateSaveSnapshot): boolean {
  const session = isRecord(snapshot.session) ? snapshot.session : {}
  const runtime = isRecord(session.runtime) ? session.runtime : {}
  return isTrue(session.isStreaming)
    || (isString(runtime.status) && ACTIVE_RUN_STATUSES.has(runtime.status))
}

/** Project only the contiguous terminal prefix that the mirror is allowed to append. */
export function terminalChatSnapshotProjectionSource(
  sessionId: string,
  snapshot: ChatSessionStateSaveSnapshot
): ChatLedgerProjectionSource {
  const source = chatSaveSnapshotToProjectionSource(sessionId, snapshot)
  const sessionActive = isChatSnapshotActive(snapshot)
  let terminalCount = 0
  for (let index = 0; index < source.messages.length; index += 1) {
    if (!isMessageTerminal(source.messages[index], {
      isLast: index === source.messages.length - 1,
      sessionActive,
    })) break
    terminalCount += 1
  }
  return { ...source, messages: source.messages.slice(0, terminalCount) }
}

/**
 * 终态判定（P0-2 终态门）：消息是否**不会再演化**，因而可安全镜像。非终态：
 *   - 有工具调用块仍**未终结**（isRunning / 会话流式中且无 result/error/finishedAt——后到工具结果的场景）；
 *   - 流式尾条 assistant 消息（文本正在生成）。
 * 会话非流式时，无果的工具调用视作已终结（中止），消息判终态——保存量已完成会话的镜像行为不变。
 */
function isMessageTerminal(
  message: ProjectableChatMessage,
  opts: { isLast: boolean; sessionActive: boolean }
): boolean {
  // Solo 多轮工具循环会在当前尾部 assistant message 上持续追加块；provider 暂停、工具执行或等待用户
  // 交互都可能令 isStreaming 短暂为 false。因此运行中的**尾条** assistant 不可冻结。此前轮次的
  // assistant 已被后续 user/assistant 消息封口，必须继续算终态；否则一次陈旧的 running 快照会令终态
  // 前缀在窗口第一条历史 assistant 处截断，读对照把历史窗口头错误地拿去和账本尾比较。
  if (message.role === 'assistant' && opts.sessionActive && opts.isLast) return false
  const blocks = isArray(message.blocks) ? message.blocks : []
  for (const block of blocks) {
    if (!isRecord(block) || block.type !== 'tool-call') continue
    if (isToolCallPending(block, opts.sessionActive)) return false
  }
  return !(opts.isLast && opts.sessionActive && message.role === 'assistant')
}

/** 工具调用块是否未终结（无结局且会话流式中 = 仍在等/在跑）。 */
function isToolCallPending(block: Record<string, unknown>, sessionActive: boolean): boolean {
  if (isTrue(block.isRunning)) return true
  const hasOutcome =
    isPresent(block.result) ||
    isNonBlankString(block.serializedResult) ||
    isTrue(block.resultStoredInWorkspace) ||
    isNonBlankString(block.error) ||
    isPresent(block.finishedAt)
  if (hasOutcome) return false
  return sessionActive
}

function findLastMirroredMessageIndex(
  messages: readonly ProjectableChatMessage[],
  sidecar: MutableMirrorSidecar
): number {
  let index = -1
  for (let i = 0; i < messages.length; i += 1) {
    const messageId = messages[i].id
    if (isNonBlankString(messageId) && sidecar.has(messageId)) index = i
  }
  return index
}

function findFirstMirroredMutationIndex(
  messages: readonly ProjectableChatMessage[],
  sidecar: MutableMirrorSidecar
): number {
  for (let i = 0; i < messages.length; i += 1) {
    const message = messages[i]
    const messageId = message.id
    if (!isNonBlankString(messageId) || !sidecar.has(messageId)) continue
    const previous = sidecar.fingerprintOf(messageId)
    const current = canonicalJsonStringify(projectChatMessageToDrafts(message).drafts)
    if (previous !== current) return i
  }
  return -1
}

/**
 * 从保存快照的成员元数据解析声明式 spaceId。
 *
 * 经 `spaceRegistry.resolve` 单源校验：命中预制空间返回其规范 id，未知/缺席返回 null（不写头 entry，
 * 交由运行态推断双轨兜底）。
 */
function resolveDeclaredSpaceId(snapshot: ChatSessionStateSaveSnapshot): Nullable<string> {
  const session = isRecord(snapshot.session) ? snapshot.session : {}
  const descriptor = spaceRegistry.resolve(isString(session.space) ? session.space : null)
  return descriptor ? descriptor.id : null
}

/** ChatMessage[] → 投影输入的结构子集（只保留投影与终态判定会读到的字段，防御非法元素）。 */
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
