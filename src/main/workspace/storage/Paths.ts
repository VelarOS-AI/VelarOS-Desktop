import { homedir } from 'node:os'
import { dirname, isAbsolute, resolve } from 'node:path'

import {
  shouldSkipWorkspaceToolDirectory,
  WorkspaceInternalDirectoryNameSet,
  WorkspaceInternalDirectoryNames,
  WorkspaceInternalEntryNameList,
  WorkspaceInternalEntryNameSet,
} from '@shared/constants/workspaceVisibility'
import { AppError } from '@shared/error'
import {
  getRelativePathInsideRoot,
  toPortableRelativePath,
} from '@shared/utils/PathContainmentHelper'
import { platformCompatibility } from '@shared/utils/PlatformCompatibilityHelper'

import type { WorkspaceRootService } from '../domain'

/**
 * 工作区路径辅助器。
 *
 * 所有文件、Git、命令相关路径都会经过这里，核心职责是：
 * 把用户输入统一成平台路径、限制在工作区根目录内，并屏蔽内部保留目录。
 */
class WorkspacePaths {
  constructor(private readonly workspaceRootService: WorkspaceRootService) {}

  /** 当前执行根目录，可能是用户项目根，也可能是某个会话专用执行目录。 */
  public getRootPath(): string {
    return this.workspaceRootService.getExecutionRootPath()
  }

  /** 当前 session 的工区根目录，用于存放 session 级临时产物（如命令日志）。 */
  public getSessionRootPath(): Nullable<string> {
    return this.workspaceRootService.getSessionRootPath()
  }

  /**
   * 把用户输入路径解析成绝对路径。
   *
   * 默认要求路径在工作区根目录内；只有 root service 明确允许越界访问时，
   * 才会返回根目录外路径。
   */
  public resolveWithinRoot(inputPath: string): string {
    const rootPath = this.getRootPath()
    const normalizedInputPath = this.normalizeInputPath(inputPath)
    const resolvedPath = isAbsolute(normalizedInputPath)
      ? resolve(normalizedInputPath)
      : resolve(rootPath, normalizedInputPath)

    // 部分系统级工作流需要访问根目录外资源，这个权限必须由 WorkspaceRootService 明确开启。
    if (this.workspaceRootService.canAccessOutsideRoot()) {
      return resolvedPath
    }

    if (getRelativePathInsideRoot(rootPath, resolvedPath)) {
      return resolvedPath
    }

    throw new AppError('PERMISSION', `路径超出工作区范围：${inputPath}`)
  }

  /** 处理用户输入里的 ~、平台分隔符等差异。 */
  private normalizeInputPath(inputPath: string): string {
    return platformCompatibility.normalizeUserPathInput(inputPath, homedir())
  }

  /**
   * 把绝对路径转成工作区相对路径。
   *
   * 如果路径不在根目录内，就退回解析后的绝对路径，避免生成误导性的相对路径。
   */
  public toRelativePath(absolutePath: string): string {
    const rootPath = this.getRootPath()
    const relativePath = getRelativePathInsideRoot(rootPath, absolutePath)

    if (!relativePath) {
      return resolve(absolutePath)
    }

    return toPortableRelativePath(relativePath)
  }

  /** 标准化成绝对路径，主要用于返回给上层展示。 */
  public toAbsolutePath(path: string): string {
    return resolve(path)
  }

  /** 获取父目录，写文件前用于递归创建目录。 */
  public getParentDir(inputPath: string): string {
    return dirname(inputPath)
  }

  /** 判断目录是否应从模型可见文件树中跳过。 */
  public shouldSkipDirectory(name: string): boolean {
    return shouldSkipWorkspaceToolDirectory(name)
  }

  /** 判断文件名是否属于内部保留入口。 */
  public shouldSkipFile(name: string): boolean {
    return WorkspaceInternalEntryNameSet.has(name)
  }

  /**
   * 校验命令文本没有引用内部保留工作区。
   *
   * 命令不是结构化路径，所以这里只能做保留入口名扫描；
   * browser workspace 作为当前根目录时会放开对应内部段。
   */
  public assertCommandIsModelVisible(command: string): void {
    const canAccessBrowserWorkspace = this.isBrowserWorkspaceRootActive()
    const blockedEntry = WorkspaceInternalEntryNameList.find((entryName) => {
      if (!command.includes(entryName)) {
        return false
      }

      if (
        entryName === WorkspaceInternalDirectoryNames.BROWSER_WORKSPACES &&
        canAccessBrowserWorkspace
      ) {
        return false
      }

      return true
    })

    if (blockedEntry) {
      throw new AppError('PERMISSION', `命令不能引用内部保留工作区：${blockedEntry}`)
    }
  }

  /**
   * 校验路径对模型可见。
   *
   * 与 resolveWithinRoot 不同，这里额外检查路径片段中是否包含内部保留目录/文件名，
   * 也拦截 shouldSkipWorkspaceToolDirectory 覆盖的目录（如 .data、.git、node_modules），
   * 防止模型绕过遍历排除、直接通过绝对路径读写这些目录内的文件。
   */
  public assertPathIsModelVisible(inputPath: string): void {
    const resolvedPath = this.resolveWithinRoot(inputPath)
    const rootPath = this.getRootPath()
    const relativePath = getRelativePathInsideRoot(rootPath, resolvedPath)
    const normalizedRelativePath = platformCompatibility.splitPathTextSegments(relativePath ?? '')

    if (
      normalizedRelativePath.some(
        (segment) =>
          this.shouldSkipFile(segment) ||
          WorkspaceInternalDirectoryNameSet.has(segment) ||
          shouldSkipWorkspaceToolDirectory(segment)
      )
    ) {
      throw new AppError('PERMISSION', `路径属于内部保留工作区，模型不可访问：${inputPath}`)
    }
  }

  /**
   * 判断当前执行根是否落在 browser workspace 内部。
   *
   * 这种情况下访问当前根目录本身是合法的，否则所有内部目录都要对模型隐藏。
   */
  private isBrowserWorkspaceRootActive(): boolean {
    const sessionRoot = this.workspaceRootService.getSessionRootPath()
    if (!sessionRoot) {
      return false
    }

    const relativePath = getRelativePathInsideRoot(sessionRoot, this.getRootPath())
    if (!relativePath || relativePath === '.') {
      return false
    }

    return platformCompatibility
      .toPortablePathText(relativePath)
      .split('/')
      .some((segment) => WorkspaceInternalDirectoryNameSet.has(segment))
  }
}

export { WorkspacePaths as WorkspacePathHelper,WorkspacePaths }
