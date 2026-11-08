import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import { isEmpty } from '@velaros-ai/velaros/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'

import { historyWriteError } from '../../domain/rules/HistoryTimeline'
import {
  parseWorkerThreadDetail,
  parseWorkerThreadSummaries,
} from '../../domain/rules/HistoryWorkerThreads'
import type {
  StoredWorkerThread,
  StoredWorkerThreadDetailFile,
  StoredWorkerThreadsFile,
} from '../../domain/types/HistoryTypes'
import type { SnapshotWriteBatchApi } from '../../infrastructure/storage/SnapshotWriteBatch'
import {
  getWorkerThreadDetailPath,
  getWorkerThreadDetailsDir,
  getWorkerThreadsPathInDir,
  isMissingHistoryPath,
  unreferencedJsonFiles,
  workerThreadDetailFileName,
} from '../../utils/history'

/** 保留同次索引读取的真实摘要和详情，二者独立参与增量比较。 */
interface WorkerThreadFileState {
  summaries: StoredWorkerThread[]
  details: StoredWorkerThread[]
}

/** worker 摘要和明细文件的异步/同步读写由同一所有者保持格式一致。 */
export class WorkerThreadFiles {
  public async loadWorkerThreadSummariesFromPath(
    path: string,
    sessionId: string
  ): Promise<StoredWorkerThread[]> {
    try {
      return parseWorkerThreadSummaries(await readFile(path, 'utf-8'), sessionId)
    } catch (error) {
      if (isMissingHistoryPath(error)) {
        const details = await readdir(getWorkerThreadDetailsDir(dirname(path))).catch(
          (failure: unknown) => {
            if (isMissingHistoryPath(failure)) return []
            throw historyWriteError(path, failure)
          }
        )
        if (isEmpty(details)) return []
      }
      throw historyWriteError(path, error)
    }
  }

  public loadWorkerThreadSummariesFromPathSync(
    path: string,
    sessionId: string
  ): StoredWorkerThread[] {
    try {
      return parseWorkerThreadSummaries(readFileSync(path, 'utf-8'), sessionId)
    } catch (error) {
      if (isMissingHistoryPath(error)) {
        const detailDir = getWorkerThreadDetailsDir(dirname(path))
        if (!existsSync(detailDir) || isEmpty(readdirSync(detailDir))) return []
      }
      throw historyWriteError(path, error)
    }
  }

  public async loadWorkerThreadDetailFromPath(
    path: string,
    sessionId: string,
    threadId: string
  ): Promise<StoredWorkerThread> {
    try {
      return parseWorkerThreadDetail(await readFile(path, 'utf-8'), sessionId, threadId)
    } catch (error) {
      throw historyWriteError(path, error)
    }
  }

  private loadWorkerThreadDetailFromPathSync(
    path: string,
    sessionId: string,
    threadId: string
  ): StoredWorkerThread {
    try {
      return parseWorkerThreadDetail(readFileSync(path, 'utf-8'), sessionId, threadId)
    } catch (error) {
      throw historyWriteError(path, error)
    }
  }

  public async loadWorkerThreadState(
    sessionDir: string,
    sessionId: string
  ): Promise<WorkerThreadFileState> {
    const summaries = await this.loadWorkerThreadSummariesFromPath(
      getWorkerThreadsPathInDir(sessionDir),
      sessionId
    )
    const details = await Promise.all(
      summaries.map((summary) =>
        this.loadWorkerThreadDetailFromPath(
          getWorkerThreadDetailPath(sessionDir, summary.threadId),
          sessionId,
          summary.threadId
        )
      )
    )
    return { summaries, details }
  }

  public loadWorkerThreadStateSync(sessionDir: string, sessionId: string): WorkerThreadFileState {
    const summaries = this.loadWorkerThreadSummariesFromPathSync(
      getWorkerThreadsPathInDir(sessionDir),
      sessionId
    )
    const details = summaries.map((summary) =>
      this.loadWorkerThreadDetailFromPathSync(
        getWorkerThreadDetailPath(sessionDir, summary.threadId),
        sessionId,
        summary.threadId
      )
    )
    return { summaries, details }
  }

  public async writeWorkerThreadsFile(
    path: string,
    sessionId: string,
    workerThreads: StoredWorkerThread[],
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    await batch.stageJson(
      path,
      {
        version: 1,
        sessionId,
        workerThreads,
      } satisfies StoredWorkerThreadsFile,
      { trailingNewline: true }
    )
  }

  public writeWorkerThreadsFileSync(
    path: string,
    sessionId: string,
    workerThreads: StoredWorkerThread[]
  ): void {
    writeJsonFileAtomicallySync(
      path,
      {
        version: 1,
        sessionId,
        workerThreads,
      } satisfies StoredWorkerThreadsFile,
      { trailingNewline: true }
    )
  }

  public async writeWorkerThreadDetailFiles(
    sessionDir: string,
    sessionId: string,
    workerThreads: StoredWorkerThread[],
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    const detailDir = getWorkerThreadDetailsDir(sessionDir)
    if (isEmpty(workerThreads)) {
      batch.remove(detailDir, true)
      return
    }

    const referenced = new Set<string>()
    await batch.prepareAll(
      workerThreads.map(async (thread) => {
        const threadId = thread.threadId

        referenced.add(workerThreadDetailFileName(threadId))
        await batch.stageJson(
          getWorkerThreadDetailPath(sessionDir, threadId),
          {
            version: 1,
            sessionId,
            threadId,
            workerThread: thread,
          } satisfies StoredWorkerThreadDetailFile,
          { trailingNewline: true }
        )
      })
    )
    await this.deleteUnreferencedWorkerThreadDetailFiles(detailDir, referenced, batch)
  }

  public writeWorkerThreadDetailFilesSync(
    sessionDir: string,
    sessionId: string,
    workerThreads: StoredWorkerThread[]
  ): void {
    const detailDir = getWorkerThreadDetailsDir(sessionDir)
    if (isEmpty(workerThreads)) {
      rmSync(detailDir, { recursive: true, force: true })
      return
    }

    const referenced = new Set<string>()
    for (const thread of workerThreads) {
      const threadId = thread.threadId

      referenced.add(workerThreadDetailFileName(threadId))
      writeJsonFileAtomicallySync(
        getWorkerThreadDetailPath(sessionDir, threadId),
        {
          version: 1,
          sessionId,
          threadId,
          workerThread: thread,
        } satisfies StoredWorkerThreadDetailFile,
        { trailingNewline: true }
      )
    }
    this.deleteUnreferencedWorkerThreadDetailFilesSync(detailDir, referenced)
  }

  private async deleteUnreferencedWorkerThreadDetailFiles(
    detailDir: string,
    referenced: Set<string>,
    batch: SnapshotWriteBatchApi
  ): Promise<void> {
    const names = await readdir(detailDir).catch((error: unknown) => {
      if (isMissingHistoryPath(error)) return []
      throw error
    })
    for (const name of unreferencedJsonFiles(names, referenced)) batch.remove(join(detailDir, name))
  }

  private deleteUnreferencedWorkerThreadDetailFilesSync(
    detailDir: string,
    referenced: Set<string>
  ): void {
    if (!existsSync(detailDir)) return
    for (const name of unreferencedJsonFiles(readdirSync(detailDir), referenced))
      rmSync(join(detailDir, name), { force: true })
  }
}
