import { readFile, stat } from 'node:fs/promises'

import { AppError } from '@velaros-ai/core/error'

import type { WorkspaceProjectReadFileRequest, WorkspaceProjectReadFileResult } from '@velaros/ipc'

import type { PathResolver, ResolvedPath } from './PathResolver'
import { isLikelyTextFile } from './TextFile'

const DefaultReadMaxChars = 300_000
const MaxReadChars = 1_500_000

/**
 * 聊天页项目侧栏的只读文件服务。
 *
 * 写入、重命名、删除、恢复和本地历史全部属于独立 Workbench，不进入 Desktop。
 */
class ProjectFileReader {
  constructor(private readonly pathResolver: PathResolver) {}

  public async readFile(
    request: WorkspaceProjectReadFileRequest
  ): Promise<WorkspaceProjectReadFileResult> {
    const projectRoot = await this.pathResolver.resolveProjectRoot(request.projectRoot)
    const filePath = await this.pathResolver.resolveInsideProject(projectRoot, request.path)
    return this.readResolvedTextFile(projectRoot, filePath, request.maxChars)
  }

  private async readResolvedTextFile(
    projectRoot: string,
    filePath: ResolvedPath,
    maxCharsInput?: number
  ): Promise<WorkspaceProjectReadFileResult> {
    const fileStats = await stat(filePath.realPath)
    if (!fileStats.isFile()) {
      throw new AppError('VALIDATION', '项目文件读取目标必须是文件。')
    }

    const buffer = await readFile(filePath.realPath)
    if (!isLikelyTextFile(buffer)) {
      throw new AppError('VALIDATION', '当前文件不是可预览的文本文件。')
    }

    const maxChars = this.normalizeReadMaxChars(maxCharsInput)
    const fullContent = buffer.toString('utf8')
    const truncated = fullContent.length > maxChars

    return {
      projectRoot,
      path: this.pathResolver.toProjectRelativePath(projectRoot, filePath.requestedPath),
      content: truncated ? fullContent.slice(0, maxChars) : fullContent,
      size: fileStats.size,
      modifiedAt: fileStats.mtimeMs,
      totalLines: fullContent.split(/\r?\n/u).length,
      truncated,
    }
  }

  private normalizeReadMaxChars(value: number | undefined): number {
    if (!value || !Number.isFinite(value)) return DefaultReadMaxChars
    return Math.min(MaxReadChars, Math.max(1, Math.round(value)))
  }
}

export { ProjectFileReader }
