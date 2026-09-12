import type { WorkspaceRootService } from '@main/host/workspaces/WorkspaceBindingService'
import type { TurnContextAppendHub } from '@velaros-ai/agent'
import type { TurnContextDeltaSource } from '@velaros-ai/agent/protocol'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import type { WorkspaceCollaborationCoordinator } from '../../collaboration'
import type {
  WorkspaceRawPathObserver,
  WorkspaceRawPathSource,
} from '../../snapshot/WorkspaceRunAttribution'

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
 * - 模型轮次排空触达到编码会话，并构建提示用线索。
 */
class WorkspaceAgentSignalsCoordinator implements WorkspaceRawPathSource {
  private readonly store: WorkspaceAgentSignalsStore
  private readonly watcher: WorkspaceFilesystemWatcher

  constructor(
    workspaceRootService: WorkspaceRootService,
    trackNewFiles: TrackWorkspaceNewFiles,
    notifyFilesChanged: NotifyWorkspaceFilesChanged,
    private readonly collaborationCoordinator?: WorkspaceCollaborationCoordinator,
    turnContextAppendHub?: TurnContextAppendHub
  ) {
    this.store = new WorkspaceAgentSignalsStore(turnContextAppendHub)
    this.watcher = new WorkspaceFilesystemWatcher(
      workspaceRootService,
      this.store,
      trackNewFiles,
      notifyFilesChanged
    )
  }

  public start(): void {
    this.watcher.start()
  }

  public beginExecutionSession(sessionId: string): () => void {
    return this.watcher.retainSession(sessionId)
  }

  /** 改动归属账本听原始文件事件的入口：与会话持有的根共用同一个递归监听。 */
  public observeRawPaths(
    workspaceRoot: string,
    observer: WorkspaceRawPathObserver
  ): Promise<{ stop: () => void }> {
    return this.watcher.observeRawPaths(workspaceRoot, observer)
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
    const scopes = [WorkspaceSpaceKind.Project] as const

    return [
      {
        id: 'workspace.filesystem-touches',
        scopes,
        peekCached: (input) => ({
          ...store.peekTurnContextDeltas('workspace.filesystem-touches', input.sessionId, input),
          anchors: [],
        }),
      },
    ]
  }

  /**
   * 组装运行时提示状态时，每个模型轮次执行一次：
   * 将活动工作区根的文件触达排入编码会话历史流水线（编辑守卫内部状态），
   * 然后返回提示线索。文件触达对模型的投递已迁到环境回合上下文。
   */
  public consumeHintsForAgentTurn(
    codingSession: WorkspaceAgentCodingSessionSink,
    activeProjectRoot: Nullable<string>,
    executionChatSessionId: string
  ): WorkspaceAgentTurnHints {
    if (!activeProjectRoot) return { workspaceCollaborationHint: null }

    const drained = this.store.drainTouches(executionChatSessionId, activeProjectRoot)
    codingSession.notifyExternalFilesystemTouches(drained)

    return {
      workspaceCollaborationHint:
        this.collaborationCoordinator?.buildPromptHint({
          rootPath: activeProjectRoot,
          requesterActorId: executionChatSessionId,
        }) ?? null,
    }
  }
}

export { WorkspaceAgentSignalsCoordinator }
