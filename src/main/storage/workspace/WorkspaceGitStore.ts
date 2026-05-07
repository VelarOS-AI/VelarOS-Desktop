import type {
  WorkspaceGitBranch,
  WorkspaceGitCommitResult,
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileAction,
  WorkspaceGitFileActionResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitLineStats,
  WorkspaceGitLogEntry,
  WorkspaceGitLogOptions,
  WorkspaceGitRemoteActionResult,
  WorkspaceGitRestoreResult,
  WorkspaceGitStatusResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import { WorkspaceGitCommandRunner } from './WorkspaceGitCommandRunner'
import { WorkspaceGitFileActionService } from './WorkspaceGitFileActionService'
import { WorkspaceGitLineStatsService } from './WorkspaceGitLineStatsService'
import type { WorkspaceGitHelper } from './utils/WorkspaceGitHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'

const DEFAULT_GIT_LOG_LIMIT = 60
const MAX_GIT_LOG_LIMIT = 200

class WorkspaceGitStore {
  private readonly gitCommandRunner: WorkspaceGitCommandRunner
  private readonly gitFileActionService: WorkspaceGitFileActionService
  private readonly gitLineStatsService: WorkspaceGitLineStatsService

  constructor(
    private readonly workspaceGitHelper: WorkspaceGitHelper,
    private readonly workspacePathHelper: WorkspacePathHelper
  ) {
    this.gitCommandRunner = new WorkspaceGitCommandRunner(workspacePathHelper)
    this.gitFileActionService = new WorkspaceGitFileActionService(
      this.gitCommandRunner,
      workspacePathHelper,
      () => this.getStatus()
    )
    this.gitLineStatsService = new WorkspaceGitLineStatsService(
      this.gitCommandRunner,
      workspaceGitHelper,
      workspacePathHelper
    )
  }

  async getStatus(): Promise<WorkspaceGitStatusResult> {
    const output = await this.gitCommandRunner.runGit(['status', '--short', '--branch'])
    return this.workspaceGitHelper.createStatusResult(output)
  }

  async listChangedFiles(): Promise<WorkspaceGitFileStatusEntry[]> {
    const status = await this.getStatus()
    return status.entries
  }

  async listBranches(): Promise<WorkspaceGitBranch[]> {
    const output = await this.gitCommandRunner.runGit([
      'branch',
      '--format=%(refname:short)%09%(HEAD)%09%(upstream:short)',
    ])
    return this.workspaceGitHelper.createBranchListResult(output)
  }

  async listCommits(options: WorkspaceGitLogOptions = {}): Promise<WorkspaceGitLogEntry[]> {
    const limit = this.normalizeLogLimit(options.limit)
    const args = [
      'log',
      `--max-count=${limit}`,
      '--date-order',
      '--format=%H%x1f%h%x1f%s%x1f%an%x1f%ae%x1f%ct%x1f%D%x1e',
    ]
    const branch = options.branch?.trim()

    if (branch) {
      this.assertValidRevision(branch)
      args.push(branch)
    } else {
      args.push('--all')
    }

    try {
      const output = await this.gitCommandRunner.runGit(args)
      return this.workspaceGitHelper.createLogResult(output)
    } catch (error) {
      const message = AppError.from(error).message.toLowerCase()
      if (
        message.includes('does not have any commits') ||
        message.includes('bad revision') ||
        message.includes('unknown revision')
      ) {
        return []
      }

      throw error
    }
  }

  async getLineStats(): Promise<WorkspaceGitLineStats> {
    return this.gitLineStatsService.getLineStats()
  }

  async getDiff(options: WorkspaceGitDiffOptions = {}): Promise<WorkspaceGitDiffResult> {
    if (options.commitSha) {
      return this.getCommitDiff(options)
    }

    const args = ['diff']
    if (options.staged) {
      args.push('--cached')
    }

    if (options.path) {
      const resolvedPath = this.workspacePathHelper.resolveWithinRoot(options.path)
      this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
      args.push('--', this.workspacePathHelper.toRelativePath(resolvedPath))
    }

    const output = await this.gitCommandRunner.runGit(args)
    return this.workspaceGitHelper.createDiffResult(
      output,
      options.staged ?? false,
      options.path,
      options.maxChars
    )
  }

  private async getCommitDiff(options: WorkspaceGitDiffOptions): Promise<WorkspaceGitDiffResult> {
    const commitSha = options.commitSha?.trim() ?? ''
    this.assertValidRevision(commitSha)

    const args = ['show', '--format=', '--patch', commitSha]
    if (options.path) {
      const relativePath = this.normalizeGitFilePath(options.path)
      args.push('--', relativePath)
    }

    const output = await this.gitCommandRunner.runGit(args)
    return this.workspaceGitHelper.createDiffResult(
      output,
      false,
      options.path,
      options.maxChars,
      'commit'
    )
  }

  async performFileAction(
    path: string,
    action: WorkspaceGitFileAction
  ): Promise<WorkspaceGitFileActionResult> {
    return this.gitFileActionService.performFileAction(path, action)
  }

  async commitAllChanges(
    message?: string,
    paths?: readonly string[]
  ): Promise<WorkspaceGitCommitResult> {
    const beforeStatus = await this.getStatus()
    if (beforeStatus.isClean) {
      throw new AppError('VALIDATION', '当前工作区没有可提交的改动。')
    }

    const commitPaths = this.normalizeCommitPaths(paths)
    if (commitPaths.length) {
      await this.gitCommandRunner.runGit(['reset', '--'])
      await this.gitCommandRunner.runGit(['add', '-A', '--', ...commitPaths])
    } else {
      await this.gitCommandRunner.runGit(['add', '-A', '--'])
    }

    const stagedStatus = await this.getStatus()
    if (!stagedStatus.stagedFiles) {
      throw new AppError('VALIDATION', '当前工作区没有可提交的改动。')
    }

    const lineStats = await this.getStagedLineStats()
    const commitMessage =
      message?.trim() || this.workspaceGitHelper.createCommitMessage(stagedStatus)
    await this.gitCommandRunner.runGit(['commit', '-m', commitMessage])
    const commitSha = (await this.gitCommandRunner.runGit(['rev-parse', '--verify', 'HEAD'])).trim()

    return {
      commitSha,
      message: commitMessage,
      changedFiles: stagedStatus.stagedFiles,
      lineStats,
    }
  }

  private normalizeCommitPaths(paths?: readonly string[]): string[] {
    if (!paths?.length) {
      return []
    }

    const normalized = new Set<string>()
    for (const path of paths) {
      const relativePath = this.normalizeGitFilePath(path)
      normalized.add(relativePath)
    }
    return [...normalized]
  }

  private async getStagedLineStats(): Promise<WorkspaceGitLineStats> {
    return this.gitLineStatsService.getStagedLineStats()
  }

  async switchBranch(branch: string, options: { create?: boolean } = {}): Promise<void> {
    const targetBranch = branch.trim()

    if (!targetBranch || targetBranch !== branch || targetBranch.startsWith('-')) {
      throw new AppError('VALIDATION', '目标分支名称无效。')
    }

    const branches = await this.listBranches()
    const branchExists = branches.some((entry) => entry.name === targetBranch)
    if (options.create && branchExists) {
      throw new AppError('VALIDATION', `本地分支已存在：${targetBranch}`)
    }

    if (!options.create && !branchExists) {
      throw new AppError('VALIDATION', `找不到本地分支：${targetBranch}`)
    }

    await this.gitCommandRunner.runGit(
      options.create ? ['switch', '--create', targetBranch] : ['switch', targetBranch]
    )
  }

  async createBranch(branch: string): Promise<void> {
    const targetBranch = branch.trim()

    if (!targetBranch || targetBranch !== branch || targetBranch.startsWith('-')) {
      throw new AppError('VALIDATION', '目标分支名称无效。')
    }

    const branches = await this.listBranches()
    const branchExists = branches.some((entry) => entry.name === targetBranch)
    if (branchExists) {
      throw new AppError('VALIDATION', `本地分支已存在：${targetBranch}`)
    }

    await this.gitCommandRunner.runGit(['branch', targetBranch])
  }

  async updateCurrentBranch(): Promise<WorkspaceGitRemoteActionResult> {
    const status = await this.getStatus()
    const branch = this.assertCurrentBranch(status)
    if (!status.upstream) {
      throw new AppError('VALIDATION', `当前分支 ${branch} 没有关联的远程跟踪分支。`)
    }

    const output = await this.gitCommandRunner.runGit(['pull', '--ff-only', '--autostash'])
    return {
      action: 'update',
      branch,
      upstream: status.upstream,
      output: output.trim(),
    }
  }

  async uploadCurrentBranch(): Promise<WorkspaceGitRemoteActionResult> {
    const status = await this.getStatus()
    const branch = this.assertCurrentBranch(status)
    const args = status.upstream ? ['push'] : ['push', '--set-upstream', 'origin', branch]
    const output = await this.gitCommandRunner.runGit(args)

    return {
      action: 'upload',
      branch,
      upstream: status.upstream ?? `origin/${branch}`,
      output: output.trim(),
    }
  }

  async restoreCommitToWorkingTree(commitSha: string): Promise<WorkspaceGitRestoreResult | null> {
    const headCommitSha = await this.getHeadCommitSha()
    if (headCommitSha !== commitSha) {
      return null
    }

    await this.gitCommandRunner.runGit(['reset', '--mixed', 'HEAD~1'])
    const status = await this.getStatus()

    return {
      commitSha,
      changedFiles: status.changedFiles,
    }
  }

  private async getHeadCommitSha(): Promise<string> {
    return (await this.gitCommandRunner.runGit(['rev-parse', '--verify', 'HEAD'])).trim()
  }

  private assertCurrentBranch(status: WorkspaceGitStatusResult): string {
    if (!status.branch) {
      throw new AppError('VALIDATION', '当前 Git 工作区没有可识别的本地分支。')
    }

    return status.branch
  }

  private assertValidRevision(revision: string): void {
    if (!revision || revision !== revision.trim() || revision.startsWith('-')) {
      throw new AppError('VALIDATION', 'Git 引用名称无效。')
    }
  }

  private normalizeGitFilePath(path: string): string {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    return this.workspacePathHelper.toRelativePath(resolvedPath)
  }

  private normalizeLogLimit(limit?: number): number {
    if (!Number.isFinite(limit)) {
      return DEFAULT_GIT_LOG_LIMIT
    }

    return Math.min(Math.max(Math.floor(limit ?? DEFAULT_GIT_LOG_LIMIT), 1), MAX_GIT_LOG_LIMIT)
  }

}
export { WorkspaceGitStore }
