import { resolve } from 'node:path'

import type { WorkbenchReportAgentWorkspaceSignalsRequest } from '@shared/types'

import type { WorkspaceRootService } from '../Roots'

import { WorkspaceAgentSignalsStore } from './Store'
import type { WorkspaceAgentCodingSessionSink, WorkspaceAgentTurnHints } from './Types'
import {
  type NotifyWorkspaceFilesChanged,
  type TrackWorkspaceNewFiles,
  WorkspaceFilesystemWatcher,
} from './Watcher'

/**
 * Facade for Agent-facing workspace awareness:
 * - filesystem watcher → touch accumulator
 * - Workbench IPC → editor focus snapshot
 * - model turn → drain touches into coding session + build prompt hints
 */
class WorkspaceAgentSignalsCoordinator {
  private readonly store = new WorkspaceAgentSignalsStore()
  private readonly watcher: WorkspaceFilesystemWatcher

  constructor(
    workspaceRootService: WorkspaceRootService,
    trackNewFiles?: TrackWorkspaceNewFiles,
    notifyFilesChanged?: NotifyWorkspaceFilesChanged,
  ) {
    this.watcher = new WorkspaceFilesystemWatcher(
      workspaceRootService,
      this.store,
      trackNewFiles,
      notifyFilesChanged,
    )
  }

  public start(): void {
    this.watcher.start()
  }

  public beginExecutionSession(sessionId: string): () => void {
    return this.watcher.retainSession(sessionId)
  }

  public dispose(): void {
    this.watcher.dispose()
    this.store.clear()
  }

  /** Renderer / IPC: merge Workbench editor focus into the store for the resolved project root. */
  public recordFromWorkbench(request: WorkbenchReportAgentWorkspaceSignalsRequest): void {
    const root = resolve(request.projectRoot.trim())
    this.store.recordEditorSnapshot((toNullable(request.chatSessionId)), root, {
      focusedRelativePath: (toNullable(request.focusedRelativePath)),
      selection: request.selection,
    })
  }

  /**
   * Once per model turn when assembling runtime prompt state: drain filesystem touches for the active
   * workspace root into the coding-session history pipeline, then return English hints for prompts.
   */
  public consumeHintsForAgentTurn(
    codingSession: WorkspaceAgentCodingSessionSink,
    activeWorkspaceRoot: Nullable<string>,
    executionChatSessionId: string,
  ): WorkspaceAgentTurnHints {
    if (!activeWorkspaceRoot) {
      return { workspaceFilesystemTouchHint: null, workspaceActiveEditorHint: null }
    }

    const drained = this.store.drainTouches(executionChatSessionId, activeWorkspaceRoot)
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
