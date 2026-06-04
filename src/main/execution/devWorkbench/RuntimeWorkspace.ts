import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, realpathSync, statSync, symlinkSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { AppError } from '@shared/error'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import { shellEnvService } from '../../storage/core/ShellEnv'

/** git 命令超时时间，避免 worktree 操作长期挂住主进程请求。 */
const GIT_TIMEOUT_MS = 20_000
/** 自动生成分支名的最大长度。 */
const MAX_BRANCH_SLUG_LENGTH = 72

interface SessionWorkspaceInput {
  sourceRoot: string
  sessionId: string
  /** 分支键，默认 `main`；session 级分支可传入分支 id 以获得独立 worktree。 */
  branchKey?: string
}

/** 把任意分支键收敛成可放进 git 引用与目录名的安全片段。 */
function sanitizeBranchKey(branchKey: LooseOptional<string>): string {
  const normalized = (branchKey ?? 'main')
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return normalized.isBlank ? 'main' : normalized
}

interface RuntimeWorkspaceStoreOptions {
  displayName: string
  branchPrefix: string
  worktreeDirSuffix: string
  /**
   * 解析 worktree 容器目录（leaf 分支目录会拼在其下）。
   * 不提供时默认放源根同级 `<项目名><worktreeDirSuffix>`（保证同卷，Windows node_modules junction 可靠）。
   * 提供时若容器与源根不在同一设备/卷，会自动回退到同级目录以保证依赖软链可用。
   */
  resolveContainerDir?: (sourceRoot: string) => string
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
    await this.ensureWorktree(sourceRoot, sessionId)
  }

  /**
   * 确保 {sessionId, branchKey} 对应的分支与 worktree 目录存在，返回该 worktree 绝对路径。
   * 幂等：目录已存在则直接返回路径。session 级分支以分支 id 作为 branchKey 获得独立隔离目录。
   *
   * `baseCommit` 指定分支起点（默认源工作区 HEAD）；session 级分支可传入分叉点的影子快照 commit，
   * 使新分支 worktree 起始文件等于分叉时刻的工作区状态。
   */
  public async ensureWorktree(
    sourceRoot: string,
    sessionId: string,
    branchKey = 'main',
    baseCommit?: LooseOptional<string>
  ): Promise<string> {
    const normalizedRoot = realpathSync(resolve(sourceRoot))
    await this.assertGitWorkspace(normalizedRoot)

    const branchName = this.buildSessionBranchName({ sourceRoot, sessionId, branchKey })
    const targetRoot = this.getTargetRoot(normalizedRoot, branchName)

    if (existsSync(targetRoot)) {
      // 已存在，幂等返回。
      return targetRoot
    }

    const resolvedBase = isNonBlankString(baseCommit)
      ? baseCommit.trim()
      : (await this.git(normalizedRoot, ['rev-parse', 'HEAD'])).trim()
    mkdirSync(dirname(targetRoot), { recursive: true })
    await this.git(normalizedRoot, ['branch', '-f', branchName, resolvedBase])
    await this.git(normalizedRoot, ['worktree', 'add', targetRoot, branchName])
    this.ensureDependencyLink(normalizedRoot, targetRoot)
    return targetRoot
  }

  /** 计算 {sessionId, branchKey} 对应 worktree 目录路径（不创建）。 */
  public getWorktreePath(sourceRoot: string, sessionId: string, branchKey = 'main'): string {
    const normalizedRoot = realpathSync(resolve(sourceRoot))
    const branchName = this.buildSessionBranchName({ sourceRoot, sessionId, branchKey })
    return this.getTargetRoot(normalizedRoot, branchName)
  }

  /** 删除单个 {sessionId, branchKey} 的 worktree 及其分支（仅清理该分支，不波及兄弟分支）。 */
  public async removeWorktree(
    sourceRoot: string,
    sessionId: string,
    branchKey: string,
    force = true
  ): Promise<void> {
    const normalizedRoot = realpathSync(resolve(sourceRoot))
    const branchName = this.buildSessionBranchName({ sourceRoot, sessionId, branchKey })
    const targetRoot = this.getTargetRoot(normalizedRoot, branchName)

    if (existsSync(targetRoot)) {
      const args = ['worktree', 'remove', force ? '--force' : '', targetRoot].filter(Boolean)
      await this.git(normalizedRoot, args)
    }
    await this.git(normalizedRoot, ['branch', force ? '-D' : '-d', branchName]).catch(() => '')
  }

  /**
   * 构造 session 级分支名。
   * 格式：{prefix}/{sessionId}/{branchKey}；超长时在尾部保留 8 位 hash 后缀，避免截断碰撞。
   */
  private buildSessionBranchName(input: SessionWorkspaceInput): string {
    const sessionId = input.sessionId
    const branchKey = sanitizeBranchKey(input.branchKey)
    const digest = createHash('sha1').update(`${sessionId}\0${branchKey}`).digest('hex').slice(0, 8)
    const base = `${this.options.branchPrefix}/${sessionId}/${branchKey}`
    if (base.length <= MAX_BRANCH_SLUG_LENGTH) {
      return base
    }
    const suffix = `-${digest}`
    const headBudget = MAX_BRANCH_SLUG_LENGTH - suffix.length
    return `${base.slice(0, Math.max(headBudget, this.options.branchPrefix.length + 2))}${suffix}`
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

  /** 源根同级的 worktree 容器目录（默认放法；保证与源根同卷）。 */
  private siblingContainerDir(sourceRoot: string): string {
    const sourceName = basename(sourceRoot) || 'project'
    return join(dirname(sourceRoot), `${sourceName}${this.options.worktreeDirSuffix}`)
  }

  /** 根据源目录和 session 分支名计算 worktree 目录（同 session 共用）。 */
  private getTargetRoot(sourceRoot: string, sessionBranchName: string): string {
    const safeBranch = sessionBranchName
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '')

    const container = this.resolveContainerDir(sourceRoot)
    return join(container, safeBranch)
  }

  /**
   * 解析 worktree 容器目录：优先用注入的 resolver（如 app 受管目录），但若它与源根不在同一
   * 设备/卷上，则回退到源根同级目录——否则 Windows 下 node_modules junction 无法跨卷创建。
   */
  private resolveContainerDir(sourceRoot: string): string {
    const sibling = this.siblingContainerDir(sourceRoot)
    const resolver = this.options.resolveContainerDir
    if (!resolver) {
      return sibling
    }
    try {
      const managed = resolver(sourceRoot)
      if (this.isSameDevice(sourceRoot, managed)) {
        return managed
      }
      this.log.debug('worktree 受管容器与源根跨卷，回退同级目录', {
        sourceRoot,
        managed,
      })
    } catch (error) {
      this.log.debug('解析 worktree 受管容器失败，回退同级目录', {
        sourceRoot,
        error: String(error),
      })
    }
    return sibling
  }

  /** 判断容器与源根是否处于同一设备/卷（决定 node_modules 软链是否可靠）。 */
  private isSameDevice(sourceRoot: string, containerDir: string): boolean {
    try {
      // 容器可能尚未创建，逐级回退到已存在的最近祖先取设备号。
      let probe = containerDir
      while (!existsSync(probe)) {
        const parent = dirname(probe)
        if (parent === probe) {
          return false
        }
        probe = parent
      }
      return statSync(sourceRoot).dev === statSync(probe).dev
    } catch (error) {
      // 取设备号失败按「不同卷」处理，回退到同级目录是安全侧。
      this.log.debug('比较 worktree 容器与源根设备号失败，按跨卷处理', {
        sourceRoot,
        containerDir,
        error: String(error),
      })
      return false
    }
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
            AppError.getMessage(error)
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

/** 开发工作台会话 worktree 存储。 */
class TargetWorkspaceStore extends RuntimeWorkspaceStore {
  constructor() {
    super({
      displayName: 'dev-workbench session',
      branchPrefix: 'dev-workbench',
      worktreeDirSuffix: '.dev-workbench-worktrees',
    })
  }
}

export { RuntimeWorkspaceStore, TargetWorkspaceStore }
export type { RuntimeWorkspaceStoreOptions }
