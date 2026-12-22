import { randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { lstat, open, readFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { Log } from '@velaros-ai/velaros/core'
import {
  writeFileOnce,
  writeFileOnceSync,
  writeJsonFileAtomically,
  writeJsonFileAtomicallySync,
} from '@velaros-ai/velaros/core/utils/FilePersistence'

import { userFacingError } from '@shared/UserFacingError'

/** 同一 lane 准备不可变对象，最后的小同步段只发布可变根并完成其真实屏障。 */
export interface SnapshotWriteBatchApi {
  prepareAll(operations: Array<Promise<unknown>>): Promise<void>
  stageJson(
    destination: string,
    payload: unknown,
    options?: { trailingNewline?: boolean }
  ): Promise<void>
  stageJsonSync(destination: string, payload: unknown): void
  stageImmutable(destination: string, payload: unknown): Promise<void>
  stageImmutableSync(destination: string, payload: unknown): void
  prepareReferences(directory: string, references: ReadonlySet<string>): Promise<void>
  prepareReferencesSync(directory: string, references: ReadonlySet<string>): void
  confirmJson(destination: string, payload: unknown): void
  afterCommit(callback: () => void): void
}

export class SnapshotWriteBatch implements SnapshotWriteBatchApi {
  private readonly files: Array<{ temporary: string; destination: string }> = []
  private readonly confirmations: Array<{ destination: string; raw: string }> = []
  private readonly failures: unknown[] = []
  private readonly committed: Array<() => void> = []

  public async prepareAll(operations: Array<Promise<unknown>>): Promise<void> {
    const results = await Promise.allSettled(operations)
    for (const result of results) if (result.status === 'rejected') throw result.reason
  }

  public async stageJson(
    destination: string,
    payload: unknown,
    options: { trailingNewline?: boolean } = {}
  ): Promise<void> {
    const temporary = `${destination}.${randomUUID()}.pending`
    this.files.push({ temporary, destination })
    try {
      await writeJsonFileAtomically(temporary, payload, options)
      // @arch-guard:suspend code-style/require-error-logging 理由：暂存错误在统一提交出口向原调用方抛出。
    } catch (error) {
      this.failures.push(error)
    }
  }

  public stageJsonSync(destination: string, payload: unknown): void {
    const temporary = `${destination}.${randomUUID()}.pending`
    this.files.push({ temporary, destination })
    writeJsonFileAtomicallySync(temporary, payload)
  }

  public async stageImmutable(destination: string, payload: unknown): Promise<void> {
    const raw = JSON.stringify(payload)
    try {
      const existing = await readFile(destination)
      if (!(await lstat(destination)).isFile() || !existing.equals(Buffer.from(raw)))
        throw userFacingError(
          'STORAGE_READ_FAILED',
          '不可变会话对象与内容身份不一致。',
          { key: 'errors.storage.historyUnavailable' },
          { context: { path: destination } }
        )
      return
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
    if (!(await writeFileOnce(destination, raw))) {
      if (
        !(await lstat(destination)).isFile() ||
        !(await readFile(destination)).equals(Buffer.from(raw))
      )
        throw userFacingError(
          'STORAGE_READ_FAILED',
          '不可变会话对象与内容身份不一致。',
          { key: 'errors.storage.historyUnavailable' },
          { context: { path: destination } }
        )
    }
  }

  public stageImmutableSync(destination: string, payload: unknown): void {
    const raw = JSON.stringify(payload)
    if (existsSync(destination)) {
      if (!lstatSync(destination).isFile() || !readFileSync(destination).equals(Buffer.from(raw)))
        throw userFacingError(
          'STORAGE_READ_FAILED',
          '不可变会话对象与内容身份不一致。',
          { key: 'errors.storage.historyUnavailable' },
          { context: { path: destination } }
        )
      return
    }
    if (!writeFileOnceSync(destination, raw)) {
      if (!lstatSync(destination).isFile() || !readFileSync(destination).equals(Buffer.from(raw)))
        throw userFacingError(
          'STORAGE_READ_FAILED',
          '不可变会话对象与内容身份不一致。',
          { key: 'errors.storage.historyUnavailable' },
          { context: { path: destination } }
        )
    }
  }

  /** 文件内容由一次写原语刷新；这里确认所有引用存在并刷新实际发布目录，Windows 沿 Core 的目录屏障政策。 */
  public async prepareReferences(
    directory: string,
    references: ReadonlySet<string>
  ): Promise<void> {
    await this.prepareAll(
      [...references].map(async (path) => {
        if (!(await lstat(path)).isFile())
          throw userFacingError(
            'STORAGE_READ_FAILED',
            '会话引用的对象不是普通文件。',
            { key: 'errors.storage.historyUnavailable' },
            { context: { path } }
          )
      })
    )
    if (process.platform === 'win32') return
    for (const path of publicationDirectories(directory, references)) {
      const handle = await open(path, 'r')
      try {
        await handle.sync()
      } finally {
        await handle.close()
      }
    }
  }

  public prepareReferencesSync(directory: string, references: ReadonlySet<string>): void {
    for (const path of references)
      if (!lstatSync(path).isFile())
        throw userFacingError(
          'STORAGE_READ_FAILED',
          '会话引用的对象不是普通文件。',
          { key: 'errors.storage.historyUnavailable' },
          { context: { path } }
        )
    if (process.platform === 'win32') return
    for (const path of publicationDirectories(directory, references)) flushSnapshotPath(path, 'r')
  }

  public confirmJson(destination: string, payload: unknown): void {
    this.confirmations.push({ destination, raw: JSON.stringify(payload) })
  }

  public afterCommit(callback: () => void): void {
    this.committed.push(callback)
  }

  /** 跨存储操作发布前，先确认所有已等待的暂存写入都成功。 */
  public assertPrepared(): void {
    if (this.failures.length > 0) throw this.failures[0]
  }

  public commit(): void {
    this.assertPrepared()
    for (const file of this.files) {
      flushSnapshotPath(file.temporary)
      renameSync(file.temporary, file.destination)
      if (process.platform !== 'win32') flushSnapshotPath(dirname(file.destination), 'r')
    }
    for (const file of this.confirmations) {
      if (!readFileSync(file.destination).equals(Buffer.from(file.raw)))
        throw userFacingError(
          'CONFLICT',
          '确认提交时会话根已改变。',
          { key: 'errors.storage.snapshotChanged' },
          { context: { path: file.destination } }
        )
      flushSnapshotPath(file.destination)
      if (process.platform !== 'win32') flushSnapshotPath(dirname(file.destination), 'r')
    }
    for (const callback of this.committed) callback()
  }

  public dispose(): void {
    for (const file of this.files) {
      try {
        if (existsSync(file.temporary)) rmSync(file.temporary, { force: true })
      } catch (error) {
        Log.tag('SnapshotWriteQueue').warn('快照暂存文件清理失败', { path: file.temporary, error })
      }
    }
  }
}

/** 文件描述符必须真实刷新；Windows 文件以可写句柄执行 FlushFileBuffers，目录仅在 POSIX 调用。 */
function flushSnapshotPath(path: string, flags = 'r+'): void {
  const descriptor = openSync(path, flags)
  try {
    fsyncSync(descriptor)
  } finally {
    closeSync(descriptor)
  }
}

/** 从实际对象目录向会话容器逐层发布，避免把根先落稳而丢掉对象目录项。 */
function publicationDirectories(directory: string, references: ReadonlySet<string>): Set<string> {
  const directories = new Set<string>()
  for (const path of references) {
    let current = dirname(path)
    while (current !== directory) {
      directories.add(current)
      const parent = dirname(current)
      if (parent === current)
        throw userFacingError('INVARIANT', '对象引用不属于本次会话归档。', {
          key: 'errors.storage.stateInvalid',
        })
      current = parent
    }
  }
  directories.add(directory)
  directories.add(dirname(directory))
  directories.add(dirname(dirname(directory)))
  return directories
}
