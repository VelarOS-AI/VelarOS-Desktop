import { resolve } from 'path'
import type { WorkbenchReportAgentWorkspaceSignalsRequest } from '@shared/types'
import type { WorkspaceRootService } from '../WorkspaceRootService'
import type { WorkspaceAgentCodingSessionSink, WorkspaceAgentTurnHints } from './types'
import { WorkspaceAgentSignalsStore } from './WorkspaceAgentSignalsStore'
import { WorkspaceFilesystemWatcher } from './WorkspaceFilesystemWatcher'

/**
 * Facade for Agent-facing workspace awareness:
 * - filesystem watcher → touch accumulator
 * - Workbench IPC → editor focus snapshot
 * - model turn → drain touches into coding session + build prompt hints
 */
class WorkspaceAgentSignalsCoordinator {
  private readonly store = new WorkspaceAgentSignalsStore()
  private readonly watcher: WorkspaceFilesystemWatcher

  constructor(workspaceRootService: WorkspaceRootService) {
    this.watcher = new WorkspaceFilesystemWatcher(workspaceRootService, this.store)
  }

  start(): void {
    this.watcher.start()
  }

  dispose(): void {
    this.watcher.dispose()
    this.store.clear()
  }

  /** Renderer / IPC: merge Workbench editor focus into the store for the resolved project root. */
  recordFromWorkbench(request: WorkbenchReportAgentWorkspaceSignalsRequest): void {
    const root = resolve(request.projectRoot.trim())
    this.store.recordEditorSnapshot(request.chatSessionId ?? null, root, {
      focusedRelativePath: request.focusedRelativePath ?? null,
      selection: request.selection ?? undefined,
    })
  }

  /**
   * Once per model turn when assembling runtime prompt state: drain filesystem touches for the active
   * workspace root into the coding-session history pipeline, then return English hints for prompts.
   */
  consumeHintsForAgentTurn(
    codingSession: WorkspaceAgentCodingSessionSink,
    activeWorkspaceRoot: string | null,
    executionChatSessionId: string,
  ): WorkspaceAgentTurnHints {
    if (!activeWorkspaceRoot) {
      return { workspaceFilesystemTouchHint: null, workspaceActiveEditorHint: null }
    }

    const drained = this.store.drainTouches(activeWorkspaceRoot)
    codingSession.notifyExternalFilesystemTouches?.(drained)

    return {
      workspaceFilesystemTouchHint: this.store.buildFilesystemHint(drained),
      workspaceActiveEditorHint: this.store.buildEditorHint(
        executionChatSessionId,
        activeWorkspaceRoot,
      ),
    }
  }
}

export { WorkspaceAgentSignalsCoordinator }
