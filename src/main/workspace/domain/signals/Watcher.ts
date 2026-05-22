import { existsSync } from 'node:fs'
import { type FSWatcher, watch } from 'node:fs'
import { relative, resolve } from 'node:path'

import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import type { WorkspaceRootService } from '../Roots'

import { WorkspaceFilesystemWatcherDebounceMs } from './Constants'
import { shouldIgnoreRelativeWorkspacePath } from './Paths'
import type { WorkspaceAgentSignalsStore } from './Store'

const log = Log.tag('WorkspaceFilesystemWatcher')

type TrackWorkspaceNewFiles = (rootPath: string, paths: readonly string[]) => Promise<void>
interface WorkspaceFilesystemChangeBatch {
  rootPath: string
  paths: string[]
  sessionIds: string[]
  changedAt: number
}
type NotifyWorkspaceFilesChanged = (event: WorkspaceFilesystemChangeBatch) => void

/**
 * 递归监听活跃执行根目录。
 * 将文件系统事件防抖后写入 agent signals，并同步给渲染端 workspace-file-change 事件。
 */
class WorkspaceFilesystemWatcher {
  private readonly activeExecutionRetainsBySession = new Map<string, number>()
  /**
   * 每个项目根目录的 session 持有者集合。
   *
   * 这里刻意使用 root -> session set，而不是扁平引用计数：
   * 只要仍有 session 持有项目根目录，就必须继续监听；关闭某个 session
   * 也不能误关另一个 session 共用的 fs.watch 句柄。
   */
  private readonly rootSessionHolders = new Map<string, Set<string>>()
  private readonly handles = new Map<string, FSWatcher>()
  private readonly timers = new TimerScope({ name: 'WorkspaceFilesystemWatcher' })
  private readonly pendingTimers = new Map<string, TimerLease>()
  private readonly pendingPaths = new Map<string, Set<string>>()
  private unsubscribeRoots: LooseOptional<() => void> = null

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly signalsStore: WorkspaceAgentSignalsStore,
    private readonly trackNewFiles?: TrackWorkspaceNewFiles,
    private readonly notifyFilesChanged?: NotifyWorkspaceFilesChanged,
  ) {}

  public start(): void {
    if (this.unsubscribeRoots) {
      return
    }

    this.unsubscribeRoots = this.workspaceRootService.addWorkspaceRootsListener(() => {
      this.refreshWatchTargetsSafely()
    })
    this.refreshWatchTargetsSafely()
  }

  public retainSession(sessionId: string): () => void {
    const normalizedSessionId = sessionId.trim()
    if (!normalizedSessionId) {
      return () => undefined
    }

    this.syncRetainedRootForSession(normalizedSessionId)
    this.activeExecutionRetainsBySession.set(
      normalizedSessionId,
      (this.activeExecutionRetainsBySession.get(normalizedSessionId) ?? 0) + 1,
    )
    this.refreshWatchTargetsSafely()

    let released = false
    return () => {
      if (released) {
        return
      }

      released = true
      const nextCount =
        (this.activeExecutionRetainsBySession.get(normalizedSessionId) ?? 1) - 1
      if (nextCount <= 0) {
        this.activeExecutionRetainsBySession.delete(normalizedSessionId)
      } else {
        this.activeExecutionRetainsBySession.set(normalizedSessionId, nextCount)
      }
      this.refreshWatchTargetsSafely()
    }
  }

  public dispose(): void {
    this.unsubscribeRoots?.()
    this.unsubscribeRoots = null
    this.activeExecutionRetainsBySession.clear()
    this.rootSessionHolders.clear()
    for (const timer of this.pendingTimers.values()) {
      timer.cancel()
    }
    this.timers.dispose()
    this.pendingTimers.clear()
    this.pendingPaths.clear()
    for (const watcher of this.handles.values()) {
      watcher.close()
    }
    this.handles.clear()
  }

  private refreshWatchTargetsSafely(): void {
    if (!this.unsubscribeRoots) {
      return
    }

    try {
      this.refreshWatchTargets()
    } catch (error) {
      log.warn('refresh filesystem watchers failed', { error: String(error) })
    }
  }

  private refreshWatchTargets(): void {
    const desired = this.collectWatchRoots()

    for (const existing of [...this.handles.keys()]) {
      if (!desired.has(existing)) {
        this.handles.get(existing)?.close()
        this.handles.delete(existing)
      }
    }

    for (const root of desired) {
      if (this.handles.has(root)) continue
      if (!existsSync(root)) continue

      try {
        const watcher = watch(
          root,
          { persistent: true, recursive: true },
          (_event, filename) => this.handleWatchEvent(root, filename),
        )
        watcher.on('error', (error) => {
          log.warn('fs.watch error', { root, error: String(error) })
        })
        this.handles.set(root, watcher)
        log.info('watching workspace root', { root })
      } catch (error) {
        log.warn('failed to start recursive watcher', { root, error: String(error) })
      }
    }
  }

  private collectWatchRoots(): Set<string> {
    this.syncRetainedRootsForActiveSessions()
    this.pruneRetainedRootSessions()

    const roots = new Set<string>()
    for (const root of this.rootSessionHolders.keys()) {
      roots.add(root)
    }
    return roots
  }

  private collectInterestedSessionIds(rootAbs: string): string[] {
    const root = resolve(rootAbs)
    const sessionIds = this.rootSessionHolders.get(root) ?? new Set<string>()
    return [...sessionIds].filter(
      (sessionId) => this.workspaceRootService.getKnownActiveProjectRootPath(sessionId) === root
    )
  }

  private syncRetainedRootsForActiveSessions(): void {
    for (const sessionId of this.activeExecutionRetainsBySession.keys()) {
      this.syncRetainedRootForSession(sessionId)
    }
  }

  private syncRetainedRootForSession(sessionId: string): void {
    this.releaseRetainedSession(sessionId)

    const activeRoot = this.workspaceRootService.getKnownActiveProjectRootPath(sessionId)
    if (!activeRoot) {
      return
    }

    const root = resolve(activeRoot)
    let sessions = this.rootSessionHolders.get(root)
    if (!sessions) {
      sessions = new Set()
      this.rootSessionHolders.set(root, sessions)
    }
    sessions.add(sessionId)
  }

  private releaseRetainedSession(sessionId: string): void {
    for (const [root, sessions] of this.rootSessionHolders) {
      sessions.delete(sessionId)
      if (sessions.size === 0) {
        this.rootSessionHolders.delete(root)
      }
    }
  }

  private pruneRetainedRootSessions(): void {
    for (const [root, sessions] of this.rootSessionHolders) {
      for (const sessionId of [...sessions]) {
        if (this.workspaceRootService.getKnownActiveProjectRootPath(sessionId) !== root) {
          sessions.delete(sessionId)
        }
      }
      if (sessions.size === 0) {
        this.rootSessionHolders.delete(root)
      }
    }
  }

  private handleWatchEvent(rootAbs: string, filename: LooseOptional<string>): void {
    if (!filename) return

    const absPath = resolve(rootAbs, filename)
    let rel: string
    try {
      rel = relative(rootAbs, absPath).replace(/\\/g, '/')
    } catch (error) {
      log.debug('解析工作区监听事件路径失败', {
        rootAbs,
        filename,
        error,
      })
      return
    }
    if (!rel || rel.startsWith('..')) return
    if (shouldIgnoreRelativeWorkspacePath(rel)) return

    let bucket = this.pendingPaths.get(rootAbs)
    if (!bucket) {
      bucket = new Set()
      this.pendingPaths.set(rootAbs, bucket)
    }
    bucket.add(rel)

    const existingTimer = this.pendingTimers.get(rootAbs)
    if (existingTimer) existingTimer.cancel()

    const timer = this.timers.after(WorkspaceFilesystemWatcherDebounceMs, () => {
      this.pendingTimers.delete(rootAbs)
      const paths = this.pendingPaths.get(rootAbs)
      this.pendingPaths.delete(rootAbs)
      if (!paths?.size) return
      const changedPaths = [...paths]
      const sessionIds = this.collectInterestedSessionIds(rootAbs)
      for (const sessionId of sessionIds) {
        this.signalsStore.addTouches(sessionId, rootAbs, paths)
      }
      if (!sessionIds.isEmpty) {
        this.notifyFilesChanged?.({
          rootPath: rootAbs,
          paths: changedPaths,
          sessionIds,
          changedAt: Date.now(),
        })
      }
      void this.trackPendingNewFiles(rootAbs, changedPaths)
    })
    this.pendingTimers.set(rootAbs, timer)
  }

  private async trackPendingNewFiles(rootPath: string, paths: readonly string[]): Promise<void> {
    if (!this.trackNewFiles || !paths.length) {
      return
    }

    try {
      await this.trackNewFiles(rootPath, paths)
    } catch (error) {
      log.warn('自动追踪工作区新文件失败', {
        rootPath,
        paths,
        error: String(error),
      })
    }
  }
}

export { WorkspaceFilesystemWatcher }
export type { NotifyWorkspaceFilesChanged, TrackWorkspaceNewFiles, WorkspaceFilesystemChangeBatch }
