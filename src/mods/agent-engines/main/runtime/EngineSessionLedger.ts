/**
 * 域：外部引擎会话的 **turn WAL**（预写日志）+ 挂起审批持久化。
 *
 * ## 这个文件解决什么
 * 外部引擎的一轮跑在另一个进程里。app 崩了、被杀了、用户重启了，那一轮在引擎侧可能还活着、
 * 也可能停在审批点等人点确认。WAL 是重启后回答「上次跑到哪、有谁在等批」的**唯一权威**——
 * 内存快照做不到这件事（内部引擎的「后台会话答案永不落盘」事故就是这么来的）。
 *
 * ## 落盘形态与判据
 *  - **一条会话一个 JSONL 文件**（`<member>/engine/turns.jsonl`），每行是一条 turn 记录的**完整快照**。
 *    选整条快照而不是增量事件，是因为读路径是「重启后重建状态」——折叠 N 条快照取最后一条，
 *    比重放一串增量简单得多，也不会因为漏了一种事件类型就把状态算歪。
 *  - **只追加**：追加是文件系统上最接近原子的写。崩溃只可能留下半行，解析时按坏行跳过（记账，不静默）。
 *  - **折叠键 = `turnSeq`**：同一 turn 的后写覆盖先写。文件超阈值时整份重写成折叠结果（原子写），
 *    避免一条长会话把 WAL 撑成 GB。
 *
 * ## 跨层接缝：本文件**零 fs**
 * 主进程的持久化文件访问只允许发生在 `main/storage/` 下（架构守卫机械拦截）。本文件只做折叠、
 * 串行化与不变量，读写走注入的 {@link EngineTurnWalStore}（实现在
 * `storage/agent/engineTurnWalStore.ts`）。直接 import `node:fs` 会在守卫处变红。
 *
 * ## 不变量（改这些会破什么）
 *  1. **turn 开始前先写**（{@link EngineSessionLedger.appendTurnStart}）。写在后面 = 崩溃留半孤儿。
 *  2. **同一会话的读改写串行**：`pendingApprovals` 的增删是 read-modify-write，并发会丢审批。
 *     串行化由本文件的 per-session promise 链保证，调用方不需要自己加锁。
 *  3. **重启后先判 orphaned**（{@link EngineSessionLedger.markRunningTurnsOrphaned}）：`running`
 *     只对活着的进程成立，重启后它一定是谎话。判完再由 reattach 决定补收还是弃掉。
 *  4. **写失败必须抛**：WAL 写不进去还继续跑，等于关掉了崩溃恢复却假装它在。启动期降级的例外
 *     不适用于这里——这是运行路径上的不变量。
 */
import {
  isArray,
  isNumber,
  isPlainObject,
  isPresent,
  isString,
  Log,
  toNullable,
} from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { createEngineTurnWalStore } from '../../../../main/storage/agent/engineTurnWalStore'

import type {
  EngineApprovalKind,
  EngineId,
  EngineLocalizedText,
  EnginePendingApproval,
  EngineTurnState,
  EngineTurnWalRecord,
} from './types'

const log = Log.tag('EngineSessionLedger')

/**
 * 触发整份重写的行数阈值。
 *
 * 折叠后记录数远小于行数（一条 turn 会被反复补写 lastEventSeq），所以阈值按**行数**而不是
 * 记录数算——按记录数算的话，一条被补写上万次的长 turn 永远不会触发压缩。
 */
const WAL_COMPACTION_LINE_THRESHOLD = 512

const EngineTurnStates: readonly EngineTurnState[] = [
  'running',
  'completed',
  'aborted',
  'failed',
  'orphaned',
]
const EngineApprovalKinds: readonly EngineApprovalKind[] = [
  'tool-use',
  'apply-patch',
  'command-exec',
  'unknown',
]

/** turn 记录的可补写字段。`turnSeq` / `velarSessionId` / `engineId` / `startedAt` 是身份，不可改。 */
export interface EngineTurnWalPatch {
  engineSessionId?: Nullable<string>
  lastEventSeq?: number
  deliveredTextChars?: number
  state?: EngineTurnState
  pendingApprovals?: EnginePendingApproval[]
}

/**
 * WAL 持久化端口（跨层接缝）：账本零 fs，读写由 storage 层实现并注入。
 *
 * `readLines` 契约：文件不存在返回空数组；文件存在却读失败必须抛出。把「读不出来」当成
 * 「没跑过」会丢掉审批恢复事实，并可能让同一会话分配出重复 turnSeq。
 */
export interface EngineTurnWalStore {
  readLines(velarSessionId: string): Promise<string[]>
  appendLine(velarSessionId: string, line: string): Promise<void>
  replaceLines(velarSessionId: string, lines: readonly string[]): Promise<void>
  remove(velarSessionId: string): Promise<void>
}

/** 文案缺席时的空记录：`Record<AppLocale, string>` 是全量的，不能用 `''` 冒充「某一格没有」。 */
const EmptyEngineLocalizedText: EngineLocalizedText = { 'zh-CN': '', 'en-US': '' }

/** WAL 里的多语文案：逐语言校验，缺一格就整条判无（半份文案比没有更难排查）。 */
function parseLocalizedText(value: unknown): Nullable<EngineLocalizedText> {
  if (!isPlainObject(value)) return null
  const zh = value['zh-CN']
  const en = value['en-US']
  return isString(zh) && isString(en) ? { 'zh-CN': zh, 'en-US': en } : null
}

function parseApproval(value: unknown): Nullable<EnginePendingApproval> {
  if (!isPlainObject(value)) return null
  const { approvalId, turnSeq, kind, title, detail, payload, requestedAt } = value
  if (!isString(approvalId) || !isNumber(turnSeq) || !isNumber(requestedAt)) return null
  return {
    approvalId,
    turnSeq,
    kind: EngineApprovalKinds.includes(kind as EngineApprovalKind)
      ? (kind as EngineApprovalKind)
      : 'unknown',
    // 确认卡文案是多语记录（判据见 `EnginePendingApproval.title`）。WAL 是磁盘上的不可信输入，
    // 所以逐语言校验；任何一格不是字符串就整条按「没有文案」处理，不半信半疑地拼一半。
    title: parseLocalizedText(title) ?? EmptyEngineLocalizedText,
    detail: parseLocalizedText(detail),
    payload: isPlainObject(payload) ? payload : {},
    requestedAt,
  }
}

function parseRecord(value: unknown): Nullable<EngineTurnWalRecord> {
  if (!isPlainObject(value)) return null
  const {
    velarSessionId,
    engineId,
    engineSessionId,
    turnSeq,
    lastEventSeq,
    deliveredTextChars,
    startedAt,
    state,
  } = value
  if (!isString(velarSessionId) || !isString(engineId) || !isNumber(turnSeq)) return null

  const approvals = isArray(value.pendingApprovals)
    ? value.pendingApprovals.map(parseApproval).filter((approval) => !!approval)
    : []

  return {
    velarSessionId,
    engineId: engineId as EngineId,
    engineSessionId: isString(engineSessionId) ? engineSessionId : null,
    turnSeq,
    lastEventSeq: isNumber(lastEventSeq) ? lastEventSeq : 0,
    deliveredTextChars: isNumber(deliveredTextChars) ? deliveredTextChars : 0,
    pendingApprovals: approvals,
    startedAt: isNumber(startedAt) ? startedAt : 0,
    // 认不出的 state 一律当 orphaned：未知状态按「可能是半孤儿」处理，方向安全。
    state: EngineTurnStates.includes(state as EngineTurnState)
      ? (state as EngineTurnState)
      : 'orphaned',
  }
}

interface ParsedWal {
  records: EngineTurnWalRecord[]
  lineCount: number
}

function serializeRecord(record: EngineTurnWalRecord): string {
  return `${JSON.stringify(record)}\n`
}

export class EngineSessionLedger {
  /** per-session 写链：同一会话的读改写串行，不同会话互不阻塞。 */
  private readonly writeChains = new Map<string, Promise<unknown>>()

  constructor(private readonly store: EngineTurnWalStore) {}

  /**
   * turn 开始前先写（WAL 纪律第一条）。
   *
   * 重复的 `turnSeq` 直接拒：turnSeq 是折叠键，重复会让两条 turn 在读回时合并成一条，
   * 崩溃后恢复出来的状态就是错的。这是运行期不变量，不做宽容合并。
   */
  public appendTurnStart(record: EngineTurnWalRecord): Promise<void> {
    return this.serialize(record.velarSessionId, async () => {
      const { records } = await this.readWal(record.velarSessionId)
      if (records.some((existing) => existing.turnSeq === record.turnSeq))
        throw new AppError('INVARIANT', '引擎 turn WAL 记录重复：同一会话内 turnSeq 必须唯一。', undefined, {
          velarSessionId: record.velarSessionId,
          turnSeq: record.turnSeq,
        })
      await this.append(record)
    })
  }

  /** 补写一条 turn（引擎回报会话句柄、事件推进、状态终结都走这里）。 */
  public updateTurn(
    velarSessionId: string,
    turnSeq: number,
    patch: EngineTurnWalPatch
  ): Promise<EngineTurnWalRecord> {
    return this.serialize(velarSessionId, () => this.mutate(velarSessionId, turnSeq, patch))
  }

  /** 登记一条挂起审批（先落盘再发确认帧——顺序反了就会出现「卡在那没人认识」的批准）。 */
  public addPendingApproval(
    velarSessionId: string,
    approval: EnginePendingApproval
  ): Promise<EngineTurnWalRecord> {
    return this.serialize(velarSessionId, async () => {
      const current = await this.requireTurn(velarSessionId, approval.turnSeq)
      const pendingApprovals = [
        ...current.pendingApprovals.filter(
          (existing) => existing.approvalId !== approval.approvalId
        ),
        approval,
      ]
      return this.mutate(velarSessionId, approval.turnSeq, { pendingApprovals })
    })
  }

  /** 摘掉一条已 resolve 的挂起审批。审批 id 不存在时静默通过——重复 resolve 不该炸会话。 */
  public resolvePendingApproval(
    velarSessionId: string,
    turnSeq: number,
    approvalId: string
  ): Promise<EngineTurnWalRecord> {
    return this.serialize(velarSessionId, async () => {
      const current = await this.requireTurn(velarSessionId, turnSeq)
      return this.mutate(velarSessionId, turnSeq, {
        pendingApprovals: current.pendingApprovals.filter(
          (approval) => approval.approvalId !== approvalId
        ),
      })
    })
  }

  /** 按 turnSeq 升序列出全部 turn 记录。 */
  public async listTurns(velarSessionId: string): Promise<EngineTurnWalRecord[]> {
    const { records } = await this.readWal(velarSessionId)
    return records
  }

  public async getTurn(
    velarSessionId: string,
    turnSeq: number
  ): Promise<Nullable<EngineTurnWalRecord>> {
    const { records } = await this.readWal(velarSessionId)
    return toNullable(records.find((record) => record.turnSeq === turnSeq))
  }

  /** 当前仍标记为 running 的那一轮（正常情况下最多一条：一次发送一次 run）。 */
  public async findRunningTurn(velarSessionId: string): Promise<Nullable<EngineTurnWalRecord>> {
    const { records } = await this.readWal(velarSessionId)
    return toNullable(records.filter((record) => record.state === 'running').at(-1))
  }

  /** 尚未收敛到终态的 turn；关门/用户中止必须把 running 与 orphaned 一起终结。 */
  public async listUnfinishedTurns(velarSessionId: string): Promise<EngineTurnWalRecord[]> {
    const { records } = await this.readWal(velarSessionId)
    return records.filter((record) => record.state === 'running' || record.state === 'orphaned')
  }

  /** 下一个可用 turnSeq（从 1 开始）。调用方拿到后必须在同一次 run 里用掉。 */
  public async nextTurnSeq(velarSessionId: string): Promise<number> {
    const { records } = await this.readWal(velarSessionId)
    return records.reduce((max, record) => Math.max(max, record.turnSeq), 0) + 1
  }

  /**
   * 重建确认卡的权威来源：所有**未终结** turn 上的挂起审批。
   *
   * 已终结（completed/aborted）的 turn 上若还挂着审批，那是引擎侧已经不等了的残留，
   * 重建出来只会给用户一张点了没反应的卡，所以不列。
   */
  public async listPendingApprovals(velarSessionId: string): Promise<EnginePendingApproval[]> {
    const { records } = await this.readWal(velarSessionId)
    return records
      .filter((record) => record.state === 'running' || record.state === 'orphaned')
      .flatMap((record) => record.pendingApprovals)
  }

  /**
   * 启动扫描：把所有 `running` 记录改判 `orphaned`。
   *
   * 进程重启后没有任何 driver 实例，`running` 一定是谎话。先把事实纠正过来，
   * 再由 reattach 逐条决定补收结果还是弃掉——顺序反过来会让 reattach 面对一份自相矛盾的账。
   */
  public markRunningTurnsOrphaned(velarSessionId: string): Promise<EngineTurnWalRecord[]> {
    return this.serialize(velarSessionId, async () => {
      const { records } = await this.readWal(velarSessionId)
      const running = records.filter((record) => record.state === 'running')
      const orphaned: EngineTurnWalRecord[] = []
      for (const record of running) {
        orphaned.push(await this.mutate(velarSessionId, record.turnSeq, { state: 'orphaned' }))
      }
      return orphaned
    })
  }

  /** 会话删除时清掉 WAL。文件不存在视为已清理。 */
  public clear(velarSessionId: string): Promise<void> {
    return this.serialize(velarSessionId, () => this.store.remove(velarSessionId))
  }

  /** 必须在写链内调用：读回 → 合并 patch → 追加，必要时压缩。 */
  private async mutate(
    velarSessionId: string,
    turnSeq: number,
    patch: EngineTurnWalPatch
  ): Promise<EngineTurnWalRecord> {
    const { records, lineCount } = await this.readWal(velarSessionId)
    const current = records.find((record) => record.turnSeq === turnSeq)
    if (!current)
      throw new AppError('NOT_FOUND', '引擎 turn WAL 记录不存在，无法补写。', undefined, {
        velarSessionId,
        turnSeq,
      })

    const next: EngineTurnWalRecord = {
      ...current,
    }
    if ('engineSessionId' in patch)
      next.engineSessionId = toNullable(patch.engineSessionId)
    if (isPresent(patch.lastEventSeq)) next.lastEventSeq = patch.lastEventSeq
    if (isPresent(patch.deliveredTextChars))
      next.deliveredTextChars = patch.deliveredTextChars
    if (isPresent(patch.state)) next.state = patch.state
    if (isPresent(patch.pendingApprovals))
      next.pendingApprovals = patch.pendingApprovals

    if (lineCount >= WAL_COMPACTION_LINE_THRESHOLD) {
      const folded = records.map((record) => (record.turnSeq === turnSeq ? next : record))
      await this.rewrite(velarSessionId, folded)
    } else {
      await this.append(next)
    }
    return next
  }

  /** 必须在写链内调用。 */
  private async requireTurn(
    velarSessionId: string,
    turnSeq: number
  ): Promise<EngineTurnWalRecord> {
    const { records } = await this.readWal(velarSessionId)
    const record = records.find((entry) => entry.turnSeq === turnSeq)
    if (!record)
      throw new AppError('NOT_FOUND', '引擎 turn WAL 记录不存在。', undefined, {
        velarSessionId,
        turnSeq,
      })
    return record
  }

  private append(record: EngineTurnWalRecord): Promise<void> {
    return this.store.appendLine(record.velarSessionId, serializeRecord(record))
  }

  private rewrite(
    velarSessionId: string,
    records: readonly EngineTurnWalRecord[]
  ): Promise<void> {
    return this.store.replaceLines(velarSessionId, records.map(serializeRecord))
  }

  /**
   * 读回并按 turnSeq 折叠（后写覆盖先写）。
   *
   * 坏行跳过并记账：崩溃只可能在文件末尾留半行，为一行坏数据拒读整份 WAL，
   * 等于把「能恢复大部分」变成「一点都恢复不了」。
   */
  private async readWal(velarSessionId: string): Promise<ParsedWal> {
    const lines = await this.store.readLines(velarSessionId)
    const byTurnSeq = new Map<number, EngineTurnWalRecord>()
    let corrupted = 0

    for (const line of lines) {
      const record = this.parseLine(line)
      if (!record) {
        corrupted += 1
        continue
      }
      byTurnSeq.set(record.turnSeq, record)
    }

    if (corrupted > 0) log.warn('引擎 turn WAL 存在坏行，已跳过', { velarSessionId, corrupted })

    return {
      records: [...byTurnSeq.values()].sort((left, right) => left.turnSeq - right.turnSeq),
      lineCount: lines.length,
    }
  }

  private parseLine(line: string): Nullable<EngineTurnWalRecord> {
    try {
      return parseRecord(JSON.parse(line))
    } catch {
      // arch-guard:silent-catch-ok 坏行的成因（半行/手改）已由 readWal 汇总记账，逐行再记会刷屏。
      return null
    }
  }

  private serialize<T>(velarSessionId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.writeChains.get(velarSessionId) ?? Promise.resolve()
    // 前一环无论成败都要放行下一环，否则一次写失败会把这条会话之后的写全拖成 rejected。
    const next = previous.then(task, task)
    const settled = next.then(
      () => undefined,
      () => undefined
    )
    this.writeChains.set(velarSessionId, settled)
    void settled.then(() => {
      if (this.writeChains.get(velarSessionId) === settled) this.writeChains.delete(velarSessionId)
    })
    return next
  }
}

let processLedger: Nullable<EngineSessionLedger> = null

/**
 * 进程级单例访问器：一条会话的 WAL 只允许一个写者，多实例会把串行化保证作废。
 * 懒建而不是模块级 `new`：构造要经过 storage 层拿路径解析器，启动早期不该被它牵住。
 */
export function getEngineSessionLedger(): EngineSessionLedger {
  if (!processLedger) processLedger = new EngineSessionLedger(createEngineTurnWalStore())
  return processLedger
}
