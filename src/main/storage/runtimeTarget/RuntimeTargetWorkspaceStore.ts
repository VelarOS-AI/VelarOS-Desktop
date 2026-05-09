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

/** 准备运行目标工作区的输入。 */
interface PrepareRuntimeTargetWorkspaceInput {
  sourceRoot: string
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
 * 负责从当前 git 工作区创建隔离 worktree、复用依赖目录，
 * 并在验证通过后把目标分支快进合并回源工作区。
 */
class RuntimeTargetWorkspaceStore {
  constructor(private readonly options: RuntimeTargetWorkspaceStoreOptions) {}

  /** 准备隔离 worktree。 */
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
    const branchName = this.buildBranchName(input)
    const targetRoot = this.getTargetRoot(sourceRoot, branchName)
    const existed = existsSync(targetRoot)

    if (existed) {
      // 同 runId/objective 的 worktree 可复用，但必须仍在期望分支上。
      await this.assertExistingWorktree(targetRoot, branchName)
    } else {
      mkdirSync(dirname(targetRoot), { recursive: true })
      // 先把目标分支强制指向基准 commit，再创建 worktree，确保干净起点。
      await this.git(sourceRoot, ['branch', '-f', branchName, baseCommitRef])
      await this.git(sourceRoot, ['worktree', 'add', targetRoot, branchName])
    }
    // node_modules 体积大，优先用 symlink 复用源工作区依赖。
    this.ensureDependencyLink(sourceRoot, targetRoot)

    return {
      mode: 'worktree',
      sourceRoot,
      targetRoot,
      branchName,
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
      baseBranch: null,
      baseCommit: null,
      dirtySource: false,
      reused: true,
      createdAt: Date.now(),
    }
  }

  /** 将隔离 worktree 的变更提交并快进合并回源工作区。 */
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

    const targetStatus = (await this.git(workspace.targetRoot, ['status', '--porcelain'])).trim()
    if (targetStatus) {
      // 目标 worktree 有未提交变更时，先自动提交到目标分支。
      await this.git(workspace.targetRoot, ['add', '-A'])
      // node_modules 可能是源工作区依赖链接，绝不能被 promotion 提交回项目。
      await this.git(workspace.targetRoot, ['reset', '--', 'node_modules']).catch(() => '')
      const stagedFiles = (await this.git(workspace.targetRoot, ['diff', '--cached', '--name-only']))
        .trim()
      if (stagedFiles) {
        await this.git(workspace.targetRoot, [
          '-c',
          `user.name=${this.options.commitUserName}`,
          '-c',
          `user.email=${this.options.commitUserEmail}`,
          'commit',
          '-m',
          input.commitMessage?.trim() ||
            `${this.options.commitMessagePrefix} ${input.runId ?? workspace.branchName}`,
        ])
      }
    }

    const [sourceBranch, commitSha, changedFilesOutput] = await Promise.all([
      this.git(sourceRoot, ['branch', '--show-current']).catch(() => ''),
      this.git(workspace.targetRoot, ['rev-parse', 'HEAD']),
      this.git(sourceRoot, ['diff', '--name-only', `HEAD..${workspace.branchName}`]),
    ])
    const mergeOutput = await this.git(sourceRoot, ['merge', '--ff-only', workspace.branchName])

    return {
      sourceRoot,
      targetRoot: workspace.targetRoot,
      branchName: workspace.branchName,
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

  /** 校验已存在的目标目录确实是期望分支的 worktree。 */
  private async assertExistingWorktree(targetRoot: string, branchName: string): Promise<void> {
    const actualBranch = (await this.git(targetRoot, ['branch', '--show-current'])).trim()
    if (actualBranch !== branchName) {
      throw new AppError(
        'VALIDATION',
        `${this.options.displayName} worktree path already exists with a different branch.`,
        undefined,
        {
          targetRoot,
          expectedBranch: branchName,
          actualBranch,
        }
      )
    }
  }

  /** 根据 runId 和目标说明构造可读分支名。 */
  private buildBranchName(input: PrepareRuntimeTargetWorkspaceInput): string {
    const runKey = (input.runId ?? 'manual').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'manual'
    const objectiveSlug = this.slugify(input.objective ?? this.options.defaultObjectiveSlug)
    const readable = objectiveSlug ? `-${objectiveSlug}` : ''

    return `${this.options.branchPrefix}/${runKey}${readable}`.slice(0, MAX_BRANCH_SLUG_LENGTH)
  }

  /** 根据源目录和分支名计算 worktree 目录。 */
  private getTargetRoot(sourceRoot: string, branchName: string): string {
    const sourceName = basename(sourceRoot) || 'project'
    const safeBranch = branchName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')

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
