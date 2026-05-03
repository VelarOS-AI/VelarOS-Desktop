import { execFile } from 'child_process'
import { readFile, stat } from 'fs/promises'
import { promisify } from 'util'
import type {
  WorkspaceGitBranch,
  WorkspaceGitCommitResult,
  WorkspaceGitDiffOptions,
  WorkspaceGitDiffResult,
  WorkspaceGitFileStatusEntry,
  WorkspaceGitLineStats,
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

  async commitAllChanges(message?: string): Promise<WorkspaceGitCommitResult> {
    const beforeStatus = await this.getStatus()
    if (beforeStatus.isClean) {
      throw new AppError('VALIDATION', '当前工作区没有可提交的改动。')
    }

    const lineStats = await this.getLineStats()
    await this.runGit(['add', '-A', '--'])

    const stagedStatus = await this.getStatus()
    if (!stagedStatus.stagedFiles) {
      throw new AppError('VALIDATION', '当前工作区没有可提交的改动。')
    }

    const commitMessage =
      message?.trim() || this.workspaceGitHelper.createCommitMessage(stagedStatus)
    await this.runGit(['commit', '-m', commitMessage])
    const commitSha = (await this.runGit(['rev-parse', '--verify', 'HEAD'])).trim()

    return {
      commitSha,
      message: commitMessage,
      changedFiles: stagedStatus.changedFiles,
      lineStats,
    }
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
    const args = status.upstream
      ? ['push']
      : ['push', '--set-upstream', 'origin', branch]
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
