import { mkdir, open, readdir, readFile, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import type {
  ChatStreamEvent,
  ChatStreamEventEnvelope,
  ChatStreamSnapshot,
  ChatStreamSnapshotCursor,
  ChatStreamSnapshotItem,
} from '@velaros/ipc/protocol'

import { isArray, isBoolean, isEmpty, isPlainObject, isPresent, isString } from '@velaros-ai/core'
import { textFileIo } from '@velaros-ai/core/text-files'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import { userFacingError } from '@shared/errors/UserFacingError'

import {
  isTerminalStreamEvent,
  readRecoveryItem,
  recoveryError,
  StreamRecoveryFileName,
} from '../../domain/rules/StreamingRules'
import type {
  RecoveryLane,
  RecoveryOperation,
  RecoveryState,
  StreamRecoveryOptions,
} from '../../domain/types/StreamingTypes'
import { rejectedReasons } from '../../utils/async'

/** 持久化成功后才交付带序号的事件；快照确认后裁剪恢复日志。 */
export interface StreamRecoveryStoreApi {
  start(sessionId: string): Promise<number>
  recordEvent(sessionId: string, event: ChatStreamEvent): Promise<ChatStreamEventEnvelope>
  getSnapshots(cursors?: ChatStreamSnapshotCursor[]): Promise<ChatStreamSnapshot[]>
  acknowledge(sessionId: string, sequence: number, afterSequence?: number): Promise<void>
  closeSession(sessionId: string): Promise<void>
  reopenSession(sessionId: string): void
  flush(): Promise<void>
  close(): Promise<void>
}

/** 传输恢复日志；只有现有会话快照确认写盘后才可裁剪，不承担转录投影。 */
export class StreamRecoveryStore implements StreamRecoveryStoreApi {
  private readonly lanes = new Map<string, RecoveryLane>()
  /** 会话删除在本进程内不可被迟到的 producer 或恢复请求撤销。 */
  private readonly closedSessions = new Set<string>()
  private readonly closingSessions = new Map<string, Promise<void>>()
  private readonly timers = new TimerScope({ name: 'StreamRecoveryStore' })

  private readonly operations = new Set<Promise<unknown>>()
  private closing?: Promise<void>

  constructor(private readonly options: StreamRecoveryOptions) {}

  public async start(sessionId: string): Promise<number> {
    this.assertOpen()
    const lane = this.getOrOpen(sessionId)
    lane.writable = true
    return this.append(sessionId, { kind: 'start' })
  }

  public async recordEvent(
    sourceSessionId: string,
    event: ChatStreamEvent
  ): Promise<ChatStreamEventEnvelope> {
    const snapshot = structuredClone(event)
    const sequence = await this.append(sourceSessionId, { kind: 'event', event: snapshot })
    return { sourceSessionId, event: structuredClone(snapshot), sequence }
  }

  public async getSnapshots(cursors?: ChatStreamSnapshotCursor[]): Promise<ChatStreamSnapshot[]> {
    const requested = cursors ? structuredClone(cursors) : undefined
    return this.track(() => this.readSnapshots(requested))
  }

  public async acknowledge(
    sessionId: string,
    sequence: number,
    afterSequence?: number
  ): Promise<void> {
    return this.track(() => this.confirmSnapshot(sessionId, sequence, afterSequence))
  }

  private async readSnapshots(cursors?: ChatStreamSnapshotCursor[]): Promise<ChatStreamSnapshot[]> {
    const discoveryFailures: unknown[] = []
    if (!cursors?.length) {
      for (const path of await this.listRecoveryPaths()) {
        try {
          const firstLine = (await readFile(path, 'utf8')).split('\n', 1)[0]
          const header = JSON.parse(firstLine) as RecoveryState
          if (
            header.version !== 1 ||
            !isString(header.sourceSessionId) ||
            this.options.pathOf(header.sourceSessionId) !== path
          )
            throw recoveryError(`无效聊天流恢复日志：${path}`, 'STORAGE_READ_FAILED')
          if (!this.closedSessions.has(header.sourceSessionId))
            this.getOrOpen(header.sourceSessionId)
          // @arch-guard:suspend code-style/require-error-logging 理由：失败经注入的 reportError 上报，并收进 discoveryFailures，一个快照都没读到时抛出。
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
    if (isEmpty(successful) && !isEmpty(failures)) throw failures[0]
    return structuredClone(
      successful.filter((snapshot) => snapshot.isStreaming || !isEmpty(snapshot.items))
    )
  }

  /** sequence 来自已成功保存的权威会话快照，不是 renderer 收到事件的游标。 */
  private async confirmSnapshot(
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
      if (isPresent(afterSequence) && state.acknowledgedSequence < afterSequence) return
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
    this.assertOpen()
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
    this.assertOpen()
    if (this.closingSessions.has(sessionId))
      throw recoveryError('聊天流恢复记录仍在关闭', 'STORAGE_RESOURCE_CLOSED')
    this.closedSessions.delete(sessionId)
  }

  public async flush(): Promise<void> {
    const results = await Promise.allSettled(
      [...this.lanes.values()].map((lane) => this.flushLane(lane))
    )
    const failures = rejectedReasons(results)
    if (!isEmpty(failures)) throw new AggregateError(failures, 'Chat recovery flush failed')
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
    this.assertOpen()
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
            if (item.kind === 'event' && isTerminalStreamEvent(item.event)) next.isStreaming = false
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
    if (isEmpty(lines)) throw recoveryError('聊天流恢复日志没有完整头记录', 'STORAGE_READ_FAILED')
    const header = JSON.parse(lines[0]) as RecoveryState
    if (
      header.version !== 1 ||
      header.sourceSessionId !== sessionId ||
      !Number.isSafeInteger(header.latestSequence) ||
      !Number.isSafeInteger(header.acknowledgedSequence) ||
      header.acknowledgedSequence < 0 ||
      header.acknowledgedSequence > header.latestSequence ||
      !isBoolean(header.isStreaming) ||
      !isArray(header.items)
    )
      throw recoveryError('聊天流恢复日志头损坏', 'STORAGE_READ_FAILED')
    // 旧版本写下的正文增量与这一版不再产生的事件读成 retired，只占序号。
    const state: RecoveryState = { ...header, items: [] }
    for (const entry of header.items) {
      const item = readRecoveryItem(entry)
      if (!item) throw recoveryError('聊天流恢复日志头损坏', 'STORAGE_READ_FAILED')
      state.items.push(item)
    }
    let expectedSequence = state.acknowledgedSequence + 1
    for (const item of state.items) {
      if (item.sequence !== expectedSequence++)
        throw recoveryError('聊天流恢复日志头内序号不连续', 'STORAGE_READ_FAILED')
    }
    if (expectedSequence - 1 !== state.latestSequence)
      throw recoveryError('聊天流恢复日志头缺少未确认事件', 'STORAGE_READ_FAILED')
    for (const line of lines.slice(1)) {
      const record: unknown = JSON.parse(line)
      if (isPlainObject(record) && record.kind === 'start') {
        state.isStreaming = true
        continue
      }
      const item = readRecoveryItem(record)
      if (!item || item.sequence !== state.latestSequence + 1)
        throw recoveryError('聊天流恢复日志事件损坏或序号不连续', 'STORAGE_READ_FAILED')
      state.items.push(item)
      state.latestSequence = item.sequence
      if (item.kind === 'event' && isTerminalStreamEvent(item.event)) state.isStreaming = false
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
    await mkdir(dirname(path), { recursive: true })
    await textFileIo.writeBytes(path, Buffer.from(`${JSON.stringify(state)}\n`, 'utf8'), {
      mode: 0o600,
    })
  }

  /** 应用退出封闭准入，等待查询、快照确认、删除与合批写入，再释放计时器。 */
  public close(): Promise<void> {
    if (this.closing) return this.closing
    const completion = Promise.withResolvers<void>()
    this.closing = completion.promise
    void (async () => {
      const results = await Promise.allSettled([
        ...this.operations,
        ...this.closingSessions.values(),
      ])
      const failures = rejectedReasons(results)
      try {
        await this.flush()
        // @arch-guard:suspend code-style/require-error-logging 理由：flush 失败收进 failures，释放资源后与其余收尾失败一起以 AggregateError 抛出。
      } catch (error) {
        failures.push(error)
      } finally {
        this.timers.dispose()
        this.lanes.clear()
        this.closedSessions.clear()
      }
      if (!isEmpty(failures)) throw new AggregateError(failures, 'Chat recovery close failed')
    })().then(completion.resolve, completion.reject)
    return completion.promise
  }

  private assertOpen(): void {
    if (this.closing) throw recoveryError('聊天流恢复存储正在关闭', 'STORAGE_RESOURCE_CLOSED')
  }

  private track<T>(operation: () => Promise<T>): Promise<T> {
    this.assertOpen()
    const completion = Promise.withResolvers<T>()
    this.operations.add(completion.promise)
    void Promise.resolve()
      .then(operation)
      .then(completion.resolve, completion.reject)
      .finally(() => this.operations.delete(completion.promise))
    return completion.promise
  }

  private async listRecoveryPaths(): Promise<string[]> {
    const root = this.options.sessionsRoot()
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
        if ((await readdir(archive)).includes(StreamRecoveryFileName))
          paths.push(join(archive, StreamRecoveryFileName))
        // @arch-guard:suspend code-style/require-error-logging 理由：ENOENT 是会话没有归档目录，其余失败经注入的 reportError 上报。
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
          this.options.reportError(error, archive)
      }
    }
    return paths
  }
}
