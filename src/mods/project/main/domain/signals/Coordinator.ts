import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import type {
  WorkspaceRawPathObserver,
  WorkspaceRawPathSource,
} from '../../snapshot/WorkspaceRunAttribution'

import {
  type NotifyWorkspaceFilesChanged,
  type TrackWorkspaceNewFiles,
  WorkspaceFilesystemWatcher,
} from './Watcher'

/**
 * 面向智能体的工作区感知门面：
 * - 文件系统监听器向界面报告变更，同时向执行归属账本交付原始路径。
 */
class WorkspaceAgentSignalsCoordinator implements WorkspaceRawPathSource {
  private readonly watcher: WorkspaceFilesystemWatcher

  constructor(
    workspaceRootService: WorkspaceRootServiceApi,
    trackNewFiles: TrackWorkspaceNewFiles,
    notifyFilesChanged: NotifyWorkspaceFilesChanged
  ) {
    this.watcher = new WorkspaceFilesystemWatcher(
      workspaceRootService,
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
  }
}

export { WorkspaceAgentSignalsCoordinator }
