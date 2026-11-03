import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { logRuntime } from '@velaros-ai/velaros/core/logger'
import {
  createExclusiveSqliteLock,
  type ExclusiveSqliteLockApi,
  type ExclusiveSqliteLockConnection,
} from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { parseLockRecord } from '../../domain/rules/StorageRules'
import type { DataRootLockAcquisition, DataRootLockRecord } from '../../domain/types/StorageTypes'

interface DataRootLockOptions {
  dataRoot(): string
  version(): string
  /** 零等待打开的独立连接；业务数据不能放入这份锁库。 */
  openConnection(path: string): ExclusiveSqliteLockConnection
}

/** 数据根单写者；SQLite 锁库保持稳定，元数据记录本次持锁身份。 */
interface DataRootLockApi {
  acquire(): DataRootLockAcquisition
  /** 尽力释放；失败保留连接以供退出钩子重试。 */
  release(): void
}

class DataRootLock implements DataRootLockApi {
  private readonly log = logRuntime.tag('DataRootLock')
  private readonly lock: ExclusiveSqliteLockApi
  private heldRecord?: DataRootLockRecord
  private metadataPath?: string

  public constructor(private readonly options: DataRootLockOptions) {
    this.lock = createExclusiveSqliteLock(() => {
      const directory = join(options.dataRoot(), 'run')
      mkdirSync(directory, { recursive: true })
      this.metadataPath = join(directory, 'velaros.lock')
      return options.openConnection(join(directory, 'velaros-lock.sqlite'))
    })
  }

  public acquire(): DataRootLockAcquisition {
    if (this.heldRecord) return { acquired: true }
    if (!this.lock.acquire()) {
      const record = this.readLockRecord()
      return {
        acquired: false,
        heldBy: record && this.isProcessAlive(record.pid) ? record : { unknown: true },
      }
    }
    try {
      const record = {
        pid: process.pid,
        version: this.options.version(),
        startedAt: new Date().toISOString(),
        ownerId: randomUUID(),
      }
      writeJsonFileAtomicallySync(this.metadataPath!, record)
      this.heldRecord = record
      return { acquired: true }
    } catch (error) {
      try {
        this.lock.release()
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Data root lock metadata and cleanup failed'
        )
      }
      throw error
    }
  }

  public release(): void {
    try {
      const record = this.heldRecord && this.readLockRecord()
      if (record?.ownerId === this.heldRecord?.ownerId && record?.pid === process.pid)
        rmSync(this.metadataPath!, { force: true })
    } catch (error) {
      this.log.warn('failed to remove data root lock metadata', { error })
    } finally {
      try {
        this.lock.release()
        this.heldRecord = undefined
        this.metadataPath = undefined
      } catch (error) {
        this.log.warn('failed to close data root lock connection', { error })
      }
    }
  }

  private readLockRecord(): Nullable<DataRootLockRecord> {
    if (!this.metadataPath) return null
    try {
      return parseLockRecord(JSON.parse(readFileSync(this.metadataPath, 'utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        this.log.warn('data root lock holder metadata unreadable', { error })
      return null
    }
  }

  private isProcessAlive(pid: number): boolean {
    try {
      process.kill(pid, 0)
      return true
    } catch (error) {
      this.log.debug('data root lock holder probe failed', { pid, error })
      return (error as NodeJS.ErrnoException).code === 'EPERM'
    }
  }
}

/** 创建数据根锁；原生连接与应用版本由启动组装注入。 */
export function createDataRootLock(options: DataRootLockOptions): DataRootLockApi {
  return new DataRootLock(options)
}
