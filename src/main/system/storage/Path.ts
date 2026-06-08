import { isAbsolute, resolve } from 'node:path'

import { AppError } from '@velaros/core/error'

import { type WorkspaceRootService } from '../../workspace/domain'

/**
 * 系统路径辅助器。
 *
 * SystemCommands 和桌面操作可能处理项目工作区外路径；相对路径默认绑定到隐藏系统工作区。
 */
class SystemPaths {
  constructor(private readonly workspaceRootService: WorkspaceRootService) {}

  /** 系统命令默认 cwd 是当前隐藏系统工作区。 */
  public getDefaultCommandCwd(): string {
    const systemWorkspaceRoot = this.workspaceRootService.getSystemWorkspaceRootPath()
    if (!systemWorkspaceRoot) {
      throw new AppError('VALIDATION', '当前没有系统工作区，系统命令必须显式提供绝对路径 cwd。')
    }

    return systemWorkspaceRoot
  }

  /** 解析系统路径；相对路径依赖隐藏系统工作区。 */
  public resolvePath(inputPath: string): string {
    if (isAbsolute(inputPath)) return resolve(inputPath)

    const systemWorkspaceRoot = this.workspaceRootService.getSystemWorkspaceRootPath()
    if (!systemWorkspaceRoot) {
      throw new AppError(
        'VALIDATION',
        '当前没有系统工作区，无法解析相对路径。请传入绝对路径。'
      )
    }

    return resolve(systemWorkspaceRoot, inputPath)
  }

  /** 解析命令 cwd；未传入时使用默认 cwd。 */
  public resolveCommandCwd(inputPath?: string): string {
    return inputPath ? this.resolvePath(inputPath) : this.getDefaultCommandCwd()
  }
}

export { SystemPaths as SystemPathHelper, SystemPaths }
