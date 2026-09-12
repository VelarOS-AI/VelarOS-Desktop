import { AsyncLocalStorage } from 'node:async_hooks'
import { lstat } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'

import { isEmpty, isNumber, Log, toNullable } from '@velaros-ai/core'

import type {
  ProjectCheckpointFileDiffStatus,
  ProjectRunAttributionBasis,
  ProjectRunFileAttribution,
} from '@velaros/ipc'

import { storageRealpathSync } from '../../../../main/storage/core/FileSystem'

const log = Log.tag('WorkspaceRunAttribution')

/**
 * Agent 命令结束后再等这么久：子进程最后几笔落盘还算在这条命令头上。收尾采集也等它走完再拍工作树。
 */
export const AgentCommandGraceMs = 1_000
/**
 * 拿改动时刻比动作时间窗时两头各放宽这么多：ctime 与 `Date.now()` 同一个时钟，但一次写入的系统调用
 * 与记下时间窗那一刻之间差着几毫秒。
 */
const ChangeTimeSlackMs = 50
/** 一轮最多记这么多个不同路径；再多说明这一轮动了海量文件，归属退回保守结论（一律算混改）。 */
const MaxTrackedPaths = 100_000
/** 等写文件工具报出路径的改动上限；再多直接算作 AI 之外的改动（保守的一边）。 */
const MaxPendingChanges = 10_000
/** 一轮里每一种时间窗最多记这么多扇；再多同样退回保守结论。 */
const MaxTimeWindows = 10_000
/** 同时读改动时刻的上限：大批事件（构建、安装）不一次压上成千上万个 lstat。 */
const ChangeTimeReadConcurrency = 32
/** 同时存在的账本上限：每轮一本、收尾即释放，只防异常中断的轮次留下的孤本越攒越多。 */
const MaxLedgers = 32
/** 版本库内部与依赖目录：改动永远不进「本轮改动」，事件也不必记。 */
const UntrackedSegments: ReadonlySet<string> = new Set(['.git', 'node_modules'])

const MarkAgentCommand = 1
const MarkOutside = 2

/**
 * 读一个绝对路径的改动时刻（毫秒）：`lstat` 的 ctime——用户改不了它（tar、cp -p 只保留 mtime）。
 * 路径不在为 null；别的读失败直接抛。
 */
export type WorkspacePathChangeTimeReader = (absolutePath: string) => Promise<Nullable<number>>

/** 一个根目录上的原始文件事件；路径相对根目录、`/` 分隔。 */
export interface WorkspaceRawPathObserver {
  /** 某个路径有了动静：只说明它变过——FSEvents 忙时会成批晚到好几秒，什么时候变的另读 ctime。 */
  onPath(path: string): void
  /** 监听出错或报了一个没有路径的事件：从这里起可能漏掉了事件。 */
  onError(): void
}

/** 原始文件事件的来源（改动归属账本只依赖这一面）。 */
export interface WorkspaceRawPathSource {
  observeRawPaths(
    workspaceRoot: string,
    observer: WorkspaceRawPathObserver
  ): Promise<{ stop: () => void }>
}

/** 一次写文件动作结束时报告的路径（相对这次写入所在的根）。 */
export interface WorkspaceAgentFileWriteReport {
  /** 实际改过的路径；没写成为空。 */
  changedPaths: readonly string[]
  /** 内核认出「准备之后被别人改过、写入前做过 rebase」的路径：这些文件两边都动过。 */
  concurrentlyChangedPaths?: readonly string[]
}

type AgentFileWriteFinish = (report: WorkspaceAgentFileWriteReport) => void

/**
 * Agent 在项目里动手的痕迹：写文件动作报它改过的路径，命令报它跑的时间窗。改动归属账本据此认出哪些
 * 改动是 Agent 做的；这个会话眼下没有在跑的一轮（没开账、不是 git 仓库）时上报是空操作。
 */
export interface WorkspaceAgentProjectActivityPort {
  /**
   * 一次写文件动作开始（`plannedPaths` 是这次打算写的路径）。交回的函数在动作结束时带上报告调用一次；
   * 开写前先看一眼这些文件在这一轮里有没有被 AI 之外改过——写完它们的 ctime 就被这次写入盖掉了。
   */
  beginFileWrite(plannedPaths: readonly string[]): Promise<AgentFileWriteFinish>
  /** 一条 Agent 命令开始执行；返回的函数在命令结束（跑完、失败、被取消都算）时调用一次。 */
  beginCommand(): () => void
}

/** 上报口的取法：按 (Agent 所在的根, 会话) 取。 */
export interface WorkspaceAgentProjectActivitySource {
  activityFor(request: {
    projectRoot: string
    sessionId: string
  }): WorkspaceAgentProjectActivityPort
}

/** 收尾时一个改过的路径（与检查点 diff 同一口径）。 */
export interface WorkspaceRunChangedPath {
  path: string
  status: ProjectCheckpointFileDiffStatus
}

/** 一轮的归属结论。 */
export interface WorkspaceRunAttributionResult {
  readonly basis: Exclude<ProjectRunAttributionBasis, 'unknown'>
  /** 相对项目根的路径 → 归属；不在表里的路径不是 Agent 改的。 */
  readonly origins: ReadonlyMap<string, ProjectRunFileAttribution>
}

interface RunLedgerRequest {
  workspaceRoot: string
  sessionId: string
  recordId: string
}

interface TimeWindow {
  readonly startedAt: number
  endedAt: Nullable<number>
}

/** 写完那一刻读到的 ctime；`reading` 还在读，`removed` 写完它就不在了（这次写入把它删了），`unknown` 读不出来。 */
type WrittenAt = number | 'reading' | 'removed' | 'unknown'

interface FileWriteWindow {
  readonly startedAt: number
  finishedAt: Nullable<number>
  /** 报告改过的路径 → 写完那一刻它的 ctime；动作还没结束时为 null。 */
  paths: Nullable<Map<string, WrittenAt>>
}

/** 一个路径在某个时刻变过。 */
interface ObservedChange {
  path: string
  at: number
  /** 读的时候它已经不在：`at` 只是删除时刻的上界（上级目录之后又变过就会偏晚）。 */
  missing: boolean
}

type EchoMatch = 'echo' | 'not-echo' | 'undecided'

/** 收尾时一个改过的路径眼下的改动时刻。 */
type ResolvedChangeTime =
  | { kind: 'present'; at: number }
  | { kind: 'missing'; at: number }
  /** 它与上级目录这一轮里都没变过：认不出什么时候、被谁改的。 */
  | { kind: 'pre-round' }

/** 当前异步调用链是用户在 Desktop 里亲手做的改动（撤销 / 恢复一处改动等）：内核钩子据此不把它记成 Agent 写的。 */
const userMutationScope = new AsyncLocalStorage<boolean>()

/**
 * 一轮运行的改动归属账本。
 *
 * 每个改动按**文件自己的改动时刻**（ctime）认，不按监听事件到达的时刻——macOS 的 FSEvents 在构建、
 * 安装这类高负载时成批晚到好几秒，按到达时刻认会把命令的产物漏成 AI 之外的改动，又把命令开跑前
 * 用户刚存的文件认成命令的（回溯时替用户撤掉）：
 *
 * - 写文件工具报告改过的路径：确定是 Agent 的。它自己那几笔写入的监听回声（改动时刻正是写完那一刻，
 *   路径在它报告的清单里或是清单里文件的上级目录）不算。
 * - 改动时刻落在 Agent 命令的时间窗里（开始前 50ms 到结束后 {@link AgentCommandGraceMs}）：算命令的副作用。
 * - 其余改动、用户在 Desktop 里亲手做的（命令台、Git 界面、撤销 / 恢复）、同一项目里别的会话的 Agent
 *   写的：不是这一轮 Agent 的。
 *
 * 监听只是「哪些路径变过」的线索：写文件工具动手前、收尾采集时，再按每个文件眼下的 ctime 各补认一次
 * ——事件还没到或被合并掉的改动也认得出来，监听不可用时命令的副作用照样算数。某个路径（或它的上级目录）
 * 两边都沾过就是「混改」。
 */
class RunAttributionLedger {
  private readonly startedAt: number
  private readonly marks = new Map<string, number>()
  /** 写文件工具报告改过的路径 → 最后一次写它的那扇时间窗。 */
  private readonly agentWrites = new Map<string, FileWriteWindow>()
  private readonly fileWrites: FileWriteWindow[] = []
  private readonly commands: TimeWindow[] = []
  private readonly userActivities: TimeWindow[] = []
  private pendingChanges: ObservedChange[] = []
  private readonly inFlight = new Set<Promise<void>>()
  /** 正在读改动时刻的路径；读的过程中又来了事件，读完再读一次（ctime 只留最后一次改动）。 */
  private readonly readingPaths = new Set<string>()
  private readonly rereadArrivals = new Map<string, number>()
  private watcherLost = false
  private overflowed = false
  private stopObserving: Nullable<() => void> = null
  private disposedState = false

  public constructor(
    public readonly rootKey: string,
    /** 开账时给的根（未解析符号链接）：外来的绝对路径可能相对它。 */
    public readonly declaredRoot: string,
    public readonly sessionId: string,
    public readonly recordId: string,
    private readonly now: () => number,
    private readonly readChangeTime: WorkspacePathChangeTimeReader
  ) {
    this.startedAt = now()
  }

  public get disposed(): boolean {
    return this.disposedState
  }

  public attachObservation(stop: () => void): void {
    this.stopObserving = stop
  }

  public loseWatcher(): void {
    this.watcherLost = true
  }

  public dispose(): void {
    if (this.disposedState) return
    this.disposedState = true
    this.stopObserving?.()
    this.stopObserving = null
  }

  /** 监听报来一个路径：读它的改动时刻再认。 */
  public observePath(path: string): void {
    if (this.disposedState || isUntrackedPath(path)) return
    const arrivedAt = this.now()
    if (this.readingPaths.has(path)) {
      this.rereadArrivals.set(path, arrivedAt)
      return
    }
    void this.track(this.observeChange(path, arrivedAt))
  }

  public async beginFileWrite(plannedPaths: readonly string[]): Promise<AgentFileWriteFinish> {
    const write: FileWriteWindow = { startedAt: this.now(), finishedAt: null, paths: null }
    this.pushWindow(this.fileWrites, write)
    await this.track(this.markPlannedWrites(plannedPaths))
    let finished = false
    return (report) => {
      if (finished || this.disposedState) return
      finished = true
      const paths = new Map<string, WrittenAt>()
      for (const path of report.changedPaths) {
        if (isUntrackedPath(path)) continue
        paths.set(path, 'reading')
        this.agentWrites.set(path, write)
      }
      write.finishedAt = this.now()
      write.paths = paths
      this.recordOutside(report.concurrentlyChangedPaths ?? [])
      void this.track(this.readWrittenTimes(paths))
      this.settlePending(false)
    }
  }

  public beginCommand(): () => void {
    return this.openWindow(this.commands)
  }

  public beginUserActivity(): () => void {
    return this.openWindow(this.userActivities)
  }

  public recordOutside(paths: readonly string[]): void {
    for (const path of paths) if (!isUntrackedPath(path)) this.mark(path, MarkOutside)
  }

  /** 收尾采集拍工作树之前还要等多久：最后一条命令的余量走完（命令还没结束时最多再等一个余量）。 */
  public settleDelayMs(): number {
    let lastEndedAt = Number.NEGATIVE_INFINITY
    for (const command of this.commands) {
      if (command.endedAt === null) return AgentCommandGraceMs
      lastEndedAt = Math.max(lastEndedAt, command.endedAt)
    }
    const remaining = lastEndedAt + AgentCommandGraceMs - this.now()
    return Math.min(Math.max(0, remaining), AgentCommandGraceMs)
  }

  /**
   * 这些改过的路径各归谁。先等手上还在读的改动时刻，再按每个文件眼下的 ctime 补认一次（事件还没到、
   * 被合并掉的都在这里认出来）。`final`：这一轮已经结束，还在等写文件工具认领的改动一律算 AI 之外的。
   */
  public async resolve(
    changes: readonly WorkspaceRunChangedPath[],
    final: boolean
  ): Promise<WorkspaceRunAttributionResult> {
    await this.drain()
    if (final) this.settlePending(true)
    const tracked = changes.filter((change) => !isUntrackedPath(change.path))
    const times = await mapWithConcurrency(tracked, ChangeTimeReadConcurrency, (change) =>
      this.readResolvedChangeTime(change.path)
    )
    tracked.forEach((change, index) =>
      this.applyResolvedChangeTime(change.path, times[index]!, final)
    )

    const origins = new Map<string, ProjectRunFileAttribution>()
    for (const change of tracked) {
      const marks = this.readMarks(change.path)
      const byTool = this.agentWrites.has(change.path)
      const byCommand = (marks & MarkAgentCommand) !== 0
      if (!byTool && !byCommand) continue
      origins.set(change.path, this.overflowed || (marks & MarkOutside) !== 0 ? 'mixed' : 'agent')
    }
    return { basis: this.watcherLost ? 'unwatched' : 'observed', origins }
  }

  private async observeChange(path: string, arrivedAt: number): Promise<void> {
    this.readingPaths.add(path)
    try {
      let arrival: Nullable<number> = arrivedAt
      while (arrival !== null) {
        this.classifyChange({ path, ...(await this.readEventTime(path, arrival)) })
        arrival = toNullable(this.rereadArrivals.get(path))
        this.rereadArrivals.delete(path)
      }
    } finally {
      this.readingPaths.delete(path)
    }
  }

  /**
   * 一个事件对应的改动时刻：路径还在取它的 ctime；已经不在（删掉了）取最近一级还在的上级目录的 ctime，
   * 且不晚于事件到达那一刻——真实的删除时刻两者都不晚于。读不出来按到达时刻算。
   */
  private async readEventTime(
    path: string,
    arrivedAt: number
  ): Promise<Pick<ObservedChange, 'at' | 'missing'>> {
    try {
      const changedAt = await this.readPathChangeTime(path)
      if (changedAt !== null) return { at: changedAt, missing: false }
      const ancestorChangedAt = await this.readNearestAncestorChangeTime(path, arrivedAt)
      return { at: Math.min(ancestorChangedAt, arrivedAt), missing: true }
    } catch (error) {
      log.debug('read change time failed; falling back to the arrival time', {
        path,
        error: String(error),
      })
      return { at: arrivedAt, missing: false }
    }
  }

  private classifyChange(change: ObservedChange): void {
    if (this.disposedState) return
    // 开账之前就改好了：检查点里已经是这个样子，不是这一轮的改动。
    if (change.at < this.startedAt) return
    if (this.settleChange(change)) return
    if (this.pendingChanges.length < MaxPendingChanges) this.pendingChanges.push(change)
    else this.mark(change.path, MarkOutside)
  }

  /**
   * 认一个改动：写文件工具自己的回声不记；落在 Agent 命令时间窗里算命令的副作用（同时落在用户操作的
   * 时间窗里的两边都记）；其余都是 AI 之外的。写文件工具还没报出它写了哪些路径、或那些路径写完的 ctime
   * 还在读时，先不认（返回 false）。
   */
  private settleChange({ path, at, missing }: ObservedChange): boolean {
    if (missing) {
      // 写文件工具最后一次写它就是把它删了：删除时刻只有个偏晚的上界（之后同一目录里再写别的文件，上级
      // 目录的 ctime 就跟着变），拿它比时间窗会把 Agent 自己的删除认成别人的。写完还在、如今不在的照常认。
      const outcome = this.agentWriteOutcome(path)
      if (outcome === 'reading') return false
      if (outcome === 'removed') return true
    }
    let undecided = false
    for (const write of this.fileWrites) {
      const match = matchWriteEcho(write, path, at)
      if (match === 'echo') return true
      if (match === 'undecided') undecided = true
    }
    if (undecided) return false
    const byUser = coversTime(this.userActivities, at)
    if (coversTime(this.commands, at))
      this.mark(path, byUser ? MarkAgentCommand | MarkOutside : MarkAgentCommand)
    else this.mark(path, MarkOutside)
    return true
  }

  /** 写文件工具报出路径、或读完它们写完的 ctime 之后，重新认那些在等它的改动。 */
  private settlePending(final: boolean): void {
    if (isEmpty(this.pendingChanges)) return
    const waiting = this.pendingChanges
    this.pendingChanges = []
    for (const change of waiting) {
      if (this.settleChange(change)) continue
      if (final) this.mark(change.path, MarkOutside)
      else this.pendingChanges.push(change)
    }
  }

  /**
   * 写文件工具动手前：这些文件在这一轮里被改过、又不是 Agent 自己改的，那是 AI 之外的改动——现在不记，
   * 写完它的 ctime 就被盖掉了（审批、校验期间别人改的，另由内核报的 rebase 路径认出）。
   */
  private async markPlannedWrites(paths: readonly string[]): Promise<void> {
    await mapWithConcurrency(paths, ChangeTimeReadConcurrency, async (path) => {
      if (isUntrackedPath(path)) return
      try {
        const changedAt = await this.readPathChangeTime(path)
        if (changedAt !== null && changedAt >= this.startedAt)
          this.markChangeAt(path, changedAt, false)
      } catch (error) {
        log.debug('read change time before an agent write failed', { path, error: String(error) })
      }
    })
  }

  /** 写完那一刻各路径的 ctime：它们自己的监听回声只认这个时刻。 */
  private async readWrittenTimes(paths: Map<string, WrittenAt>): Promise<void> {
    await mapWithConcurrency([...paths.keys()], ChangeTimeReadConcurrency, async (path) => {
      let writtenAt: WrittenAt = 'unknown'
      try {
        writtenAt = (await this.readPathChangeTime(path)) ?? 'removed'
      } catch (error) {
        log.debug('read change time after an agent write failed', { path, error: String(error) })
      }
      paths.set(path, writtenAt)
    })
    this.settlePending(false)
  }

  /** 收尾时一个改过的路径眼下的改动时刻。 */
  private async readResolvedChangeTime(path: string): Promise<ResolvedChangeTime> {
    const now = this.now()
    try {
      const changedAt = await this.readPathChangeTime(path)
      if (changedAt === null) {
        return {
          kind: 'missing',
          at: Math.min(await this.readNearestAncestorChangeTime(path, now), now),
        }
      }
      if (changedAt >= this.startedAt) return { kind: 'present', at: changedAt }
      // ctime 早于开账却在差异里：多半是随上级目录整个挪进来的（改名不动子文件的 ctime），
      // 按这一轮里变过的最近一级上级目录算。
      const movedAt = await this.readNearestChangedAncestorTime(path)
      return movedAt === null ? { kind: 'pre-round' } : { kind: 'present', at: movedAt }
    } catch (error) {
      log.debug('read change time at capture failed; using now', { path, error: String(error) })
      return { kind: 'present', at: now }
    }
  }

  private applyResolvedChangeTime(path: string, time: ResolvedChangeTime, final: boolean): void {
    if (time.kind === 'pre-round') {
      if (!this.agentWrites.has(path)) this.mark(path, MarkOutside)
      return
    }
    // 写文件工具最后一次写它就是把它删了：上级目录的 ctime 说明不了是谁删的，按工具的报告算。
    if (time.kind === 'missing' && this.agentWriteOutcome(path) === 'removed') return
    this.markChangeAt(path, time.at, final)
  }

  /** 写文件工具最后一次写这个路径之后它还在不在；没写过、或写完读不出来为 null。 */
  private agentWriteOutcome(path: string): Nullable<'present' | 'removed' | 'reading'> {
    const writtenAt = this.agentWrites.get(path)?.paths?.get(path)
    if (writtenAt === undefined || writtenAt === 'unknown') return null
    return isNumber(writtenAt) ? 'present' : writtenAt
  }

  /**
   * 按一个文件眼下的改动时刻补记归属：不晚于写文件工具最后一次写它的，最后一笔就是那次写入；落在 Agent
   * 命令时间窗里算命令的副作用（同时落在用户操作的时间窗里的两边都记）；其余都是 AI 之外的改动。还没
   * 报结果的写文件动作盖得住这个时刻的，收尾之前先不认（可能就是它写的）。
   */
  private markChangeAt(path: string, at: number, final: boolean): void {
    const byCommand = coversTime(this.commands, at)
    const lastWrite = this.agentWrites.get(path)?.finishedAt
    if (isNumber(lastWrite) && at <= lastWrite + ChangeTimeSlackMs) {
      if (byCommand) this.mark(path, MarkAgentCommand)
      return
    }
    if (byCommand) {
      this.mark(
        path,
        coversTime(this.userActivities, at) ? MarkAgentCommand | MarkOutside : MarkAgentCommand
      )
      return
    }
    const writeRunning = this.fileWrites.some(
      (write) => write.paths === null && at >= write.startedAt - ChangeTimeSlackMs
    )
    if (!writeRunning || final) this.mark(path, MarkOutside)
  }

  private readPathChangeTime(path: string): Promise<Nullable<number>> {
    return this.readChangeTime(path ? join(this.rootKey, path) : this.rootKey)
  }

  /** 最近一级还在的上级目录（含项目根）的 ctime；一路都不在按 `fallback` 算。 */
  private async readNearestAncestorChangeTime(path: string, fallback: number): Promise<number> {
    for (let parent = parentPath(path); parent !== null; parent = parentPath(parent)) {
      const changedAt = await this.readPathChangeTime(parent)
      if (changedAt !== null) return changedAt
    }
    return fallback
  }

  /** 这一轮里变过的最近一级上级目录（含项目根）的 ctime；没有为 null。 */
  private async readNearestChangedAncestorTime(path: string): Promise<Nullable<number>> {
    for (let parent = parentPath(path); parent !== null; parent = parentPath(parent)) {
      const changedAt = await this.readPathChangeTime(parent)
      if (changedAt !== null && changedAt >= this.startedAt) return changedAt
    }
    return null
  }

  private openWindow(windows: TimeWindow[]): () => void {
    const window: TimeWindow = { startedAt: this.now(), endedAt: null }
    this.pushWindow(windows, window)
    let ended = false
    return () => {
      if (ended) return
      ended = true
      window.endedAt = this.now()
    }
  }

  private pushWindow<T>(windows: T[], window: T): void {
    if (windows.length >= MaxTimeWindows) {
      this.overflowed = true
      return
    }
    windows.push(window)
  }

  /** 登记一件后台活（读改动时刻等）：收尾前全部等完。活本身失败只记日志，不向外抛。 */
  private track(work: Promise<void>): Promise<void> {
    const task: Promise<void> = work.then(
      () => {
        this.inFlight.delete(task)
      },
      (error: unknown) => {
        this.inFlight.delete(task)
        log.warn('run attribution task failed', { error: String(error) })
      }
    )
    this.inFlight.add(task)
    return task
  }

  private async drain(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.all([...this.inFlight])
  }

  private mark(path: string, flag: number): void {
    const current = this.marks.get(path)
    if (current === undefined && this.marks.size >= MaxTrackedPaths) {
      this.overflowed = true
      return
    }
    this.marks.set(path, (current ?? 0) | flag)
  }

  /** 路径本身与它每一级上级目录的标记合在一起（整个目录改名、删除落在其下每个文件上）。 */
  private readMarks(path: string): number {
    let flags = this.marks.get(path) ?? 0
    for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1))
      flags |= this.marks.get(path.slice(0, cut)) ?? 0
    return flags
  }
}

/**
 * 「本轮改动」的归属：每一轮开跑前开一本账（{@link RunAttributionLedger}），运行中由文件监听、Agent 的
 * 写文件动作与命令、用户在 Desktop 里的操作往里记，收尾采集时拿它筛出 Agent 改的那些文件，采完即关账。
 *
 * 账本按 (项目根, 会话, 记录 id) 认；同一个会话眼下在跑的那一轮是 Agent 上报的去处。Agent 可能在项目根
 * 的子目录（目录覆写）里动手：上报的路径按绝对位置换算到各本账的根下。
 */
export class WorkspaceRunAttribution implements WorkspaceAgentProjectActivitySource {
  private readonly ledgers = new Map<string, RunAttributionLedger>()
  /** 会话 → (根 → 这个会话眼下在跑的那一轮)。 */
  private readonly currentBySession = new Map<string, Map<string, RunAttributionLedger>>()
  /** 还没结束的用户操作：之后才开账的轮次也要知道它们。 */
  private readonly userActivities = new Set<{ rootKey: string; ends: Array<() => void> }>()
  private readonly rootKeys = new Map<string, string>()
  private readonly now: () => number
  private readonly readChangeTime: WorkspacePathChangeTimeReader

  public constructor(
    private readonly watcher: Nullable<WorkspaceRawPathSource>,
    options: { now?: () => number; readChangeTime?: WorkspacePathChangeTimeReader } = {}
  ) {
    this.now = options.now ?? Date.now
    this.readChangeTime = options.readChangeTime ?? readLstatChangeTime
  }

  /** 这一轮开跑前：开账并开始听项目里的文件事件。不抛错——听不了就记下，归属照样按改动时刻认。 */
  public async begin(request: RunLedgerRequest): Promise<void> {
    const rootKey = this.rootKey(request.workspaceRoot)
    const sessionId = request.sessionId.trim()
    const key = recordKey(rootKey, sessionId, request.recordId)
    this.release(this.ledgers.get(key))
    const ledger = new RunAttributionLedger(
      rootKey,
      resolve(request.workspaceRoot),
      sessionId,
      request.recordId,
      this.now,
      this.readChangeTime
    )
    this.ledgers.set(key, ledger)
    const current = this.currentBySession.get(sessionId) ?? new Map<string, RunAttributionLedger>()
    current.set(rootKey, ledger)
    this.currentBySession.set(sessionId, current)
    for (const activity of this.userActivities)
      if (rootsOverlap(activity.rootKey, rootKey)) activity.ends.push(ledger.beginUserActivity())
    for (const stale of [...this.ledgers.values()].slice(
      0,
      Math.max(0, this.ledgers.size - MaxLedgers)
    ))
      this.release(stale)

    if (!this.watcher) {
      ledger.loseWatcher()
      return
    }
    try {
      const observation = await this.watcher.observeRawPaths(request.workspaceRoot, {
        onPath: (path) => ledger.observePath(path),
        onError: () => ledger.loseWatcher(),
      })
      if (ledger.disposed) observation.stop()
      else ledger.attachObservation(observation.stop)
    } catch (error) {
      log.warn('run attribution cannot watch the project; attributing by change time only', {
        root: rootKey,
        error: String(error),
      })
      ledger.loseWatcher()
    }
  }

  public activityFor(request: {
    projectRoot: string
    sessionId: string
  }): WorkspaceAgentProjectActivityPort {
    const sessionId = request.sessionId.trim()
    const writeRoot = this.rootKey(request.projectRoot)
    const currentLedgers = (): RunAttributionLedger[] => [
      ...(this.currentBySession.get(sessionId)?.values() ?? []),
    ]
    return {
      beginFileWrite: async (plannedPaths) => {
        const ledgers = currentLedgers()
        const finishes = await Promise.all(
          ledgers.map((ledger) =>
            ledger.beginFileWrite(rebasePaths(plannedPaths, writeRoot, ledger))
          )
        )
        return (report) => {
          ledgers.forEach((ledger, index) =>
            finishes[index]!({
              changedPaths: rebasePaths(report.changedPaths, writeRoot, ledger),
              concurrentlyChangedPaths: rebasePaths(
                report.concurrentlyChangedPaths ?? [],
                writeRoot,
                ledger
              ),
            })
          )
          // 同一个项目里别的会话正在记的账：这是别的 Agent 写的，对它们不算自己 Agent 的改动。
          for (const other of this.ledgers.values())
            if (other.sessionId !== sessionId)
              other.recordOutside(rebasePaths(report.changedPaths, writeRoot, other))
        }
      },
      // 命令能写到这个会话的任何一个根里：它眼下在跑的每一轮都记这扇时间窗。
      beginCommand: () => {
        const ends = currentLedgers().map((ledger) => ledger.beginCommand())
        return () => {
          for (const end of ends) end()
        }
      },
    }
  }

  /** 用户在 Desktop 里亲手写的文件（路径相对 `workspaceRoot` 或绝对路径）：正在记的每一本账都不算 Agent 的。 */
  public recordUserWrites(request: { workspaceRoot: string; paths: readonly string[] }): void {
    if (this.ledgers.size === 0 || isEmpty(request.paths)) return
    const root = this.rootKey(request.workspaceRoot)
    for (const ledger of this.ledgers.values())
      ledger.recordOutside(rebasePaths(request.paths, root, ledger))
  }

  /** 用户在 Desktop 里的一次操作开始（命令台命令、Git 界面操作）：这段时间里变的文件不是 Agent 的。 */
  public beginUserActivity(workspaceRoot: string): () => void {
    const activity = { rootKey: this.rootKey(workspaceRoot), ends: [] as Array<() => void> }
    for (const ledger of this.ledgers.values())
      if (rootsOverlap(activity.rootKey, ledger.rootKey))
        activity.ends.push(ledger.beginUserActivity())
    this.userActivities.add(activity)
    let ended = false
    return () => {
      if (ended) return
      ended = true
      this.userActivities.delete(activity)
      for (const end of activity.ends) end()
    }
  }

  /**
   * 跑一次用户亲手做的工作区改动：期间变的文件记成 AI 之外的，内核钩子也不把期间的写入记成 Agent 的；
   * 知道改了哪些路径的，结束时再逐个记一笔。
   */
  public async runUserMutation<T>(
    request: { workspaceRoot: string; paths?: readonly string[] },
    action: () => Promise<T>
  ): Promise<T> {
    const end = this.beginUserActivity(request.workspaceRoot)
    try {
      return await userMutationScope.run(true, action)
    } finally {
      end()
      this.recordUserWrites({ workspaceRoot: request.workspaceRoot, paths: request.paths ?? [] })
    }
  }

  /** 当前调用链在不在 {@link runUserMutation} 里。 */
  public isUserMutation(): boolean {
    return userMutationScope.getStore() === true
  }

  /** 收尾采集拍工作树前还要等多久；没有账本时不等。 */
  public settleDelayMs(request: RunLedgerRequest): number {
    return this.find(request)?.settleDelayMs() ?? 0
  }

  /** 这一轮里这些改过的路径各归谁；没有账本（没开账、已作废或被挤掉）时为 null。 */
  public async resolve(
    request: RunLedgerRequest,
    changes: readonly WorkspaceRunChangedPath[],
    options: { final: boolean }
  ): Promise<Nullable<WorkspaceRunAttributionResult>> {
    const ledger = this.find(request)
    return ledger ? ledger.resolve(changes, options.final) : null
  }

  /** 收尾采集已经写完：关账。 */
  public finish(request: RunLedgerRequest): void {
    this.release(this.find(request))
  }

  /** 这些轮次不会再有采集（检查点没拍成、被删、会话被移除）：账本作废。不给根就是这个会话的所有根。 */
  public discard(request: {
    workspaceRoot?: LooseOptional<string>
    sessionId: string
    recordIds?: readonly string[]
  }): void {
    const rootKey = request.workspaceRoot ? this.rootKey(request.workspaceRoot) : null
    const sessionId = request.sessionId.trim()
    const recordIds = request.recordIds ? new Set(request.recordIds) : null
    for (const ledger of [...this.ledgers.values()]) {
      if (
        ledger.sessionId === sessionId &&
        (!rootKey || ledger.rootKey === rootKey) &&
        (!recordIds || recordIds.has(ledger.recordId))
      )
        this.release(ledger)
    }
  }

  private find(request: RunLedgerRequest): LooseOptional<RunAttributionLedger> {
    return this.ledgers.get(
      recordKey(this.rootKey(request.workspaceRoot), request.sessionId.trim(), request.recordId)
    )
  }

  private release(ledger: LooseOptional<RunAttributionLedger>): void {
    if (!ledger) return
    ledger.dispose()
    const key = recordKey(ledger.rootKey, ledger.sessionId, ledger.recordId)
    if (this.ledgers.get(key) === ledger) this.ledgers.delete(key)
    const current = this.currentBySession.get(ledger.sessionId)
    if (current?.get(ledger.rootKey) === ledger) current.delete(ledger.rootKey)
    if (current?.size === 0) this.currentBySession.delete(ledger.sessionId)
  }

  /** 项目根按真实路径认：renderer、内核、命令给的根可能经过符号链接。 */
  private rootKey(workspaceRoot: string): string {
    const resolved = resolve(workspaceRoot)
    const cached = this.rootKeys.get(resolved)
    if (cached) return cached
    try {
      const real = storageRealpathSync(resolved)
      this.rootKeys.set(resolved, real)
      return real
    } catch (error) {
      // 目录已经不在：按规范化路径认（不缓存，目录回来后照常解析）。
      log.debug('project root realpath failed; using resolved path', {
        root: resolved,
        error: String(error),
      })
      return resolved
    }
  }
}

async function readLstatChangeTime(absolutePath: string): Promise<Nullable<number>> {
  try {
    return (await lstat(absolutePath)).ctimeMs
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' || code === 'ENOTDIR') return null
    throw error
  }
}

function recordKey(rootKey: string, sessionId: string, recordId: string): string {
  return `${rootKey}\0${sessionId}\0${recordId}`
}

function isUntrackedPath(path: string): boolean {
  return path.split('/').some((segment) => UntrackedSegments.has(segment))
}

/** 上一级路径：`a/b` → `a`，`a` → 项目根（''），项目根 → null。 */
function parentPath(path: string): Nullable<string> {
  if (!path) return null
  const cut = path.lastIndexOf('/')
  return cut < 0 ? '' : path.slice(0, cut)
}

/** 时间窗（开始前放宽 50ms、结束后留一个命令余量；还没结束的一直开着）盖不盖得住这个时刻。 */
function coversTime(windows: readonly TimeWindow[], at: number): boolean {
  return windows.some(
    (window) =>
      at >= window.startedAt - ChangeTimeSlackMs &&
      (window.endedAt === null || at <= window.endedAt + AgentCommandGraceMs)
  )
}

/**
 * 一个改动是不是某次写文件动作自己的回声：改动时刻落在这次动作的时间窗里，路径在它报告的清单里
 * （或是清单里文件的上级目录）；读到了写完那一刻的 ctime 的，还得正好是那一刻——审批、校验期间别人
 * 改的不算回声。
 */
function matchWriteEcho(write: FileWriteWindow, path: string, at: number): EchoMatch {
  if (at < write.startedAt - ChangeTimeSlackMs) return 'not-echo'
  if (write.finishedAt !== null && at > write.finishedAt + ChangeTimeSlackMs) return 'not-echo'
  if (!write.paths) return 'undecided'
  if (!touchesPaths(path, write.paths)) return 'not-echo'
  const writtenAt = write.paths.get(path)
  if (writtenAt === 'reading') return 'undecided'
  if (isNumber(writtenAt))
    return Math.abs(at - writtenAt) <= ChangeTimeSlackMs ? 'echo' : 'not-echo'
  return 'echo'
}

/** 路径就是清单里的某个文件，或是清单里某个文件的上级目录（写入时顺带建出来的）。 */
function touchesPaths(path: string, paths: ReadonlyMap<string, WrittenAt>): boolean {
  if (paths.has(path)) return true
  const prefix = `${path}/`
  for (const candidate of paths.keys()) if (candidate.startsWith(prefix)) return true
  return false
}

/** 两个根是同一个目录，或一个在另一个里面。 */
function rootsOverlap(left: string, right: string): boolean {
  return left === right || left.startsWith(`${right}${sep}`) || right.startsWith(`${left}${sep}`)
}

/**
 * 把相对 `fromRoot` 的路径（或绝对路径）换算成相对某本账根目录、`/` 分隔的路径；落在它根外的丢掉。
 * 外来的绝对路径可能相对开账时给的根（未解析符号链接），两个都试。
 */
function rebasePaths(
  paths: readonly string[],
  fromRoot: string,
  ledger: Pick<RunAttributionLedger, 'rootKey' | 'declaredRoot'>
): string[] {
  const rebased = new Set<string>()
  for (const raw of paths) {
    const input = raw.trim()
    if (!input || input.includes('\0')) continue
    const candidates = isAbsolute(input)
      ? [relative(ledger.rootKey, input), relative(ledger.declaredRoot, input)]
      : [relative(ledger.rootKey, resolve(fromRoot, input))]
    for (const candidate of candidates) {
      const path = candidate.replaceAll('\\', '/')
      if (!path || path === '..' || path.startsWith('../') || isAbsolute(path)) continue
      rebased.add(path)
      break
    }
  }
  return [...rebased]
}

/** 按顺序交回结果，同时最多跑 `concurrency` 个。 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  run: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await run(items[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker))
  return results
}
