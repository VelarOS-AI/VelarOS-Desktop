import { readFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'

import { historyWriteError } from '../../domain/rules/HistoryTimeline'
import { parseWorkerThreadDetail } from '../../domain/rules/HistoryWorkerThreads'
import type {
  SessionSavePlan,
  StoredWorkerThreadDetailFile,
  WorkerThreadRef,
} from '../../domain/types/HistoryTypes'
import type { SnapshotWriteBatchApi } from '../../infrastructure/storage/SnapshotWriteBatch'
import { getWorkerThreadDetailPath, hashJson } from '../../utils/history'

/** 子线程正文只按内容身份读写，摘要与详情引用都由唯一 manifest 发布。 */
export class WorkerThreadFiles {
  public async load(
    dir: string,
    sessionId: string,
    ref: WorkerThreadRef
  ): Promise<StoredWorkerThreadDetailFile> {
    const path = getWorkerThreadDetailPath(dir, ref.detailRef)
    try {
      return parseWorkerThreadDetail(
        await readFile(path),
        ref.sourceSessionId ?? sessionId,
        ref.threadId,
        ref.detailRef
      )
    } catch (error) {
      throw historyWriteError(path, error)
    }
  }

  public loadSync(
    dir: string,
    sessionId: string,
    ref: WorkerThreadRef
  ): StoredWorkerThreadDetailFile {
    const path = getWorkerThreadDetailPath(dir, ref.detailRef)
    try {
      return parseWorkerThreadDetail(
        readFileSync(path),
        ref.sourceSessionId ?? sessionId,
        ref.threadId,
        ref.detailRef
      )
    } catch (error) {
      throw historyWriteError(path, error)
    }
  }

  public async prepare(
    dir: string,
    plan: SessionSavePlan,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    await batch.prepareAll(
      [...plan.workerDetails.values()].map((detail) =>
        batch.stageImmutable(getWorkerThreadDetailPath(dir, hashJson(detail)), detail)
      )
    )
  }

  public prepareSync(dir: string, plan: SessionSavePlan, batch: SnapshotWriteBatchApi): void {
    for (const detail of plan.workerDetails.values())
      batch.stageImmutableSync(getWorkerThreadDetailPath(dir, hashJson(detail)), detail)
  }
}
