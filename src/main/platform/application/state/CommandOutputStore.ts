import { randomUUID } from 'node:crypto'
import { open, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { StringDecoder } from 'node:string_decoder'

import { Log } from '@velaros-ai/core'
import { userFacingError } from '@shared/errors/UserFacingError'

import { CommandOutputLog, type CommandOutputLogApi } from './CommandOutputLog'
import type { CommandOutputLogOptions } from '../../domain/rules/CommandsRules'

const MaximumLogBytes = 8 * 1024 * 1024
const MaximumDirectoryBytes = 64 * 1024 * 1024
const MaximumLogFiles = 100
const MaximumActiveLogs = 32
const RetentionMs = 7 * 24 * 60 * 60 * 1_000
const log = Log.tag('CommandOutputStore')

/** Desktop 输出产物的所有者，持有活动写入器、保留期清理与关闭回执。 */
export interface CommandOutputStoreApi {
  open(options: CommandOutputLogOptions): CommandOutputLogApi
  readTail(path: string, maxBytes: number): Promise<Nullable<string>>
  close(): Promise<void>
}

export class CommandOutputStore implements CommandOutputStoreApi {
  private readonly active = new Map<string, CommandOutputLogApi>()
  private readonly pruning = new Map<string, Promise<void>>()
  private closing?: Promise<void>

  open(options: CommandOutputLogOptions): CommandOutputLogApi {
    if (this.closing)
      throw userFacingError('ABORTED', '命令输出服务已关闭。', {
        key: 'errors.commandLifecycle.outputClosed',
      })
    if (this.active.size >= MaximumActiveLogs)
      throw userFacingError('PLATFORM', '同时运行的命令已达到输出采集上限。', {
        key: 'errors.commandLifecycle.outputCapacity',
      })
    const path = resolve(
      options.path ??
        join(options.directory ?? tmpdir(), `${options.prefix}-${Date.now()}-${randomUUID()}.log`)
    )
    if (this.active.has(path))
      throw userFacingError('CONFLICT', '命令输出文件正在使用中。', {
        key: 'errors.commandLifecycle.outputInUse',
      })
    const maximumBytes = Number.isFinite(options.maxBytes)
      ? Math.max(1, Math.min(Math.floor(options.maxBytes!), MaximumLogBytes))
      : MaximumLogBytes
    const output = new CommandOutputLog(path, maximumBytes)
    this.active.set(path, output)
    void output.closed.then(() => {
      this.active.delete(path)
      if (!this.closing) void this.prune(dirname(path))
    })
    void this.prune(dirname(path))
    return output
  }

  /** 按字节上限读取日志尾部，跳过被截断的 UTF-8 首尾字符。 */
  async readTail(path: string, maxBytes: number): Promise<Nullable<string>> {
    if (!Number.isFinite(maxBytes) || maxBytes < 1) return null
    const handle = await open(path, 'r').catch((error) => {
      log.debug('打开命令日志失败，使用持久预览', { path, error })
      return null
    })
    if (!handle) return null
    try {
      const details = await handle.stat()
      const bytes = Math.min(details.size, Math.floor(maxBytes), MaximumLogBytes)
      if (bytes <= 0) return null
      const position = Math.max(details.size - bytes, 0)
      const buffer = Buffer.alloc(bytes)
      const { bytesRead } = await handle.read(buffer, 0, bytes, position)
      let start = 0
      if (position > 0) {
        while (start < bytesRead && (buffer[start]! & 0xc0) === 0x80) start += 1
      }
      return new StringDecoder('utf8').write(buffer.subarray(start, bytesRead)).trim() || null
    } catch (error) {
      log.debug('读取命令日志失败，使用持久预览', { path, error })
      return null
    } finally {
      await handle.close().catch((error) => log.debug('关闭命令日志失败', { path, error }))
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing
    const completion = Promise.withResolvers<void>()
    this.closing = completion.promise
    void (async () => {
      await Promise.all([...this.active.values()].map((output) => output.close()))
      await Promise.all(this.pruning.values())
    })().then(completion.resolve, completion.reject)
    return completion.promise
  }

  /** 只清理命令执行器命名的已关闭日志；每个目录同一时刻只有一轮清理。 */
  private prune(directory: string): Promise<void> {
    const pending = this.pruning.get(directory)
    if (pending) return pending
    const operation = (async () => {
      const entries = await readdir(directory, { withFileTypes: true })
      const files: Array<{ path: string; size: number; modifiedAt: number }> = []
      for (const entry of entries) {
        if (
          !entry.isFile() ||
          !/^vela-(?:system-)?(?:command|bg|console)-.*\.log$/u.test(entry.name)
        )
          continue
        const path = join(directory, entry.name)
        if (this.active.has(path)) continue
        const details = await stat(path).catch((error) => {
          log.debug('读取命令日志状态失败，跳过本次清理', { path, error })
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
          if (!this.active.has(file.path)) await rm(file.path, { force: true })
        }
      }
    })()
      .catch((error) => {
        log.debug('清理命令日志失败，将在后续执行时重试', { directory, error })
      })
      .finally(() => this.pruning.delete(directory))
    this.pruning.set(directory, operation)
    return operation
  }
}
