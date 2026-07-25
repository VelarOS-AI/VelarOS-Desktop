import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { isNumber, isString, stringifyPretty } from '@velaros-ai/core'
import { logRuntime } from '@velaros-ai/core/logger'
import { app } from 'electron'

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
 * 锁文件：<数据根>/run/velaros.lock，内容为持锁进程的 pid / 版本 / 加锁时刻 ISO 串。
 * 陈锁判定：pid 不存活（process.kill(pid, 0) 抛 ESRCH）或文件不可解析一律视为陈锁并覆盖。
 */

/** 数据根运行期目录名（进程锁等运行时文件的父级）。 */
const RUNTIME_DIR_NAME = 'run'
/** 数据根进程锁文件名。 */
const LOCK_FILE_NAME = 'velaros.lock'

interface DataRootLockRecord {
  /** 持锁进程 PID。 */
  pid: number
  /** 持锁进程的 app 版本。 */
  version: string
  /** 加锁时刻（进程启动附近）的 ISO 时间串。 */
  startedAt: string
}

type DataRootLockAcquisition =
  | { readonly acquired: true }
  | { readonly acquired: false; readonly heldBy: DataRootLockRecord }

class DataRootLock {
  private readonly log = logRuntime.tag('DataRootLock')
  /** 成功持锁后缓存锁文件路径，供退出时释放（退出期不再触碰 PathService）。 */
  private heldLockFilePath: Nullable<string> = null

  /**
   * 申请数据根锁。
   *
   * 无锁或陈锁（持锁进程已死 / 文件不可解析 / 本进程重入）→ 覆盖并持锁，返回 acquired=true；
   * 活进程持锁 → 返回 acquired=false 并附带占用记录，调用方应弹提示并退出，绝不写数据根。
   */
  public acquire(): DataRootLockAcquisition {
    const lockFilePath = this.resolveLockFilePath()
    const existing = this.readLockRecord(lockFilePath)

    if (existing && existing.pid !== process.pid && isProcessAlive(existing.pid))
      return { acquired: false, heldBy: existing }

    this.writeLockRecord(lockFilePath, {
      pid: process.pid,
      version: safeAppVersion(),
      startedAt: new Date().toISOString(),
    })
    this.heldLockFilePath = lockFilePath
    return { acquired: true }
  }

  /** 尽力释放本进程持有的锁；幂等，只删属于本进程的锁，失败仅告警。 */
  public release(): void {
    const lockFilePath = this.heldLockFilePath ?? this.safeResolveLockFilePath()
    if (!lockFilePath) return

    this.heldLockFilePath = null
    try {
      const record = this.readLockRecord(lockFilePath)
      // 只删自己的锁：若已被别的存活进程接管，留给对方，不误删。
      if (record && record.pid !== process.pid) return
      rmSync(lockFilePath, { force: true })
    } catch (error) {
      this.log.warn('failed to release data root lock', { error })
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

  private safeResolveLockFilePath(): Nullable<string> {
    try {
      return this.resolveLockFilePath()
    } catch {
      // arch-guard:silent-catch-ok safe 前缀语义：锁路径解析失败按无锁处理，调用方兜底
      return null
    }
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
      }
    } catch (error) {
      // 不可解析的锁文件按陈锁处理（允许覆盖），避免坏文件永久锁死数据根。
      this.log.warn('data root lock file unreadable, treating as stale', { error })
      return null
    }
  }

  private writeLockRecord(lockFilePath: string, record: DataRootLockRecord): void {
    writeFileSync(lockFilePath, `${stringifyPretty(record)}\n`, 'utf8')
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
export type { DataRootLock, DataRootLockAcquisition, DataRootLockRecord }
