import { AppError } from '@shared/error'
import type {
  WorkspaceGitFileAction,
  WorkspaceGitFileActionResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitStatusResult,
} from '@shared/types'

import type { WorkspacePaths } from '../Paths'

import { type GitCommandRunner } from './CommandRunner'

/**
 * Git 单文件操作服务。
 *
 * stage/unstage/discard 都需要先把路径收敛到工作区相对路径，并在操作后重新加载 status，
 * 这样 UI 可以拿到最新文件状态。
 */
class GitFileActions {
  constructor(
    private readonly gitCommandRunner: GitCommandRunner,
    private readonly workspacePaths: WorkspacePaths,
    private readonly loadStatus: () => Promise<WorkspaceGitStatusResult>
  ) {}

  /** 执行文件级 Git 操作。 */
  public async performFileAction(
    path: string,
    action: WorkspaceGitFileAction
  ): Promise<WorkspaceGitFileActionResult> {
    const relativePath = this.normalizeGitFilePath(path)
    const status = await this.loadStatus()
    const entry = this.findStatusEntry(status, relativePath)
    const pathspecs = this.getEntryPathspecs(entry, relativePath)

    switch (action) {
      case 'stage':
        await this.gitCommandRunner.runGit(['add', '--', ...pathspecs])
        break
      case 'unstage':
        await this.gitCommandRunner.runGit(['reset', '--', ...pathspecs])
        break
      case 'discard':
        await this.discardFileChange(relativePath, status)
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
  private async discardFileChange(
    relativePath: string,
    status: WorkspaceGitStatusResult
  ): Promise<void> {
    const entry = this.findStatusEntry(status, relativePath)

    if (!entry) {
      return
    }

    const pathspecs = this.getEntryPathspecs(entry, relativePath)
    if (entry.indexStatus !== '?') {
      await this.gitCommandRunner.runGit(['reset', '--', ...pathspecs])
    }

    if (entry.originalPath) {
      await this.gitCommandRunner.runGit(['clean', '-fd', '--', relativePath])
      await this.gitCommandRunner.runGit(['restore', '--worktree', '--', entry.originalPath])
      return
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

  /** Rename/copy entries need both old and new paths for file-level git commands. */
  private getEntryPathspecs(
    entry: Nullable<WorkspaceGitFileStatusEntry>,
    fallbackPath: string
  ): string[] {
    if (!entry?.originalPath) {
      return [fallbackPath]
    }

    return this.normalizeGitFilePaths([entry.originalPath, fallbackPath])
  }

  /** 在最新 status 里找到目标文件的状态记录。 */
  private findStatusEntry(
    status: WorkspaceGitStatusResult,
    relativePath: string
  ): Nullable<WorkspaceGitFileStatusEntry> {
    return (<T,>(value: T) => (isPresent(value) ? value : null))(status.entries.find((entry) => entry.path === relativePath))
  }

  /** 把用户路径转换为 git 可接受的工作区相对路径。 */
  private normalizeGitFilePath(path: string): string {
    const resolvedPath = this.workspacePaths.resolveWithinRoot(path)
    this.workspacePaths.assertPathIsModelVisible(resolvedPath)
    return this.workspacePaths.toRelativePath(resolvedPath)
  }

  /** 把多路径 pathspec 统一归一化并去重。 */
  private normalizeGitFilePaths(paths: readonly string[]): string[] {
    const normalized = new Set<string>()
    for (const path of paths) {
      normalized.add(this.normalizeGitFilePath(path))
    }
    return [...normalized]
  }
}

export { GitFileActions, GitFileActions as WorkspaceGitFileActionService }
