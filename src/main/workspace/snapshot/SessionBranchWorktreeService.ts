import { RuntimeWorkspaceStore } from '../../execution/devWorkbench/RuntimeWorkspace'
import { storagePathService } from '../../storage/core/PathService'

import { GitShadowSnapshotEngine } from './GitShadowSnapshotEngine'

interface EnsureBranchWorktreeInput {
  sourceRoot: string
  sessionId: string
  branchId: string
  /** 分叉点的影子快照 commit；提供时新分支 worktree 起始文件等于分叉时刻状态。 */
  baseCommit?: LooseOptional<string>
}

interface RemoveBranchWorktreeInput {
  sourceRoot: string
  sessionId: string
  branchId: string
}

interface EnsureBranchWorktreeResult {
  /** 当前源工作区是否支持 worktree 隔离（非 git 根为 false，退化为仅对话/源根原地）。 */
  supported: boolean
  /** 分支独立 worktree 目录；不支持时为 null。 */
  worktreePath: Nullable<string>
}

/**
 * 会话级分支的「文件隔离层」协调器。
 *
 * 与 {@link WorkspaceSnapshotService}（分支内时间旅行用影子快照）分工：本服务负责**分支之间**的
 * 物理隔离——每个非 main 分支映射到一个独立工作树目录，切分支即把会话活动根指向该目录，
 * main 分支保持在用户真实源根原地。底层复用通用 {@link RuntimeWorkspaceStore}（负责建/删工作树、
 * 依赖软链、幂等），分支前缀与目录后缀与 devWorkbench 隔离开。
 *
 * worktree 默认放进 app 受管目录（不污染用户项目父目录）；仅当受管目录与源根跨卷时回退到源根同级，
 * 以保证 node_modules 软链可靠。非 git 根不支持隔离，返回 `supported: false`，由调用方退化为仅对话分支。
 */
class SessionBranchWorktreeService {
  private readonly log = Log.tag('SessionBranchWorktreeService')
  private readonly store = new RuntimeWorkspaceStore({
    displayName: 'session branch',
    branchPrefix: 'velaros-branch',
    worktreeDirSuffix: '.velaros-branch-worktrees',
    resolveContainerDir: (sourceRoot) => storagePathService.getBranchWorktreesBaseDir(sourceRoot),
  })

  constructor(private readonly gitEngine: GitShadowSnapshotEngine = new GitShadowSnapshotEngine()) {}

  /** 确保分支 worktree 存在并返回其路径；非 git 根返回 `supported: false`。 */
  public async ensure(input: EnsureBranchWorktreeInput): Promise<EnsureBranchWorktreeResult> {
    if (!(await this.gitEngine.isAvailable(input.sourceRoot))) {
      return { supported: false, worktreePath: null }
    }
    const worktreePath = await this.store.ensureWorktree(
      input.sourceRoot,
      input.sessionId,
      input.branchId,
      input.baseCommit
    )
    return { supported: true, worktreePath }
  }

  /** 删除分支 worktree 及其后备分支（幂等；非 git 根直接返回）。 */
  public async remove(input: RemoveBranchWorktreeInput): Promise<void> {
    if (!(await this.gitEngine.isAvailable(input.sourceRoot))) {
      return
    }
    try {
      await this.store.removeWorktree(input.sourceRoot, input.sessionId, input.branchId)
    } catch (error) {
      // 清理失败不应阻断分支删除主流程，记录后吞掉。
      this.log.warn('session branch worktree removal failed', {
        sessionId: input.sessionId,
        branchId: input.branchId,
        error: String(error),
      })
    }
  }
}

export { SessionBranchWorktreeService }
export type {
  EnsureBranchWorktreeInput,
  EnsureBranchWorktreeResult,
  RemoveBranchWorktreeInput,
}
