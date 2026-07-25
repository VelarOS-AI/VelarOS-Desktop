import { compact, isPresent, Log, toNullable } from '@velaros-ai/core'
import type {
  SystemDiffWorkspaceCheckpointResult,
  SystemRestoreWorkspaceCheckpointResult,
  WorkspaceCheckpointDiffFailure,
  WorkspaceCheckpointRestoreFailure,
  WorkspaceCheckpointSnapshot,
} from '@velaros-ai/core/types'

import { GitShadowSnapshotEngine } from './GitShadowSnapshotEngine'

interface CaptureCheckpointInput {
  /** 会话当时的全部候选根（非 git 根会被自动跳过）。 */
  roots: string[]
  sessionId: string
  checkpointId: string
  label?: LooseOptional<string>
}

interface RestoreCheckpointInput {
  snapshot: WorkspaceCheckpointSnapshot
}

interface DiffCheckpointInput {
  before: WorkspaceCheckpointSnapshot
  after: WorkspaceCheckpointSnapshot
}

interface DeleteCheckpointInput {
  sessionId: string
  checkpointId: string
  snapshot: WorkspaceCheckpointSnapshot
}

/**
 * 工作区快照服务：线性回退的「文件层」协调器（原地多根）。
 *
 * 职责：对会话当时的**每个 `git` 根**各做一次影子快照（私有 `ref`），把多根结果聚合成一个
 * {@link WorkspaceCheckpointSnapshot} 返回；还原 / 删除时按快照里记录的根逐个原地操作。
 * 非 `git` 根自动跳过（退化为仅对话）。本服务无状态，检查点元数据由会话持久化层拥有。
 *
 * 安全：底层 `git` 引擎只写私有 `ref`、用隔离 `index`，绝不触碰用户分支/`HEAD`/`index`/`stash`（见引擎注释）。
 * 原地语义：还原直接改对应仓库的真实工作树（不建 `worktree`、不切活动根、不碰 `node_modules`）。
 */
class WorkspaceSnapshotService {
  private readonly log = Log.tag('WorkspaceSnapshotService')
  private readonly availability = new Map<string, boolean>()

  constructor(private readonly gitEngine: GitShadowSnapshotEngine = new GitShadowSnapshotEngine()) {}

  /** 某根是否支持文件级快照（是否 git 工作树；结果按根目录缓存）。 */
  public async isSupported(root: string): Promise<boolean> {
    const cached = this.availability.get(root)
    if (isPresent(cached)) return cached
    const available = await this.gitEngine.isAvailable(root)
    this.availability.set(root, available)
    return available
  }

  /**
   * 对所有候选根逐个捕获影子快照，聚合成多根快照。
   *
   * 非 git 根跳过；单根捕获失败不阻断其余根（记录原因）。返回的 `roots` 为空表示无任何可快照根。
   */
  public async capture(input: CaptureCheckpointInput): Promise<WorkspaceCheckpointSnapshot> {
    const roots = compact((
      await Promise.all(
        input.roots.map(async (root) => {
          if (!(await this.isSupported(root))) return null
          try {
            const { commitId } = await this.gitEngine.capture({
              root,
              sessionId: input.sessionId,
              checkpointId: input.checkpointId,
              message: input.label,
            })
            return { root, commitId }
          } catch (error) {
            // 单根捕获失败不应阻断对话或其余根，跳过并记录原因。
            this.log.warn('workspace checkpoint capture failed for root; skipping', {
              sessionId: input.sessionId,
              checkpointId: input.checkpointId,
              root,
              error: String(error),
            })
            return null
          }
        })
      )
    ))
    return { roots }
  }

  /** 按多根快照原地还原各仓库工作树；单根失败不阻断其余根，返回成功还原的根数。 */
  public async restore(
    input: RestoreCheckpointInput
  ): Promise<SystemRestoreWorkspaceCheckpointResult> {
    let restoredRoots = 0
    const failedRoots: WorkspaceCheckpointRestoreFailure[] = []
    for (const entry of input.snapshot.roots) {
      try {
        await this.gitEngine.restore({ root: entry.root, commitId: entry.commitId })
        restoredRoots += 1
      } catch (error) {
        const errorMessage = String(error)
        failedRoots.push({
          root: entry.root,
          commitId: entry.commitId,
          error: errorMessage,
        })
        this.log.warn('workspace checkpoint restore failed for root; skipping', {
          root: entry.root,
          commitId: entry.commitId,
          error: errorMessage,
        })
      }
    }
    return {
      restored: restoredRoots > 0,
      restoredRoots,
      failedRoots,
    }
  }

  public async diff(input: DiffCheckpointInput): Promise<SystemDiffWorkspaceCheckpointResult> {
    const afterByRoot = new Map(input.after.roots.map((entry) => [entry.root, entry]))
    const results = await Promise.all(
      input.before.roots.map(async (beforeEntry) => {
        const afterEntry = afterByRoot.get(beforeEntry.root)
        if (!afterEntry) return null
        try {
          return {
            changes: await this.gitEngine.diff({
              root: beforeEntry.root,
              fromCommitId: beforeEntry.commitId,
              toCommitId: afterEntry.commitId,
            }),
            failure: null,
          }
        } catch (error) {
          const failure: WorkspaceCheckpointDiffFailure = {
            root: beforeEntry.root,
            fromCommitId: beforeEntry.commitId,
            toCommitId: afterEntry.commitId,
            error: String(error),
          }
          this.log.warn('workspace checkpoint diff failed for root; skipping', failure)
          return {
            changes: [],
            failure,
          }
        }
      })
    )

    return {
      changes: results.flatMap((entry) => entry?.changes ?? []),
      failedRoots: compact(results.map((entry) => toNullable(entry?.failure))),
    }
  }

  /** 删除多根快照对应的底层影子 ref（会话/分支删除或超出保留上限时调用，逐根幂等）。 */
  public async deleteCheckpoint(input: DeleteCheckpointInput): Promise<void> {
    for (const entry of input.snapshot.roots) {
      await this.gitEngine.deleteCheckpoint({
        root: entry.root,
        sessionId: input.sessionId,
        checkpointId: input.checkpointId,
      })
    }
  }
}

export { WorkspaceSnapshotService }
export type {
  CaptureCheckpointInput,
  DeleteCheckpointInput,
  DiffCheckpointInput,
  RestoreCheckpointInput,
}
