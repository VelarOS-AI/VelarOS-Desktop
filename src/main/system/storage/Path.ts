import { isAbsolute, resolve } from 'node:path'

import { AppError } from '@shared/error'

import { type WorkspaceRootService } from '../../workspace/domain'

/**
 * 系统路径辅助器。
 *
 * SystemCommands 和桌面操作可能处理工作区外路径；这里只负责把相对路径
 * 绑定到当前活动工作区，或者要求调用方传入绝对 cwd。
 */
class SystemPaths {
  constructor(private readonly workspaceRootService: WorkspaceRootService) {}

  /** 系统命令默认 cwd 是当前活动工作区。 */
  public getDefaultCommandCwd(): string {
    const activeRoot = this.workspaceRootService.getActiveRootPath()
    if (!activeRoot) {
      throw new AppError('VALIDATION', '当前没有激活的工作区，系统命令必须显式提供绝对路径 cwd。')
    }

    return activeRoot
  }

  /** 解析系统路径；相对路径必须依赖活动工作区。 */
  public resolvePath(inputPath: string): string {
    if (isAbsolute(inputPath)) {
      return resolve(inputPath)
    }

    const activeRoot = this.workspaceRootService.getActiveRootPath()
    if (!activeRoot) {
      throw new AppError(
        'VALIDATION',
        '当前没有激活的工作区，无法解析相对路径。请先设置工作区或传入绝对路径。'
      )
    }

    return resolve(activeRoot, inputPath)
  }

  /** 解析命令 cwd；未传入时使用默认 cwd。 */
  public resolveCommandCwd(inputPath?: string): string {
    return inputPath ? this.resolvePath(inputPath) : this.getDefaultCommandCwd()
  }
}

export { SystemPaths as SystemPathHelper,SystemPaths }
