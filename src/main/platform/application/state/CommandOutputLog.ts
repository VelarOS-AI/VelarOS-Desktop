import { createWriteStream, type WriteStream } from 'node:fs'
import { StringDecoder } from 'node:string_decoder'

import { TimerScope } from '@velaros-ai/core/utils/TimerScope'
import type { ShellCommandOutputCapture } from '@velaros-ai/velaros/shell'
import { userFacingError } from '@shared/errors/UserFacingError'

const MaximumQueueBytes = 256 * 1024

/** 一条命令的有界日志；关闭回执表示文件描述符已释放，采集账目已确定。 */
export interface CommandOutputLogApi {
  readonly path: string
  readonly closed: Promise<Nullable<string>>
  append(text: string): void
  capture(decodeErrors?: number): ShellCommandOutputCapture
  close(): Promise<Nullable<string>>
}

export class CommandOutputLog implements CommandOutputLogApi {
  readonly closed: Promise<Nullable<string>>
  private readonly stream: WriteStream
  private readonly finishClose: (path: Nullable<string>) => void
  private readonly timers = new TimerScope({ name: 'CommandOutputLog' })
  private readonly queue: Buffer[] = []
  private pendingBytes = 0
  private reservedBytes = 0
  private totalBytes = 0
  private storedBytes = 0
  private limited = false
  private writing = false
  private closing = false
  private finished = false
  private failure?: string

  constructor(
    readonly path: string,
    private readonly maximumBytes: number
  ) {
    const completion = Promise.withResolvers<Nullable<string>>()
    this.closed = completion.promise
    this.finishClose = completion.resolve
    this.stream = createWriteStream(path, { flags: 'wx', highWaterMark: 64 * 1024 })
    this.stream.on('error', (error) => this.fail(error))
    this.stream.once('close', () => {
      this.finished = true
      this.timers.dispose()
      this.finishClose(this.failure && this.storedBytes === 0 ? null : this.path)
    })
  }

  append(text: string): void {
    if (!text || this.closing || this.finished) return
    const bytes = Buffer.byteLength(text)
    this.totalBytes += bytes
    if (this.failure || this.limited) return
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

  capture(decodeErrors = 0): ShellCommandOutputCapture {
    const capture: ShellCommandOutputCapture = {
      status: this.failure ? 'failed' : this.limited ? 'truncated' : 'complete',
      encoding: 'utf-8',
      totalBytes: this.totalBytes,
      storedBytes: this.storedBytes,
      omittedBytes: Math.max(0, this.totalBytes - this.storedBytes - this.pendingBytes),
      decodeErrors,
    }
    if (this.failure) capture.error = this.failure
    return capture
  }

  close(): Promise<Nullable<string>> {
    if (this.closing || this.finished) return this.closed
    this.closing = true
    this.timers.after(
      2_000,
      () => {
        this.fail(
          userFacingError('TIMEOUT', '命令日志写入超时。', {
            key: 'errors.commandLifecycle.outputTimeout',
          })
        )
      },
      { label: 'close-output-log-deadline' }
    )
    this.pump()
    return this.closed
  }

  private fail(error: Error): void {
    this.failure ??= error.message
    this.queue.length = 0
    this.pendingBytes = 0
    // 失败和超时都等 close 事件；不能在文件仍打开时释放活动登记或返回成功收尾。
    this.stream.destroy()
  }

  private pump(): void {
    if (this.writing || this.failure || this.finished) return
    const chunk = this.queue.shift()
    if (!chunk) {
      if (this.closing) this.stream.end()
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
