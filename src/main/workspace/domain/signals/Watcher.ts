import { existsSync } from 'node:fs'
import { type FSWatcher, watch } from 'node:fs'
import { relative, resolve } from 'node:path'

import type { WorkspaceRootService } from '../Roots'

import { WorkspaceFilesystemWatcherDebounceMs } from './Constants'
import { shouldIgnoreRelativeWorkspacePath } from './Paths'
import type { WorkspaceAgentSignalsStore } from './Store'

const log = Log.tag('WorkspaceFilesystemWatcher')

type TrackWorkspaceNewFiles = (rootPath: string, paths: readonly string[]) => Promise<void>

/**
 * Recursive filesystem watcher for tracked workspace roots.
 * Debounces events into {@link WorkspaceAgentSignalsStore}.
 */
class WorkspaceFilesystemWatcher {
  private readonly handles = new Map<string, FSWatcher>()
  private readonly pendingTimers = new Map<string, NodeJS.Timeout>()
  private readonly pendingPaths = new Map<string, Set<string>>()
  private unsubscribeRoots: (() => void) | null = null

  constructor(
    private readonly workspaceRootService: WorkspaceRootService,
    private readonly signalsStore: WorkspaceAgentSignalsStore,
    private readonly trackNewFiles?: TrackWorkspaceNewFiles,
  ) {}

  start(): void {
    if (this.unsubscribeRoots) {
      return
    }

    this.unsubscribeRoots = this.workspaceRootService.addWorkspaceRootsListener(() => {
      try {
        this.refreshWatchTargets()
      } catch (error) {
        log.warn('refresh filesystem watchers failed', { error: String(error) })
      }
    })
    this.refreshWatchTargets()
  }

  dispose(): void {
    this.unsubscribeRoots?.()
    this.unsubscribeRoots = null
    for (const timer of this.pendingTimers.values()) {
      clearTimeout(timer)
    }
    this.pendingTimers.clear()
    this.pendingPaths.clear()
    for (const watcher of this.handles.values()) {
      watcher.close()
    }
    this.handles.clear()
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
    for (const sessionId of this.workspaceRootService.listSessionIds()) {
      const active = this.workspaceRootService.getActiveRootPath(sessionId)
      if (active && existsSync(active)) {
        roots.add(resolve(active))
      }
      for (const entry of this.workspaceRootService.listRoots(sessionId)) {
        if (!entry.exists || entry.source !== 'user') continue
        roots.add(resolve(entry.path))
      }
    }
    return roots
  }

  private handleWatchEvent(rootAbs: string, filename: string | null): void {
    if (!filename) return

    const absPath = resolve(rootAbs, filename)
    let rel: string
    try {
      rel = relative(rootAbs, absPath).replace(/\\/g, '/')
    } catch {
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
    if (existingTimer) clearTimeout(existingTimer)

    const timer = setTimeout(() => {
      this.pendingTimers.delete(rootAbs)
      const paths = this.pendingPaths.get(rootAbs)
      this.pendingPaths.delete(rootAbs)
      if (!paths?.size) return
      this.signalsStore.addTouches(rootAbs, paths)
      void this.trackPendingNewFiles(rootAbs, [...paths])
    }, WorkspaceFilesystemWatcherDebounceMs)
    this.pendingTimers.set(rootAbs, timer)
  }

  private async trackPendingNewFiles(rootPath: string, paths: readonly string[]): Promise<void> {
    if (!this.trackNewFiles || !paths.length) {
      return
    }

    try {
      await this.trackNewFiles(rootPath, paths)
    } catch (error) {
      log.warn('auto-track new workspace files failed', {
        rootPath,
        paths,
        error: String(error),
      })
    }
  }
}

export { WorkspaceFilesystemWatcher }
export type { TrackWorkspaceNewFiles }
