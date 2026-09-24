import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
import { currentPlatform as platformCompatibility } from '@velaros-ai/core/platform'
import { homedir } from 'node:os'
import { dirname, isAbsolute, resolve } from 'node:path'

import { AppError } from '@velaros-ai/core/error'
import {
  shouldRestrictProjectModelPathSegment,
  shouldSkipProjectDirectory,
} from '@velaros-ai/project'
import { toPortableProjectRelativePath as toPortableRelativePath } from '@velaros-ai/project'

import { getRelativePathInsideRootCanonically as getRelativePathInsideRoot } from './domain/PathContainment'

/**
 * 工作区路径辅助器。
 *
 * 所有文件、Git、命令相关路径都会经过这里，核心职责是：
 * 把用户输入统一成平台路径、限制在工作区根目录内，并屏蔽内部保留目录。
 */
class WorkspacePaths {
  constructor(private readonly workspaceRootService: WorkspaceRootServiceApi) {}

  /** 当前执行根目录，可能是用户项目根，也可能是某个会话专用执行目录。 */
  public getRootPath(): string {
    return this.workspaceRootService.getExecutionRootPath()
  }

  /** 当前会话隐藏系统工作区根目录，用于存放系统级临时产物（如命令日志）。 */
  public getSystemWorkspaceRootPath(): Nullable<string> {
    return this.workspaceRootService.getSystemWorkspaceRootPath()
  }

  /**
   * 把用户输入路径解析成绝对路径。
   *
   * 默认要求路径在工作区根目录内；只有 root service 明确允许越界访问时，
   * 才会返回根目录外路径。
   *
   * 包含判定走 `PathContainment` 的归一对称版本：登记的根是词法归一的，
   * 而上游文件端口可能先 realpath 再把绝对路径递回来，两侧归一方式不一致
   * 会把根内路径误判成区外（macOS `/tmp -> private/tmp` 是最容易撞上的一例）。
   */
  public resolveWithinRoot(inputPath: string): string {
    const rootPath = this.getRootPath()
    const normalizedInputPath = this.normalizeInputPath(inputPath)
    const resolvedPath = isAbsolute(normalizedInputPath)
      ? resolve(normalizedInputPath)
      : resolve(rootPath, normalizedInputPath)

    // 部分系统级工作流需要访问根目录外资源，这个权限必须由 WorkspaceRootServiceApi 明确开启。
    if (this.workspaceRootService.canAccessOutsideRoot()) return resolvedPath

    if (getRelativePathInsideRoot(rootPath, resolvedPath)) return resolvedPath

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

    if (!relativePath) return resolve(absolutePath)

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
    return shouldSkipProjectDirectory(name)
  }

  /**
   * 校验路径对模型可见。
   *
   * app 私有存档（archive/）物理上在执行根外，resolveWithinRoot 的根禁闭
   * 已天然挡掉——不再需要保留名黑名单。这里只拦截 shouldSkipProjectDirectory
   * 覆盖的私有目录（如 .git、node_modules），防止模型绕过遍历排除、直接用绝对路径读写。
   * build/dist/out 仅属于默认遍历排除项；它们也可能是 scripts/build 这类源码目录，明确
   * 指定路径时不能误判为权限禁区。
   */
  public assertPathIsModelVisible(inputPath: string): void {
    const resolvedPath = this.resolveWithinRoot(inputPath)
    const rootPath = this.getRootPath()
    const relativePath = getRelativePathInsideRoot(rootPath, resolvedPath)
    const normalizedRelativePath = platformCompatibility.splitPathTextSegments(relativePath ?? '')

    if (normalizedRelativePath.some((segment) => shouldRestrictProjectModelPathSegment(segment))) {
      throw new AppError('PERMISSION', `路径属于工具排除目录，模型不可访问：${inputPath}`)
    }
  }
}

export { WorkspacePaths }
