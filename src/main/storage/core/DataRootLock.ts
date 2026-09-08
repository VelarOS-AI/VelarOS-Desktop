import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { isNumber, isString } from '@velaros-ai/core'
import { logRuntime } from '@velaros-ai/core/logger'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'
import { app } from 'electron'

import { openDataRootLockConnection, type DataRootLockConnection } from './DataRootLockConnection'
import { storagePathService } from './PathService'

/**
 * 数据根进程锁。
 *
 * 约束：同一时刻只允许一个进程写入数据根目录（vela.sqlite 单连接、folders.json 整快照
 * last-write-wins、迁移器首开同步跑均无并发保护，双写者会打碎磁盘状态）。
 *
 * 与 Electron 单实例锁（{@link SingleInstanceGuard}）语义独立：单实例锁只拦「同一个 app」
 * 被双开；本锁拦「任何进程」共享同一数据根——为未来 kernel serve 独立进程与 Desktop 同机
 * 共存铺路，因此约定与文件形态收敛在此模块，供其他进程复用。
 *
 * 真锁：独立的 run/velaros-lock.sqlite 连接持有 rollback-journal 模式 BEGIN EXCLUSIVE。
 * 此文件永不删除或替换；锁由操作系统在连接关闭或进程退出时释放，不使用心跳过期抢锁。
 * velaros.lock 仅记录持锁者信息及兼容已运行的旧版本，必须在取得真锁后才可更新。
 * 同时冷启动的无等待竞争可能双方安全拒绝；竞争结束后重新启动即可申请，无过期抢锁。
 * 旧版本若恰在元数据首次写入前并行启动，仍不遵守新锁；跨版本切换必须先退出旧进程。
 */

/** 数据根运行期目录名（进程锁等运行时文件的父级）。 */
const RUNTIME_DIR_NAME = 'run'
/** 数据根进程锁文件名。 */
const LOCK_FILE_NAME = 'velaros.lock'
const LOCK_DATABASE_NAME = 'velaros-lock.sqlite'

interface DataRootLockRecord {
  /** 持锁进程 PID。 */
  pid: number
  /** 持锁进程的 app 版本。 */
  version: string
  /** 加锁时刻（进程启动附近）的 ISO 时间串。 */
  startedAt: string
  /** 本次获取的身份，防止退出时删除其它所有者的元数据。旧记录可缺省。 */
  ownerId?: string
}

type DataRootLockHolder = DataRootLockRecord | { readonly unknown: true }

type DataRootLockAcquisition =
  { readonly acquired: true } | { readonly acquired: false; readonly heldBy: DataRootLockHolder }

class DataRootLock {
  private readonly log = logRuntime.tag('DataRootLock')
  /** 成功持锁后缓存锁文件路径，供退出时释放（退出期不再触碰 PathService）。 */
  private heldLockFilePath: Nullable<string> = null
  private heldDatabase: Nullable<DataRootLockConnection> = null
  private heldOwnerId: Nullable<string> = null

  /**
   * 申请数据根锁。
   *
   * 先取得 SQLite 排他事务，再检查旧版本持锁者并记录本次身份。
   * 忙锁始终拒绝；元数据尚未写入时返回未知持锁者，不把初始化窗口解释成陈锁。
   */
  public acquire(): DataRootLockAcquisition {
    if (this.heldDatabase) return { acquired: true }
    const lockFilePath = this.resolveLockFilePath()
    let database: Nullable<DataRootLockConnection> = null
    try {
      database = openDataRootLockConnection(join(dirname(lockFilePath), LOCK_DATABASE_NAME))
      database.exec('PRAGMA journal_mode = DELETE')
      database.exec('BEGIN EXCLUSIVE')
      const existing = this.readLockRecord(lockFilePath)
      if (existing && existing.pid !== process.pid && isProcessAlive(existing.pid)) {
        database.close()
        return { acquired: false, heldBy: existing }
      }
      const ownerId = randomUUID()
      this.writeLockRecord(lockFilePath, {
        pid: process.pid, version: safeAppVersion(), startedAt: new Date().toISOString(), ownerId,
      })
      this.heldDatabase = database
      this.heldLockFilePath = lockFilePath
      this.heldOwnerId = ownerId
      return { acquired: true }
    } catch (error) {
      if (database?.open) database.close()
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED') {
        const existing = this.readLockRecord(lockFilePath)
        return {
          acquired: false,
          heldBy: existing && isProcessAlive(existing.pid) ? existing : { unknown: true },
        }
      }
      // 锁库损坏、权限或磁盘错误不能解释为无锁，调用方必须停止启动。
      throw error
    }
  }

  /** 尽力释放本进程持有的锁；幂等，只删属于本进程的锁，失败仅告警。 */
  public release(): void {
    const lockFilePath = this.heldLockFilePath
    const database = this.heldDatabase
    if (!lockFilePath || !database) return
    try {
      const record = this.readLockRecord(lockFilePath)
      if (record?.pid === process.pid && record.ownerId === this.heldOwnerId)
        rmSync(lockFilePath, { force: true })
    } catch (error) {
      this.log.warn('failed to release data root lock', { error })
    } finally {
      try {
        database.close()
        this.heldDatabase = null
        this.heldLockFilePath = null
        this.heldOwnerId = null
      } catch (error) {
        // 保留连接引用以便下一次退出钩子重试；关闭失败时仍不能放行第二个写者。
        this.log.warn('failed to close data root lock connection', { error })
      }
    }
  }

  /** 拼接锁文件路径并确保 run/ 目录存在。 */
  private resolveLockFilePath(): string {
    const runtimeDir = join(storagePathService.getDataRootDir(), RUNTIME_DIR_NAME)
    if (!existsSync(runtimeDir)) {
      mkdirSync(runtimeDir, { recursive: true })
    }
    return join(runtimeDir, LOCK_FILE_NAME)
  }

  private readLockRecord(lockFilePath: string): Nullable<DataRootLockRecord> {
    if (!existsSync(lockFilePath)) return null

    try {
      const parsed = JSON.parse(readFileSync(lockFilePath, 'utf8')) as Record<string, unknown>
      const pid = parsed.pid
      if (!isNumber(pid) || !Number.isInteger(pid)) return null

      return {
        pid,
        version: isString(parsed.version) ? parsed.version : 'unknown',
        startedAt: isString(parsed.startedAt) ? parsed.startedAt : 'unknown',
        ownerId: isString(parsed.ownerId) ? parsed.ownerId : undefined,
      }
    } catch (error) {
      // 元数据不可用不代表真锁可用；只有取得 SQLite 排他锁的一方才有权重新写入。
      this.log.warn('data root lock holder metadata unreadable', { error })
      return null
    }
  }

  private writeLockRecord(lockFilePath: string, record: DataRootLockRecord): void {
    writeJsonFileAtomicallySync(lockFilePath, record)
  }
}

/** process.kill(pid, 0) 探活：ESRCH=进程不存在(死)；EPERM=进程存在但无权限(活)。 */
function isProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function safeAppVersion(): string {
  try {
    return app.getVersion()
  } catch {
    // arch-guard:silent-catch-ok app.getVersion 在早期启动阶段可能不可用，unknown 是显式缺省
    return 'unknown'
  }
}

export const dataRootLock = new DataRootLock()
export type { DataRootLock, DataRootLockHolder }
