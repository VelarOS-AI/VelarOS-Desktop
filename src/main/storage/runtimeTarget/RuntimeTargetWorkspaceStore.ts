import { execFile } from 'child_process'
import { existsSync, lstatSync, mkdirSync, realpathSync, symlinkSync } from 'fs'
import { basename, dirname, join, resolve } from 'path'
import { AppError } from '@shared/error'
import type { RuntimeTargetPromotionResult, RuntimeTargetWorkspace } from '@shared/types'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'
import { shellEnvironmentService } from '../core/ShellEnvironmentService'

const GIT_TIMEOUT_MS = 20_000
const MAX_BRANCH_SLUG_LENGTH = 72

interface PrepareRuntimeTargetWorkspaceInput {
  sourceRoot: string
  runId: string | null
  objective: string | null
}

interface PromoteRuntimeTargetWorkspaceInput {
  sourceRoot: string
  workspace: RuntimeTargetWorkspace
  runId: string | null
  commitMessage: string | null
}

interface RuntimeTargetWorkspaceStoreOptions {
  displayName: string
  branchPrefix: string
  defaultObjectiveSlug: string
  worktreeDirSuffix: string
  commitUserName: string
  commitUserEmail: string
  commitMessagePrefix: string
}

class RuntimeTargetWorkspaceStore {
  constructor(private readonly options: RuntimeTargetWorkspaceStoreOptions) {}

  async prepare(input: PrepareRuntimeTargetWorkspaceInput): Promise<RuntimeTargetWorkspace> {
    const sourceRoot = realpathSync(resolve(input.sourceRoot))
    await this.assertGitWorkspace(sourceRoot)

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
      await this.assertExistingWorktree(targetRoot, branchName)
    } else {
      mkdirSync(dirname(targetRoot), { recursive: true })
      await this.git(sourceRoot, ['branch', '-f', branchName, baseCommitRef])
      await this.git(sourceRoot, ['worktree', 'add', targetRoot, branchName])
    }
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

  async promote(input: PromoteRuntimeTargetWorkspaceInput): Promise<RuntimeTargetPromotionResult> {
    const sourceRoot = realpathSync(resolve(input.sourceRoot))
    const workspace = input.workspace
    if (workspace.mode !== 'worktree' || !workspace.branchName) {
      throw new AppError(
        'VALIDATION',
        `Only an isolated ${this.options.displayName} worktree can be promoted back to the source workspace.`
      )
    }
    if (realpathSync(resolve(workspace.sourceRoot)) !== sourceRoot) {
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
      await this.git(workspace.targetRoot, ['add', '-A'])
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

    const [sourceBranch, commitSha] = await Promise.all([
      this.git(sourceRoot, ['branch', '--show-current']).catch(() => ''),
      this.git(workspace.targetRoot, ['rev-parse', 'HEAD']),
    ])
    const mergeOutput = await this.git(sourceRoot, ['merge', '--ff-only', workspace.branchName])

    return {
      sourceRoot,
      targetRoot: workspace.targetRoot,
      branchName: workspace.branchName,
      sourceBranch: sourceBranch.trim() || null,
      commitSha: commitSha.trim() || null,
      mergeOutput: mergeOutput.trim(),
      promotedAt: Date.now(),
    }
  }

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

  private buildBranchName(input: PrepareRuntimeTargetWorkspaceInput): string {
    const runKey = (input.runId ?? 'manual').replace(/[^a-zA-Z0-9]/g, '').slice(0, 10) || 'manual'
    const objectiveSlug = this.slugify(input.objective ?? this.options.defaultObjectiveSlug)
    const readable = objectiveSlug ? `-${objectiveSlug}` : ''

    return `${this.options.branchPrefix}/${runKey}${readable}`.slice(0, MAX_BRANCH_SLUG_LENGTH)
  }

  private getTargetRoot(sourceRoot: string, branchName: string): string {
    const sourceName = basename(sourceRoot) || 'project'
    const safeBranch = branchName.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '')

    return join(dirname(sourceRoot), `${sourceName}${this.options.worktreeDirSuffix}`, safeBranch)
  }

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
        throw new AppError(
          'SYSTEM',
          `${this.options.displayName} worktree dependency path exists but is not usable.`,
          undefined,
          { targetNodeModules }
        )
      }
    }
  }

  private slugify(value: string): string {
    return value
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36)
  }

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
