import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'fs/promises'
import { join } from 'path'
import type {
  WorkspaceApplyEditsOptions,
  WorkspaceApplyEditsResult,
  WorkspaceApplyPatchOptions,
  WorkspaceApplyPatchResult,
  WorkspaceDeleteFileResult,
  WorkspaceFindFilesOptions,
  WorkspaceFileEntry,
  WorkspaceMoveFileResult,
  WorkspaceReadFileResult,
  WorkspaceReplaceLinesOptions,
  WorkspaceReplaceLinesResult,
  WorkspaceReplaceTextOptions,
  WorkspaceReplaceTextResult,
  WorkspaceSearchMatch,
  WorkspaceSearchOptions,
  WorkspaceWriteFileOptions,
  WorkspaceWriteFileResult,
} from '@shared/types'
import { AppError } from '@shared/error'
import type { WorkspaceEditHelper } from './utils/WorkspaceEditHelper'
import type { WorkspacePathHelper } from './utils/WorkspacePathHelper'
import type { WorkspaceSearchHelper } from './utils/WorkspaceSearchHelper'
import { WorkspaceFileEditService } from './WorkspaceFileEditService'
import { WorkspaceFileSearchService } from './WorkspaceFileSearchService'

class WorkspaceFileStore {
  private readonly fileEditService: WorkspaceFileEditService
  private readonly fileSearchService: WorkspaceFileSearchService

  constructor(
    private readonly workspacePathHelper: WorkspacePathHelper,
    private readonly workspaceSearchHelper: WorkspaceSearchHelper,
    private readonly workspaceEditHelper: WorkspaceEditHelper
  ) {
    this.fileEditService = new WorkspaceFileEditService(
      workspacePathHelper,
      workspaceSearchHelper,
      workspaceEditHelper,
      {
        readFile: (path) => this.readFile(path),
        writeFile: (path, content, options) => this.writeFile(path, content, options),
        deleteFile: (path) => this.deleteFile(path),
        pathExists: (path) => this.pathExists(path),
      },
    )
    this.fileSearchService = new WorkspaceFileSearchService(
      workspacePathHelper,
      workspaceSearchHelper
    )
  }

  getRootPath(): string {
    return this.workspacePathHelper.getRootPath()
  }

  async listFiles(
    path: string,
    recursive: boolean,
    maxDepth: number,
    limit: number
  ): Promise<WorkspaceFileEntry[]> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const rootStats = await stat(resolvedPath)

    if (rootStats.isFile()) {
      return [
        {
          path: this.workspacePathHelper.toAbsolutePath(resolvedPath),
          type: 'file',
        },
      ]
    }

    const entries: WorkspaceFileEntry[] = []
    await this.collectDirectoryEntries(resolvedPath, recursive, maxDepth, limit, 0, entries, true)
    return entries
  }

  async readFile(
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const contentBuffer = await readFile(resolvedPath)

    if (!this.workspaceSearchHelper.isLikelyTextFile(contentBuffer)) {
      throw new AppError('VALIDATION', `文件不是可读文本：${path}`)
    }

    const fullContent = contentBuffer.toString('utf-8')
    const lines = fullContent.split(/\r?\n/)
    const totalLines = lines.length
    const safeStartLine = startLine ? Math.max(1, startLine) : 1
    const safeEndLine = endLine ? Math.min(totalLines, endLine) : totalLines

    if (safeStartLine > safeEndLine) {
      throw new AppError('VALIDATION', '读取范围无效：startLine 不能大于 endLine')
    }

    const selectedLines = lines.slice(safeStartLine - 1, safeEndLine)
    const selectedContent = selectedLines.join('\n')
    const totalChars = selectedContent.length
    const safeMaxChars = maxChars ? Math.max(1, maxChars) : totalChars
    const truncation = this.truncateReadContent(selectedLines, safeMaxChars)
    const content = totalChars > safeMaxChars ? truncation.content : selectedContent
    const returnedLineCount =
      totalChars > safeMaxChars ? truncation.lineCount : selectedLines.length
    const returnedEndLine = Math.max(safeStartLine, safeStartLine + returnedLineCount - 1)
    const hasMore = returnedEndLine < totalLines
    const nextStartLine = hasMore
      ? truncation.firstLineTruncated
        ? safeStartLine
        : returnedEndLine + 1
      : null

    return {
      path: this.workspacePathHelper.toAbsolutePath(resolvedPath),
      content,
      totalLines,
      startLine: safeStartLine,
      endLine: returnedEndLine,
      totalChars,
      returnedChars: content.length,
      truncated: content.length < totalChars,
      hasMore,
      remainingLines: hasMore ? Math.max(0, totalLines - returnedEndLine) : 0,
      nextStartLine,
    }
  }

  async readFiles(
    paths: string[],
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult[]> {
    if (!paths.length) {
      throw new AppError('VALIDATION', '文件路径列表不能为空')
    }

    return Promise.all(paths.map((path) => this.readFile(path, startLine, endLine, maxChars)))
  }

  async findFiles(options: WorkspaceFindFilesOptions): Promise<WorkspaceFileEntry[]> {
    return this.fileSearchService.findFiles(options)
  }

  async searchInFiles(options: WorkspaceSearchOptions): Promise<WorkspaceSearchMatch[]> {
    return this.fileSearchService.searchInFiles(options)
  }

  async writeFile(
    path: string,
    content: string,
    options: WorkspaceWriteFileOptions = { overwrite: true }
  ): Promise<WorkspaceWriteFileResult> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const created = !(await this.exists(resolvedPath))
    if (!created && options.overwrite !== true) {
      throw new AppError('VALIDATION', `文件已存在，覆盖写入需要显式设置 overwrite=true：${path}`)
    }

    await mkdir(this.workspacePathHelper.getParentDir(resolvedPath), { recursive: true })
    await writeFile(resolvedPath, content, 'utf-8')

    return {
      path: this.workspacePathHelper.toAbsolutePath(resolvedPath),
      bytes: Buffer.byteLength(content, 'utf-8'),
      created,
      changed: true,
    }
  }

  async deleteFile(path: string): Promise<WorkspaceDeleteFileResult> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const fileStats = await stat(resolvedPath)

    if (!fileStats.isFile()) {
      throw new AppError('VALIDATION', `仅支持删除文件：${path}`)
    }

    await rm(resolvedPath)

    return {
      path: this.workspacePathHelper.toAbsolutePath(resolvedPath),
      deleted: true,
    }
  }

  async moveFile(
    fromPath: string,
    toPath: string,
    overwrite: boolean = false
  ): Promise<WorkspaceMoveFileResult> {
    const resolvedFromPath = this.workspacePathHelper.resolveWithinRoot(fromPath)
    const resolvedToPath = this.workspacePathHelper.resolveWithinRoot(toPath)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedFromPath)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedToPath)
    const sourceStats = await stat(resolvedFromPath)

    if (!sourceStats.isFile()) {
      throw new AppError('VALIDATION', `仅支持移动文件：${fromPath}`)
    }

    const destinationExists = await this.exists(resolvedToPath)
    if (destinationExists && !overwrite) {
      throw new AppError('VALIDATION', `目标文件已存在：${toPath}`)
    }

    await mkdir(this.workspacePathHelper.getParentDir(resolvedToPath), { recursive: true })
    if (destinationExists) {
      await rm(resolvedToPath)
    }
    await rename(resolvedFromPath, resolvedToPath)

    return {
      fromPath: this.workspacePathHelper.toAbsolutePath(resolvedFromPath),
      toPath: this.workspacePathHelper.toAbsolutePath(resolvedToPath),
      overwritten: destinationExists,
    }
  }

  async applyPatch(
    patch: string,
    options: WorkspaceApplyPatchOptions = {}
  ): Promise<WorkspaceApplyPatchResult> {
    return this.fileEditService.applyPatch(patch, options)
  }

  async replaceText(options: WorkspaceReplaceTextOptions): Promise<WorkspaceReplaceTextResult> {
    return this.fileEditService.replaceText(options)
  }

  async replaceLines(options: WorkspaceReplaceLinesOptions): Promise<WorkspaceReplaceLinesResult> {
    return this.fileEditService.replaceLines(options)
  }

  async applyEdits(options: WorkspaceApplyEditsOptions): Promise<WorkspaceApplyEditsResult> {
    return this.fileEditService.applyEdits(options)
  }

  private async pathExists(path: string): Promise<boolean> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)

    try {
      await stat(resolvedPath)
      return true
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === 'ENOENT'
      ) {
        return false
      }

      throw error
    }
  }

  private async collectDirectoryEntries(
    directoryPath: string,
    recursive: boolean,
    maxDepth: number,
    limit: number,
    depth: number,
    results: WorkspaceFileEntry[],
    isRoot: boolean
  ): Promise<void> {
    if (results.length >= limit) return
    if (!isRoot && depth > maxDepth) return

    const directoryEntries = await readdir(directoryPath, { withFileTypes: true })
    const sortedEntries = [...directoryEntries].sort((left, right) =>
      left.name.localeCompare(right.name, 'en')
    )

    for (const entry of sortedEntries) {
      if (results.length >= limit) return
      if (entry.isDirectory() && this.workspacePathHelper.shouldSkipDirectory(entry.name)) continue
      if (entry.isFile() && this.workspacePathHelper.shouldSkipFile(entry.name)) continue

      const entryPath = this.workspacePathHelper.resolveWithinRoot(join(directoryPath, entry.name))
      results.push({
        path: this.workspacePathHelper.toAbsolutePath(entryPath),
        type: entry.isDirectory() ? 'directory' : 'file',
      })

      if (entry.isDirectory() && recursive) {
        await this.collectDirectoryEntries(
          entryPath,
          recursive,
          maxDepth,
          limit,
          depth + 1,
          results,
          false
        )
      }
    }
  }

  private truncateReadContent(
    lines: string[],
    maxChars: number
  ): { content: string; lineCount: number; firstLineTruncated: boolean } {
    const outputLines: string[] = []
    let usedChars = 0

    for (const line of lines) {
      const separatorChars = outputLines.length > 0 ? 1 : 0
      const nextChars = usedChars + separatorChars + line.length

      if (nextChars > maxChars) {
        if (!outputLines.length) {
          return {
            content: line.slice(0, maxChars),
            lineCount: 1,
            firstLineTruncated: true,
          }
        }

        return {
          content: outputLines.join('\n'),
          lineCount: outputLines.length,
          firstLineTruncated: false,
        }
      }

      outputLines.push(line)
      usedChars = nextChars
    }

    return {
      content: outputLines.join('\n'),
      lineCount: outputLines.length,
      firstLineTruncated: false,
    }
  }

  private async exists(path: string): Promise<boolean> {
    try {
      await stat(path)
      return true
    } catch {
      return false
    }
  }

}
export { WorkspaceFileStore }
