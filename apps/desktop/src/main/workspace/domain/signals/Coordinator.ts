import { resolve } from 'node:path'

import { toNullable } from '@velaros-ai/core'
import { WorkspaceSpaceKind } from '@velaros-ai/core/constants/workspaceSpaces'
import type {
  TurnContextDeltaSource,
  WorkbenchReportAgentWorkspaceSignalsRequest,
} from '@velaros-ai/core/types'
import type { TurnContextAppendHub } from '@velaros-ai/core/utils/TurnContextLedger'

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
  private readonly store: WorkspaceAgentSignalsStore
  private readonly watcher: WorkspaceFilesystemWatcher

  constructor(
    workspaceRootService: WorkspaceRootService,
    trackNewFiles: TrackWorkspaceNewFiles,
    notifyFilesChanged: NotifyWorkspaceFilesChanged,
    private readonly collaborationCoordinator?: WorkspaceCollaborationCoordinator,
    turnContextAppendHub?: TurnContextAppendHub,
  ) {
    this.store = new WorkspaceAgentSignalsStore(turnContextAppendHub)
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

  /**
   * 环境回合上下文 source adapter：薄包装 Store 账本，构造只捕获内存 Store，
   * peekCached 同步纯内存（护栏：发送路径零 IO）。
   */
  public createTurnContextSources(): TurnContextDeltaSource[] {
    const store = this.store
    const spaces = [WorkspaceSpaceKind.Project] as const

    return [
      {
        id: 'workspace.editor-focus',
        spaces,
        peekCached: (input) => ({
          ...store.peekTurnContextDeltas('workspace.editor-focus', input.sessionId, input),
          anchors: store.buildTurnContextEditorAnchors(input.sessionId, 'workspace.editor-focus'),
        }),
      },
      {
        id: 'workspace.editor-selection',
        spaces,
        peekCached: (input) => ({
          ...store.peekTurnContextDeltas('workspace.editor-selection', input.sessionId, input),
          anchors: store.buildTurnContextEditorAnchors(input.sessionId, 'workspace.editor-selection'),
        }),
      },
      {
        id: 'workspace.filesystem-touches',
        spaces,
        peekCached: (input) => ({
          ...store.peekTurnContextDeltas('workspace.filesystem-touches', input.sessionId, input),
          anchors: [],
        }),
      },
    ]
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
   * 将活动工作区根的文件触达排入编码会话历史流水线（编辑守卫内部状态），
   * 然后返回提示线索。文件触达/编辑器焦点对模型的投递已迁到环境回合上下文。
   */
  public consumeHintsForAgentTurn(
    codingSession: WorkspaceAgentCodingSessionSink,
    activeWorkspaceRoot: Nullable<string>,
    executionChatSessionId: string,
  ): WorkspaceAgentTurnHints {
    if (!activeWorkspaceRoot) return { workspaceCollaborationHint: null }

    const drained = this.store.drainTouches(executionChatSessionId, activeWorkspaceRoot)
    codingSession.notifyExternalFilesystemTouches(drained)

    return {
      workspaceCollaborationHint: this.collaborationCoordinator?.buildPromptHint({
        rootPath: activeWorkspaceRoot,
        requesterActorId: executionChatSessionId,
      }) ?? null,
    }
  }
}

export { WorkspaceAgentSignalsCoordinator }
