import { userFacingError } from '@shared/errors/UserFacingError'
import { createWriteStream, type WriteStream } from 'node:fs'
import { readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

import { Log } from '@velaros-ai/core'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { SystemCommandOutputCapture } from '@velaros-ai/system/contracts'

const MaximumLogBytes = 8 * 1024 * 1024
const MaximumQueueBytes = 256 * 1024
const MaximumDirectoryBytes = 64 * 1024 * 1024
const MaximumLogFiles = 100
const MaximumActiveLogs = 32
const RetentionMs = 7 * 24 * 60 * 60 * 1_000
const ActiveLogPaths = new Set<string>()
const PendingPrunes = new Map<string, Promise<void>>()

interface CommandOutputLogOptions {
  path?: string
  maxBytes?: number
}

/** 单写入队列同时限制磁盘产物和待写内存；超额后保持可辨认的连续前缀。 */
class CommandOutputLog {
  readonly path: string
  readonly stream: WriteStream
  failed = false
  private readonly maximumBytes: number
  private readonly queue: Buffer[] = []
  private pendingBytes = 0
  private reservedBytes = 0
  private totalBytes = 0
  private storedBytes = 0
  private limited = false
  private writing = false
  private closing = false
  private closed = false
  private failure: LooseOptional<string>
  private closePromise: Nullable<Promise<Nullable<string>>> = null
  private finishClose: Nullable<() => void> = null

  constructor(prefix: string, baseDir = tmpdir(), options: CommandOutputLogOptions = {}) {
    if (ActiveLogPaths.size >= MaximumActiveLogs)
      throw userFacingError('PLATFORM', '同时运行的命令已达到输出采集上限。', {
        key: 'errors.commandLifecycle.outputCapacity',
      })
    this.path =
      options.path ??
      join(baseDir, `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.log`)
    this.maximumBytes = Math.max(1, Math.min(options.maxBytes ?? MaximumLogBytes, MaximumLogBytes))
    this.stream = createWriteStream(this.path, { flags: 'wx', highWaterMark: 64 * 1024 })
    ActiveLogPaths.add(this.path)
    this.stream.on('error', (error) => this.fail(error))
    void pruneCommandLogs(dirname(this.path))
  }

  append(text: string): void {
    if (!text) return
    const bytes = Buffer.byteLength(text)
    this.totalBytes += bytes
    if (this.failed || this.limited || this.closing) return
    const capacity = Math.max(
      0,
      Math.min(this.maximumBytes - this.reservedBytes, MaximumQueueBytes - this.pendingBytes)
    )
    const accepted =
      capacity >= bytes
        ? Buffer.from(text)
        : Buffer.from(new StringDecoder('utf8').write(Buffer.from(text).subarray(0, capacity)))
    if (accepted.length < bytes) this.limited = true
    if (!accepted.length) return
    this.queue.push(accepted)
    this.pendingBytes += accepted.length
    this.reservedBytes += accepted.length
    this.pump()
  }

  capture(decodeErrors = 0): SystemCommandOutputCapture {
    const capture: SystemCommandOutputCapture = {
      status: this.failed
        ? 'failed'
        : this.limited || this.totalBytes > this.storedBytes + this.pendingBytes
          ? 'truncated'
          : 'complete',
      encoding: 'utf-8',
      totalBytes: this.totalBytes,
      storedBytes: this.storedBytes,
      omittedBytes: Math.max(0, this.totalBytes - this.storedBytes - this.pendingBytes),
      decodeErrors,
    }
    // error 键只在写盘失败时出现：没有错误的采集记录不带这个键。
    if (this.failure) capture.error = this.failure
    return capture
  }

  close(): Promise<Nullable<string>> {
    if (this.closePromise) return this.closePromise
    this.closing = true
    this.closePromise = new Promise((resolve) => {
      const timers = new TimerScope({ name: 'CommandOutputLog.close' })
      timers.after(
        2_000,
        () => {
          this.fail(
            userFacingError('TIMEOUT', '命令日志写入超时。', {
              key: 'errors.commandLifecycle.outputTimeout',
            })
          )
          this.stream.destroy()
        },
        { label: 'close-output-log-deadline' }
      )
      this.finishClose = () => {
        if (this.closed) return
        this.closed = true
        timers.dispose()
        ActiveLogPaths.delete(this.path)
        void pruneCommandLogs(dirname(this.path))
        resolve(this.failed && this.storedBytes === 0 ? null : this.path)
      }
      if (this.failed) this.finishClose()
      else this.pump()
    })
    return this.closePromise
  }

  private fail(error: Error): void {
    this.failed = true
    this.failure = error.message
    this.queue.length = 0
    this.pendingBytes = 0
    this.finishClose?.()
  }

  private pump(): void {
    if (this.writing || this.failed) return
    const chunk = this.queue.shift()
    if (!chunk) {
      if (this.closing) this.stream.end(() => this.finishClose?.())
      return
    }
    this.writing = true
    this.stream.write(chunk, (error) => {
      this.writing = false
      if (error) {
        this.fail(error)
        return
      }
      this.pendingBytes = Math.max(0, this.pendingBytes - chunk.length)
      this.storedBytes += chunk.length
      this.pump()
    })
  }
}

/** 仅清理命令执行器命名的已关闭日志，正在写入的产物保持受保护。 */
function pruneCommandLogs(directory: string): Promise<void> {
  const pending = PendingPrunes.get(directory)
  if (pending) return pending
  const operation = (async () => {
    const entries = await readdir(directory, { withFileTypes: true })
    const candidates = entries.filter(
      (entry) =>
        entry.isFile() && /^vela-(?:system-)?(?:command|bg|console)-.*\.log$/u.test(entry.name)
    )
    const files: Array<{ path: string; size: number; modifiedAt: number }> = []
    for (const entry of candidates) {
      const path = join(directory, entry.name)
      if (ActiveLogPaths.has(path)) continue
      const details = await stat(path).catch((error) => {
        Log.tag('CommandOutputLog').debug('读取命令日志状态失败，跳过本次清理', { path, error })
        return null
      })
      if (details) files.push({ path, size: details.size, modifiedAt: details.mtimeMs })
    }
    files.sort((left, right) => right.modifiedAt - left.modifiedAt)
    let bytes = 0
    for (const [index, file] of files.entries()) {
      bytes += file.size
      if (
        index >= MaximumLogFiles ||
        bytes > MaximumDirectoryBytes ||
        Date.now() - file.modifiedAt > RetentionMs
      ) {
        if (!ActiveLogPaths.has(file.path)) await rm(file.path, { force: true })
      }
    }
  })()
    .catch((error) => {
      Log.tag('CommandOutputLog').debug('清理命令日志失败，将在后续执行时重试', {
        directory,
        error,
      })
    })
    .finally(() => PendingPrunes.delete(directory))
  PendingPrunes.set(directory, operation)
  return operation
}

export { CommandOutputLog }
export type { CommandOutputLogOptions }
