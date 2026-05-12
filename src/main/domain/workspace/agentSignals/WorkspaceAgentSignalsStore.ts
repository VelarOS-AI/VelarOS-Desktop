import { resolve } from 'path'
import {
  WorkspaceAgentEditorSnapshotSessionNoneKey,
  WorkspaceAgentEditorSnapshotTtlMs,
} from './constants'
import { normalizeWorkspaceRelativePath } from './workspaceAgentPathUtils'

export interface WorkbenchAgentEditorSnapshotInput {
  focusedRelativePath?: string | null
  selection?: {
    startLine: number
    endLine: number
    startColumn?: number
    endColumn?: number
  } | null
}

/**
 * Accumulates filesystem-relative touches per workspace root and the latest Workbench editor snapshot.
 * Intentionally dumb storage — orchestration lives on {@link WorkspaceAgentSignalsCoordinator}.
 */
class WorkspaceAgentSignalsStore {
  private readonly touchesByRoot = new Map<string, Set<string>>()
  private readonly editorSnapshots = new Map<
    string,
    {
      relativePath: string
      selection?: WorkbenchAgentEditorSnapshotInput['selection']
      updatedAt: number
    }
  >()

  private normalizeRoot(rootPath: string): string {
    return resolve(rootPath.trim())
  }

  private editorSnapshotKey(
    chatSessionId: string | null | undefined,
    rootResolved: string,
  ): string {
    const sid =
      chatSessionId && chatSessionId.trim() ? chatSessionId.trim() : WorkspaceAgentEditorSnapshotSessionNoneKey
    return `${sid}\0${rootResolved}`
  }

  /** Record relative paths (posix-ish) touched under root. */
  addTouches(rootPath: string, relativePaths: Iterable<string>): void {
    const root = this.normalizeRoot(rootPath)
    let bucket = this.touchesByRoot.get(root)
    if (!bucket) {
      bucket = new Set()
      this.touchesByRoot.set(root, bucket)
    }
    for (const raw of relativePaths) {
      const rel = normalizeWorkspaceRelativePath(raw)
      if (!rel) continue
      bucket.add(rel)
    }
  }

  /**
   * Drain pending filesystem touches for a root (once per model turn).
   * Clears the bucket so hints are not duplicated forever.
   */
  drainTouches(rootPath: string): string[] {
    const root = this.normalizeRoot(rootPath)
    const bucket = this.touchesByRoot.get(root)
    if (!bucket?.size) return []
    const list = [...bucket].sort()
    bucket.clear()
    return list
  }

  recordEditorSnapshot(
    chatSessionId: string | null | undefined,
    rootPath: string,
    input: WorkbenchAgentEditorSnapshotInput,
  ): void {
    const root = this.normalizeRoot(rootPath)
    const key = this.editorSnapshotKey(chatSessionId, root)
    const rel = input.focusedRelativePath
      ? normalizeWorkspaceRelativePath(input.focusedRelativePath)
      : null
    if (!rel) {
      this.editorSnapshots.delete(key)
      return
    }

    this.editorSnapshots.set(key, {
      relativePath: rel,
      selection: input.selection ?? undefined,
      updatedAt: Date.now(),
    })
  }

  /** Fresh editor snapshot text for prompts (drops stale entries after TTL). */
  buildEditorHint(chatSessionId: string | null | undefined, rootPath: string): string | null {
    const root = this.normalizeRoot(rootPath)
    const key = this.editorSnapshotKey(chatSessionId, root)
    const snap = this.editorSnapshots.get(key)
    if (!snap || Date.now() - snap.updatedAt > WorkspaceAgentEditorSnapshotTtlMs) {
      return null
    }

    const sel = snap.selection
    const selText =
      sel && typeof sel.startLine === 'number' && typeof sel.endLine === 'number'
        ? ` Lines ${sel.startLine}-${sel.endLine}` +
          (typeof sel.startColumn === 'number' && typeof sel.endColumn === 'number'
            ? ` (columns ${sel.startColumn}-${sel.endColumn}).`
            : '.')
        : ''
    return (
      `Workbench editor focus: ${snap.relativePath}.${selText} ` +
      `Prefer velaros_workspace_read with a bounded window around this region when you need file contents.`
    )
  }

  /** Human-readable hint listing drained filesystem touches (caller drains first). */
  buildFilesystemHint(paths: string[]): string | null {
    if (!paths.length) return null
    const preview = paths.slice(0, 24)
    const extra = paths.length > preview.length ? ` (+${paths.length - preview.length} more)` : ''
    return (
      `Filesystem activity detected for: ${preview.join(', ')}${extra}. ` +
      `These paths may have newer content than older velaros_workspace_read snapshots — re-read before editing.`
    )
  }

  clear(): void {
    this.touchesByRoot.clear()
    this.editorSnapshots.clear()
  }
}

export { WorkspaceAgentSignalsStore }
