import { execFile } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, realpathSync, symlinkSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { AppError } from '@shared/error'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { shellEnvService } from '../storage/core/ShellEnv'

/** git 命令超时时间，避免 worktree 操作长期挂住主进程请求。 */
const GIT_TIMEOUT_MS = 20_000
/** 自动生成分支名的最大长度。 */
const MAX_BRANCH_SLUG_LENGTH = 72

interface SessionWorkspaceInput {
  sourceRoot: string
  sessionId: string
}

interface RuntimeWorkspaceStoreOptions {
  displayName: string
  branchPrefix: string
  worktreeDirSuffix: string
}

/**
 * 会话工作区存储。
 * 同一 session 共用一个 worktree 目录，目录名由 session 主分支决定。
 */
class RuntimeWorkspaceStore {
  private readonly log = Log.tag('RuntimeWorkspaceStore')

  constructor(private readonly options: RuntimeWorkspaceStoreOptions) {}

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

    const sessionBranchName = this.buildSessionBranchName({ sourceRoot, sessionId })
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
  private buildSessionBranchName(input: SessionWorkspaceInput): string {
    const sessionId = input.sessionId
    return `${this.options.branchPrefix}/${sessionId}/main`.slice(0, MAX_BRANCH_SLUG_LENGTH)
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
    const sessionBranchName = this.buildSessionBranchName({ sourceRoot, sessionId })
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
      this.log.debug('检查会话工作树合并状态失败', {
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
    const sessionBranchName = this.buildSessionBranchName({ sourceRoot, sessionId })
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
export type { RuntimeWorkspaceStoreOptions }
