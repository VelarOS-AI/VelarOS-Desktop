import { isEmpty, isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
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
  WorkspaceGitRemoteActionOptions,
  WorkspaceGitRemoteActionResult,
  WorkspaceGitRestoreResult,
  WorkspaceGitStatusResult,
} from '@velaros-ai/workspace'

import type { WorkspacePaths } from '../../Paths'

import { GitCommandRunner } from './CommandRunner'
import { GitFileActions } from './FileActions'
import { GitLineStats } from './LineStats'
import type { GitParser } from './Parser'

const DEFAULT_GIT_LOG_LIMIT = 60
const MAX_GIT_LOG_LIMIT = 200

/**
 * 工作区 Git 门面。
 *
 * 这里把 status、diff、commit、branch、push/pull、文件级操作和行数统计统一成领域对象，
 * 让上层不需要拼 git 参数，也能集中做引用名和路径安全校验。
 */
class GitStore {
  // 低层 git 命令执行器，只负责在工作区根目录运行 git。
  private readonly gitCommandRunner: GitCommandRunner
  // 文件级 stage/unstage/discard 操作比较细，拆出去避免主门面过长。
  private readonly gitFileActionService: GitFileActions
  // 行数统计需要兼容已跟踪和未跟踪文件，单独封装便于维护。
  private readonly gitLineStatsService: GitLineStats

  constructor(
    private readonly gitParser: GitParser,
    private readonly workspacePaths: WorkspacePaths
  ) {
    this.gitCommandRunner = new GitCommandRunner(workspacePaths)
    this.gitFileActionService = new GitFileActions(this.gitCommandRunner, workspacePaths, () =>
      this.getStatus()
    )
    this.gitLineStatsService = new GitLineStats(this.gitCommandRunner, gitParser, workspacePaths)
  }

  /** 读取 `git status --short --branch` 并解析成 UI/工具稳定使用的结构。 */
  public async getStatus(): Promise<WorkspaceGitStatusResult> {
    const output = await this.gitCommandRunner.runGit(['status', '--short', '--branch'])
    return this.gitParser.createStatusResult(output)
  }

  /** 读取当前分支名；比完整 status 更轻，供顶栏 lineStats 快照使用。 */
  public async getCurrentBranchName(): Promise<Nullable<string>> {
    try {
      const branch = (
        await this.gitCommandRunner.runGit(['rev-parse', '--abbrev-ref', 'HEAD'])
      ).trim()
      return branch === 'HEAD' ? null : branch
    } catch {
      // arch-guard:silent-catch-ok 非 git 仓库或 detached 探测失败按无分支处理
      return null
    }
  }

  /** 初始化当前工作区为 Git 仓库。 */
  public async initializeRepository(): Promise<void> {
    await this.gitCommandRunner.runGit(['init'])
  }

  /** 快捷返回当前所有变更文件。 */
  public async listChangedFiles(): Promise<WorkspaceGitFileStatusEntry[]> {
    const status = await this.getStatus()
    return status.entries
  }

  /** 列出本地与远程分支，同时带上当前分支、upstream 和最近提交时间。 */
  public async listBranches(): Promise<WorkspaceGitBranch[]> {
    const output = await this.gitCommandRunner.runGit([
      'for-each-ref',
      '--sort=-committerdate',
      '--format=%(refname:short)%09%(refname)%09%(HEAD)%09%(upstream:short)%09%(committerdate:unix)%09%(symref)',
      'refs/heads',
      'refs/remotes',
    ])
    return this.gitParser.createBranchListResult(output)
  }

  /**
   * 查询提交历史。
   *
   * 未指定分支时查询 --all；指定分支前会先校验 revision，避免把类似参数注入到 git 命令里。
   */
  public async listCommits(options: WorkspaceGitLogOptions = {}): Promise<WorkspaceGitLogEntry[]> {
    const limit = this.normalizeLogLimit(options.limit)
    const args = [
      'log',
      `--max-count=${limit}`,
      '--date-order',
      '--format=%H%x1f%h%x1f%s%x1f%an%x1f%ae%x1f%ct%x1f%D%x1e',
    ]
    const branch = options.branch?.trim()
    const path = options.path?.trim()

    if (branch) {
      this.assertValidRevision(branch)
      args.push(branch)
    } else if (!path) {
      args.push('--all')
    }

    // 文件历史：跟随重命名地拉取某个文件的提交记录。--follow 需要恰好一个 pathspec。
    if (path) {
      args.push('--follow', '--', this.normalizeGitFilePath(path))
    }

    try {
      const output = await this.gitCommandRunner.runGit(args)
      return this.gitParser.createLogResult(output)
    } catch (error) {
      const message = AppError.from(error).message.toLowerCase()
      // 空仓库或无效引用对“列表”语义来说返回空数组更友好，其他错误继续抛出。
      if (
        message.includes('does not have any commits') ||
        message.includes('bad revision') ||
        message.includes('unknown revision')
      )
        return []

      throw error
    }
  }

  /** 汇总当前工作区的增删行统计，包括未跟踪文本文件。 */
  public async getLineStats(): Promise<WorkspaceGitLineStats> {
    return this.gitLineStatsService.getLineStats()
  }

  /**
   * 获取工作区/暂存区/指定提交的 diff。
   *
   * commitSha 存在时转到 show patch；否则默认比较工作区，staged=true 时比较暂存区。
   */
  public async getDiff(options: WorkspaceGitDiffOptions = {}): Promise<WorkspaceGitDiffResult> {
    if (options.commitSha) return this.getCommitDiff(options)

    const args = ['diff']
    if (options.staged) {
      args.push('--cached')
    }

    const pathspecs = this.normalizeGitFilePaths([options.originalPath, options.path])
    if (!isEmpty(pathspecs)) {
      args.push('--', ...pathspecs)
    }

    const output = await this.gitCommandRunner.runGit(args)
    return this.gitParser.createDiffResult(output, !!options.staged, options.path, options.maxChars)
  }

  /** 获取某个提交的 patch；path 存在时只查看工作区内对应文件。 */
  private async getCommitDiff(options: WorkspaceGitDiffOptions): Promise<WorkspaceGitDiffResult> {
    const commitSha = options.commitSha?.trim() ?? ''
    this.assertValidRevision(commitSha)

    const args = ['show', '--format=', '--patch', commitSha]
    const pathspecs = this.normalizeGitFilePaths([options.originalPath, options.path])
    if (!isEmpty(pathspecs)) {
      args.push('--', ...pathspecs)
    }

    const output = await this.gitCommandRunner.runGit(args)
    return this.gitParser.createDiffResult(output, false, options.path, options.maxChars, 'commit')
  }

  /** 读取某个提交下单个文件的完整内容（`git show <sha>:<path>`）。 */
  public async showFileAtCommit(commitSha: string, path: string): Promise<string> {
    const revision = commitSha.trim()
    this.assertValidRevision(revision)
    const relativePath = this.normalizeGitFilePath(path)
    return this.gitCommandRunner.runGit(['show', `${revision}:${relativePath}`])
  }

  /** 对单个文件执行 stage、unstage 或 discard，并返回操作后的最新 status。 */
  public async performFileAction(
    path: string,
    action: WorkspaceGitFileAction
  ): Promise<WorkspaceGitFileActionResult> {
    return this.gitFileActionService.performFileAction(path, action)
  }

  /**
   * 提交当前改动。
   *
   * 如果传入 paths，只提交这些路径：先清空暂存区，再精确 add 指定文件；
   * 否则提交整个工作区。提交前会再次确认确实存在 stagedFiles。
   */
  public async commitAllChanges(
    message?: string,
    paths?: readonly string[]
  ): Promise<WorkspaceGitCommitResult> {
    const beforeStatus = await this.getStatus()
    if (beforeStatus.isClean) {
      throw new AppError('VALIDATION', '当前工作区没有可提交的改动。')
    }

    const commitPaths = this.normalizeCommitPaths(paths)
    if (!isEmpty(commitPaths)) {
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
    const commitMessage = message?.trim() || this.gitParser.createCommitMessage(stagedStatus)
    await this.gitCommandRunner.runGit(['commit', '-m', commitMessage])
    const commitSha = (await this.gitCommandRunner.runGit(['rev-parse', '--verify', 'HEAD'])).trim()

    return {
      commitSha,
      message: commitMessage,
      changedFiles: stagedStatus.stagedFiles,
      lineStats,
    }
  }

  /** 把用户路径标准化成 git 相对路径，并去重。 */
  private normalizeCommitPaths(paths?: readonly string[]): string[] {
    if (!paths || isEmpty(paths)) return []

    const normalized = new Set<string>()
    for (const path of paths) {
      const relativePath = this.normalizeGitFilePath(path)
      normalized.add(relativePath)
    }
    return [...normalized]
  }

  /** 把一组可选路径转成去重的 git 相对 pathspec。 */
  private normalizeGitFilePaths(paths: ReadonlyArray<string | undefined>): string[] {
    const normalized = new Set<string>()
    for (const path of paths) {
      if (!path) {
        continue
      }

      normalized.add(this.normalizeGitFilePath(path))
    }
    return [...normalized]
  }

  /** 提交结果里展示的是暂存区行数统计。 */
  private async getStagedLineStats(): Promise<WorkspaceGitLineStats> {
    return this.gitLineStatsService.getStagedLineStats()
  }

  /** 切换或新建并切换分支；分支名禁止空白、首尾空格和以 '-' 开头。 */
  public async switchBranch(
    branch: string,
    options: { create?: boolean; startPoint?: string } = {}
  ): Promise<void> {
    const targetBranch = branch.trim()
    const startPoint = options.startPoint?.trim()

    if (
      !targetBranch ||
      targetBranch !== branch ||
      targetBranch.startsWith('-') ||
      (isPresent(startPoint) && (startPoint !== options.startPoint || startPoint.startsWith('-')))
    ) {
      throw new AppError('VALIDATION', '目标分支名称无效。')
    }

    const branches = await this.listBranches()
    const branchExists = branches.some(
      (entry) => entry.kind !== 'remote' && entry.name === targetBranch
    )
    if (options.create && branchExists) {
      throw new AppError('VALIDATION', `本地分支已存在：${targetBranch}`)
    }

    if (!options.create && !branchExists) {
      throw new AppError('VALIDATION', `找不到本地分支：${targetBranch}`)
    }

    if (startPoint && !branches.some((entry) => entry.name === startPoint)) {
      throw new AppError('VALIDATION', `找不到分支起点：${startPoint}`)
    }

    const args = options.create ? ['switch', '--create', targetBranch] : ['switch', targetBranch]
    if (options.create && startPoint) {
      const tracksRemote = branches.some(
        (entry) => entry.kind === 'remote' && entry.name === startPoint
      )
      if (tracksRemote) args.push('--track')
      args.push(startPoint)
    }

    await this.gitCommandRunner.runGit(args)
  }

  /** 只创建本地分支，不切换当前 HEAD。 */
  public async createBranch(branch: string): Promise<void> {
    const targetBranch = branch.trim()

    if (!targetBranch || targetBranch !== branch || targetBranch.startsWith('-')) {
      throw new AppError('VALIDATION', '目标分支名称无效。')
    }

    const branches = await this.listBranches()
    const branchExists = branches.some(
      (entry) => entry.kind !== 'remote' && entry.name === targetBranch
    )
    if (branchExists) {
      throw new AppError('VALIDATION', `本地分支已存在：${targetBranch}`)
    }

    await this.gitCommandRunner.runGit(['branch', targetBranch])
  }

  /** 获取并清理远程跟踪引用，不合并或改写当前工作树。 */
  public async fetchRemotes(
    options: WorkspaceGitRemoteActionOptions = {}
  ): Promise<WorkspaceGitRemoteActionResult> {
    const status = await this.getStatus()
    const branch = this.assertCurrentBranch(status)
    const output = await this.gitCommandRunner.runGit(['fetch', '--prune'], options)

    return {
      action: 'fetch',
      branch,
      upstream: status.upstream,
      output: output.trim(),
    }
  }

  /** 对当前分支执行 ff-only pull，并用 autostash 避免本地改动直接阻塞。 */
  public async updateCurrentBranch(
    options: WorkspaceGitRemoteActionOptions = {}
  ): Promise<WorkspaceGitRemoteActionResult> {
    const status = await this.getStatus()
    const branch = this.assertCurrentBranch(status)
    if (!status.upstream) {
      throw new AppError('VALIDATION', `当前分支 ${branch} 没有关联的远程跟踪分支。`)
    }

    const output = await this.gitCommandRunner.runGit(['pull', '--ff-only', '--autostash'], options)
    return {
      action: 'update',
      branch,
      upstream: status.upstream,
      output: output.trim(),
    }
  }

  /** 推送当前分支；没有 upstream 时自动设置到 origin/当前分支名。 */
  public async uploadCurrentBranch(
    options: WorkspaceGitRemoteActionOptions = {}
  ): Promise<WorkspaceGitRemoteActionResult> {
    const status = await this.getStatus()
    const branch = this.assertCurrentBranch(status)
    const args = status.upstream ? ['push'] : ['push', '--set-upstream', 'origin', branch]
    const output = await this.gitCommandRunner.runGit(args, options)

    return {
      action: 'upload',
      branch,
      upstream: status.upstream ?? `origin/${branch}`,
      output: output.trim(),
    }
  }

  /**
   * 把刚创建的提交还原回工作区。
   *
   * 只有传入提交等于 HEAD 时才允许 reset --mixed HEAD~1，避免误撤销更早历史。
   */
  public async restoreCommitToWorkingTree(
    commitSha: string
  ): Promise<Nullable<WorkspaceGitRestoreResult>> {
    const headCommitSha = await this.getHeadCommitSha()
    if (headCommitSha !== commitSha) return null

    await this.gitCommandRunner.runGit(['reset', '--mixed', 'HEAD~1'])
    const status = await this.getStatus()

    return {
      commitSha,
      changedFiles: status.changedFiles,
    }
  }

  /** 获取当前 HEAD 完整 SHA。 */
  private async getHeadCommitSha(): Promise<string> {
    return (await this.gitCommandRunner.runGit(['rev-parse', '--verify', 'HEAD'])).trim()
  }

  /** 需要远程操作时，必须能识别当前本地分支。 */
  private assertCurrentBranch(status: WorkspaceGitStatusResult): string {
    if (!status.branch) {
      throw new AppError('VALIDATION', '当前 Git 工作区没有可识别的本地分支。')
    }

    return status.branch
  }

  /** Git revision 只接受干净字符串，避免被解释为命令参数。 */
  private assertValidRevision(revision: string): void {
    if (!revision || revision !== revision.trim() || revision.startsWith('-')) {
      throw new AppError('VALIDATION', 'Git 引用名称无效。')
    }
  }

  /** 把任意工作区路径转换成 git 命令需要的相对路径。 */
  private normalizeGitFilePath(path: string): string {
    const resolvedPath = this.workspacePaths.resolveWithinRoot(path)
    this.workspacePaths.assertPathIsModelVisible(resolvedPath)
    return this.workspacePaths.toRelativePath(resolvedPath)
  }

  /** 限制 log 数量，防止一次性拉取过多历史。 */
  private normalizeLogLimit(limit?: number): number {
    if (!Number.isFinite(limit)) return DEFAULT_GIT_LOG_LIMIT

    return Math.min(Math.max(Math.floor(limit ?? DEFAULT_GIT_LOG_LIMIT), 1), MAX_GIT_LOG_LIMIT)
  }
}
export { GitStore }
