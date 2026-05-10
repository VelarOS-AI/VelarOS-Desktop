import { execFile } from 'child_process'
import { existsSync, lstatSync, mkdirSync, realpathSync, symlinkSync } from 'fs'
import { basename, dirname, join, resolve } from 'path'
import { AppError } from '@shared/error'
import type { RuntimeTargetPromotionResult, RuntimeTargetWorkspace } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'

/** git 命令超时时间，避免 worktree 操作长期挂住主进程请求。 */
const GIT_TIMEOUT_MS = 20_000
/** 自动生成分支名的最大长度。 */
const MAX_BRANCH_SLUG_LENGTH = 72

/**
 * 准备运行目标工作区的输入。
 *
 * - `sessionId`：当前会话 ID，用于生成 session 级主分支和共享 worktree 目录。
 *   同一 session 的多次 run 共用同一个 worktree 目录。
 * - `runId`：当前 run ID，用于在 worktree 内生成 per-run 隔离分支。
 */
interface PrepareRuntimeTargetWorkspaceInput {
  sourceRoot: string
  sessionId: string | null
  runId: string | null
  objective: string | null
}

/** 将运行目标分支推广回源工作区的输入。 */
interface PromoteRuntimeTargetWorkspaceInput {
  sourceRoot: string
  workspace: RuntimeTargetWorkspace
  runId: string | null
  commitMessage: string | null
}

/** 运行目标工作区存储配置。 */
interface RuntimeTargetWorkspaceStoreOptions {
  displayName: string
  branchPrefix: string
  defaultObjectiveSlug: string
  worktreeDirSuffix: string
  commitUserName: string
  commitUserEmail: string
  commitMessagePrefix: string
}

/**
 * 运行目标工作区存储。
 *
 * 隔离策略：
 * - 同一 session 共用一个 worktree 目录，目录名由 session 主分支决定。
 * - 每次 run 在 worktree 内创建独立的 per-run 分支，分支名含 runId slug。
 * - promote 时：① 把 run 分支合并到 worktree 的 session 主分支
 *               ② 把 session 主分支快进合并回源工作区。
 */
class RuntimeTargetWorkspaceStore {
  constructor(private readonly options: RuntimeTargetWorkspaceStoreOptions) {}

  /** 准备隔离 worktree。同一 session 复用同一 worktree 目录，每次 run 使用独立分支。 */
  async prepare(input: PrepareRuntimeTargetWorkspaceInput): Promise<RuntimeTargetWorkspace> {
    const sourceRoot = realpathSync(resolve(input.sourceRoot))
    await this.assertGitWorkspace(sourceRoot)

    // 同时读取基准分支、commit 和 dirty 状态，写入 RuntimeTargetWorkspace 供诊断使用。
    const [baseBranch, baseCommit, status] = await Promise.all([
      this.git(sourceRoot, ['branch', '--show-current']).catch(() => ''),
      this.git(sourceRoot, ['rev-parse', 'HEAD']),
      this.git(sourceRoot, ['status', '--porcelain']),
    ])
    const baseCommitRef = baseCommit.trim()

    // session 主分支：同一 session 的所有 run 共用一个 worktree 目录
    const sessionBranchName = this.buildSessionBranchName(input)
    // run 分支：每次 run 在 worktree 内使用独立分支
    const runBranchName = this.buildRunBranchName(input)
    // worktree 目录由 session 主分支决定，同 session 多 run 共用
    const targetRoot = this.getTargetRoot(sourceRoot, sessionBranchName)
    const existed = existsSync(targetRoot)

    if (existed) {
      // 同 session 的 worktree 可复用；校验目录必须是有效 worktree（不要求具体分支）。
      await this.assertExistingWorktreeDir(targetRoot)
    } else {
      mkdirSync(dirname(targetRoot), { recursive: true })
      // 先把 session 主分支强制指向基准 commit，再创建 worktree，确保干净起点。
      await this.git(sourceRoot, ['branch', '-f', sessionBranchName, baseCommitRef])
      await this.git(sourceRoot, ['worktree', 'add', targetRoot, sessionBranchName])
    }

    // 在 worktree 内切到 per-run 分支，若已存在则复用（同 runId 重入）。
    const currentBranch = (await this.git(targetRoot, ['branch', '--show-current'])).trim()
    if (currentBranch !== runBranchName) {
      const runBranchExists = await this.git(targetRoot, ['branch', '--list', runBranchName])
        .then((out) => out.trim().length > 0)
        .catch(() => false)
      if (runBranchExists) {
        await this.git(targetRoot, ['checkout', runBranchName])
      } else {
        // 从 session 主分支最新 commit 创建 run 分支。
        const sessionTip = await this.git(targetRoot, ['rev-parse', sessionBranchName]).catch(
          () => baseCommitRef
        )
        await this.git(targetRoot, ['checkout', '-b', runBranchName, sessionTip.trim()])
      }
    }

    // node_modules 体积大，优先用 symlink 复用源工作区依赖。
    this.ensureDependencyLink(sourceRoot, targetRoot)

    return {
      mode: 'worktree',
      sourceRoot,
      targetRoot,
      branchName: runBranchName,
      sessionBranchName,
      baseBranch: baseBranch.trim() || null,
      baseCommit: baseCommitRef || null,
      dirtySource: status.trim().length > 0,
      reused: existed,
      createdAt: Date.now(),
    }
  }

  /** 创建直接指向源工作区的运行目标，主要用于不需要隔离的手动场景。 */
  createSourceWorkspace(sourceRoot: string): RuntimeTargetWorkspace {
    const normalizedRoot = resolve(sourceRoot)

    return {
      mode: 'source',
      sourceRoot: normalizedRoot,
      targetRoot: normalizedRoot,
      branchName: null,
      sessionBranchName: null,
      baseBranch: null,
      baseCommit: null,
      dirtySource: false,
      reused: true,
      createdAt: Date.now(),
    }
  }

  /**
   * 将隔离 worktree 的变更提交并快进合并回源工作区。
   *
   * promote 顺序：
   * 1. 提交 run 分支上的未提交变更。
   * 2. 把 run 分支合并到 worktree 的 session 主分支（merge commit 或 ff）。
   * 3. 把 session 主分支快进合并（ff-only）到源工作区。
   */
  async promote(input: PromoteRuntimeTargetWorkspaceInput): Promise<RuntimeTargetPromotionResult> {
    const sourceRoot = realpathSync(resolve(input.sourceRoot))
    const workspace = input.workspace
    if (workspace.mode !== 'worktree' || !workspace.branchName) {
      // source 模式没有隔离分支，不能推广。
      throw new AppError(
        'VALIDATION',
        `Only an isolated ${this.options.displayName} worktree can be promoted back to the source workspace.`
      )
    }
    if (realpathSync(resolve(workspace.sourceRoot)) !== sourceRoot) {
      // 防止把其它项目的目标分支合并到当前源工作区。
      throw new AppError(
        'PERMISSION',
        `${this.options.displayName} belongs to a different source workspace.`,
        undefined,
        {
          sourceRoot,
          targetSourceRoot: workspace.sourceRoot,
        }
      )
    }

    await this.assertGitWorkspace(sourceRoot)
    const sourceStatus = (await this.git(sourceRoot, ['status', '--porcelain'])).trim()
    if (sourceStatus) {
      // 源工作区必须干净，否则快进合并无法明确归因。
      throw new AppError(
        'VALIDATION',
        `Cannot promote ${this.options.displayName} while the source workspace has uncommitted changes.`,
        undefined,
        {
          sourceRoot,
          status: sourceStatus,
        }
      )
    }

    const targetRoot = workspace.targetRoot
    const runBranchName = workspace.branchName

    // 1. 提交 run 分支上的未提交变更。
    const targetStatus = (await this.git(targetRoot, ['status', '--porcelain'])).trim()
    if (targetStatus) {
      await this.git(targetRoot, ['add', '-A'])
      // node_modules 可能是源工作区依赖链接，绝不能被 promotion 提交回项目。
      await this.git(targetRoot, ['reset', '--', 'node_modules']).catch(() => '')
      const stagedFiles = (await this.git(targetRoot, ['diff', '--cached', '--name-only'])).trim()
      if (stagedFiles) {
        await this.git(targetRoot, [
          '-c',
          `user.name=${this.options.commitUserName}`,
          '-c',
          `user.email=${this.options.commitUserEmail}`,
          'commit',
          '-m',
          input.commitMessage?.trim() ||
            `${this.options.commitMessagePrefix} ${input.runId ?? runBranchName}`,
        ])
      }
    }

    // 2. 把 run 分支合并到 worktree 的 session 主分支。
    //    session 主分支从 branchName 推导：将最后的 runId slug 部分替换回 session slug。
    // session 主分支名存在 workspace.sessionBranchName；若缺失（旧格式兼容），回退到 runBranchName。
    const sessionBranchName = workspace.sessionBranchName ?? runBranchName
    const currentBranch = (await this.git(targetRoot, ['branch', '--show-current'])).trim()
    if (currentBranch !== sessionBranchName) {
      await this.git(targetRoot, ['checkout', sessionBranchName])
    }
    // merge --no-ff 确保 run 贡献在历史中有迹可查。
    await this.git(targetRoot, [
      '-c',
      `user.name=${this.options.commitUserName}`,
      '-c',
      `user.email=${this.options.commitUserEmail}`,
      'merge',
      '--no-ff',
      '-m',
      `Merge run ${input.runId ?? runBranchName} into session branch`,
      runBranchName,
    ])

    // 3. 把 session 主分支快进合并到源工作区。
    const [sourceBranch, commitSha, changedFilesOutput] = await Promise.all([
      this.git(sourceRoot, ['branch', '--show-current']).catch(() => ''),
      this.git(targetRoot, ['rev-parse', 'HEAD']),
      this.git(sourceRoot, ['diff', '--name-only', `HEAD..${sessionBranchName}`]),
    ])
    const mergeOutput = await this.git(sourceRoot, ['merge', '--ff-only', sessionBranchName])

    return {
      sourceRoot,
      targetRoot,
      branchName: runBranchName,
      sourceBranch: sourceBranch.trim() || null,
      commitSha: commitSha.trim() || null,
      changedFiles: changedFilesOutput
        .split(/\r?\n/)
        .map((file) => file.trim())
        .filter((file) => file.length > 0),
      mergeOutput: mergeOutput.trim(),
      promotedAt: Date.now(),
    }
  }

  /** 校验 sourceRoot 必须是 git 顶层目录。 */
  private async assertGitWorkspace(sourceRoot: string): Promise<void> {
    const gitRoot = (await this.git(sourceRoot, ['rev-parse', '--show-toplevel'])).trim()
    if (realpathSync(resolve(gitRoot)) !== sourceRoot) {
      throw new AppError(
        'PERMISSION',
        `${this.options.displayName} worktree must be created from the locked project root.`,
        undefined,
        {
          gitRoot,
          sourceRoot,
        }
      )
    }
  }

  /** 校验已存在的目标目录是有效的 git worktree（不限定具体分支）。 */
  private async assertExistingWorktreeDir(targetRoot: string): Promise<void> {
    // 只验证目录是个有效 worktree，不要求特定分支（同 session 复用）。
    const gitDir = await this.git(targetRoot, ['rev-parse', '--git-dir']).catch(() => '')
    if (!gitDir.trim()) {
      throw new AppError(
        'VALIDATION',
        `${this.options.displayName} path exists but is not a valid git worktree.`,
        undefined,
        { targetRoot }
      )
    }
  }

  /**
   * 构造 session 级主分支名。
   * 格式：{prefix}/session-{sessionSlug}
   * worktree 目录使用此分支名，同一 session 所有 run 共用。
   */
  private buildSessionBranchName(input: PrepareRuntimeTargetWorkspaceInput): string {
    const sessionSlug =
      (input.sessionId ?? 'manual').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'manual'

    return `${this.options.branchPrefix}/s-${sessionSlug}`.slice(0, MAX_BRANCH_SLUG_LENGTH)
  }

  /**
   * 构造 per-run 分支名。
   * 格式：{prefix}/session-{sessionSlug}/run-{runSlug}-{objectiveSlug}
   * 每次 run 在 worktree 内创建独立分支。
   */
  private buildRunBranchName(input: PrepareRuntimeTargetWorkspaceInput): string {
    const sessionSlug =
      (input.sessionId ?? 'manual').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'manual'
    const runSlug =
      (input.runId ?? 'manual').replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'manual'
    const objectiveSlug = this.slugify(input.objective ?? this.options.defaultObjectiveSlug)
    const readable = objectiveSlug ? `-${objectiveSlug}` : ''

    return `${this.options.branchPrefix}/r-${runSlug}${readable}`.slice(0, MAX_BRANCH_SLUG_LENGTH)
  }

  /**
   * 从 run 分支名推导出 session 主分支名。
   * run 分支名格式：{prefix}/r-{runSlug}-{...}
   * session 主分支：{prefix}/s-{sessionSlug}
   */
  private deriveSessionBranchFromRun(runBranchName: string): string {
    // 取 /run- 之前的部分作为 session 分支名
    const runIndex = runBranchName.indexOf('/run-')
    if (runIndex !== -1) {
      return runBranchName.slice(0, runIndex)
    }
    // 兼容旧格式（无 /run- 段），直接返回原分支名（指向 source，仍可快进）
    return runBranchName
  }

  /** 根据源目录和 session 分支名计算 worktree 目录（同 session 共用）。 */
  private getTargetRoot(sourceRoot: string, sessionBranchName: string): string {
    const sourceName = basename(sourceRoot) || 'project'
    const safeBranch = sessionBranchName
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')

    return join(dirname(sourceRoot), `${sourceName}${this.options.worktreeDirSuffix}`, safeBranch)
  }

  /** 将源工作区 node_modules 链接到目标 worktree。 */
  private ensureDependencyLink(sourceRoot: string, targetRoot: string): void {
    const sourceNodeModules = join(sourceRoot, 'node_modules')
    const targetNodeModules = join(targetRoot, 'node_modules')
    if (!existsSync(sourceNodeModules) || existsSync(targetNodeModules)) {
      return
    }

    try {
      symlinkSync(
        sourceNodeModules,
        targetNodeModules,
        platformCompatibility.getDirectorySymlinkType()
      )
    } catch (error) {
      const targetExists = existsSync(targetNodeModules)
      if (!targetExists) {
        // 链接失败且目标路径不存在，说明依赖不可复用，需要明确抛错。
        throw new AppError(
          'SYSTEM',
          `Failed to link source dependencies into ${this.options.displayName} worktree: ${
            error instanceof Error ? error.message : String(error)
          }`,
          error
        )
      }

      const stat = lstatSync(targetNodeModules)
      if (!stat.isSymbolicLink() && !stat.isDirectory()) {
        // 目标已存在但不是目录/链接，后续启动会很难排查，提前失败。
        throw new AppError(
          'SYSTEM',
          `${this.options.displayName} worktree dependency path exists but is not usable.`,
          undefined,
          { targetNodeModules }
        )
      }
    }
  }

  /** 把 objective 转成安全分支名片段。 */
  private slugify(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36)
  }

  /** 执行 git 命令并把 stderr 包装成 AppError。 */
  private async git(cwd: string, args: string[]): Promise<string> {
    const shellEnv = await shellEnvironmentService.getShellEnv()

    return new Promise((resolvePromise, reject) => {
      execFile(
        'git',
        args,
        {
          cwd,
          env: shellEnv,
          timeout: GIT_TIMEOUT_MS,
          maxBuffer: 1024 * 1024 * 4,
        },
        (error, stdout, stderr) => {
          if (error) {
            reject(
              new AppError(
                'SYSTEM',
                stderr.trim() || error.message || `git ${args.join(' ')} failed`,
                error
              )
            )
            return
          }

          resolvePromise(stdout)
        }
      )
    })
  }
}

export { RuntimeTargetWorkspaceStore }
export type {
  PrepareRuntimeTargetWorkspaceInput,
  PromoteRuntimeTargetWorkspaceInput,
  RuntimeTargetWorkspaceStoreOptions,
}
