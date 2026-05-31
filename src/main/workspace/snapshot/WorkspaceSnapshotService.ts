import type { WorkspaceCheckpointRef } from '@shared/types'

import { GitShadowSnapshotEngine } from './GitShadowSnapshotEngine'

interface CaptureCheckpointInput {
  root: string
  sessionId: string
  checkpointId: string
  label?: LooseOptional<string>
}

interface RestoreCheckpointInput {
  root: string
  ref: WorkspaceCheckpointRef
}

interface DeleteCheckpointInput {
  root: string
  sessionId: string
  checkpointId: string
  ref: WorkspaceCheckpointRef
}

/**
 * 工作区快照服务：会话级时间旅行的「文件层」协调器。
 *
 * 职责：按根目录探测可用引擎（v1 仅 git 影子快照，非 git 根优雅降级为仅对话时间旅行），
 * 对外暴露捕获 / 还原 / 删除检查点的统一入口。检查点元数据（列表、游标、与对话快照的对应关系）
 * 由会话持久化层拥有；本服务保持无状态，仅执行底层引擎操作并返回可持久化的引用。
 *
 * 安全：底层 git 引擎只写私有 ref、用隔离 index，绝不触碰用户分支/HEAD/index/stash（见引擎注释）。
 */
class WorkspaceSnapshotService {
  private readonly log = Log.tag('WorkspaceSnapshotService')
  private readonly availability = new Map<string, boolean>()

  constructor(private readonly gitEngine: GitShadowSnapshotEngine = new GitShadowSnapshotEngine()) {}

  /** 当前工作区是否支持文件级快照（结果按根目录缓存）。 */
  public async isSupported(root: string): Promise<boolean> {
    const cached = this.availability.get(root)
    if (isPresent(cached)) {
      return cached
    }
    const available = await this.gitEngine.isAvailable(root)
    this.availability.set(root, available)
    return available
  }

  /**
   * 捕获一个工作区检查点；不支持文件快照时返回 `unsupported`（不报错，让检查点退化为仅对话）。
   */
  public async capture(input: CaptureCheckpointInput): Promise<WorkspaceCheckpointRef> {
    if (!(await this.isSupported(input.root))) {
      return { kind: 'unsupported' }
    }
    try {
      const { commitId } = await this.gitEngine.capture({
        root: input.root,
        sessionId: input.sessionId,
        checkpointId: input.checkpointId,
        message: input.label,
      })
      return { kind: 'git', commitId }
    } catch (error) {
      // 捕获失败不应阻断对话流程，降级为仅对话检查点并记录原因。
      this.log.warn('workspace checkpoint capture failed; degrading to conversation-only', {
        sessionId: input.sessionId,
        checkpointId: input.checkpointId,
        error: String(error),
      })
      return { kind: 'unsupported' }
    }
  }

  /** 把工作区还原到给定检查点引用；返回是否真的还原了文件。 */
  public async restore(input: RestoreCheckpointInput): Promise<{ restored: boolean }> {
    if (input.ref.kind !== 'git') {
      return { restored: false }
    }
    await this.gitEngine.restore({ root: input.root, commitId: input.ref.commitId })
    return { restored: true }
  }

  /** 删除某检查点对应的底层快照对象（会话删除或超出保留上限时调用，幂等）。 */
  public async deleteCheckpoint(input: DeleteCheckpointInput): Promise<void> {
    if (input.ref.kind !== 'git') {
      return
    }
    await this.gitEngine.deleteCheckpoint({
      root: input.root,
      sessionId: input.sessionId,
      checkpointId: input.checkpointId,
    })
  }
}

export { WorkspaceSnapshotService }
export type { CaptureCheckpointInput, DeleteCheckpointInput, RestoreCheckpointInput }
