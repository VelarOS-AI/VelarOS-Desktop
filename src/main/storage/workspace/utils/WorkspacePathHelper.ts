import { homedir } from 'os'
import { dirname, isAbsolute, relative, resolve, sep } from 'path'
import { AppError } from '../../../../shared/error'
import {
  isInternalWorkspaceDirectoryName,
  isInternalWorkspaceEntryName,
  WorkspaceInternalDirectoryNames,
  WorkspaceInternalEntryNameList,
  shouldSkipWorkspaceToolDirectory,
} from '../../../../shared/constants/workspaceVisibility'
import type { WorkspaceRootService } from '../../../domain/workspace'

const UNICODE_SPACES_PATTERN = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g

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

    const relativePath = relative(rootPath, resolvedPath)
    if (relativePath === '' || (!relativePath.startsWith(`..${sep}`) && relativePath !== '..')) {
      return resolvedPath
    }

    throw new AppError('PERMISSION', `路径超出工作区范围：${inputPath}`)
  }

  private normalizeInputPath(inputPath: string): string {
    const normalizedPath = inputPath
      .replace(UNICODE_SPACES_PATTERN, ' ')
      .replace(/^@/, '')

    if (normalizedPath === '~') {
      return homedir()
    }

    if (normalizedPath.startsWith('~/')) {
      return `${homedir()}${normalizedPath.slice(1)}`
    }

    return normalizedPath
  }

  toRelativePath(absolutePath: string): string {
    const rootPath = this.getRootPath()
    const relativePath = relative(rootPath, absolutePath) || '.'

    if (relativePath !== '' && (relativePath.startsWith(`..${sep}`) || relativePath === '..')) {
      return resolve(absolutePath)
    }

    return relativePath.split(sep).join('/')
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
    const relativePath = relative(rootPath, resolvedPath)
    const normalizedRelativePath = (relativePath || '').split(sep).filter(Boolean)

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

    const relativePath = relative(sessionRoot, this.getRootPath())
    if (
      relativePath === ''
      || relativePath === '.'
      || relativePath.startsWith(`..${sep}`)
      || relativePath === '..'
    ) {
      return false
    }

    return relativePath.split(sep).some((segment) => isInternalWorkspaceDirectoryName(segment))
  }
}

export { WorkspacePathHelper }
