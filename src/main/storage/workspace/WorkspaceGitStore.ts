import { execFile } from 'child_process'
import { readFile, stat } from 'fs/promises'
import { promisify } from 'util'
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
import { shellEnvironmentService } from '../core/ShellEnvironmentService'
import type { WorkspaceGitHelper } from './utils/WorkspaceGitHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'

const execFileAsync = promisify(execFile)
const MAX_UNTRACKED_LINE_STAT_BYTES = 1024 * 1024
const MAX_UNTRACKED_LINE_STAT_FILES = 100
const DEFAULT_GIT_LOG_LIMIT = 60
const MAX_GIT_LOG_LIMIT = 200

class WorkspaceGitStore {
  private readonly log = Log.tag('WorkspaceGitStore')

  constructor(
    private readonly workspaceGitHelper: WorkspaceGitHelper,
    private readonly workspacePathHelper: WorkspacePathHelper
  ) {}

  async getStatus(): Promise<WorkspaceGitStatusResult> {
    const output = await this.runGit(['status', '--short', '--branch'])
    return this.workspaceGitHelper.createStatusResult(output)
  }

  async listChangedFiles(): Promise<WorkspaceGitFileStatusEntry[]> {
    const status = await this.getStatus()
    return status.entries
  }

  async listBranches(): Promise<WorkspaceGitBranch[]> {
    const output = await this.runGit([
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
      const output = await this.runGit(args)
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
    const trackedStats = await this.getTrackedLineStats()
    const untrackedStats = await this.getUntrackedLineStats()

    return this.mergeLineStats(trackedStats, untrackedStats)
  }

  private async getTrackedLineStats(): Promise<WorkspaceGitLineStats> {
    try {
      const output = await this.runGit(['diff', '--numstat', 'HEAD', '--'])
      return this.workspaceGitHelper.createLineStatsResult(output)
    } catch {
      const [cachedOutput, workingOutput] = await Promise.all([
        this.runGit(['diff', '--cached', '--numstat', '--']),
        this.runGit(['diff', '--numstat', '--']),
      ])
      return this.workspaceGitHelper.createLineStatsResult(`${cachedOutput}\n${workingOutput}`)
    }
  }

  private async getUntrackedLineStats(): Promise<WorkspaceGitLineStats> {
    const output = await this.runGit(['ls-files', '--others', '--exclude-standard', '-z'])
    const paths = output.split('\0').filter(Boolean).slice(0, MAX_UNTRACKED_LINE_STAT_FILES)
    const initialStats: WorkspaceGitLineStats = {
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      binaryFiles: 0,
    }

    const partialStats = await Promise.all(
      paths.map((path) => this.getUntrackedFileLineStats(path))
    )
    return partialStats.reduce((stats, entry) => this.mergeLineStats(stats, entry), initialStats)
  }

  private async getUntrackedFileLineStats(path: string): Promise<WorkspaceGitLineStats> {
    const emptyStats: WorkspaceGitLineStats = {
      additions: 0,
      deletions: 0,
      changedFiles: 0,
      binaryFiles: 0,
    }

    try {
      const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
      const fileStat = await stat(resolvedPath)
      if (!fileStat.isFile()) {
        return emptyStats
      }

      if (fileStat.size > MAX_UNTRACKED_LINE_STAT_BYTES) {
        return {
          ...emptyStats,
          changedFiles: 1,
          binaryFiles: 1,
        }
      }

      const content = await readFile(resolvedPath)
      if (content.includes(0)) {
        return {
          ...emptyStats,
          changedFiles: 1,
          binaryFiles: 1,
        }
      }

      return {
        ...emptyStats,
        additions: this.countTextLines(content.toString('utf8')),
        changedFiles: 1,
      }
    } catch {
      return emptyStats
    }
  }

  private countTextLines(content: string): number {
    if (!content.length) {
      return 0
    }

    const lines = content.split(/\r\n|\r|\n/)
    return lines[lines.length - 1] === '' ? lines.length - 1 : lines.length
  }

  private mergeLineStats(
    left: WorkspaceGitLineStats,
    right: WorkspaceGitLineStats
  ): WorkspaceGitLineStats {
    return {
      additions: left.additions + right.additions,
      deletions: left.deletions + right.deletions,
      changedFiles: left.changedFiles + right.changedFiles,
      binaryFiles: left.binaryFiles + right.binaryFiles,
    }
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

    const output = await this.runGit(args)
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

    const output = await this.runGit(args)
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
    const relativePath = this.normalizeGitFilePath(path)

    switch (action) {
      case 'stage':
        await this.runGit(['add', '--', relativePath])
        break
      case 'unstage':
        await this.runGit(['reset', '--', relativePath])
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
      status: await this.getStatus(),
    }
  }

  private async discardFileChange(relativePath: string): Promise<void> {
    const status = await this.getStatus()
    const entry = this.findStatusEntry(status, relativePath)

    if (!entry) {
      return
    }

    if (entry.indexStatus !== '?') {
      await this.runGit(['reset', '--', relativePath])
    }

    const afterUnstage = await this.getStatus()
    const nextEntry = this.findStatusEntry(afterUnstage, relativePath)
    if (!nextEntry) {
      return
    }

    if (nextEntry.indexStatus === '?' && nextEntry.workTreeStatus === '?') {
      await this.runGit(['clean', '-fd', '--', relativePath])
      return
    }

    await this.runGit(['restore', '--worktree', '--', relativePath])
  }

  private findStatusEntry(
    status: WorkspaceGitStatusResult,
    relativePath: string
  ): WorkspaceGitFileStatusEntry | null {
    return status.entries.find((entry) => entry.path === relativePath) ?? null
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
      await this.runGit(['reset', '--'])
      await this.runGit(['add', '-A', '--', ...commitPaths])
    } else {
      await this.runGit(['add', '-A', '--'])
    }

    const stagedStatus = await this.getStatus()
    if (!stagedStatus.stagedFiles) {
      throw new AppError('VALIDATION', '当前工作区没有可提交的改动。')
    }

    const lineStats = await this.getStagedLineStats()
    const commitMessage =
      message?.trim() || this.workspaceGitHelper.createCommitMessage(stagedStatus)
    await this.runGit(['commit', '-m', commitMessage])
    const commitSha = (await this.runGit(['rev-parse', '--verify', 'HEAD'])).trim()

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
    const output = await this.runGit(['diff', '--cached', '--numstat', '--'])
    return this.workspaceGitHelper.createLineStatsResult(output)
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

    await this.runGit(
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

    await this.runGit(['branch', targetBranch])
  }

  async updateCurrentBranch(): Promise<WorkspaceGitRemoteActionResult> {
    const status = await this.getStatus()
    const branch = this.assertCurrentBranch(status)
    if (!status.upstream) {
      throw new AppError('VALIDATION', `当前分支 ${branch} 没有关联的远程跟踪分支。`)
    }

    const output = await this.runGit(['pull', '--ff-only', '--autostash'])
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
    const output = await this.runGit(args)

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

    await this.runGit(['reset', '--mixed', 'HEAD~1'])
    const status = await this.getStatus()

    return {
      commitSha,
      changedFiles: status.changedFiles,
    }
  }

  private async getHeadCommitSha(): Promise<string> {
    return (await this.runGit(['rev-parse', '--verify', 'HEAD'])).trim()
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

  private async runGit(args: string[]): Promise<string> {
    const cwd = this.workspacePathHelper.getRootPath()
    const shellEnv = await shellEnvironmentService.getShellEnv()
    this.log.debug('git command start', { args })

    try {
      const { stdout, stderr } = await execFileAsync('git', args, {
        cwd,
        env: shellEnv,
        maxBuffer: 1024 * 1024,
      })

      if (stderr.trim()) {
        this.log.debug('git command stderr', { args, stderr: stderr.truncate(200) })
      }

      return stdout
    } catch (error) {
      const appError = AppError.from(error)
      const message = appError.message.toLowerCase()
      if (message.includes('not a git repository')) {
        throw new AppError('VALIDATION', '当前工作区不是 Git 仓库', error)
      }

      const output = this.getGitErrorOutput(error)
      throw new AppError(
        'PLATFORM',
        output ? `Git 命令执行失败：${output}` : `Git 命令执行失败：git ${args.join(' ')}`,
        error
      )
    }
  }

  private getGitErrorOutput(error: unknown): string | null {
    if (typeof error !== 'object' || error === null) {
      return null
    }

    const stderr = 'stderr' in error ? String(error.stderr ?? '').trim() : ''
    const stdout = 'stdout' in error ? String(error.stdout ?? '').trim() : ''
    const output = stderr || stdout

    return output ? output.truncate(260) : null
  }
}
export { WorkspaceGitStore }
