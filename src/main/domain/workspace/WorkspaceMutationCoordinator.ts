import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { AppError } from '@shared/error'

interface WorkspaceFileVersion {
  exists: boolean
  size: number | null
  mtimeMs: number | null
  sha256: string | null
}

interface WorkspaceReadSnapshot {
  sessionId: string
  path: string
  version: WorkspaceFileVersion
  readAt: number
}

interface WorkspaceMutationRecord {
  sessionId: string
  path: string
  version: WorkspaceFileVersion
  mutatedAt: number
}

interface WorkspaceActiveMutation {
  sessionId: string
  acquiredAt: number
}

interface WorkspaceMutationCoordinationInfo {
  queued: boolean
  waitedMs: number
  paths: string[]
  sessionId: string
  waitedForSessions: string[]
  message?: string
}

interface WorkspaceMutationRunResult<T> {
  result: T
  coordination: WorkspaceMutationCoordinationInfo
}

interface WorkspaceMutationRunOptions {
  paths: string[]
  sessionId?: string | null
  action: () => Promise<unknown>
}

const DetachedSessionId = 'detached'

/**
 * Cross-session write coordinator for workspace file mutations.
 *
 * It provides two protections:
 * - serialize writes that touch the same absolute file path;
 * - reject writes when the current session previously read an older version and
 *   another session or external editor changed the file before this write.
 */
class WorkspaceMutationCoordinator {
  private readonly queues = new Map<string, Promise<void>>()
  private readonly activeMutations = new Map<string, WorkspaceActiveMutation>()
  private readonly readSnapshots = new Map<string, WorkspaceReadSnapshot>()
  private readonly lastMutations = new Map<string, WorkspaceMutationRecord>()

  async recordReads(paths: readonly string[], sessionId?: string | null): Promise<void> {
    const normalizedSessionId = this.normalizeSessionId(sessionId)
    const uniquePaths = this.normalizePaths(paths)

    await Promise.all(
      uniquePaths.map(async (path) => {
        this.readSnapshots.set(this.snapshotKey(normalizedSessionId, path), {
          sessionId: normalizedSessionId,
          path,
          version: await this.readVersion(path),
          readAt: Date.now(),
        })
      })
    )
  }

  async runWithMutation<T>(options: {
    paths: readonly string[]
    sessionId?: string | null
    action: () => Promise<T>
  }): Promise<WorkspaceMutationRunResult<T>> {
    const normalizedSessionId = this.normalizeSessionId(options.sessionId)
    const paths = this.normalizePaths(options.paths)
    if (!paths.length) {
      return {
        result: await options.action(),
        coordination: this.buildCoordinationInfo(normalizedSessionId, paths, 0, []),
      }
    }

    const waitStartedAt = Date.now()
    const waitedForSessions = new Set<string>()
    const releases: Array<() => void> = []

    try {
      for (const path of paths) {
        const release = await this.acquirePath(path, normalizedSessionId, waitedForSessions)
        releases.push(release)
      }

      const waitedMs = Date.now() - waitStartedAt
      await this.assertNoStaleReads(paths, normalizedSessionId)

      let result: T
      try {
        result = await options.action()
      } catch (error) {
        throw this.enrichMutationError(error, paths, normalizedSessionId)
      }

      await this.recordMutations(paths, normalizedSessionId)
      return {
        result,
        coordination: this.buildCoordinationInfo(normalizedSessionId, paths, waitedMs, [
          ...waitedForSessions,
        ]),
      }
    } finally {
      releases.reverse().forEach((release) => release())
    }
  }

  private async acquirePath(
    path: string,
    sessionId: string,
    waitedForSessions: Set<string>
  ): Promise<() => void> {
    const active = this.activeMutations.get(path)
    if (active && active.sessionId !== sessionId) {
      waitedForSessions.add(active.sessionId)
    }

    const previous = this.queues.get(path) ?? Promise.resolve()
    let releaseCurrent!: () => void
    const current = new Promise<void>((resolve) => {
      releaseCurrent = resolve
    })
    const queued = previous.then(() => current)
    this.queues.set(path, queued)

    await previous
    this.activeMutations.set(path, {
      sessionId,
      acquiredAt: Date.now(),
    })

    return () => {
      this.activeMutations.delete(path)
      releaseCurrent()
      if (this.queues.get(path) === queued) {
        this.queues.delete(path)
      }
    }
  }

  private async assertNoStaleReads(paths: readonly string[], sessionId: string): Promise<void> {
    for (const path of paths) {
      const snapshot = this.readSnapshots.get(this.snapshotKey(sessionId, path))
      if (!snapshot) {
        continue
      }

      const currentVersion = await this.readVersion(path)
      if (this.areVersionsEqual(snapshot.version, currentVersion)) {
        continue
      }

      const lastMutation = this.lastMutations.get(path)
      if (lastMutation?.sessionId === sessionId) {
        this.readSnapshots.set(this.snapshotKey(sessionId, path), {
          sessionId,
          path,
          version: currentVersion,
          readAt: Date.now(),
        })
        continue
      }

      throw this.buildConflictError({
        path,
        sessionId,
        snapshot,
        currentVersion,
        lastMutation,
      })
    }
  }

  private enrichMutationError(
    error: unknown,
    paths: readonly string[],
    sessionId: string
  ): AppError {
    const appError = AppError.from(error)
    if (appError.code !== 'VALIDATION') {
      return appError
    }

    const foreignMutation = paths
      .map((path) => this.lastMutations.get(path))
      .find(
        (mutation): mutation is WorkspaceMutationRecord =>
          !!mutation && mutation.sessionId !== sessionId
      )

    if (!foreignMutation) {
      return appError
    }

    return new AppError(
      'CONFLICT',
      [
        appError.message,
        '',
        `并发提示：${foreignMutation.path} 最近由另一个 session 修改（${foreignMutation.sessionId}）。`,
        '如果你正在编辑同一处内容，请先停止继续覆盖，重新读取当前文件，并和另一个 session 协调：只保留一个 session 作为该文件 owner 继续修改，另一个 session 等待或转去处理不重叠的任务。',
      ].join('\n'),
      appError,
      {
        path: foreignMutation.path,
        currentSessionId: sessionId,
        lastWriterSessionId: foreignMutation.sessionId,
      }
    )
  }

  private async recordMutations(paths: readonly string[], sessionId: string): Promise<void> {
    await Promise.all(
      paths.map(async (path) => {
        const version = await this.readVersion(path)
        this.lastMutations.set(path, {
          sessionId,
          path,
          version,
          mutatedAt: Date.now(),
        })
        this.readSnapshots.set(this.snapshotKey(sessionId, path), {
          sessionId,
          path,
          version,
          readAt: Date.now(),
        })
      })
    )
  }

  private buildConflictError(input: {
    path: string
    sessionId: string
    snapshot: WorkspaceReadSnapshot
    currentVersion: WorkspaceFileVersion
    lastMutation?: WorkspaceMutationRecord | null
  }): AppError {
    const lastWriter = input.lastMutation?.sessionId ?? '外部编辑器或未记录的 session'
    return new AppError(
      'CONFLICT',
      [
        `文件并发冲突：${input.path} 已在当前 session 上次读取后发生变化。`,
        `当前 session：${input.sessionId}`,
        `最近写入来源：${lastWriter}`,
        '不要继续覆盖这个文件。请重新读取当前内容和 diff，并与另一个 session 协调：将该文件后续修改委托给一个 session 继续处理，另一个 session 等待或改做不重叠任务。',
      ].join('\n'),
      undefined,
      {
        path: input.path,
        currentSessionId: input.sessionId,
        lastWriterSessionId: input.lastMutation?.sessionId ?? null,
        expected: input.snapshot.version,
        actual: input.currentVersion,
      }
    )
  }

  private buildCoordinationInfo(
    sessionId: string,
    paths: string[],
    waitedMs: number,
    waitedForSessions: string[]
  ): WorkspaceMutationCoordinationInfo {
    const queued = waitedMs > 0 || waitedForSessions.length > 0
    return {
      queued,
      waitedMs,
      paths,
      sessionId,
      waitedForSessions,
      message: queued ? '本次写入已等待同路径的其他 session 写锁释放后执行。' : undefined,
    }
  }

  private normalizeSessionId(sessionId?: string | null): string {
    const normalized = sessionId?.trim()
    return normalized || DetachedSessionId
  }

  private normalizePaths(paths: readonly string[]): string[] {
    return [...new Set(paths.filter((path) => !!path.trim()).sort())]
  }

  private snapshotKey(sessionId: string, path: string): string {
    return `${sessionId}\n${path}`
  }

  private async readVersion(path: string): Promise<WorkspaceFileVersion> {
    try {
      const [fileStats, content] = await Promise.all([stat(path), readFile(path)])
      if (!fileStats.isFile()) {
        return {
          exists: true,
          size: fileStats.size,
          mtimeMs: fileStats.mtimeMs,
          sha256: null,
        }
      }

      return {
        exists: true,
        size: fileStats.size,
        mtimeMs: fileStats.mtimeMs,
        sha256: createHash('sha256').update(content).digest('hex'),
      }
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === 'ENOENT'
      ) {
        return {
          exists: false,
          size: null,
          mtimeMs: null,
          sha256: null,
        }
      }

      throw error
    }
  }

  private areVersionsEqual(left: WorkspaceFileVersion, right: WorkspaceFileVersion): boolean {
    return left.exists === right.exists && left.size === right.size && left.sha256 === right.sha256
  }
}

export { WorkspaceMutationCoordinator }
export type { WorkspaceMutationCoordinationInfo, WorkspaceMutationRunOptions }
