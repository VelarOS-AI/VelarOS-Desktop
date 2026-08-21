/**
 * Task-level execution ledger storage.
 *
 * The ledger is long-lived task memory. It is intentionally separate from per-run
 * transcripts: transcripts are detailed replay data, while this file is compact
 * context injected before the next scheduled run.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { storagePathService } from '../../../../main/storage/core/PathService'

const log = Log.tag('ScheduledTaskLedgerStore')

export interface ScheduledTaskLedgerStore {
  load(taskId: string): Nullable<string>
  save(taskId: string, content: string): void
  delete(taskId: string): void
}

export class ScheduledTaskLedgerFileStore implements ScheduledTaskLedgerStore {
  public load(taskId: string): Nullable<string> {
    try {
      const path = storagePathService.getScheduledTaskLedgerPath(taskId)
      if (!existsSync(path)) return null
      return readFileSync(path, 'utf8')
    } catch (error) {
      log.warn('读取定时任务执行账本失败', { taskId, error: AppError.getMessage(error) })
      return null
    }
  }

  public save(taskId: string, content: string): void {
    try {
      const path = storagePathService.getScheduledTaskLedgerPath(taskId)
      const dir = dirname(path)
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      writeFileSync(path, content, 'utf8')
    } catch (error) {
      log.warn('写入定时任务执行账本失败', { taskId, error: AppError.getMessage(error) })
    }
  }

  public delete(taskId: string): void {
    try {
      const path = storagePathService.getScheduledTaskLedgerPath(taskId)
      rmSync(dirname(path), { recursive: true, force: true })
    } catch (error) {
      log.warn('删除定时任务执行账本失败', { taskId, error: AppError.getMessage(error) })
    }
  }
}
