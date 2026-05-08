import type {
  WorkspaceGitFileAction,
  WorkspaceGitFileActionResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitStatusResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import { WorkspaceGitCommandRunner } from './WorkspaceGitCommandRunner'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'

/**
 * Git 单文件操作服务。
 *
 * stage/unstage/discard 都需要先把路径收敛到工作区相对路径，并在操作后重新加载 status，
 * 这样 UI 可以拿到最新文件状态。
 */
class WorkspaceGitFileActionService {
  constructor(
    private readonly gitCommandRunner: WorkspaceGitCommandRunner,
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly loadStatus: () => Promise<WorkspaceGitStatusResult>
  ) {}

  /** 执行文件级 Git 操作。 */
  async performFileAction(
    path: string,
    action: WorkspaceGitFileAction
  ): Promise<WorkspaceGitFileActionResult> {
    const relativePath = this.normalizeGitFilePath(path)

    switch (action) {
      case 'stage':
        await this.gitCommandRunner.runGit(['add', '--', relativePath])
        break
      case 'unstage':
        await this.gitCommandRunner.runGit(['reset', '--', relativePath])
        break
      case 'discard':
        await this.discardFileChange(relativePath)
        break
      default:
        throw new AppError('VALIDATION', '不支持的 Git 文件操作。')
    }

    return {
      action,
      path: relativePath,
      status: await this.loadStatus(),
    }
  }

  /**
   * 丢弃单文件改动。
   *
   * 流程是：如果文件已暂存先 reset；如果是未跟踪文件则 clean；
   * 否则 restore 工作区内容。每一步都重新读取 status，避免基于过期状态继续操作。
   */
  private async discardFileChange(relativePath: string): Promise<void> {
    const status = await this.loadStatus()
    const entry = this.findStatusEntry(status, relativePath)

    if (!entry) {
      return
    }

    if (entry.indexStatus !== '?') {
      await this.gitCommandRunner.runGit(['reset', '--', relativePath])
    }

    const afterUnstage = await this.loadStatus()
    const nextEntry = this.findStatusEntry(afterUnstage, relativePath)
    if (!nextEntry) {
      return
    }

    if (nextEntry.indexStatus === '?' && nextEntry.workTreeStatus === '?') {
      await this.gitCommandRunner.runGit(['clean', '-fd', '--', relativePath])
      return
    }

    await this.gitCommandRunner.runGit(['restore', '--worktree', '--', relativePath])
  }

  /** 在最新 status 里找到目标文件的状态记录。 */
  private findStatusEntry(
    status: WorkspaceGitStatusResult,
    relativePath: string
  ): WorkspaceGitFileStatusEntry | null {
    return status.entries.find((entry) => entry.path === relativePath) ?? null
  }

  /** 把用户路径转换为 git 可接受的工作区相对路径。 */
  private normalizeGitFilePath(path: string): string {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    return this.workspacePathHelper.toRelativePath(resolvedPath)
  }
}

export { WorkspaceGitFileActionService }
