import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { AppError } from '@shared/error'
import type { RuntimeTargetPromotionResult, RuntimeTargetWorkspace } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { shellEnvService } from '../storage/core/ShellEnv'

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
interface PrepareRuntimeWorkspaceInput {
  sourceRoot: string
  sessionId: string | null
  runId: string | null
  objective: string | null
}

/** 将运行目标分支推广回源工作区的输入。 */
interface PromoteRuntimeWorkspaceInput {
  sourceRoot: string
  workspace: RuntimeTargetWorkspace
  runId: string | null
  commitMessage: string | null
}

/** 运行目标工作区存储配置。 */
interface RuntimeWorkspaceStoreOptions {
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
 * - 每次 run 在 worktree 内创建独立的 per-run 分支，分支名为 {prefix}/{sessionId}/{executionId}。
 * - promote 时：① 把 run 分支 squash merge 到 worktree 的 session 主分支（一次 run 一个 commit）
 *               ② 删除 run 分支
 * - session 主分支由人工审核后手动合并回项目主分支，系统不介入。
 */
class RuntimeWorkspaceStore {
  private readonly log = Log.tag('RuntimeWorkspaceStore')

  constructor(private readonly options: RuntimeWorkspaceStoreOptions) {}

  /** 准备隔离 worktree。同一 session 复用同一 worktree 目录，每次 run 使用独立分支。 */
  public async prepare(input: PrepareRuntimeWorkspaceInput): Promise<RuntimeTargetWorkspace> {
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
    // run 分支：每次 run 在 worktree 内使用独立分支（executionId 即 runId）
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
  public createSourceWorkspace(sourceRoot: string): RuntimeTargetWorkspace {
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
  public async promote(input: PromoteRuntimeWorkspaceInput): Promise<RuntimeTargetPromotionResult> {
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

    // 2. 将 run 分支 squash merge 到 session 主分支，一次 run 一个 commit。
    const sessionBranchName = workspace.sessionBranchName ?? runBranchName
    const currentBranch = (await this.git(targetRoot, ['branch', '--show-current'])).trim()
    if (currentBranch !== sessionBranchName) {
      await this.git(targetRoot, ['checkout', sessionBranchName])
    }

    // squash：把 run 分支所有变更压成一个 commit，保持 session 主线历史整洁。
    await this.git(targetRoot, ['merge', '--squash', runBranchName])

    // 检查 squash 后是否有实际文件变更。
    const squashedStaged = (
      await this.git(targetRoot, ['diff', '--cached', '--name-only'])
    ).trim()

    const squashCommitMessage = this.buildSquashCommitMessage(input)

    if (squashedStaged) {
      await this.git(targetRoot, [
        '-c',
        `user.name=${this.options.commitUserName}`,
        '-c',
        `user.email=${this.options.commitUserEmail}`,
        'commit',
        '-m',
        squashCommitMessage,
      ])
    }

    // 3. 删除 run 分支（已合并，不再需要）。
    await this.git(targetRoot, ['branch', '-D', runBranchName]).catch(() => {
      // 删除失败不阻断 promote，仅记录警告。
    })

    // 3. 将 session 主分支快进合并到源工作区。
    const sourceBranch = (await this.git(sourceRoot, ['branch', '--show-current'])).trim()
    if (sourceBranch && squashedStaged) {
      await this.git(sourceRoot, ['merge', '--ff-only', sessionBranchName])
    }

    const [commitSha, changedFilesOutput] = await Promise.all([
      this.git(targetRoot, ['rev-parse', 'HEAD']),
      this.git(targetRoot, ['diff', '--name-only', `HEAD~1..HEAD`]).catch(() => ''),
    ])

    return {
      sourceRoot,
      targetRoot,
      branchName: sessionBranchName,
      sourceBranch: sessionBranchName,
      commitSha: commitSha.trim() || null,
      changedFiles: changedFilesOutput
        .split(/\r?\n/)
        .map((file) => file.trim())
        .filter((file) => file.length > 0),
      mergeOutput: squashedStaged ? squashCommitMessage : '（本次 run 无有效变更）',
      promotedAt: Date.now(),
    }
  }

  /**
   * 隔离 worktree 上是否仍存在「推广时会处理的」实质变更：
   * - 相对 HEAD 的工作区/索引有 diff，或存在非忽略未跟踪文件（排除仅 node_modules）
   * - 或 run 分支相对 session 分支在合并基之上多出 commit
   */
  public async hasPromotionPendingChanges(workspace: RuntimeTargetWorkspace): Promise<boolean> {
    if (workspace.mode !== 'worktree' || !workspace.branchName) {
      return false
    }

    const targetRoot = workspace.targetRoot
    const runBranch = workspace.branchName
    const sessionBranch = workspace.sessionBranchName ?? runBranch

    const trackedDiff = (await this.git(targetRoot, ['diff', '--name-only', 'HEAD'])).trim()
    const untracked = (await this.git(targetRoot, ['ls-files', '--others', '--exclude-standard'])).trim()
    const pathSet = new Set<string>()
    for (const line of trackedDiff.split(/\r?\n/)) {
      const p = line.trim()
      if (p) {
        pathSet.add(p)
      }
    }
    for (const line of untracked.split(/\r?\n/)) {
      const p = line.trim()
      if (p) {
        pathSet.add(p)
      }
    }

    for (const path of pathSet) {
      if (!this.isNodeModulesPath(path)) {
        return true
      }
    }

    if (runBranch === sessionBranch) {
      return false
    }

    const mergeBase = (await this.git(targetRoot, ['merge-base', sessionBranch, runBranch])).trim()
    if (!mergeBase) {
      return false
    }

    const ahead = (await this.git(targetRoot, ['rev-list', '--count', `${mergeBase}..${runBranch}`])).trim()
    const n = Number.parseInt(ahead, 10)
    return Number.isFinite(n) && n > 0
  }

  private isNodeModulesPath(path: string): boolean {
    return path === 'node_modules' || path.startsWith('node_modules/')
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
   * 确保 session 主线分支和 worktree 目录已创建，供首条消息时异步调用。
   * 不切 run 分支，仅初始化 session 主线。
   */
  public async ensureSessionBranch(sourceRoot: string, sessionId: string): Promise<void> {
    const normalizedRoot = realpathSync(resolve(sourceRoot))
    await this.assertGitWorkspace(normalizedRoot)

    const sessionBranchName = this.buildSessionBranchName({ sourceRoot, sessionId, runId: null, objective: null })
    const targetRoot = this.getTargetRoot(normalizedRoot, sessionBranchName)

    if (existsSync(targetRoot)) {
      // 已存在，幂等返回。
      return
    }

    const baseCommit = (await this.git(normalizedRoot, ['rev-parse', 'HEAD'])).trim()
    mkdirSync(dirname(targetRoot), { recursive: true })
    await this.git(normalizedRoot, ['branch', '-f', sessionBranchName, baseCommit])
    await this.git(normalizedRoot, ['worktree', 'add', targetRoot, sessionBranchName])
    this.ensureDependencyLink(normalizedRoot, targetRoot)
  }

  /**
   * 构造 session 级主分支名。
   * 格式：{prefix}/{sessionId}/main
   * worktree 目录使用此分支名，同一 session 所有 run 共用。
   */
  private buildSessionBranchName(input: PrepareRuntimeWorkspaceInput): string {
    const sessionId = input.sessionId ?? 'manual'

    return `${this.options.branchPrefix}/${sessionId}/main`.slice(0, MAX_BRANCH_SLUG_LENGTH)
  }

  /**
   * 构造 per-run 分支名。
   * 格式：{prefix}/{sessionId}/{executionId}
   * 每次 run 在 worktree 内创建独立分支，executionId 即 runId。
   */
  private buildRunBranchName(input: PrepareRuntimeWorkspaceInput): string {
    const sessionId = input.sessionId ?? 'manual'
    const executionId = input.runId ?? 'manual'

    return `${this.options.branchPrefix}/${sessionId}/${executionId}`.slice(0, MAX_BRANCH_SLUG_LENGTH)
  }

  /**
   * 构造 squash merge 后的中文 commit message。
   */
  private buildSquashCommitMessage(input: PromoteRuntimeWorkspaceInput): string {
    const runId = input.runId ?? input.workspace.branchName ?? '未知'
    const customMessage = input.commitMessage?.trim()
    if (customMessage) {
      return customMessage
    }
    return `完成 run ${runId} 的变更`
  }

  /**
   * 查询 session worktree 的存在状态及是否已合并到项目主分支。
   * 删除 session 前由前端调用，用于决策弹窗策略。
   */
  public async getSessionWorktreeStatus(
    sourceRoot: string,
    sessionId: string
  ): Promise<{ exists: boolean; merged: boolean }> {
    const normalizedRoot = realpathSync(resolve(sourceRoot))
    const sessionBranchName = this.buildSessionBranchName({ sourceRoot, sessionId, runId: null, objective: null })
    const targetRoot = this.getTargetRoot(normalizedRoot, sessionBranchName)

    if (!existsSync(targetRoot)) {
      return { exists: false, merged: true }
    }

    // 检查 session 主线分支是否已被合并到源工作区当前分支（HEAD）。
    let merged = false
    try {
      const mergedBranches = await this.git(normalizedRoot, [
        'branch',
        '--merged',
        'HEAD',
        '--format',
        '%(refname:short)',
      ])
      merged = mergedBranches.split('\n').map((b) => b.trim()).includes(sessionBranchName)
    } catch (error) {
      this.log.debug('failed to inspect session worktree merge status', {
        sourceRoot: normalizedRoot,
        sessionBranchName,
        error: AppError.from(error).message,
      })
      merged = false
    }

    return { exists: true, merged }
  }

  /**
   * 删除 session worktree 及对应本地分支。
   * force=true 时跳过未合并检查，直接强制删除。
   */
  public async deleteSessionWorktree(sourceRoot: string, sessionId: string, force: boolean): Promise<void> {
    const normalizedRoot = realpathSync(resolve(sourceRoot))
    const sessionBranchName = this.buildSessionBranchName({ sourceRoot, sessionId, runId: null, objective: null })
    const targetRoot = this.getTargetRoot(normalizedRoot, sessionBranchName)

    if (!existsSync(targetRoot)) {
      return
    }

    const forceFlag = force ? '--force' : ''
    const args = ['worktree', 'remove', forceFlag, targetRoot].filter(Boolean)
    await this.git(normalizedRoot, args)

    // 同时删除本地 session 主线分支（及所有 run 分支）。
    const allBranches = (await this.git(normalizedRoot, ['branch', '--format', '%(refname:short)']))
      .split('\n')
      .map((b) => b.trim())
      .filter((b) => b.startsWith(`${this.options.branchPrefix}/${sessionId}/`))

    for (const branch of allBranches) {
      await this.git(normalizedRoot, ['branch', force ? '-D' : '-d', branch]).catch(() => '')
    }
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

  /** 执行 git 命令并把 stderr 包装成 AppError。 */
  private async git(cwd: string, args: string[]): Promise<string> {
    const shellEnv = await shellEnvService.getShellEnv()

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

export { RuntimeWorkspaceStore }
export type {
  PrepareRuntimeWorkspaceInput,
  PromoteRuntimeWorkspaceInput,
  RuntimeWorkspaceStoreOptions,
}
