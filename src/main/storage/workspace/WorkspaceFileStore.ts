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

/**
 * 工作区文件存储门面。
 *
 * 这一层统一处理路径约束、文件可见性、基础读写，以及把复杂编辑/搜索委托给专门服务。
 * 上层工具只需要调用这里，不直接接触 fs API，从而避免越过工作区根目录或读写模型不可见文件。
 */
class WorkspaceFileStore {
  // 批量编辑、补丁、行替换等复杂写操作集中放在编辑服务里。
  private readonly fileEditService: WorkspaceFileEditService
  // 文件名搜索和正文搜索单独封装，避免文件存储门面变成一个巨大的递归搜索实现。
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
      }
    )
    this.fileSearchService = new WorkspaceFileSearchService(
      workspacePathHelper,
      workspaceSearchHelper
    )
  }

  /** 返回当前工作区根目录，供上层展示和命令执行定位使用。 */
  getRootPath(): string {
    return this.workspacePathHelper.getRootPath()
  }

  /** 解析并校验模型可见的工作区路径，返回绝对路径。 */
  resolveModelVisiblePath(path: string): string {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    return this.workspacePathHelper.toAbsolutePath(resolvedPath)
  }

  /**
   * 列出目录或单个文件。
   *
   * 执行流程：先把用户传入路径收敛到工作区内，再确认模型可见；
   * 如果目标本身是文件就直接返回，否则按深度和数量限制递归收集目录项。
   */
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

  /**
   * 读取文本文件，并支持按行和字符数截断。
   *
   * 返回值里会带上 totalLines、hasMore、nextStartLine 等游标信息，
   * 方便模型分段继续读取大文件，而不是一次性把全部内容塞进上下文。
   */
  async readFile(
    path: string,
    startLine?: number,
    endLine?: number,
    maxChars?: number
  ): Promise<WorkspaceReadFileResult> {
    const resolvedPath = this.workspacePathHelper.resolveWithinRoot(path)
    this.workspacePathHelper.assertPathIsModelVisible(resolvedPath)
    const contentBuffer = await readFile(resolvedPath)

    // 只允许文本进入模型上下文，二进制文件交给其他专用工具处理。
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
    // 截断按“完整行优先”处理；如果第一行就超长，才会截断单行。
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

  /** 批量读取多个文件；具体校验和截断规则复用单文件读取。 */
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

  /** 按文件名、glob 或扩展名查找路径，实际递归与排序由搜索服务负责。 */
  async findFiles(options: WorkspaceFindFilesOptions): Promise<WorkspaceFileEntry[]> {
    return this.fileSearchService.findFiles(options)
  }

  /** 在文本文件中搜索内容，实际匹配和摘录构造由搜索服务负责。 */
  async searchInFiles(options: WorkspaceSearchOptions): Promise<WorkspaceSearchMatch[]> {
    return this.fileSearchService.searchInFiles(options)
  }

  /**
   * 写入文本文件。
   *
   * 默认允许覆盖；如果调用方显式禁止覆盖，则在文件已存在时直接失败，
   * 避免工具误把已有文件当作新文件重写。
   */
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

  /** 删除单个文件；目录删除不走这里，避免误删大范围内容。 */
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

  /**
   * 移动单个文件。
   *
   * 目标路径同样要经过工作区根目录和模型可见性校验；覆盖行为由调用方显式开启。
   */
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

  /** 应用结构化补丁文档，新增/删除/更新/移动的细节交给编辑服务解析。 */
  async applyPatch(
    patch: string,
    options: WorkspaceApplyPatchOptions = {}
  ): Promise<WorkspaceApplyPatchResult> {
    return this.fileEditService.applyPatch(patch, options)
  }

  /** 搜索并替换文本片段；支持 dryRun 和替换次数统计。 */
  async replaceText(options: WorkspaceReplaceTextOptions): Promise<WorkspaceReplaceTextResult> {
    return this.fileEditService.replaceText(options)
  }

  /** 替换指定行区间；行号校验和换行处理由编辑服务负责。 */
  async replaceLines(options: WorkspaceReplaceLinesOptions): Promise<WorkspaceReplaceLinesResult> {
    return this.fileEditService.replaceLines(options)
  }

  /** 批量应用多种编辑动作，同一文件会先在内存里合并再一次性写回。 */
  async applyEdits(options: WorkspaceApplyEditsOptions): Promise<WorkspaceApplyEditsResult> {
    return this.fileEditService.applyEdits(options)
  }

  /** 给编辑服务使用的安全存在性检查，仍然必须先做路径约束。 */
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

  /**
   * 递归收集目录项。
   *
   * 遍历前排序，保证同一目录每次返回顺序稳定；遇到跳过目录/文件会直接忽略，
   * 再用 maxDepth 和 limit 控制结果规模。
   */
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

  /**
   * 按字符上限裁剪读取内容。
   *
   * 优先返回完整行，只有第一行本身超过限制时才切开这一行，并通过 firstLineTruncated
   * 告诉调用方下次仍应从同一行继续读取。
   */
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

  /** 内部 fs 存在性检查，入参已经是解析后的绝对路径。 */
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
