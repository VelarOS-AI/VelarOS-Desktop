import { mkdir, open, readFile, readdir, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { chatStreamProtocol } from '@velaros-ai/agent/chat-stream'
import type {
  ChatStreamEvent,
  ChatStreamSnapshot,
  ChatStreamSnapshotItem,
} from '@velaros-ai/agent/protocol'
import { TimerScope, type TimerLease } from '@velaros-ai/core/utils/TimerScope'
import { writeTextFileAtomically } from '@velaros-ai/core/utils/FilePersistence'
import type { AppError } from '@velaros-ai/core/error'
import { userFacingError } from '@shared/errors/UserFacingError'
import { ChatGetStreamSnapshotsResponseSchema } from '@velaros/ipc/sidecarChannelSchemas'

function recoveryError(message: string, code = 'STORAGE_READ_FAILED'): AppError {
  return userFacingError(code, message, {
    key:
      code === 'STORAGE_RESOURCE_CLOSED'
        ? 'errors.storage.sessionClosed'
        : 'errors.storage.streamRecoveryUnavailable',
  })
}

interface RecoveryState {
  version: 1
  sourceSessionId: string
  latestSequence: number
  acknowledgedSequence: number
  isStreaming: boolean
  items: ChatStreamSnapshotItem[]
}

type RecoveryOperation =
  { kind: 'start' } | { kind: 'delta'; text: string } | { kind: 'event'; event: ChatStreamEvent }

interface PendingOperation {
  operation: RecoveryOperation
  resolve: (sequence: number) => void
  reject: (error: unknown) => void
}

interface RecoveryLane {
  writable: boolean
  sourceSessionId: string
  state: Promise<RecoveryState>
  tail: Promise<void>
  pending: PendingOperation[]
  timer: TimerLease | null
  closed: boolean
  failure: unknown
}

/** 传输恢复日志；只有现有会话快照确认写盘后才可裁剪，不承担转录投影。 */
export class StreamRecoveryStore {
  private readonly lanes = new Map<string, RecoveryLane>()
  /** 会话删除在本进程内不可被迟到的 producer 或恢复请求撤销。 */
  private readonly closedSessions = new Set<string>()
  private readonly closingSessions = new Map<string, Promise<void>>()
  private readonly timers = new TimerScope({ name: 'StreamRecoveryStore' })

  constructor(
    private readonly options: {
      pathOf: (sessionId: string) => string
      listPaths: () => Promise<string[]>
      reportError: (error: unknown, sessionId: string) => void
      batchDelayMs?: number
    }
  ) {}

  public start(sessionId: string): Promise<number> {
    const lane = this.getOrOpen(sessionId)
    lane.writable = true
    return this.append(sessionId, { kind: 'start' })
  }

  public appendDelta(sessionId: string, text: string): Promise<number> {
    return this.append(sessionId, { kind: 'delta', text })
  }

  public appendEvent(sessionId: string, event: ChatStreamEvent): Promise<number> {
    return this.append(sessionId, { kind: 'event', event })
  }

  public async getSnapshots(
    cursors?: Array<{ sessionId: string; afterSequence?: number | null }>
  ): Promise<ChatStreamSnapshot[]> {
    const discoveryFailures: unknown[] = []
    if (!cursors?.length) {
      for (const path of await this.options.listPaths()) {
        try {
          const firstLine = (await readFile(path, 'utf8')).split('\n', 1)[0]
          const header = JSON.parse(firstLine) as RecoveryState
          if (
            header.version !== 1 ||
            typeof header.sourceSessionId !== 'string' ||
            this.options.pathOf(header.sourceSessionId) !== path
          )
            throw recoveryError(`无效聊天流恢复日志：${path}`, 'STORAGE_READ_FAILED')
          if (!this.closedSessions.has(header.sourceSessionId))
            this.getOrOpen(header.sourceSessionId)
        } catch (error) {
          discoveryFailures.push(error)
          this.options.reportError(error, path)
        }
      }
    }
    const selected = cursors?.length
      ? cursors
          .filter((cursor) => !this.closedSessions.has(cursor.sessionId))
          .map((cursor) => ({
            lane: this.getOrOpen(cursor.sessionId),
            after: cursor.afterSequence ?? 0,
          }))
      : [...this.lanes.values()].map((lane) => ({ lane, after: 0 }))
    const results = await Promise.allSettled(
      selected.map(async ({ lane, after }) => {
        await this.flushLane(lane)
        const state = await lane.state
        return {
          sourceSessionId: state.sourceSessionId,
          latestSequence: state.latestSequence,
          isStreaming: state.isStreaming,
          items: state.items.filter(
            (item) => item.sequence > Math.max(after, state.acknowledgedSequence)
          ),
        }
      })
    )
    const successful = results.flatMap((result) =>
      result.status === 'fulfilled' ? [result.value] : []
    )
    const failures = [
      ...discoveryFailures,
      ...results.flatMap((result) => (result.status === 'rejected' ? [result.reason] : [])),
    ]
    if (!successful.length && failures.length) throw failures[0]
    return successful.filter((snapshot) => snapshot.isStreaming || snapshot.items.length > 0)
  }

  /** sequence 来自已成功保存的权威会话快照，不是 renderer 收到事件的游标。 */
  public async acknowledge(
    sessionId: string,
    sequence: number,
    afterSequence?: number
  ): Promise<void> {
    if (this.closedSessions.has(sessionId)) return
    if (!Number.isSafeInteger(sequence) || sequence <= 0) return
    const lane = this.getOrOpen(sessionId)
    await this.flushLane(lane)
    let persisting = false
    const task = lane.tail.then(async () => {
      if (lane.closed) return
      const state = await lane.state
      if (sequence > state.latestSequence)
        throw recoveryError('聊天流确认游标超过已持久化事件', 'STORAGE_READ_FAILED')
      // 后台任务只确认自己的 run；前轮持久化失败时不能越过其未确认区间。
      if (afterSequence !== undefined && state.acknowledgedSequence < afterSequence) return
      if (sequence <= state.acknowledgedSequence) return
      const next = {
        ...state,
        acknowledgedSequence: sequence,
        items: state.items.filter((item) => item.sequence > sequence),
      }
      persisting = true
      await this.replaceState(next)
      lane.state = Promise.resolve(next)
    })
    lane.tail = task.catch((error) => {
      if (persisting) lane.failure = error
      this.options.reportError(error, sessionId)
    })
    await task
  }

  /** 删除会话前排空并封口；后到的旧 producer 只能失败，不能重新创建 archive。 */
  public closeSession(sessionId: string): Promise<void> {
    const existingClose = this.closingSessions.get(sessionId)
    if (existingClose) return existingClose
    this.closedSessions.add(sessionId)
    const lane = this.lanes.get(sessionId)
    if (lane) {
      lane.closed = true
      lane.timer?.cancel()
      lane.timer = null
      const pending = lane.pending.splice(0)
      for (const entry of pending)
        entry.reject(recoveryError('聊天会话已删除，流恢复写入已关闭', 'STORAGE_RESOURCE_CLOSED'))
    }
    const closing = (async () => {
      if (lane) await Promise.allSettled([lane.tail, lane.state])
      this.lanes.delete(sessionId)
      await rm(this.options.pathOf(sessionId), { force: true })
    })()
    this.closingSessions.set(sessionId, closing)
    void closing.then(
      () => this.closingSessions.delete(sessionId),
      () => this.closingSessions.delete(sessionId)
    )
    return closing
  }

  /** 只有任务 owner 显式创建同 id 新任务时调用；普通 start/恢复请求不能重新打开已删会话。 */
  public reopenSession(sessionId: string): void {
    if (this.closingSessions.has(sessionId))
      throw recoveryError('聊天流恢复记录仍在关闭', 'STORAGE_RESOURCE_CLOSED')
    this.closedSessions.delete(sessionId)
  }

  public async flush(): Promise<void> {
    await Promise.all([...this.lanes.values()].map((lane) => this.flushLane(lane)))
  }

  private getOrOpen(sessionId: string): RecoveryLane {
    if (this.closedSessions.has(sessionId))
      throw recoveryError('聊天会话已删除', 'STORAGE_RESOURCE_CLOSED')
    const existing = this.lanes.get(sessionId)
    if (existing) return existing
    const lane: RecoveryLane = {
      writable: false,
      sourceSessionId: sessionId,
      state: this.load(sessionId),
      tail: Promise.resolve(),
      pending: [],
      timer: null,
      closed: false,
      failure: null,
    }
    // 读取错误保留在 state promise 中供调用者收到，同时立刻登记诊断，避免未处理 rejection。
    void lane.state.catch((error) => {
      lane.failure = error
      this.options.reportError(error, sessionId)
    })
    this.lanes.set(sessionId, lane)
    return lane
  }

  private append(sessionId: string, operation: RecoveryOperation): Promise<number> {
    const lane = this.lanes.get(sessionId)
    if (!lane || !lane.writable || lane.closed)
      return Promise.reject(recoveryError('聊天流尚未开始或会话已关闭', 'STORAGE_RESOURCE_CLOSED'))
    if (lane.failure) return Promise.reject(lane.failure)
    const result = new Promise<number>((resolve, reject) =>
      lane.pending.push({ operation, resolve, reject })
    )
    if (!lane.timer) {
      lane.timer = this.timers.after(this.options.batchDelayMs ?? 50, () => {
        lane.timer = null
        void this.flushLane(lane).catch((error) => this.options.reportError(error, sessionId))
      })
    }
    return result
  }

  private async flushLane(lane: RecoveryLane): Promise<void> {
    lane.timer?.cancel()
    lane.timer = null
    const batch = lane.pending.splice(0)
    if (batch.length > 0) {
      const task = lane.tail.then(async () => {
        if (lane.failure) throw lane.failure
        if (lane.closed) throw recoveryError('聊天会话已关闭', 'STORAGE_READ_FAILED')
        const state = await lane.state
        const next = { ...state, items: [...state.items] }
        const records: unknown[] = []
        const sequences = batch.map(({ operation }) => {
          if (operation.kind === 'start') {
            next.isStreaming = true
            records.push({ kind: 'start' })
          } else {
            const item: ChatStreamSnapshotItem = { ...operation, sequence: ++next.latestSequence }
            next.items.push(item)
            records.push(item)
            if (item.kind === 'event' && chatStreamProtocol.isTerminalEvent(item.event))
              next.isStreaming = false
          }
          return next.latestSequence
        })
        await this.appendRecords(state, records)
        lane.state = Promise.resolve(next)
        batch.forEach((entry, index) => entry.resolve(sequences[index]))
      })
      lane.tail = task.catch((error) => {
        lane.failure = error
        for (const entry of batch) entry.reject(error)
        this.options.reportError(error, lane.sourceSessionId)
      })
      await task
    } else {
      await lane.tail
    }
    await lane.state
    if (lane.failure) throw lane.failure
  }

  private async load(sessionId: string): Promise<RecoveryState> {
    const empty: RecoveryState = {
      version: 1,
      sourceSessionId: sessionId,
      latestSequence: 0,
      acknowledgedSequence: 0,
      isStreaming: false,
      items: [],
    }
    let raw: string
    try {
      raw = await readFile(this.options.pathOf(sessionId), 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return empty
      throw error
    }
    // append 批次被进程中断时只接受完整行；内部损坏必须显式失败，不能返回空恢复结果。
    const completeEnd = raw.lastIndexOf('\n') + 1
    if (completeEnd < raw.length) {
      this.options.reportError(
        recoveryError('聊天流恢复日志末尾写入中断，正在保留完整记录', 'STORAGE_READ_FAILED'),
        sessionId
      )
    }
    const lines = raw.slice(0, completeEnd).split('\n').filter(Boolean)
    if (!lines.length) throw recoveryError('聊天流恢复日志没有完整头记录', 'STORAGE_READ_FAILED')
    const state = JSON.parse(lines[0]) as RecoveryState
    if (
      state.version !== 1 ||
      state.sourceSessionId !== sessionId ||
      !Number.isSafeInteger(state.latestSequence) ||
      !Number.isSafeInteger(state.acknowledgedSequence) ||
      state.acknowledgedSequence < 0 ||
      state.acknowledgedSequence > state.latestSequence ||
      !ChatGetStreamSnapshotsResponseSchema.safeParse([state]).success
    )
      throw recoveryError('聊天流恢复日志头损坏', 'STORAGE_READ_FAILED')
    let expectedSequence = state.acknowledgedSequence + 1
    for (const item of state.items) {
      if (item.sequence !== expectedSequence++)
        throw recoveryError('聊天流恢复日志头内序号不连续', 'STORAGE_READ_FAILED')
    }
    if (expectedSequence - 1 !== state.latestSequence)
      throw recoveryError('聊天流恢复日志头缺少未确认事件', 'STORAGE_READ_FAILED')
    for (const line of lines.slice(1)) {
      const item = JSON.parse(line) as ChatStreamSnapshotItem | { kind: 'start' }
      if (item.kind === 'start') {
        state.isStreaming = true
        continue
      }
      if (
        !['delta', 'event'].includes(item.kind) ||
        item.sequence !== state.latestSequence + 1 ||
        !ChatGetStreamSnapshotsResponseSchema.safeParse([
          {
            sourceSessionId: sessionId,
            isStreaming: true,
            latestSequence: item.sequence,
            items: [item],
          },
        ]).success
      )
        throw recoveryError('聊天流恢复日志事件损坏或序号不连续', 'STORAGE_READ_FAILED')
      state.items.push(item)
      state.latestSequence = item.sequence
      if (item.kind === 'event' && chatStreamProtocol.isTerminalEvent(item.event))
        state.isStreaming = false
    }
    const interrupted = state.isStreaming
    if (interrupted) {
      state.items.push({
        kind: 'event',
        sequence: ++state.latestSequence,
        event: {
          type: 'error',
          payload: userFacingError(
            'EXECUTION_INTERRUPTED',
            '应用已重启，上一轮执行已中断。已保存的内容已恢复。',
            { key: 'errors.storage.streamRecoveryInterrupted' }
          ).toJSON(),
        },
      })
      state.isStreaming = false
    }
    if (interrupted || completeEnd < raw.length) await this.replaceState(state)
    return state
  }

  private async appendRecords(state: RecoveryState, records: unknown[]): Promise<void> {
    const path = this.options.pathOf(state.sourceSessionId)
    await mkdir(dirname(path), { recursive: true })
    const file = await open(path, 'a', 0o600)
    try {
      if ((await file.stat()).size === 0) await file.writeFile(`${JSON.stringify(state)}\n`)
      await file.writeFile(records.map((record) => `${JSON.stringify(record)}\n`).join(''))
      await file.sync()
    } finally {
      await file.close()
    }
  }

  private async replaceState(state: RecoveryState): Promise<void> {
    const path = this.options.pathOf(state.sourceSessionId)
    await writeTextFileAtomically(path, `${JSON.stringify(state)}\n`, { mode: 0o600 })
    // 通用原子写保证完整替换；恢复日志还要求 sync 后才确认持久化。
    const file = await open(path, 'r+')
    try {
      await file.sync()
    } finally {
      await file.close()
    }
  }
}

export async function listStreamRecoveryPaths(
  root: string,
  fileName: string,
  reportError: (error: unknown, path: string) => void
): Promise<string[]> {
  let entries
  try {
    entries = await readdir(root, { withFileTypes: true })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const paths: string[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const archive = join(root, entry.name, 'archive')
    try {
      if ((await readdir(archive)).includes(fileName)) paths.push(join(archive, fileName))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') reportError(error, archive)
    }
  }
  return paths
}
