import { readdir } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'

import type { DesktopProjectGitStatus, DesktopProjectGitStatusRequest } from '@velaros/ipc'

import { Log } from '@velaros-ai/velaros/core'

import { userFacingError } from '@shared/UserFacingError'

import {
  GitNotRepositoryExitCode,
  parseProjectGitStatus,
  ProjectFileLimits,
} from '../../domain/rules/ProjectFilesRules'
import type { CliCommandResult, CliRunner } from '../../domain/types/CliTypes'

import type { WorkspaceRootServiceApi } from './WorkspaceRootService'

const log = Log.tag('ProjectGitStatus')

const StatusArgs = [
  'status',
  '--porcelain=v1',
  '-z',
  '--untracked-files=all',
  '--no-renames',
  '--',
  '.',
]

/** 一层里最多看这么多子目录找仓库，再多就当作普通文件夹。 */
const NestedScanDirectories = 64
/** 一个容器目录最多认这么多仓库，避免把家目录这类根扫成一次长任务。 */
const NestedRepositories = 12

/**
 * 文件树的 Git 状态装饰：在会话已登记的项目根里读 `git status`，交回有改动的条目。
 *
 * 项目根本身不是仓库、但下面并排放着好几个仓库时（一个文件夹装多个项目是常见布局），
 * 逐个读它们的 status 并折算回项目根，整棵树才不会一块状态都没有。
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
    if (prefix.exitCode === GitNotRepositoryExitCode) return this.readContainer(request)
    this.assertSucceeded(prefix)

    const status = await this.git(request.projectRoot, StatusArgs)
    this.assertSucceeded(status)
    return {
      projectRoot: request.projectRoot,
      repository: true,
      entries: parseProjectGitStatus(status.stdout, prefix.stdout.trim()),
      truncated: status.truncated,
    }
  }

  /** 项目根是容器目录：把每个子仓库的状态折回项目根，合成一份条目。 */
  private async readContainer(
    request: DesktopProjectGitStatusRequest
  ): Promise<DesktopProjectGitStatus> {
    const root = request.projectRoot
    const repositories = await this.findRepositories(root)
    if (repositories.length === 0)
      return { projectRoot: root, repository: false, entries: [], truncated: false }

    const entries: DesktopProjectGitStatus['entries'] = []
    let truncated = false
    for (const repository of repositories) {
      const status = await this.git(repository, StatusArgs)
      // 单个仓库读失败不拖垮整棵树：其余仓库照样给状态。
      if (status.exitCode !== 0) {
        log.warn('子仓库状态读取失败，跳过', {
          repository,
          exitCode: status.exitCode,
          timedOut: status.timedOut,
        })
        continue
      }
      const scoped = scopedPrefix(root, repository)
      for (const entry of parseProjectGitStatus(status.stdout, ''))
        entries.push({ ...entry, path: scoped + entry.path })
      truncated = truncated || status.truncated
    }
    return { projectRoot: root, repository: true, entries, truncated }
  }

  /** 只看一层子目录：仓库通常就并排放在项目根下。 */
  private async findRepositories(root: string): Promise<string[]> {
    let names: string[]
    try {
      const children = await readdir(root, { withFileTypes: true })
      names = children
        .filter((child) => child.isDirectory() && !child.name.startsWith('.'))
        .map((child) => child.name)
    } catch (error) {
      log.debug('项目根目录无法列举，按非仓库处理', { error })
      return []
    }
    const found: string[] = []
    for (const name of names.slice(0, NestedScanDirectories)) {
      if (found.length >= NestedRepositories) break
      const top = await this.git(join(root, name), ['rev-parse', '--show-toplevel'])
      if (top.exitCode !== 0) continue
      const toplevel = top.stdout.trim()
      if (!toplevel || toplevel === root || found.includes(toplevel)) continue
      // 仓库可能不在项目根下（软链接指到别处），那种不折算。
      const inside = relative(root, toplevel)
      if (!inside || isAbsolute(inside) || inside === '..' || inside.startsWith(`..${sep}`))
        continue
      found.push(toplevel)
    }
    return found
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

/** 子仓库在项目根下的目录前缀，永远是 `/` 结尾或空串。 */
function scopedPrefix(root: string, repository: string): string {
  const inside = relative(root, repository)
  return inside ? `${inside.split(sep).join('/')}/` : ''
}
