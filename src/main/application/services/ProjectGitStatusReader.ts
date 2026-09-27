import type { DesktopProjectGitStatus, DesktopProjectGitStatusRequest } from '@velaros/ipc'

import { userFacingError } from '@shared/errors/UserFacingError'

import {
  GitNotRepositoryExitCode,
  parseProjectGitStatus,
  ProjectFileLimits,
} from '../../domain/rules/ProjectFilesRules'
import type { CliCommandResult, CliRunner } from '../../domain/types/CliTypes'

import type { WorkspaceRootServiceApi } from './WorkspaceRootService'

/**
 * 文件树的 Git 状态装饰：在会话已登记的项目根里读 `git status`，交回有改动的条目。
 *
 * 不在 git 工作区里时 `repository` 为 false、没有条目；git 起不来、超时或别的失败如实报错。
 * 只读，不碰暂存区。
 */
export interface ProjectGitStatusReaderApi {
  read(request: DesktopProjectGitStatusRequest): Promise<DesktopProjectGitStatus>
}

export class ProjectGitStatusReader implements ProjectGitStatusReaderApi {
  constructor(
    private readonly roots: Pick<WorkspaceRootServiceApi, 'hasKnownUserRoot'>,
    private readonly run: CliRunner
  ) {}

  public async read(request: DesktopProjectGitStatusRequest): Promise<DesktopProjectGitStatus> {
    if (!this.roots.hasKnownUserRoot(request.sessionId, request.projectRoot))
      throw userFacingError('PERMISSION', `不是这个会话的项目根：${request.projectRoot}`, {
        key: 'errors.projectFiles.unknownRoot',
      })

    // 项目根可能是仓库里的子目录：git 给的路径相对仓库根，要按这个前缀折回项目根。
    const prefix = await this.git(request.projectRoot, ['rev-parse', '--show-prefix'])
    if (prefix.exitCode === GitNotRepositoryExitCode)
      return { projectRoot: request.projectRoot, repository: false, entries: [], truncated: false }
    this.assertSucceeded(prefix)

    const status = await this.git(request.projectRoot, [
      'status',
      '--porcelain=v1',
      '-z',
      '--untracked-files=all',
      '--no-renames',
      '--',
      '.',
    ])
    this.assertSucceeded(status)
    return {
      projectRoot: request.projectRoot,
      repository: true,
      entries: parseProjectGitStatus(status.stdout, prefix.stdout.trim()),
      truncated: status.truncated,
    }
  }

  private git(cwd: string, args: string[]): Promise<CliCommandResult> {
    return this.run({
      executable: 'git',
      args,
      cwd,
      timeoutMs: ProjectFileLimits.gitStatusTimeoutMs,
    })
  }

  private assertSucceeded(result: CliCommandResult): void {
    if (result.exitCode === 0) return
    const reason = result.stderr.trim() || (result.timedOut ? '超时' : `退出码 ${result.exitCode}`)
    throw userFacingError(
      'PLATFORM',
      `读取 Git 状态失败（git ${result.args.join(' ')}）：${reason}`,
      { key: 'errors.projectGit.statusFailed' }
    )
  }
}
