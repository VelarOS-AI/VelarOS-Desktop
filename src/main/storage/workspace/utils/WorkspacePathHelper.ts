import { homedir } from 'os'
import { dirname, isAbsolute, resolve } from 'path'
import { AppError } from '../../../../shared/error'
import {
  isInternalWorkspaceDirectoryName,
  isInternalWorkspaceEntryName,
  WorkspaceInternalDirectoryNames,
  WorkspaceInternalEntryNameList,
  shouldSkipWorkspaceToolDirectory,
} from '../../../../shared/constants/workspaceVisibility'
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '../../../../shared/utils/PathContainmentHelper'
import { platformCompatibility } from '../../../../shared/utils/PlatformCompatibilityHelper'
import type { WorkspaceRootService } from '../../../domain/workspace'

class WorkspacePathHelper {
  constructor(private readonly workspaceRootService: WorkspaceRootService) {}

  getRootPath(): string {
    return this.workspaceRootService.getExecutionRootPath()
  }

  resolveWithinRoot(inputPath: string): string {
    const rootPath = this.getRootPath()
    const normalizedInputPath = this.normalizeInputPath(inputPath)
    const resolvedPath = isAbsolute(normalizedInputPath)
      ? resolve(normalizedInputPath)
      : resolve(rootPath, normalizedInputPath)

    if (this.workspaceRootService.canAccessOutsideRoot()) {
      return resolvedPath
    }

    if (getRelativePathInsideRoot(rootPath, resolvedPath)) {
      return resolvedPath
    }

    throw new AppError('PERMISSION', `路径超出工作区范围：${inputPath}`)
  }

  private normalizeInputPath(inputPath: string): string {
    return platformCompatibility.normalizeUserPathInput(inputPath, homedir())
  }

  toRelativePath(absolutePath: string): string {
    const rootPath = this.getRootPath()
    const relativePath = getRelativePathInsideRoot(rootPath, absolutePath)

    if (!relativePath) {
      return resolve(absolutePath)
    }

    return toPortableRelativePath(relativePath)
  }

  toAbsolutePath(path: string): string {
    return resolve(path)
  }

  getParentDir(inputPath: string): string {
    return dirname(inputPath)
  }

  shouldSkipDirectory(name: string): boolean {
    return shouldSkipWorkspaceToolDirectory(name)
  }

  shouldSkipFile(name: string): boolean {
    return isInternalWorkspaceEntryName(name)
  }

  assertCommandIsModelVisible(command: string): void {
    const canAccessBrowserWorkspace = this.isBrowserWorkspaceRootActive()
    const blockedEntry = WorkspaceInternalEntryNameList.find((entryName) => {
      if (!command.includes(entryName)) {
        return false
      }

      if (
        entryName === WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES
        && canAccessBrowserWorkspace
      ) {
        return false
      }

      return true
    })

    if (blockedEntry) {
      throw new AppError('PERMISSION', `命令不能引用内部保留工作区：${blockedEntry}`)
    }
  }

  assertPathIsModelVisible(inputPath: string): void {
    const resolvedPath = this.resolveWithinRoot(inputPath)
    const rootPath = this.getRootPath()
    const relativePath = getRelativePathInsideRoot(rootPath, resolvedPath)
    const normalizedRelativePath = platformCompatibility.splitPathTextSegments(relativePath ?? '')

    if (
      normalizedRelativePath.some(
        (segment) =>
          this.shouldSkipFile(segment) || isInternalWorkspaceDirectoryName(segment)
      )
    ) {
      throw new AppError('PERMISSION', `路径属于内部保留工作区，模型不可访问：${inputPath}`)
    }
  }

  private isBrowserWorkspaceRootActive(): boolean {
    const sessionRoot = this.workspaceRootService.getSessionRootPath()
    if (!sessionRoot) {
      return false
    }

    const relativePath = getRelativePathInsideRoot(sessionRoot, this.getRootPath())
    if (
      !relativePath
      || relativePath === '.'
    ) {
      return false
    }

    return platformCompatibility.toPortablePathText(relativePath)
      .split('/')
      .some((segment) => isInternalWorkspaceDirectoryName(segment))
  }
}

export { WorkspacePathHelper }
