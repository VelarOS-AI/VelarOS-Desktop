import { isAbsolute, resolve } from 'path'
import { AppError } from '@shared/error'
import { WorkspaceRootService } from '../../domain/workspace'

class SystemPathHelper {
  constructor(private readonly workspaceRootService: WorkspaceRootService) {}

  getDefaultCommandCwd(): string {
    const activeRoot = this.workspaceRootService.getActiveRootPath()
    if (!activeRoot) {
      throw new AppError(
        'VALIDATION',
        '当前没有激活的工作区，系统命令必须显式提供绝对路径 cwd。',
      )
    }

    return activeRoot
  }

  resolvePath(inputPath: string): string {
    if (isAbsolute(inputPath)) {
      return resolve(inputPath)
    }

    const activeRoot = this.workspaceRootService.getActiveRootPath()
    if (!activeRoot) {
      throw new AppError(
        'VALIDATION',
        '当前没有激活的工作区，无法解析相对路径。请先设置工作区或传入绝对路径。',
      )
    }

    return resolve(activeRoot, inputPath)
  }

  resolveCommandCwd(inputPath?: string): string {
    return inputPath ? this.resolvePath(inputPath) : this.getDefaultCommandCwd()
  }
}

export { SystemPathHelper }
