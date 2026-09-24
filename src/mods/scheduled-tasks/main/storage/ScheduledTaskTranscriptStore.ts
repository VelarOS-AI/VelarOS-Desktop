/**
 * 定时任务运行 transcript 的单文件持久化。
 *
 * 每次运行的完整执行流（文本 / 思考 / 工具调用+结果）写到一个文件：
 * `<storage>/scheduled-task-runs/<runId>.json`。读取由 IPC 暴露给 renderer 做回放。
 *
 * 保留策略与运行历史一致：删除不在保留集合里的孤儿 transcript 文件，避免无限增长。
 * 所有文件 IO 都被兜底——transcript 是诊断/回放用途，绝不能让它的失败影响调度 tick。
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'

import { Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { writeJsonFileAtomicallySync } from '@velaros-ai/core/utils/FilePersistence'

import type { ScheduledTaskRunTranscript } from '@velaros/ipc'

import { storagePathService } from '../../../../main/platform/bootstrap/assembly/SharedResources'
import type { StorageCommitReceipt } from '../../../../main/platform/domain/types/StorageTypes'
import { parseScheduledTaskRunStatus } from '../runtime/ScheduledTaskRunState'

const log = Log.tag('ScheduledTaskTranscriptStore')

/**
 * transcript 存储接口。服务/runner 只依赖它，便于单测用内存假实现替换
 * （文件 IO 在 bun test 下可用，但接口化让 runner 单测更纯净）。
 */
export interface ScheduledTaskTranscriptStore {
  /** 写入（覆盖）一次运行的 transcript。 */
  save(transcript: ScheduledTaskRunTranscript): StorageCommitReceipt
  /** 读取一次运行的 transcript；不存在或损坏返回 null。 */
  load(runId: string): Nullable<ScheduledTaskRunTranscript>
  /** 删除一次运行的 transcript 文件。 */
  delete(runId: string): void
  /** 删除不在 keepRunIds 集合里的孤儿 transcript，保持与运行历史保留集合一致。 */
  prune(keepRunIds: Set<string>): void
}

/** 文件后端实现。路径由 {@link storagePathService} 统一生成。 */
export class ScheduledTaskTranscriptFileStore implements ScheduledTaskTranscriptStore {
  public save(transcript: ScheduledTaskRunTranscript): StorageCommitReceipt {
    try {
      const path = storagePathService.getScheduledTaskRunTranscriptPath(transcript.runId)
      const dir = dirname(path)
      if (!existsSync(dir)) mkdirSync(dir, { recursive: true })
      writeJsonFileAtomicallySync(path, transcript)
      return { status: 'committed' }
    } catch (error) {
      log.warn('写入定时任务 transcript 失败', {
        runId: transcript.runId,
        error: AppError.getMessage(error),
      })
      return { status: 'not-committed', reason: 'write-failed' }
    }
  }

  public load(runId: string): Nullable<ScheduledTaskRunTranscript> {
    try {
      const path = storagePathService.getScheduledTaskRunTranscriptPath(runId)
      if (!existsSync(path)) return null
      const raw = readFileSync(path, 'utf8')
      const parsed = JSON.parse(raw) as ScheduledTaskRunTranscript
      if (parsed.version !== 1 || parsed.runId !== runId) return null
      return {
        ...parsed,
        status: parseScheduledTaskRunStatus(parsed.status) ?? 'failed',
        detail: parsed.detail ?? (String(parsed.status) === 'aborted' ? '该运行已终止。' : null),
      }
    } catch (error) {
      log.warn('读取定时任务 transcript 失败', { runId, error: AppError.getMessage(error) })
      return null
    }
  }

  public delete(runId: string): void {
    try {
      const path = storagePathService.getScheduledTaskRunTranscriptPath(runId)
      if (existsSync(path)) rmSync(path, { force: true })
    } catch (error) {
      log.warn('删除定时任务 transcript 失败', { runId, error: AppError.getMessage(error) })
    }
  }

  public prune(keepRunIds: Set<string>): void {
    try {
      const dir = storagePathService.getScheduledTaskRunsDir()
      if (!existsSync(dir)) return
      for (const entry of readdirSync(dir)) {
        if (!entry.endsWith('.json')) continue
        const runId = entry.slice(0, -'.json'.length)
        if (keepRunIds.has(runId)) continue
        try {
          rmSync(storagePathService.getScheduledTaskRunTranscriptPath(runId), { force: true })
        } catch {
          // arch-guard:silent-catch-ok 单个文件删除失败不影响其余清理。
        }
      }
    } catch (error) {
      log.warn('清理定时任务 transcript 失败', { error: AppError.getMessage(error) })
    }
  }
}
