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

/**
 * Recursive filesystem watcher for roots retained by active execution sessions.
 * Debounces events into {@link WorkspaceAgentSignalsStore}.
 */
class WorkspaceFilesystemWatcher {
  private readonly activeSessionCounts = new Map<string, number>()
  private readonly handles = new Map<string, FSWatcher>()
  private readonly timers = new TimerScope({ name: 'WorkspaceFilesystemWatcher' })
  private readonly pendingTimers = new Map<string, TimerLease>()
  private readonly pendingPaths = new Map<string, Set<string>>()
  private unsubscribeRoots: LooseOptional<() => void> = null

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly signalsStore: WorkspaceAgentSignalsStore,
    private readonly trackNewFiles?: TrackWorkspaceNewFiles,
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

    this.activeSessionCounts.set(
      normalizedSessionId,
      (this.activeSessionCounts.get(normalizedSessionId) ?? 0) + 1,
    )
    this.refreshWatchTargetsSafely()

    let released = false
    return () => {
      if (released) {
        return
      }

      released = true
      const nextCount = (this.activeSessionCounts.get(normalizedSessionId) ?? 1) - 1
      if (nextCount <= 0) {
        this.activeSessionCounts.delete(normalizedSessionId)
      } else {
        this.activeSessionCounts.set(normalizedSessionId, nextCount)
      }
      this.refreshWatchTargetsSafely()
    }
  }

  public dispose(): void {
    this.unsubscribeRoots?.()
    this.unsubscribeRoots = null
    this.activeSessionCounts.clear()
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
    const roots = new Set<string>()
    for (const sessionId of this.activeSessionCounts.keys()) {
      for (const entry of this.workspaceRootService.listRoots(sessionId)) {
        if (!entry.exists || entry.source !== 'user') continue
        roots.add(resolve(entry.path))
      }
    }
    return roots
  }

  private collectInterestedSessionIds(rootAbs: string): string[] {
    const root = resolve(rootAbs)
    return [...this.activeSessionCounts.keys()].filter((sessionId) =>
      this.workspaceRootService
        .listRoots(sessionId)
        .some((entry) => entry.exists && entry.source === 'user' && resolve(entry.path) === root)
    )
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
      for (const sessionId of this.collectInterestedSessionIds(rootAbs)) {
        this.signalsStore.addTouches(sessionId, rootAbs, paths)
      }
      void this.trackPendingNewFiles(rootAbs, [...paths])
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
export type { TrackWorkspaceNewFiles }
