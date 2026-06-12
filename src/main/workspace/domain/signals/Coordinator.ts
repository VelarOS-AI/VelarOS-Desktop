import { resolve } from 'node:path'

import type { WorkbenchReportAgentWorkspaceSignalsRequest } from '@velaros/core/types'

import type { WorkspaceCollaborationCoordinator } from '../../collaboration'
import type { WorkspaceRootService } from '../Roots'

import { WorkspaceAgentSignalsStore } from './Store'
import type { WorkspaceAgentCodingSessionSink, WorkspaceAgentTurnHints } from './Types'
import {
  type NotifyWorkspaceFilesChanged,
  type TrackWorkspaceNewFiles,
  WorkspaceFilesystemWatcher,
} from './Watcher'

/**
 * 面向智能体的工作区感知门面：
 * - 文件系统监听器到触达累加器。
 * - 工作台进程通信到编辑器聚焦快照。
 * - 模型轮次排空触达到编码会话，并构建提示用线索。
 */
class WorkspaceAgentSignalsCoordinator {
  private readonly store = new WorkspaceAgentSignalsStore()
  private readonly watcher: WorkspaceFilesystemWatcher

  constructor(
    workspaceRootService: WorkspaceRootService,
    trackNewFiles: TrackWorkspaceNewFiles,
    notifyFilesChanged: NotifyWorkspaceFilesChanged,
    private readonly collaborationCoordinator?: WorkspaceCollaborationCoordinator,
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

  /** 渲染进程上报：把工作台编辑器聚焦信息合并到解析出的项目根存储里。 */
  public recordFromWorkbench(request: WorkbenchReportAgentWorkspaceSignalsRequest): void {
    const root = resolve(request.projectRoot.trim())
    this.store.recordEditorSnapshot((toNullable(request.chatSessionId)), root, {
      focusedRelativePath: (toNullable(request.focusedRelativePath)),
      selection: request.selection,
    })
  }

  /**
   * 组装运行时提示状态时，每个模型轮次执行一次：
   * 将活动工作区根的文件触达排入编码会话历史流水线，然后返回提示线索。
   */
  public consumeHintsForAgentTurn(
    codingSession: WorkspaceAgentCodingSessionSink,
    activeWorkspaceRoot: Nullable<string>,
    executionChatSessionId: string,
  ): WorkspaceAgentTurnHints {
    if (!activeWorkspaceRoot) return {
        workspaceFilesystemTouchHint: null,
        workspaceActiveEditorHint: null,
        workspaceCollaborationHint: null,
      }

    const drained = this.store.drainTouches(executionChatSessionId, activeWorkspaceRoot)
    codingSession.notifyExternalFilesystemTouches(drained)

    return {
      workspaceFilesystemTouchHint: this.store.buildFilesystemHint(drained),
      workspaceActiveEditorHint: this.store.buildEditorHint(
        executionChatSessionId,
        activeWorkspaceRoot,
      ),
      workspaceCollaborationHint: this.collaborationCoordinator?.buildPromptHint({
        rootPath: activeWorkspaceRoot,
        requesterActorId: executionChatSessionId,
      }) ?? null,
    }
  }
}

export { WorkspaceAgentSignalsCoordinator }
