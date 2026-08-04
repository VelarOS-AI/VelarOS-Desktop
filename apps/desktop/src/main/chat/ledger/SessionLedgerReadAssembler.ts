// 域：WS2 阶段 C 会话账本**读路径装配器**（主进程读时保险）。会话加载路径新增 ledger-first 对照：
//     **读账本 → 重建投影 → 与现存快照逐字节对比 → 一致则按开关决定权威**；任何 drift / 异常 **自动
//     无感回落现存快照**（旧权威）+ Log.error + drift 计数落遥测。数据完整性唯一不可妥协，回落是自动的。
//
// 铁律（宪章 §14 WS2「影子双跑 diff 一致才切写」的读侧对照物 + 任务门）：
//   - **只读账本，绝不建档**：用 `readLedgerFile`（纯读，缺文件返回空）判读，**不经 SessionStore.openOrCreate**
//     以免读路径副作用式创建账本；缺席账本 → 直接快照路径（**不算 drift**）。
//   - **恒不抛**：任何异常内部 catch 成 `error-fallback` 决策，绝不影响生产读路径（观察者纪律）。
//   - **默认 verify**：读账本对比但恒 serve 快照只记账；authoritative 一致才把账本声明为权威。渲染层负载
//     切换属后续工作（本阶段 renderer 一行不动），此档只驱动装配器决策与遥测。
//   - **对比对 engine 分配字段免疫**：账本 entry 带真实 UUID / 追加时刻，直投 draft 无这些；比较时把账本
//     非压缩 entry **剥去 id/parentId/createdAt 还原成 draft** 再与快照直投 draft 逐字节比，压缩 entry 是
//     账本对快照的**超集增补**（快照无压缩来源），不参与对比、不算 drift。
//   - **尾对齐**：现存快照通常只是活跃 timeline 的**尾窗**（≤80 或尾 60 条），账本持全量转录；比较取账本
//     转录 draft 的**尾 N 条**（N = 快照直投 draft 数）对齐同一段消息后缀——按整条消息投影、保序，尾切不裂组。
import {
  canonicalJsonStringify,
  isSnapshotComparableEntry,
  type SessionEntryDraft,
} from '@velaros-ai/agent'
import type { SessionEntry } from '@velaros-ai/agent/protocol'
import { branchTimelineKey, DEFAULT_ACTIVE_BRANCH_ID } from '@velaros-ai/agent/protocol'
import { isArray, isNonBlankString, Log, toNullable } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import type { SessionLedgerReadMode } from '@velaros/ipc'
import { type ChatSessionStateSaveSnapshot,isChatPersistedMessageEnvelope } from '@velaros/ipc'

import { terminalChatSnapshotProjectionSource } from './ChatLedgerMirror'
import { projectChatSessionToLedgerDrafts } from './chatSessionLedgerProjection'

/** 一次账本只读读取结果：文件是否存在 + 全量 entry（追加序）+ 是否检出半截尾行。 */
export interface SessionLedgerSnapshot {
  /** 账本文件是否存在（缺席 → 快照路径，非 drift）。 */
  present: boolean
  entries: readonly SessionEntry[]
  /** 读取时检出半截尾行（崩溃在 write 中途）——**非 content drift**，如实入 outcome 供遥测区分（P1-6）。 */
  truncatedTail: boolean
}

/**
 * 账本只读读取端口（把「持久化文件访问」隔在装配器外——fs 归 storage 层，本类只做对照逻辑）。
 *
 * 生产实现在 storage 层（`storage/chat/sessionLedgerReadSource.ts`，fs 允许），harness 用确定性实现。
 */
export interface SessionLedgerReadSource {
  read(sessionId: string): Promise<SessionLedgerSnapshot>
}

/** 一次读对照的服务决策（served 谁 + 为何）。 */
export type SessionLedgerReadDecision =
  /** 开关 off：完全不碰账本读路径，零开销。 */
  | 'disabled'
  /** 会话仍在执行：快照含演化中的消息，本次不读账本，等终态保存后再对照。 */
  | 'deferred-active'
  /** verify 且一致：serve 现存快照（权威留快照），只记一致遥测。 */
  | 'served-snapshot'
  /** authoritative 且一致：本次读把账本声明为权威源（渲染负载切换属后续工作）。 */
  | 'served-ledger'
  /** 缺席账本（老会话镜像未覆盖）：直接快照路径，**不算 drift**。 */
  | 'no-ledger'
  /** 检出 drift：自动回落现存快照 + Log.error + drift 计数。 */
  | 'drift-fallback'
  /** 对照过程抛错：自动回落现存快照 + Log.error + error 计数。 */
  | 'error-fallback'

/** drift 分类（none = 一致 / 缺席 / off；其余为真 drift 桶）。 */
export type SessionLedgerReadDrift = 'none' | 'entry-count' | 'content' | 'error'

/** 一次读对照结果：决策 + drift 分类 + 账本权威 entry（authoritative 消费者用，本阶段仅遥测/harness 断言）。 */
export interface SessionLedgerReadOutcome {
  sessionId: string
  mode: SessionLedgerReadMode
  decision: SessionLedgerReadDecision
  drift: SessionLedgerReadDrift
  /** 账本文件是否存在（缺席 → 快照路径，非 drift）。 */
  ledgerPresent: boolean
  /** 本次读账本是否为权威源（= authoritative 档且逐字节一致）。 */
  authoritative: boolean
  /** 账本全量 entry（含压缩，追加序）；authoritative 权威源，供后续 kernel 读消费者接管，本阶段仅记账。 */
  ledgerEntries: SessionEntry[]
  /** 读取时检出半截尾行（尾行截断 ≠ content drift，P1-6）：如实记录供遥测区分，不影响 decision/drift。 */
  ledgerTruncatedTail: boolean
  /** 人读说明（drift 定位 / 错误信息），一致或缺席时为 null。 */
  detail: Nullable<string>
}

/** 对账遥测快照（简单计数器；正式 span 归 #37）。 */
export interface SessionLedgerReadTelemetry {
  totalReads: number
  byDecision: Record<SessionLedgerReadDecision, number>
  byDrift: Record<SessionLedgerReadDrift, number>
  /** drift !== 'none' 的累计次数（数据完整性告警的头号计数）。 */
  driftTotal: number
  lastDriftSessionId: Nullable<string>
  lastDriftDetail: Nullable<string>
  lastUpdatedAt: Nullable<number>
}

/** 告警回落端口（缺省走 Log；harness 注入捕获器断言 drift/error 确实 Log.error）。 */
export interface SessionLedgerReadLog {
  error(message: string, detail: Record<string, unknown>): void
}

const DECISIONS: readonly SessionLedgerReadDecision[] = [
  'disabled',
  'deferred-active',
  'served-snapshot',
  'served-ledger',
  'no-ledger',
  'drift-fallback',
  'error-fallback',
]
const DRIFTS: readonly SessionLedgerReadDrift[] = ['none', 'entry-count', 'content', 'error']

/**
 * 会话账本读路径装配器（读时保险）。
 *
 * 只认注入端口（{@link SessionLedgerReadSource} 只读读取 + 开关 resolver），本类零 fs——持久化文件访问隔在
 * storage 层。composition 用真实数据根 source + ConfigService 开关装配，harness 用确定性 source + 固定开关
 * 驱动 verify 模式代码路径。
 */
export class SessionLedgerReadAssembler {
  private readonly source: SessionLedgerReadSource
  private readonly resolveMode: () => SessionLedgerReadMode
  private readonly quiesce: Nullable<(sessionId: string) => Promise<void>>
  private readonly log: SessionLedgerReadLog
  private readonly now: () => number
  private readonly telemetry: SessionLedgerReadTelemetry = {
    totalReads: 0,
    byDecision: emptyCounter(DECISIONS),
    byDrift: emptyCounter(DRIFTS),
    driftTotal: 0,
    lastDriftSessionId: null,
    lastDriftDetail: null,
    lastUpdatedAt: null,
  }

  constructor(deps: {
    source: SessionLedgerReadSource
    /** 每次读实时解析开关（ConfigService 可热改），不缓存。 */
    resolveMode: () => SessionLedgerReadMode
    /**
     * 读对照前等待该会话在途镜像 op 排空（P1-6）：账本半写（append 落了一半）时对照会读到不完整账本
     * → 假 drift。await quiesce 让镜像写队列排空后再读。缺省（harness/无镜像 host）跳过。
     */
    quiesce?: (sessionId: string) => Promise<void>
    log?: SessionLedgerReadLog
    now?: () => number
  }) {
    this.source = deps.source
    this.resolveMode = deps.resolveMode
    this.quiesce = toNullable(deps.quiesce)
    this.log = deps.log ?? defaultLog
    this.now = deps.now ?? (() => Date.now())
  }

  /**
   * 对一次「现存快照读」做账本读对照。恒 resolve、恒不抛。
   *
   * @param snapshot 现存快照（rehydrate 后的会话记录归一化成 {@link ChatSessionStateSaveSnapshot}；通常是
   *                 活跃 timeline 尾窗）。传空/无效直接判 no-ledger 式跳过。
   */
  public async verifyRead(
    sessionId: string,
    snapshot: Nullable<ChatSessionStateSaveSnapshot>,
    options: { readonly executionBusy?: boolean } = {}
  ): Promise<SessionLedgerReadOutcome> {
    const mode = this.resolveMode()
    if (mode === 'off')
      return this.record(base(sessionId, mode, 'disabled', 'none', false, false, [], false, null))
    if (!isNonBlankString(sessionId) || !snapshot)
      return this.record(base(sessionId, mode, 'no-ledger', 'none', false, false, [], false, null))
    if (options.executionBusy === true) return this.record(
        base(sessionId, mode, 'deferred-active', 'none', false, false, [], false, null)
      )

    try {
      // P1-6：读对照前排空该会话在途镜像 op，避免读到半写账本出假 drift（缺省 host 无此端口时直接读）。
      if (this.quiesce) await this.quiesce(sessionId)
      const ledger = await this.source.read(sessionId)
      if (!ledger.present) {
        // 缺席账本（镜像只覆盖新写入）→ 直接快照路径，不算 drift。
        return this.record(
          base(sessionId, mode, 'no-ledger', 'none', false, false, [], false, null)
        )
      }

      const entries = [...ledger.entries]
      const truncatedTail = ledger.truncatedTail
      const comparison = compareLedgerAgainstSnapshot(sessionId, entries, snapshot)
      if (comparison.drift !== 'none')
        return this.recordDrift(sessionId, mode, entries, truncatedTail, comparison)

      // 逐字节一致：verify 记账仍 serve 快照；authoritative 才把账本声明为权威源。尾行截断如实记录但不算 drift。
      const decision: SessionLedgerReadDecision =
        mode === 'authoritative' ? 'served-ledger' : 'served-snapshot'
      const authoritative = mode === 'authoritative'
      if (truncatedTail) {
        this.log.error('session ledger read saw truncated tail (not content drift)', { sessionId })
      }
      return this.record(
        base(sessionId, mode, decision, 'none', true, authoritative, entries, truncatedTail, null)
      )
    } catch (error) {
      const detail = AppError.from(error).message
      this.log.error('session ledger read comparison threw; falling back to snapshot', {
        sessionId,
        detail,
      })
      return this.record(
        base(sessionId, mode, 'error-fallback', 'error', true, false, [], false, detail)
      )
    }
  }

  /** 对账遥测快照（进 get_debug 可见面）；返回深拷贝，调用方不可改内部计数。 */
  public telemetrySnapshot(): SessionLedgerReadTelemetry {
    return {
      totalReads: this.telemetry.totalReads,
      byDecision: { ...this.telemetry.byDecision },
      byDrift: { ...this.telemetry.byDrift },
      driftTotal: this.telemetry.driftTotal,
      lastDriftSessionId: this.telemetry.lastDriftSessionId,
      lastDriftDetail: this.telemetry.lastDriftDetail,
      lastUpdatedAt: this.telemetry.lastUpdatedAt,
    }
  }

  private recordDrift(
    sessionId: string,
    mode: SessionLedgerReadMode,
    ledgerEntries: SessionEntry[],
    truncatedTail: boolean,
    comparison: LedgerComparison
  ): SessionLedgerReadOutcome {
    // 数据完整性唯一不可妥协：任何 drift 一律回落快照（旧权威），无论开关。
    this.log.error('session ledger read drift; falling back to snapshot (old authority)', {
      sessionId,
      drift: comparison.drift,
      detail: comparison.detail,
      mode,
    })
    return this.record(
      base(
        sessionId,
        mode,
        'drift-fallback',
        comparison.drift,
        true,
        false,
        ledgerEntries,
        truncatedTail,
        comparison.detail
      )
    )
  }

  private record(outcome: SessionLedgerReadOutcome): SessionLedgerReadOutcome {
    const t = this.telemetry
    t.totalReads += 1
    t.byDecision[outcome.decision] += 1
    t.byDrift[outcome.drift] += 1
    t.lastUpdatedAt = this.now()
    if (outcome.drift !== 'none') {
      t.driftTotal += 1
      t.lastDriftSessionId = outcome.sessionId
      t.lastDriftDetail = outcome.detail
    }
    return outcome
  }
}

/** rehydrate 后的会话记录（现存快照读产物）→ 投影用 {@link ChatSessionStateSaveSnapshot}（活跃 timeline 尾窗）。 */
export function chatSessionRecordToProjectionSnapshot(
  session: Record<string, unknown>
): ChatSessionStateSaveSnapshot {
  const activeBranchId = isNonBlankString(session.activeBranchId)
    ? session.activeBranchId
    : DEFAULT_ACTIVE_BRANCH_ID
  // 投影只读结构子集；持久化外框校验不解释或裁剪产品块。
  const messages = isArray(session.messages)
    ? session.messages.filter(isChatPersistedMessageEnvelope)
    : []
  return {
    version: 1,
    session,
    timelines: [{ key: branchTimelineKey(activeBranchId), messages }],
  }
}

// ── 对照内核（纯函数、engine 分配字段免疫、尾对齐）──────────────────────────────────

interface LedgerComparison {
  drift: SessionLedgerReadDrift
  detail: Nullable<string>
}

/** 账本 entry 序列 vs 现存快照直投：剥 engine 字段 + 剔压缩 + 尾对齐逐字节比。 */
function compareLedgerAgainstSnapshot(
  sessionId: string,
  ledgerEntries: readonly SessionEntry[],
  snapshot: ChatSessionStateSaveSnapshot
): LedgerComparison {
  // 账本转录 draft（P1-5 分类单源）：只留「快照投影能产出的形状」（isSnapshotComparableEntry：排除
  // governance 压缩/branch-summary + session-info/model-change 等账本独有 metadata），其余剥 engine 分配字段还原成 draft。
  const ledgerDrafts = ledgerEntries.filter(isSnapshotComparableEntry).map(stripEngineFields)

  // 现存快照直投 draft（同一投影权威）。projectChatSessionToLedgerDrafts 不产压缩 draft。
  const source = terminalChatSnapshotProjectionSource(sessionId, snapshot)
  const snapshotDrafts = projectChatSessionToLedgerDrafts(source).drafts

  const need = snapshotDrafts.length
  if (need === 0) {
    // 快照无可投影转录（空会话/空窗）：无可对比段，账本任何历史都算超集，判一致。
    return { drift: 'none', detail: null }
  }
  if (ledgerDrafts.length < need)
    return {
      drift: 'entry-count',
      detail: `ledger behind snapshot: ${ledgerDrafts.length} transcript entries < ${need} snapshot drafts`,
    }

  // 尾对齐：快照尾窗是账本全量转录的消息后缀，取账本转录 draft 的尾 N 条对齐同一段。
  const ledgerTail = ledgerDrafts.slice(ledgerDrafts.length - need)
  for (let i = 0; i < need; i += 1) {
    if (canonicalJsonStringify(ledgerTail[i]) !== canonicalJsonStringify(snapshotDrafts[i]))
      return {
        drift: 'content',
        detail: `first divergent transcript draft at tail index ${i} of ${need}`,
      }
  }
  return { drift: 'none', detail: null }
}

/** 剥去 engine 在追加时分配的 id/parentId/createdAt，把 entry 还原成其 {@link SessionEntryDraft}。 */
function stripEngineFields(entry: SessionEntry): SessionEntryDraft {
  const { id: _id, parentId: _parentId, createdAt: _createdAt, ...draft } = entry
  return draft as SessionEntryDraft
}

function emptyCounter<K extends string>(keys: readonly K[]): Record<K, number> {
  const out = {} as Record<K, number>
  for (const key of keys) out[key] = 0
  return out
}

function base(
  sessionId: string,
  mode: SessionLedgerReadMode,
  decision: SessionLedgerReadDecision,
  drift: SessionLedgerReadDrift,
  ledgerPresent: boolean,
  authoritative: boolean,
  ledgerEntries: SessionEntry[],
  ledgerTruncatedTail: boolean,
  detail: Nullable<string>
): SessionLedgerReadOutcome {
  return {
    sessionId,
    mode,
    decision,
    drift,
    ledgerPresent,
    authoritative,
    ledgerEntries,
    ledgerTruncatedTail,
    detail,
  }
}

const defaultLog: SessionLedgerReadLog = {
  error: (message, detail) => Log.tag('SessionLedgerRead').error(message, detail),
}
