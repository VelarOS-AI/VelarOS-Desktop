import type {
  WorkspaceGitFileAction,
  WorkspaceGitFileActionResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitStatusResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import { WorkspaceGitCommandRunner } from './WorkspaceGitCommandRunner'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'

class WorkspaceGitFileActionService {
  constructor(
    private readonly gitCommandRunner: WorkspaceGitCommandRunner,
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly loadStatus: () => Promise<WorkspaceGitStatusResult>,
  ) {}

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

  private findStatusEntry(
    status: WorkspaceGitStatusResult,
    relativePath: string
  ): WorkspaceGitFileStatusEntry | null {
    return status.entries.find((entry) => entry.path === relativePath) ?? null
  }

  private normalizeGitFilePath(path: string): string {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    return this.workspacePathHelper.toRelativePath(resolvedPath)
  }
}

export { WorkspaceGitFileActionService }
