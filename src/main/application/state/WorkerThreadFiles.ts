import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'

import { isEmpty, Log, toNullable } from '@velaros-ai/velaros/core'
import { writeJsonFileAtomicallySync } from '@velaros-ai/velaros/core/utils/FilePersistence'
import { asRecord, readStringScalar } from '@velaros-ai/velaros/core/utils/unknownJsonRecord'

import {
  mergeWorkerThreadSummariesWithDetails,
  normalizeWorkerThreads,
} from '../../domain/rules/HistoryTimeline'
import type {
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

/** worker 摘要和明细文件的异步/同步读写由同一所有者保持格式一致。 */
export class WorkerThreadFiles {
  public async loadWorkerThreadSummariesFromPath(
    path: string
  ): Promise<Array<Record<string, unknown>>> {
    const raw = await readFile(path, 'utf-8').catch((error: unknown) => {
      if (isMissingHistoryPath(error)) return null
      throw error
    })
    if (!raw) return []

    try {
      const parsed = asRecord(JSON.parse(raw))
      if (!parsed || parsed.version !== 1) return []
      return normalizeWorkerThreads(parsed.workerThreads)
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse worker thread summaries', { path, error })
      return []
    }
  }

  public loadWorkerThreadSummariesFromPathSync(path: string): Array<Record<string, unknown>> {
    if (!existsSync(path)) return []

    try {
      const parsed = asRecord(JSON.parse(readFileSync(path, 'utf-8')))
      if (!parsed || parsed.version !== 1) return []
      return normalizeWorkerThreads(parsed.workerThreads)
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse worker thread summaries', { path, error })
      return []
    }
  }

  public async loadWorkerThreadDetailFromPath(
    path: string
  ): Promise<Nullable<Record<string, unknown>>> {
    const raw = await readFile(path, 'utf-8').catch((error: unknown) => {
      if (isMissingHistoryPath(error)) return null
      throw error
    })
    if (!raw) return null
    return this.normalizeWorkerThreadDetailFile(raw, path)
  }

  private loadWorkerThreadDetailFromPathSync(path: string): Nullable<Record<string, unknown>> {
    if (!existsSync(path)) return null
    return this.normalizeWorkerThreadDetailFile(readFileSync(path, 'utf-8'), path)
  }

  private normalizeWorkerThreadDetailFile(
    raw: string,
    path: string
  ): Nullable<Record<string, unknown>> {
    try {
      const parsed = asRecord(JSON.parse(raw))
      if (!parsed || parsed.version !== 1) return null
      return toNullable(normalizeWorkerThreads([parsed.workerThread])[0])
    } catch (error) {
      Log.tag('ChatStateStore').warn('failed to parse worker thread detail', { path, error })
      return null
    }
  }

  public async loadWorkerThreadDetailsFromDir(
    sessionDir: string
  ): Promise<Array<Record<string, unknown>>> {
    const summaries = await this.loadWorkerThreadSummariesFromPath(
      getWorkerThreadsPathInDir(sessionDir)
    )
    const detailDir = getWorkerThreadDetailsDir(sessionDir)
    const names = await readdir(detailDir).catch((error: unknown) => {
      if (isMissingHistoryPath(error)) return []
      throw error
    })
    const details = await Promise.all(
      names
        .filter((name) => name.endsWith('.json'))
        .sort()
        .map((name) => this.loadWorkerThreadDetailFromPath(join(detailDir, name)))
    )
    return mergeWorkerThreadSummariesWithDetails(
      summaries,
      details.filter((thread): thread is Record<string, unknown> => !!thread)
    )
  }

  public loadWorkerThreadDetailsFromDirSync(sessionDir: string): Array<Record<string, unknown>> {
    const summaries = this.loadWorkerThreadSummariesFromPathSync(
      getWorkerThreadsPathInDir(sessionDir)
    )
    const detailDir = getWorkerThreadDetailsDir(sessionDir)
    if (!existsSync(detailDir)) return summaries

    const details = readdirSync(detailDir)
      .filter((name) => name.endsWith('.json'))
      .sort()
      .map((name) => this.loadWorkerThreadDetailFromPathSync(join(detailDir, name)))
      .filter((thread): thread is Record<string, unknown> => !!thread)

    return mergeWorkerThreadSummariesWithDetails(summaries, details)
  }

  public async writeWorkerThreadsFile(
    path: string,
    sessionId: string,
    workerThreads: Array<Record<string, unknown>>,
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
    workerThreads: Array<Record<string, unknown>>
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
    workerThreads: Array<Record<string, unknown>>,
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
        const threadId = readStringScalar(thread.threadId)
        if (!threadId) return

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
    workerThreads: Array<Record<string, unknown>>
  ): void {
    const detailDir = getWorkerThreadDetailsDir(sessionDir)
    if (isEmpty(workerThreads)) {
      rmSync(detailDir, { recursive: true, force: true })
      return
    }

    const referenced = new Set<string>()
    for (const thread of workerThreads) {
      const threadId = readStringScalar(thread.threadId)
      if (!threadId) continue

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
