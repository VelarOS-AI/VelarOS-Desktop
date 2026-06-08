import { Result } from '@velaros/core/result'
import type {
  SystemEnsureSessionBranchWorktreeResult,
  SystemWorkspaceRootScope,
} from '@velaros/core/types'
import { persistSessionWorkspaceOverview } from '@hooks/workspace/sessionWorkspace/sessionSync'
import { rendererIpc } from '@/ipc'

/**
 * 会话级分支「文件隔离层」副作用（包 IPC）。
 *
 * 每个非 main 分支映射到独立 git worktree；切分支时把活动根指向该目录。非 git 根返回
 * `supported: false`，上层退化为仅对话分支（不动文件、不切根）。失败不阻断分支主流程。
 */

export async function ensureBranchWorktree(input: {
  sessionId: string
  sourceRoot: string
  branchId: string
  baseCommit?: LooseOptional<string>
}): Promise<SystemEnsureSessionBranchWorktreeResult> {
  try {
    return Result.unwrap(
      await rendererIpc.workspace.ensureSessionBranchWorktree({
        sessionId: input.sessionId,
        sourceRoot: input.sourceRoot,
        branchId: input.branchId,
        baseCommit: toOptional(input.baseCommit),
      })
    )
  } catch (error) {
    Log.tag('chatBranchEffects').warn('ensure session branch worktree failed', {
      sessionId: input.sessionId,
      branchId: input.branchId,
      error: String(error),
    })
    return { supported: false, worktreePath: null }
  }
}

export async function removeBranchWorktree(input: {
  sessionId: string
  sourceRoot: string
  branchId: string
}): Promise<void> {
  try {
    Result.unwrap(
      await rendererIpc.workspace.removeSessionBranchWorktree({
        sessionId: input.sessionId,
        sourceRoot: input.sourceRoot,
        branchId: input.branchId,
      })
    )
  } catch (error) {
    // 清理失败按幂等处理：残留 worktree 不影响功能，仅占用磁盘。
    Log.tag('chatBranchEffects').debug('remove session branch worktree skipped', {
      sessionId: input.sessionId,
      branchId: input.branchId,
      error: String(error),
    })
  }
}

/**
 * 切换会话活动工作区根。
 *
 * `project` scope（回 `main` 源根）会持久化工作区概览，使 `activeRoot` 写入 `localStorage`；
 * `branch-managed`（分支 `worktree`）**不**持久化——`worktree` 不在可选 `roots` 内，投影会把 `activeRoot`
 * 写成 `null` 反而清掉 `main` 记录。分支活动根在会话激活时由 `reconcileBranchActiveRoot` 根据 `activeBranchId` 重建。
 */
export async function setActiveWorkspaceRoot(
  sessionId: string,
  path: string,
  scope: SystemWorkspaceRootScope = 'project'
): Promise<void> {
  try {
    const overview = Result.unwrap(
      await rendererIpc.workspace.setActiveWorkspaceRoot(sessionId, path, scope)
    )
    if (scope === 'project') {
      persistSessionWorkspaceOverview(sessionId, overview)
    }
  } catch (error) {
    Log.tag('chatBranchEffects').warn('set active workspace root failed', {
      sessionId,
      path,
      scope,
      error: String(error),
    })
  }
}
